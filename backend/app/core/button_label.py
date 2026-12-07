"""
Etiqueta del boton flotante del chat (b32).

Se guarda en `projects.settings.button_label` (JSON existente, sin migracion) y el endpoint publico de marca la expone para
que el widget la lea antes de iniciar sesion. Los helpers no lanzan: devuelven un resultado explicito y el llamador decide
como responder.
"""
import re
from typing import Any, Dict, Optional, Tuple

SETTINGS_KEY = "button_label"
LABEL_MAX = 60
CODE_INVALID = "BUTTON_LABEL_INVALID"

_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")


def clean_label(value: Any) -> Optional[str]:
    """
    Etiqueta valida recortada, o None si no lo es: debe ser texto de 1 a LABEL_MAX caracteres tras recortar, sin caracteres
    de control ni saltos de linea y sin `<` ni `>`.
    """
    if not isinstance(value, str):
        return None
    label = value.strip()
    if len(label) < 1 or len(label) > LABEL_MAX:
        return None
    if _CONTROL_RE.search(label) or "<" in label or ">" in label:
        return None
    return label


def check_for_write(value: Any) -> Tuple[bool, Optional[str]]:
    """
    Valida un valor de escritura. Devuelve `(True, etiqueta)` si es valido, o `(True, None)` si equivale a quitar la etiqueta
    (`null`, vacio o solo espacios). Devuelve `(False, None)` si es invalido (no es texto, largo excedido, control, `<` o `>`).
    """
    if value is None:
        return True, None
    if not isinstance(value, str):
        return False, None
    if not value.strip():
        return True, None
    label = clean_label(value)
    if label is None:
        return False, None
    return True, label


def apply_to_settings(current: Dict[str, Any], label: Optional[str]) -> Dict[str, Any]:
    """Copia de `current` con `button_label` reemplazado (o quitado si `label` es None). Conserva el resto."""
    updated = dict(current)
    if label:
        updated[SETTINGS_KEY] = label
    else:
        updated.pop(SETTINGS_KEY, None)
    return updated


def public_value(settings_obj: Any) -> Optional[str]:
    """
    Valor publico para el endpoint de marca: texto recortado y cortado a LABEL_MAX, o None si falta, esta vacio, solo tiene
    espacios o no es texto.
    """
    raw = settings_obj.get(SETTINGS_KEY) if isinstance(settings_obj, dict) else None
    if not isinstance(raw, str):
        return None
    label = raw.strip()
    if not label:
        return None
    return label[:LABEL_MAX].strip() or None
