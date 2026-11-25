"""
Endpoint de upload de imagenes para Suportum.

POST /api/v1/upload/{room_id}
  - Requiere JWT valido (Bearer token)
  - Valida acceso al room
  - Limite de tamano configurado en Settings.MAX_IMAGE_SIZE_MB
  - Convierte la imagen a WebP con limite de dimension Settings.MAX_IMAGE_DIMENSION_PX
  - Guarda el archivo en disco y registra en DB (messages + attachments)
  - Emite message:new via Socket.IO al room usando el namespace del proyecto
"""
import logging
from datetime import datetime, timezone
from typing import Optional

import aiosqlite
from fastapi import APIRouter, Depends, Form, HTTPException, UploadFile, File, Request

from app.core.bans import active_ban
from app.core.direct_chats import emit_direct_updated, register_direct_message
from app.core.chat_images import ImageProblem, insert_image_message, remove_saved_image, save_chat_image
from app.core.guards import get_scoped_project
from app.core.machines import direct_machine as dm
from app.core.machines.engine import Denied
from app.core.machines.facts import DIRECT_ROOM_PREFIX, load_direct_context
from app.core.notifications import emit_message_notify
from app.core.tickets import is_room_closed_for_sender, register_room_message
from app.database import get_db
from app.sockets.rooms import room_denial_code, validate_room_access
from app.sockets.server import sio

logger = logging.getLogger("suportum")

router = APIRouter()


@router.post("/{room_id}")
async def upload_image(
    room_id: str,
    request: Request,
    file: UploadFile = File(...),
    content: str = Form(""),
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    Sube una imagen al room indicado.

    Flujo:
    1. Validar acceso al room
    2. Leer archivo con limite de tamano
    3. Validar MIME por magic bytes
    4. Comprimir a WebP con asyncio.to_thread
    5. Guardar en disco
    6. INSERT en messages y attachments
    7. Obtener api_key del proyecto y emitir message:new via Socket.IO
    """
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    # 1. Validar acceso al room
    has_access = await validate_room_access(project_id, user_id, role, room_id, db)
    if not has_access:
        # DIRECT_HIDDEN si es un directo propio que el usuario oculto; FORBIDDEN_ROOM en cualquier otro caso
        raise HTTPException(
            status_code=403,
            detail={"error": {"code": await room_denial_code(project_id, user_id, room_id, db)}},
        )

    # Un chat de Soporte resuelto/cerrado no admite mas mensajes de su dueno.
    if await active_ban(db, project_id, user_id) is not None:
        raise HTTPException(
            status_code=403,
            detail={"error": {"code": "USER_BANNED"}},
        )

    if await is_room_closed_for_sender(db, project_id, room_id, user_id):
        raise HTTPException(
            status_code=403,
            detail={"error": {"code": "TICKET_CLOSED"}},
        )

    # Directo: mismas reglas que message:send (evento `send` de la maquina): chat abierto, no oculto, cuentas activas
    if room_id.startswith(DIRECT_ROOM_PREFIX):
        direct_ctx = await load_direct_context(db, project_id, room_id, user_id, role)
        direct_decision = dm.DIRECT_MACHINE.fire(direct_ctx.state, "send", direct_ctx)
        if isinstance(direct_decision, Denied):
            raise HTTPException(
                status_code=403,
                detail={"error": {"code": direct_decision.code}},
            )

    # Texto opcional que acompana a la imagen (mismo limite que message:send)
    caption = content.strip()
    if len(caption) > 4000:
        raise HTTPException(
            status_code=400,
            detail={"error": {"code": "MESSAGE_TOO_LONG"}},
        )
    content_type = "text+image" if caption else "image"

    # 2-5. Leer, validar, comprimir a WebP y guardar en disco (core/chat_images.py)
    saved = await save_chat_image(file, project_id, room_id)
    if isinstance(saved, ImageProblem):
        raise HTTPException(
            status_code=saved.status,
            detail={"error": {"code": saved.code}},
        )

    # 6. INSERT en messages y attachments
    now = datetime.now(timezone.utc)
    try:
        msg_id, attachment_id = await insert_image_message(
            db, project_id, room_id, user_id, caption, content_type, saved,
        )
        await db.commit()
    except Exception:
        logger.exception("Error al persistir mensaje/attachment para room %s", room_id)
        # Limpiar el archivo guardado si la DB falla
        remove_saved_image(saved)
        raise HTTPException(
            status_code=500,
            detail={"error": {"code": "DB_ERROR"}},
        )

    url = saved.url
    filename = saved.filename
    original_name = saved.original_name
    size_bytes = saved.size_bytes
    img_width = saved.width
    img_height = saved.height

    await register_room_message(db, project_id, room_id, user_id, role)

    # Directo: ultimo mensaje (solo imagen: sin vista previa), no leido del otro y reaparicion para ambos
    direct_chat_id = await register_direct_message(db, project_id, room_id, user_id, caption, content_type)

    # Recuperar created_at real desde la DB
    async with db.execute(
        "SELECT created_at FROM messages WHERE id = ?",
        (msg_id,),
    ) as cursor:
        row = await cursor.fetchone()
    created_at: str = row[0] if row else now.strftime("%Y-%m-%dT%H:%M:%SZ")

    # Recuperar username del sender
    sender_username = await _fetch_username(user_id, project_id, db)

    # 7. Obtener api_key del proyecto para el namespace de Socket.IO
    async with db.execute(
        "SELECT api_key FROM projects WHERE id = ?",
        (project_id,),
    ) as cursor:
        proj_row = await cursor.fetchone()

    if proj_row is not None:
        api_key: Optional[str] = proj_row[0]
    else:
        api_key = None

    # Emitir message:new via Socket.IO al room usando el namespace del proyecto
    if api_key:
        namespace = "/" + api_key
        try:
            await sio.emit(
                "message:new",
                {
                    "id": msg_id,
                    "room_id": room_id,
                    "user_id": user_id,
                    "username": sender_username,
                    "role": role,
                    "content": caption,
                    "content_type": content_type,
                    "created_at": created_at,
                    "attachment": {
                        "id": attachment_id,
                        "url": url,
                        "filename": filename,
                        "original_name": original_name,
                        "size_bytes": size_bytes,
                        "width": img_width,
                        "height": img_height,
                    },
                },
                room=room_id,
                namespace=namespace,
            )
            if direct_chat_id is not None:
                await emit_direct_updated(db, project_id, direct_chat_id, namespace=namespace)
            await emit_message_notify(sio, db, namespace, project_id, room_id, user_id)
        except Exception:
            logger.exception(
                "Error al emitir message:new para room %s namespace %s",
                room_id,
                namespace,
            )
            # No fallar la respuesta HTTP por un error de emision Socket.IO

    return {
        "message_id": msg_id,
        "attachment": {
            "url": url,
            "width": img_width,
            "height": img_height,
            "size_bytes": size_bytes,
        },
    }


async def _fetch_username(user_id: str, project_id: str, db: aiosqlite.Connection) -> str:
    """Retorna el username del usuario o string vacio si no se encuentra."""
    try:
        async with db.execute(
            "SELECT username FROM users WHERE id = ? AND project_id = ?",
            (user_id, project_id),
        ) as cursor:
            row = await cursor.fetchone()
        return row[0] if row else ""
    except Exception:
        logger.exception("Error fetching username for user %s", user_id)
        return ""
