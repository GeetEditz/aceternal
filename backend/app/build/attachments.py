"""Image attachments for prompts: upload, validate, store, serve.

Images live in the project at .aceternal/attachments/<id>.<ext> (the
.aceternal folder is gitignored) with their metadata in SQLite. The browser
downscales very large images (longest side 2000 px) before uploading; here we
check the real type from the file's first bytes (never the name or the
Content-Type header), the size, and read the dimensions from the header.
"""

import struct
import uuid
from urllib.parse import unquote
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlmodel import Session, col, select

from app.db import get_session
from app.models import Attachment, Project

router = APIRouter(prefix="/api")

MAX_BYTES = 10 * 1024 * 1024
MAX_PER_MESSAGE = 5
MAX_SIDE = 2000  # the browser downscales to this before uploading
EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}


class AttachmentError(ValueError):
    pass


@dataclass(frozen=True)
class ImageInfo:
    media_type: str
    width: int
    height: int


def sniff(data: bytes) -> ImageInfo:
    """The image type and size from its header; raises for anything else."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR":
        w, h = struct.unpack(">II", data[16:24])
        return ImageInfo("image/png", w, h)
    if data[:6] in (b"GIF87a", b"GIF89a"):
        w, h = struct.unpack("<HH", data[6:10])
        return ImageInfo("image/gif", w, h)
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        chunk = data[12:16]
        if chunk == b"VP8 ":
            w, h = struct.unpack("<HH", data[26:30])
            return ImageInfo("image/webp", w & 0x3FFF, h & 0x3FFF)
        if chunk == b"VP8L":
            b = data[21:25]
            w = 1 + (((b[1] & 0x3F) << 8) | b[0])
            h = 1 + (((b[3] & 0x0F) << 10) | (b[2] << 2) | ((b[1] & 0xC0) >> 6))
            return ImageInfo("image/webp", w, h)
        if chunk == b"VP8X":
            w = 1 + int.from_bytes(data[24:27], "little")
            h = 1 + int.from_bytes(data[27:30], "little")
            return ImageInfo("image/webp", w, h)
        raise AttachmentError("unreadable WEBP image")
    if data[:3] == b"\xff\xd8\xff":
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                i += 2
                continue
            length = struct.unpack(">H", data[i + 2:i + 4])[0]
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                h, w = struct.unpack(">HH", data[i + 5:i + 9])
                return ImageInfo("image/jpeg", w, h)
            i += 2 + length
        raise AttachmentError("unreadable JPEG image")
    raise AttachmentError("only PNG, JPG, WEBP and GIF images can be attached")


def folder(project: Project) -> Path:
    return Path(project.path) / ".aceternal" / "attachments"


def file_of(project: Project, att: Attachment) -> Path:
    """The attachment's file, guaranteed to be inside the project's attachments folder."""
    base = folder(project).resolve()
    path = (base / f"{att.id}.{att.ext}").resolve()
    if not path.is_relative_to(base):
        raise AttachmentError("attachment path escapes the project")
    return path


def rel_path(att: Attachment) -> str:
    """How agents refer to it (relative to the project folder, forward slashes)."""
    return f".aceternal/attachments/{att.id}.{att.ext}"


def save(session: Session, project: Project, data: bytes, *, name: str, created_by: str = "manager") -> Attachment:
    if not data:
        raise AttachmentError("the file is empty")
    if len(data) > MAX_BYTES:
        raise AttachmentError(f"images can be at most {MAX_BYTES // (1024 * 1024)} MB")
    info = sniff(data)
    if info.width <= 0 or info.height <= 0 or max(info.width, info.height) > 20000:
        raise AttachmentError("the image has unusable dimensions")
    att = Attachment(id=uuid.uuid4().hex[:12], project_id=project.id, name=(name or "image").strip()[:120],
                     media_type=info.media_type, ext=EXTENSIONS[info.media_type], size=len(data),
                     width=info.width, height=info.height, created_by=created_by)
    target = file_of(project, att)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    session.add(att)
    session.commit()
    session.refresh(att)
    return att


def ref(att: Attachment) -> dict[str, Any]:
    """The AttachmentRef carried by events."""
    return {"id": att.id, "name": att.name, "media_type": att.media_type, "width": att.width, "height": att.height}


def resolve(session: Session, project_id: str, ids: list[str]) -> list[Attachment]:
    """Attachments for a message: at most 5, all from this project."""
    if len(ids) > MAX_PER_MESSAGE:
        raise AttachmentError(f"at most {MAX_PER_MESSAGE} images per message")
    out = []
    for i in dict.fromkeys(ids):  # keep order, drop duplicates
        att = session.get(Attachment, i)
        if att is None or att.project_id != project_id:
            raise AttachmentError(f"unknown attachment {i}")
        out.append(att)
    return out


def from_project_file(session: Session, project: Project, rel: str, created_by: str) -> Attachment:
    """An image file an agent points at (e.g. a screenshot it made), copied in as an attachment."""
    root = Path(project.path).resolve()
    path = (root / rel).resolve()
    if not path.is_relative_to(root):
        raise AttachmentError(f"{rel} is outside the project folder")
    if not path.is_file():
        raise AttachmentError(f"no file {rel}")
    if path.stat().st_size > MAX_BYTES:
        raise AttachmentError(f"{rel} is larger than 10 MB")
    return save(session, project, path.read_bytes(), name=path.name, created_by=created_by)


# --- API -------------------------------------------------------------------------------


def _project(session: Session, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "project not found")
    return project


@router.post("/projects/{project_id}/attachments", status_code=201)
async def upload(project_id: str, request: Request, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Body = the raw image bytes; X-Filename = its original name."""
    project = _project(session, project_id)
    length = int(request.headers.get("content-length") or 0)
    if length > MAX_BYTES:
        raise HTTPException(413, "images can be at most 10 MB")
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BYTES:
            raise HTTPException(413, "images can be at most 10 MB")
    try:
        att = save(session, project, data, name=unquote(request.headers.get("x-filename", "image")))
    except AttachmentError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {**ref(att), "size": att.size, "url": f"/api/attachments/{att.id}"}


@router.get("/attachments/{attachment_id}")
def download(attachment_id: str, session: Session = Depends(get_session)) -> FileResponse:
    att = session.get(Attachment, attachment_id)
    project = session.get(Project, att.project_id) if att else None
    if att is None or project is None:
        raise HTTPException(404, "attachment not found")
    path = file_of(project, att)
    if not path.is_file():
        raise HTTPException(404, "the image file is gone")
    return FileResponse(path, media_type=att.media_type, headers={"Cache-Control": "private, max-age=86400"})


@router.get("/projects/{project_id}/attachments")
def list_attachments(project_id: str, session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    _project(session, project_id)
    rows = session.exec(select(Attachment).where(Attachment.project_id == project_id)
                        .order_by(col(Attachment.created_at).desc())).all()
    return [ref(a) for a in rows]
