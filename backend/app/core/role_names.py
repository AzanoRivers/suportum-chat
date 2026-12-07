"""
Nombres personalizados de los roles (b31).

Los roles internos (`client`, `agent`, `admin`) no cambian: la logica, los tokens y la API siguen usandolos. El admin solo
define el texto que se muestra por idioma (b34: es y en), guardado en `projects.settings.role_names` como
`{rol: {idioma: texto}}` (JSON existente, sin migracion). Un rol o idioma ausente usa el nombre por defecto del frontend. La
lectura tolera el formato viejo de b31 (un texto por rol, que cuenta para todos los idiomas).

Los helpers no lanzan: devuelven un resultado explicito y el llamador decide como responder.
"""
import json
import logging
import re
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

import aiosqlite

logger = logging.getLogger("suportum")

ROLES = ("client", "agent", "admin")
# Idiomas soportados (b34). Agregar un idioma despues es agregarlo aqui.
LANGS = ("es", "en")
NAME_MAX = 24
SETTINGS_KEY = "role_names"
CODE_INVALID = "ROLE_NAME_INVALID"
CODE_DUPLICATE = "ROLE_NAME_DUPLICATE"

_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")

RoleNames = Dict[str, Dict[str, Optional[str]]]
# Cambios pedidos por el cliente: rol -> None (borra los idiomas del rol) o idioma -> texto limpio o None (borra ese idioma).
RoleChanges = Dict[str, Optional[Dict[str, Optional[str]]]]

CODE_VALIDATION = "VALIDATION_ERROR"


def empty_names() -> RoleNames:
    return {role: {lang: None for lang in LANGS} for role in ROLES}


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
    """True si, dentro de un mismo idioma, dos roles con nombre propio coinciden sin importar mayusculas ni acentos."""
    for lang in LANGS:
        seen = set()
        for role in ROLES:
            value = names.get(role, {}).get(lang)
            if not isinstance(value, str) or not value:
                continue
            key = fold(value)
            if key in seen:
                return True
            seen.add(key)
    return False


def _stored_text(value: Any) -> Optional[str]:
    return value if isinstance(value, str) and value.strip() else None


def from_settings(settings_obj: Any) -> RoleNames:
    """
    Nombres guardados en un dict de settings. Formato nuevo: `{rol: {idioma: texto}}`. Formato viejo (b31): un texto por rol
    cuenta para todos los idiomas. Todo valor que no sea texto no vacio (o dict valido) cuenta como ausente (None).
    """
    names = empty_names()
    raw = settings_obj.get(SETTINGS_KEY) if isinstance(settings_obj, dict) else None
    if isinstance(raw, dict):
        for role in ROLES:
            value = raw.get(role)
            if isinstance(value, dict):
                for lang in LANGS:
                    names[role][lang] = _stored_text(value.get(lang))
            else:
                legacy = _stored_text(value)
                if legacy is not None:
                    for lang in LANGS:
                        names[role][lang] = legacy
    return names


def parse_changes(raw: Any) -> Tuple[Optional[RoleChanges], Optional[str]]:
    """
    Valida un cuerpo `{rol?: {idioma?: texto|null} | null}` y devuelve `(cambios, None)` o `(None, codigo)`. Primero la forma
    (VALIDATION_ERROR: no es objeto, rol o idioma desconocido, un texto donde va un objeto, un valor que no es texto) y despues
    el contenido de cada nombre (ROLE_NAME_INVALID). Nunca lanza.
    """
    if not isinstance(raw, dict):
        return None, CODE_VALIDATION
    for role, value in raw.items():
        if role not in ROLES:
            return None, CODE_VALIDATION
        if value is None:
            continue
        if not isinstance(value, dict):
            return None, CODE_VALIDATION
        for lang, text in value.items():
            if lang not in LANGS or (text is not None and not isinstance(text, str)):
                return None, CODE_VALIDATION
    changes: RoleChanges = {}
    for role in ROLES:
        if role not in raw:
            continue
        value = raw[role]
        if value is None:
            changes[role] = None
            continue
        cleaned_langs: Dict[str, Optional[str]] = {}
        for lang in LANGS:
            if lang not in value:
                continue
            if value[lang] is None:
                cleaned_langs[lang] = None
                continue
            cleaned = clean_name(value[lang])
            if cleaned is None:
                return None, CODE_INVALID
            cleaned_langs[lang] = cleaned
        changes[role] = cleaned_langs
    return changes, None


def apply_changes(previous: RoleNames, changes: RoleChanges) -> RoleNames:
    """Copia de `previous` con los cambios aplicados: rol None borra sus idiomas, idioma None borra ese idioma, ausente no se toca."""
    result = {role: dict(previous.get(role, {})) for role in ROLES}
    for role, value in changes.items():
        if role not in ROLES:
            continue
        if value is None:
            result[role] = {lang: None for lang in LANGS}
            continue
        for lang, text in value.items():
            if lang in LANGS:
                result[role][lang] = text
    return {role: {lang: result[role].get(lang) for lang in LANGS} for role in ROLES}


def touched(previous: RoleNames, result: RoleNames) -> Tuple[List[str], List[str]]:
    """Roles e idiomas (en el orden fijo de ROLES y LANGS) cuyo nombre es distinto entre `previous` y `result`."""
    touched_roles = [r for r in ROLES if any(previous[r][lang] != result[r][lang] for lang in LANGS)]
    touched_langs = [lang for lang in LANGS if any(previous[r][lang] != result[r][lang] for r in ROLES)]
    return touched_roles, touched_langs


def has_any(names: RoleNames) -> bool:
    return any(names[role][lang] for role in ROLES for lang in LANGS)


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
    stored: Dict[str, Dict[str, str]] = {}
    for role in ROLES:
        per_lang = {lang: names.get(role, {}).get(lang) for lang in LANGS}
        kept = {lang: value for lang, value in per_lang.items() if isinstance(value, str) and value}
        if kept:
            stored[role] = kept
    if stored:
        updated[SETTINGS_KEY] = stored
    else:
        updated.pop(SETTINGS_KEY, None)
    return updated


def view(names: RoleNames) -> Dict[str, Dict[str, Dict[str, Optional[str]]]]:
    """Forma publica: `{role_names: {rol: {es, en}}}` con los 3 roles y los idiomas siempre, None donde se usa el defecto."""
    return {"role_names": {role: {lang: names.get(role, {}).get(lang) or None for lang in LANGS} for role in ROLES}}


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
