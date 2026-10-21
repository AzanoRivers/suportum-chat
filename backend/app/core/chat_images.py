"""
Procesamiento de imagenes de chat compartido por el upload a una sala
(api/v1/upload.py) y la creacion de un chat de Soporte con imagen (api/v1/tickets.py).

Los errores esperables (tamano, tipo, archivo corrupto, disco) se devuelven como
ImageProblem en vez de lanzarse: cada endpoint decide como responderlos.
"""
import asyncio
import logging
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Tuple, Union

import aiosqlite
from fastapi import UploadFile

from app.config import settings
from app.core.ids import new_message_id
from app.core.upload import ALLOWED_MIMES, compress_to_webp, detect_mime, safe_upload_path

logger = logging.getLogger("suportum")


@dataclass(frozen=True)
class SavedImage:
    path: Path
    filename: str
    original_name: str
    url: str
    width: int
    height: int
    size_bytes: int


@dataclass(frozen=True)
class ImageProblem:
    status: int
    code: str


async def save_chat_image(
    file: UploadFile, project_id: str, room_id: str,
) -> Union[SavedImage, ImageProblem]:
    """Lee, valida (tamano y tipo por magic bytes), comprime a WebP y guarda en disco."""
    max_bytes = settings.MAX_IMAGE_SIZE_MB * 1024 * 1024
    data = await file.read(max_bytes + 1)

    if len(data) > max_bytes:
        return ImageProblem(413, "UPLOAD_TOO_LARGE")
    if not data:
        return ImageProblem(400, "IMAGE_EMPTY")
    if detect_mime(data) not in ALLOWED_MIMES:
        return ImageProblem(415, "UPLOAD_TYPE_NOT_SUPPORTED")

    # Compresion sincrona en un thread para no bloquear el event loop
    try:
        webp_bytes, width, height = await asyncio.to_thread(
            compress_to_webp, data, settings.MAX_IMAGE_DIMENSION_PX,
        )
    except Exception:
        logger.exception("Error al comprimir imagen para room %s", room_id)
        return ImageProblem(422, "UPLOAD_CORRUPT")

    now = datetime.now(timezone.utc)
    try:
        file_path, filename = safe_upload_path(
            settings.UPLOAD_DIR, project_id, room_id, now.strftime("%Y"), now.strftime("%m"),
        )
        file_path.write_bytes(webp_bytes)
    except Exception:
        logger.exception("Error al guardar imagen en disco para room %s", room_id)
        return ImageProblem(500, "IMAGE_SAVE_ERROR")

    # URL publica relativa al servidor, derivada de la ruta real en disco (el segmento de la
    # sala se sanitiza para el filesystem y puede diferir del room_id).
    url = "/uploads/" + file_path.relative_to(Path(settings.UPLOAD_DIR).resolve()).as_posix()
    return SavedImage(
        path=file_path,
        filename=filename,
        original_name=file.filename or "upload.webp",
        url=url,
        width=width,
        height=height,
        size_bytes=len(webp_bytes),
    )


def remove_saved_image(image: SavedImage) -> None:
    """Borra el archivo si la base de datos fallo despues de guardarlo."""
    try:
        image.path.unlink(missing_ok=True)
    except Exception:
        logger.exception("No se pudo limpiar la imagen huerfana %s", image.path)


async def insert_image_message(
    db: aiosqlite.Connection,
    project_id: str,
    room_id: str,
    sender_id: str,
    content: str,
    content_type: str,
    image: SavedImage,
) -> Tuple[str, str]:
    """
    INSERT del mensaje y su adjunto, sin commit (lo hace quien llama, asi puede agrupar mas
    escrituras en la misma transaccion). Retorna (message_id, attachment_id).
    """
    message_id = new_message_id()
    attachment_id = str(uuid.uuid4())
    await db.execute(
        "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type)"
        " VALUES (?, ?, ?, ?, ?, ?)",
        (message_id, project_id, room_id, sender_id, content, content_type),
    )
    await db.execute(
        "INSERT INTO attachments"
        " (id, project_id, message_id, room_id, filename, original_name,"
        "  size_bytes, width, height, url)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            attachment_id, project_id, message_id, room_id, image.filename,
            image.original_name, image.size_bytes, image.width, image.height, image.url,
        ),
    )
    return message_id, attachment_id
