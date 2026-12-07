"""
Tema visual del widget (b37), en dos niveles.

Global: `projects.settings.theme` es el tema por defecto del proyecto para quien no eligio uno propio (lo guarda el admin y el
endpoint publico de marca lo expone). Personal: `users.preferences` (JSON de preferencias de cuenta) guarda `theme` de cada
usuario y manda sobre el del proyecto. Ambos usan esta misma lista cerrada (R5: lo que el servidor acepta vive en el
servidor). `crew-dragon` es el tema por defecto del producto: el frontend lo aplica cuando no hay ninguno y el backend nunca
lo escribe por su cuenta. Los helpers no lanzan: devuelven un resultado explicito y el llamador decide como responder.
"""
import json
from typing import Any, Dict, Optional, Tuple

SETTINGS_KEY = "theme"
CODE_INVALID = "THEME_INVALID"
VALID_THEMES = (
    "crew-dragon",
    "light-clean",
    "dark",
    "cyber-soft",
    "dusk",
    "matrix",
    "cyber-human",
    "stranger-things",
    "light",
    "le-art",
)
# Ids obsoletos que siguen valiendo: se guardan y se devuelven como su id actual.
LEGACY_ALIASES = {"dark-dragon": "crew-dragon"}


def clean_theme(value: Any) -> Optional[str]:
    """Id de tema valido normalizado (recortado, en minusculas y sin alias obsoleto), o None si no es texto o no esta en la lista."""
    if not isinstance(value, str):
        return None
    theme = value.strip().lower()
    theme = LEGACY_ALIASES.get(theme, theme)
    return theme if theme in VALID_THEMES else None


def check_for_write(value: Any) -> Tuple[bool, Optional[str]]:
    """
    Valida un valor de escritura. Devuelve `(True, id)` si es valido, o `(True, None)` si equivale a quitar el tema (`null`,
    vacio o solo espacios). Devuelve `(False, None)` si es invalido (no es texto o no esta en la lista).
    """
    if value is None:
        return True, None
    if not isinstance(value, str):
        return False, None
    if not value.strip():
        return True, None
    theme = clean_theme(value)
    if theme is None:
        return False, None
    return True, theme


def apply_to_settings(current: Dict[str, Any], theme: Optional[str]) -> Dict[str, Any]:
    """Copia de `current` con `theme` reemplazado (o quitado si `theme` es None). Conserva el resto."""
    updated = dict(current)
    if theme:
        updated[SETTINGS_KEY] = theme
    else:
        updated.pop(SETTINGS_KEY, None)
    return updated


def public_value(settings_obj: Any) -> Optional[str]:
    """Valor publico: un id de la lista normalizado (el obsoleto sale como el actual), o None si falta o no es valido."""
    raw = settings_obj.get(SETTINGS_KEY) if isinstance(settings_obj, dict) else None
    return clean_theme(raw)


def parse_preferences(raw: Any) -> Dict[str, Any]:
    """Preferencias de cuenta guardadas (texto JSON) como dict. Texto corrupto o que no es un objeto da `{}`."""
    if isinstance(raw, dict):
        return dict(raw)
    if not isinstance(raw, str) or not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def preferences_view(raw: Any) -> Dict[str, Optional[str]]:
    """Forma publica de las preferencias de cuenta: `{"theme": id | None}` (un tema invalido guardado sale como None)."""
    return {SETTINGS_KEY: public_value(parse_preferences(raw))}
