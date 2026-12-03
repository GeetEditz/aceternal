"use client";

import { useState } from "react";

import { CheckIcon, CopyIcon } from "@/components/icons";

/** A dark command block with a copy button. Prompts are drawn but never copied. */
export function CodeBlock({ lines, prompt = "$" }: { lines: string[]; prompt?: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <pre className="relative my-5 overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-950 py-4 pr-14 pl-5 font-mono text-[13.5px] leading-[1.75] text-neutral-200">
      {lines.map((line, i) => (
        <span key={i} className="block">
          {prompt && !line.startsWith("#") ? <span className="text-neutral-600 select-none">{prompt} </span> : null}
          <span className={line.startsWith("#") ? "text-neutral-500" : undefined}>{line}</span>
        </span>
      ))}
      <button
        type="button"
        aria-label={copied ? "Copied" : "Copy"}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(lines.filter((l) => !l.startsWith("#")).join("\n"));
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          } catch {
            /* clipboard refused */
          }
        }}
        className="absolute top-2.5 right-2.5 grid size-8 place-items-center rounded-lg border border-neutral-800 bg-black text-neutral-400 transition-colors hover:border-neutral-500 hover:text-white"
      >
        {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
      </button>
    </pre>
  );
}
