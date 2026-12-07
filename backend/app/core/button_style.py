"""
Estilo por defecto del boton flotante del chat (b38).

Se guarda en `projects.settings.button_style` (JSON existente, sin migracion) y el endpoint publico de marca lo expone para que
el widget lo lea antes de iniciar sesion. `beacon` es el estilo actual y el valor por defecto cuando no hay ninguno guardado: el
backend nunca lo escribe por su cuenta. Cada usuario puede elegir el suyo en su dispositivo (solo frontend). Los helpers no
lanzan: devuelven un resultado explicito y el llamador decide como responder.
"""
from typing import Any, Dict, Optional, Tuple

SETTINGS_KEY = "button_style"
CODE_INVALID = "BUTTON_STYLE_INVALID"
VALID_STYLES = ("beacon", "dot", "outline", "pill", "neon", "glass", "hex", "radar", "bubble")


def clean_style(value: Any) -> Optional[str]:
    """Estilo valido normalizado (recortado y en minusculas), o None si no es texto o no es uno de la lista cerrada."""
    if not isinstance(value, str):
        return None
    style = value.strip().lower()
    return style if style in VALID_STYLES else None


def check_for_write(value: Any) -> Tuple[bool, Optional[str]]:
    """
    Valida un valor de escritura. Devuelve `(True, estilo)` si es valido, o `(True, None)` si equivale a quitar la clave
    (`null`, vacio o solo espacios). Devuelve `(False, None)` si es invalido (no es texto o no es uno de la lista cerrada).
    """
    if value is None:
        return True, None
    if not isinstance(value, str):
        return False, None
    if not value.strip():
        return True, None
    style = clean_style(value)
    if style is None:
        return False, None
    return True, style


def apply_to_settings(current: Dict[str, Any], style: Optional[str]) -> Dict[str, Any]:
    """Copia de `current` con `button_style` reemplazado (o quitado si `style` es None). Conserva el resto."""
    updated = dict(current)
    if style:
        updated[SETTINGS_KEY] = style
    else:
        updated.pop(SETTINGS_KEY, None)
    return updated


def public_value(settings_obj: Any) -> Optional[str]:
    """Valor publico para el endpoint de marca: uno de los estilos normalizado, o None si falta o no es valido."""
    raw = settings_obj.get(SETTINGS_KEY) if isinstance(settings_obj, dict) else None
    return clean_style(raw)
