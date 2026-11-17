"""
Usuarios con el socket conectado, por namespace (un namespace por proyecto).

Vive en su propio modulo para que events.py (conexion y desconexion) y core/notifications.py
(a quien avisar en el chat general) lo compartan sin importarse entre si.
"""
from typing import Dict, List

# namespace -> {user_id: sid}. Se actualiza en connect y disconnect (sockets/events.py).
connected: Dict[str, Dict[str, str]] = {}


def connected_user_ids(namespace: str) -> List[str]:
    """Ids de los usuarios conectados ahora mismo en el namespace."""
    return list(connected.get(namespace, {}))
