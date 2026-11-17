"""
Usuarios con el socket conectado, por namespace (un namespace por proyecto).

Vive en su propio modulo para que events.py (conexion y desconexion) y core/notifications.py
(a quien avisar en el chat general) lo compartan sin importarse entre si.
"""
import logging
from typing import Dict, List

logger = logging.getLogger("suportum")

# namespace -> {user_id: sid}. Se actualiza en connect y disconnect (sockets/events.py).
connected: Dict[str, Dict[str, str]] = {}


def connected_user_ids(namespace: str) -> List[str]:
    """Ids de los usuarios conectados ahora mismo en el namespace."""
    return list(connected.get(namespace, {}))


async def evict_from_rooms(sio, namespace: str, user_id: str) -> None:
    """
    Saca a un usuario conectado de todas las salas de chat (general, directas, de Soporte), salvo su sala personal
    `user:{id}`, por donde le sigue llegando su estado de bloqueo. Se usa al bloquear a un agente: deja de recibir
    mensajes al instante, sin esperar a que se desconecte. Nunca lanza.
    """
    sid = connected.get(namespace, {}).get(user_id)
    if not sid:
        return
    personal = "user:" + user_id
    try:
        for room in list(sio.rooms(sid, namespace=namespace)):
            if room != sid and room != personal:
                await sio.leave_room(sid, room, namespace=namespace)
    except Exception:
        logger.exception("Error evicting user %s from rooms", user_id)
