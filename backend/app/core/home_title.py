"""
Titulo de la pantalla de inicio del widget (b36), uno por idioma.

Se guarda en `projects.settings.home_title` como `{"es": "...", "en": "..."}` con solo los idiomas que tienen texto (JSON
existente, sin migracion). Sin ningun idioma, la clave no existe. Un idioma ausente usa el texto por defecto del frontend. El
endpoint publico de marca lo expone para que el widget lo lea antes de iniciar sesion. Los helpers no lanzan: devuelven un
resultado explicito y el llamador decide como responder.
"""
import re
from typing import Any, Dict, Optional, Tuple

from app.core.role_names import LANGS

SETTINGS_KEY = "home_title"
TITLE_MAX = 30
CODE_INVALID = "HOME_TITLE_INVALID"

_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")

Titles = Dict[str, str]


def clean_title(value: Any) -> Optional[str]:
    """
    Titulo valido recortado, o None si no lo es: debe ser texto de 1 a TITLE_MAX caracteres Unicode tras recortar, sin
    caracteres de control ni saltos de linea y sin `<` ni `>`.
    """
    if not isinstance(value, str):
        return None
    title = value.strip()
    if len(title) < 1 or len(title) > TITLE_MAX:
        return None
    if _CONTROL_RE.search(title) or "<" in title or ">" in title:
        return None
    return title


def check_for_write(value: Any) -> Tuple[bool, Optional[Titles]]:
    """
    Valida un valor de escritura. Devuelve `(True, {idioma: texto})` con los idiomas que quedan con texto, o `(True, None)` si
    equivale a quitar el titulo (`null`, `{}` o todos los idiomas vacios). Devuelve `(False, None)` si es invalido (no es
    objeto ni null, idioma desconocido, valor que no es texto ni null, texto invalido o de mas de TITLE_MAX caracteres).
    """
    if value is None:
        return True, None
    if not isinstance(value, dict):
        return False, None
    for lang, text in value.items():
        if lang not in LANGS:
            return False, None
        if text is not None and not isinstance(text, str):
            return False, None
    titles: Titles = {}
    for lang in LANGS:
        text = value.get(lang)
        if text is None or not text.strip():
            continue
        cleaned = clean_title(text)
        if cleaned is None:
            return False, None
        titles[lang] = cleaned
    return True, (titles or None)


def apply_to_settings(current: Dict[str, Any], titles: Optional[Titles]) -> Dict[str, Any]:
    """Copia de `current` con `home_title` reemplazado (o quitado si `titles` es None o vacio). Conserva el resto."""
    updated = dict(current)
    if titles:
        updated[SETTINGS_KEY] = dict(titles)
    else:
        updated.pop(SETTINGS_KEY, None)
    return updated


def public_value(settings_obj: Any) -> Optional[Dict[str, Optional[str]]]:
    """
    Valor publico para el endpoint de marca: `{es, en}` con cada texto recortado y cortado a TITLE_MAX (None donde no hay
    texto), o None (todo el campo) si ningun idioma tiene texto o el valor guardado no es un objeto.
    """
    raw = settings_obj.get(SETTINGS_KEY) if isinstance(settings_obj, dict) else None
    if not isinstance(raw, dict):
        return None
    result: Dict[str, Optional[str]] = {}
    for lang in LANGS:
        value = raw.get(lang)
        text: Optional[str] = None
        if isinstance(value, str):
            text = value.strip()[:TITLE_MAX].strip() or None
        result[lang] = text
    if not any(result.values()):
        return None
    return result
