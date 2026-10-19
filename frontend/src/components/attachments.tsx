import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ImageOff, Loader2, Paperclip, X } from "lucide-react";
import { api, attachmentUrl } from "@/build/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { AttachmentRef } from "@/types/events";

/**
 * Images in prompts: attach by paste (Ctrl+V), drag and drop, or the paperclip.
 * PNG / JPG / WEBP / GIF, at most 10 MB and 5 per message. Very large images
 * are downscaled here (longest side 2000 px) before they are uploaded; GIFs
 * keep their animation and are sent as they are.
 */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGES = 5;
export const MAX_SIDE = 2000;

export interface DraftImage {
  key: string;
  name: string;
  preview: string; // object URL for the thumbnail
  status: "uploading" | "ready" | "error";
  id?: string;
  error?: string;
}

/** Shrink an image so its longest side is at most MAX_SIDE (GIFs untouched). */
export async function downscale(file: File): Promise<Blob> {
  if (file.type === "image/gif") return file;
  const bitmap = await createImageBitmap(file);
  const longest = Math.max(bitmap.width, bitmap.height);
  if (longest <= MAX_SIDE) {
    bitmap.close();
    return file;
  }
  const scale = MAX_SIDE / longest;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const type = file.type === "image/png" ? "image/png" : file.type === "image/webp" ? "image/webp" : "image/jpeg";
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not resize the image"))), type, 0.9),
  );
}

/** Why a file cannot be attached, or null. */
export function rejectReason(file: { type: string; size: number }, count: number): string | null {
  if (!IMAGE_TYPES.includes(file.type)) return "Only PNG, JPG, WEBP and GIF images can be attached.";
  if (file.size > MAX_IMAGE_BYTES) return "Images can be at most 10 MB.";
  if (count >= MAX_IMAGES) return `At most ${MAX_IMAGES} images per message.`;
  return null;
}

let seq = 0;

/** The images being attached to one message box (thumbnails, uploads, paste and drop). */
export function useImageDraft(projectId: string) {
  const [items, setItems] = useState<DraftImage[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const live = useRef(items);
  live.current = items;
  useEffect(() => () => live.current.forEach((i) => URL.revokeObjectURL(i.preview)), []);

  const add = useCallback(
    (files: Iterable<File>) => {
      setNotice(null);
      let count = live.current.filter((i) => i.status !== "error").length;
      for (const file of files) {
        const why = rejectReason(file, count);
        if (why) {
          setNotice(`${file.name || "That file"}: ${why}`);
          continue;
        }
        count++;
        const key = `img${++seq}`;
        const item: DraftImage = { key, name: file.name || "pasted-image.png", preview: URL.createObjectURL(file), status: "uploading" };
        setItems((xs) => [...xs, item]);
        void downscale(file)
          .then((blob) => api.upload(projectId, blob, item.name))
          .then((res) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, status: "ready", id: res.id } : x))))
          .catch((e: unknown) =>
            setItems((xs) => xs.map((x) => (x.key === key ? { ...x, status: "error", error: e instanceof Error ? e.message : String(e) } : x))),
          );
      }
    },
    [projectId],
  );

  const remove = (key: string) =>
    setItems((xs) => {
      const gone = xs.find((x) => x.key === key);
      if (gone) URL.revokeObjectURL(gone.preview);
      return xs.filter((x) => x.key !== key);
    });
  const clear = () => {
    live.current.forEach((i) => URL.revokeObjectURL(i.preview));
    setItems([]);
    setNotice(null);
  };

  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      add(files);
    }
  };
  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if ([...e.dataTransfer.items].some((i) => i.kind === "file")) {
        e.preventDefault();
        setDragging(true);
      }
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      setDragging(false);
      add(e.dataTransfer.files);
    },
  };

  const ids = items.filter((i) => i.status === "ready" && i.id).map((i) => i.id!);
  const uploading = items.some((i) => i.status === "uploading");
  return { items, ids, uploading, notice, dragging, add, remove, clear, onPaste, dropProps };
}

export type ImageDraft = ReturnType<typeof useImageDraft>;

/** The paperclip: opens a file picker for images. */
export function AttachButton({ draft, size = "icon-lg", className }: { draft: ImageDraft; size?: "icon-lg" | "icon-sm" | "icon-xs"; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" variant="ghost" size={size} className={className} onClick={() => input.current?.click()} aria-label="Attach images" title="Attach images (or paste / drop them)">
        <Paperclip />
      </Button>
      <input
        ref={input}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) draft.add(e.target.files);
          e.target.value = "";
        }}
      />
    </>
  );
}

/** Thumbnails of the images about to be sent, each with a remove (×) button. */
export function DraftTray({ draft, className }: { draft: ImageDraft; className?: string }) {
  if (!draft.items.length && !draft.notice) return null;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {draft.items.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {draft.items.map((i) => (
            <div key={i.key} className={cn("group relative size-16 overflow-hidden rounded-md border bg-surface", i.status === "error" && "border-status-blocked")} title={i.error ?? i.name}>
              <img src={i.preview} alt={i.name} className={cn("size-full object-cover", i.status !== "ready" && "opacity-60")} />
              {i.status === "uploading" && <Loader2 className="absolute inset-0 m-auto size-4 animate-spin text-foreground" />}
              {i.status === "error" && <span className="absolute inset-x-0 bottom-0 bg-status-blocked px-1 text-[10px] text-primary-foreground">failed</span>}
              <button
                type="button"
                onClick={() => draft.remove(i.key)}
                className="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded-full bg-foreground/80 text-background opacity-90 hover:opacity-100"
                aria-label={`Remove ${i.name}`}
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      {draft.notice && <p className="text-xs text-status-blocked">{draft.notice}</p>}
    </div>
  );
}

/** Sent images: thumbnails that open full size; a placeholder if the file is gone (e.g. in a replay). */
export function ImageThumbs({ images, size = "md", className }: { images: AttachmentRef[] | undefined; size?: "sm" | "md"; className?: string }) {
  const [open, setOpen] = useState<AttachmentRef | null>(null);
  if (!images?.length) return null;
  return (
    <>
      <div className={cn("flex flex-wrap gap-1.5", className)}>
        {images.map((img) => (
          <Thumb key={img.id} img={img} size={size} onOpen={() => setOpen(img)} />
        ))}
      </div>
      <Dialog open={open != null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="w-auto max-w-[min(92vw,1400px)] gap-2 p-3 sm:max-w-[min(92vw,1400px)]">
          <DialogTitle className="truncate pr-8 text-sm">{open?.name}</DialogTitle>
          <DialogDescription className="sr-only">Full-size image</DialogDescription>
          {open && <FullImage img={open} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Thumb({ img, size, onOpen }: { img: AttachmentRef; size: "sm" | "md"; onOpen: () => void }) {
  const [gone, setGone] = useState(false);
  const box = size === "sm" ? "size-10" : "size-20";
  if (gone) {
    return (
      <span className={cn("grid place-items-center rounded-md border border-dashed bg-surface text-muted-foreground", box)} title={`${img.name}: the image file is no longer available`}>
        <ImageOff className="size-4" />
      </span>
    );
  }
  return (
    <button type="button" onClick={onOpen} className={cn("overflow-hidden rounded-md border bg-surface transition-opacity hover:opacity-90", box)} title={`${img.name} · ${img.width}×${img.height}`}>
      <img src={attachmentUrl(img.id)} alt={img.name} loading="lazy" onError={() => setGone(true)} className="size-full object-cover" />
    </button>
  );
}

function FullImage({ img }: { img: AttachmentRef }) {
  const [gone, setGone] = useState(false);
  if (gone) return <p className="p-6 text-center text-muted-foreground">This image is no longer available.</p>;
  return (
    <img src={attachmentUrl(img.id)} alt={img.name} onError={() => setGone(true)} className="max-h-[80vh] w-auto max-w-full rounded-md object-contain" />
  );
}
