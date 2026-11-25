"""
Modelos del Buzon (chats directos): cuerpos y respuestas de /api/v1/direct-chats (feature 18).

Las respuestas de error no usan estos modelos: son siempre `{ "error": { "code": "..." } }`.
"""
from typing import List, Optional

from pydantic import BaseModel, Field

# Ids de usuario y de conversacion: uuid o ids cortos de prueba. Sin ":" para que nunca puedan armar una sala.
ID_PATTERN = r"^[A-Za-z0-9_\-]{1,64}$"


class OpenDirectRequest(BaseModel):
    target_user_id: str = Field(pattern=ID_PATTERN)


class DirectOtherUser(BaseModel):
    """El otro participante visto por quien consulta."""
    id: str
    username: str
    role: str
    is_active: bool
    banned: bool


class DirectChatSummary(BaseModel):
    """
    Una conversacion vista por un participante. `unread_count` y la contraparte (`other`) son los de quien consulta.
    `last_message_preview` es NULL si el ultimo mensaje es solo una imagen: se rotula con `last_message_type`
    (`text`, `image` o `text+image`).
    """
    id: str
    room_id: str
    status: str
    opened_by: str
    created_at: str
    closed_by: Optional[str] = None
    closed_at: Optional[str] = None
    last_message_at: Optional[str] = None
    last_message_sender_id: Optional[str] = None
    last_message_preview: Optional[str] = None
    last_message_type: Optional[str] = None
    unread_count: int = 0
    other: DirectOtherUser


class DirectChatList(BaseModel):
    chats: List[DirectChatSummary]


class DirectChatResponse(BaseModel):
    chat: DirectChatSummary


class SearchUserItem(BaseModel):
    id: str
    username: str
    role: str
    banned: bool


class SearchUsersResponse(BaseModel):
    users: List[SearchUserItem]
