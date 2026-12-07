"""
Posicion por defecto del boton flotante del chat (b33).

Se guarda en `projects.settings.position` (JSON existente, sin migracion) y el endpoint publico de marca la expone para que
el widget la lea antes de iniciar sesion. Cada usuario puede elegir la suya en su dispositivo (solo frontend). Los helpers no
lanzan: devuelven un resultado explicito y el llamador decide como responder.
"""
from typing import Any, Dict, Optional, Tuple

SETTINGS_KEY = "position"
CODE_INVALID = "POSITION_INVALID"
VALID_POSITIONS = ("bottom-right", "bottom-left", "top-right", "top-left")


def clean_position(value: Any) -> Optional[str]:
    """Posicion valida normalizada (recortada y en minusculas), o None si no es texto o no es una de las 4."""
    if not isinstance(value, str):
        return None
    position = value.strip().lower()
    return position if position in VALID_POSITIONS else None


def check_for_write(value: Any) -> Tuple[bool, Optional[str]]:
    """
    Valida un valor de escritura. Devuelve `(True, posicion)` si es valido, o `(True, None)` si equivale a quitar la clave
    (`null`, vacio o solo espacios). Devuelve `(False, None)` si es invalido (no es texto o no es una de las 4 posiciones).
    """
    if value is None:
        return True, None
    if not isinstance(value, str):
        return False, None
    if not value.strip():
        return True, None
    position = clean_position(value)
    if position is None:
        return False, None
    return True, position


def apply_to_settings(current: Dict[str, Any], position: Optional[str]) -> Dict[str, Any]:
    """Copia de `current` con `position` reemplazada (o quitada si `position` es None). Conserva el resto."""
    updated = dict(current)
    if position:
        updated[SETTINGS_KEY] = position
    else:
        updated.pop(SETTINGS_KEY, None)
    return updated


def public_value(settings_obj: Any) -> Optional[str]:
    """Valor publico para el endpoint de marca: una de las 4 posiciones normalizada, o None si falta o no es valida."""
    raw = settings_obj.get(SETTINGS_KEY) if isinstance(settings_obj, dict) else None
    return clean_position(raw)
