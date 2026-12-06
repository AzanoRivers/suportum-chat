"""
Nombres personalizados de los roles (b31).

Los roles internos (`client`, `agent`, `admin`) no cambian: la logica, los tokens y la API siguen usandolos. El admin solo
define el texto que se muestra, guardado en `projects.settings.role_names` (JSON existente, sin migracion). Un rol ausente
usa el nombre por defecto del frontend.

Los helpers no lanzan: devuelven un resultado explicito y el llamador decide como responder.
"""
import json
import logging
import re
import unicodedata
from typing import Any, Dict, Optional

import aiosqlite

logger = logging.getLogger("suportum")

ROLES = ("client", "agent", "admin")
NAME_MAX = 24
SETTINGS_KEY = "role_names"
CODE_INVALID = "ROLE_NAME_INVALID"
CODE_DUPLICATE = "ROLE_NAME_DUPLICATE"

_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")

RoleNames = Dict[str, Optional[str]]


def empty_names() -> RoleNames:
    return {role: None for role in ROLES}


def clean_name(value: Any) -> Optional[str]:
    """
    Nombre valido recortado, o None si no lo es: debe ser texto de 1 a NAME_MAX caracteres tras recortar, sin caracteres de
    control ni saltos de linea y sin `<` ni `>`.
    """
    if not isinstance(value, str):
        return None
    name = value.strip()
    if len(name) < 1 or len(name) > NAME_MAX:
        return None
    if _CONTROL_RE.search(name) or "<" in name or ">" in name:
        return None
    return name


def fold(name: str) -> str:
    """Forma comparable de un nombre: sin acentos ni mayusculas (y sin espacios en los extremos)."""
    decomposed = unicodedata.normalize("NFKD", name.strip())
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).casefold()


def has_duplicates(names: RoleNames) -> bool:
    """True si dos roles con nombre propio coinciden sin importar mayusculas ni acentos."""
    seen = set()
    for role in ROLES:
        value = names.get(role)
        if not isinstance(value, str) or not value:
            continue
        key = fold(value)
        if key in seen:
            return True
        seen.add(key)
    return False


def from_settings(settings_obj: Any) -> RoleNames:
    """Nombres guardados en un dict de settings. Un valor que no sea texto no vacio cuenta como ausente (None)."""
    names = empty_names()
    raw = settings_obj.get(SETTINGS_KEY) if isinstance(settings_obj, dict) else None
    if isinstance(raw, dict):
        for role in ROLES:
            value = raw.get(role)
            if isinstance(value, str) and value.strip():
                names[role] = value
    return names


def parse_settings(raw: Optional[str]) -> Dict[str, Any]:
    """Dict de settings desde el JSON guardado ({} si esta vacio, roto o no es un objeto)."""
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def apply_to_settings(current: Dict[str, Any], names: RoleNames) -> Dict[str, Any]:
    """Copia de `current` con `role_names` reemplazado (o quitado si no queda ningun nombre). Conserva el resto."""
    updated = dict(current)
    stored = {role: value for role, value in names.items() if role in ROLES and isinstance(value, str) and value}
    if stored:
        updated[SETTINGS_KEY] = stored
    else:
        updated.pop(SETTINGS_KEY, None)
    return updated


def view(names: RoleNames) -> Dict[str, Dict[str, Optional[str]]]:
    """Forma publica de la respuesta: `{role_names: {client, agent, admin}}` con None donde se usa el defecto."""
    return {"role_names": {role: names.get(role) or None for role in ROLES}}


async def get_names(db: aiosqlite.Connection, project_id: str) -> Optional[RoleNames]:
    """Nombres del proyecto (siempre filtrado por project_id), o None si el proyecto no existe o esta inactivo."""
    async with db.execute("SELECT settings FROM projects WHERE id = ? AND is_active = 1", (project_id,)) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return None
    return from_settings(parse_settings(row["settings"]))


async def broadcast_updated(sio: Any, namespace: str) -> bool:
    """Avisa a todos los sockets del namespace del proyecto con `roles:updated` (sin payload). Nunca lanza."""
    try:
        await sio.emit("roles:updated", namespace=namespace)
        return True
    except Exception:
        logger.exception("Error broadcasting roles update")
        return False
