"""
Comandos de chat (/comando texto) ejecutados en el servidor.

El registro COMMANDS es el catalogo: para agregar un comando basta con declararlo ahi, con su lista ordenada de
`steps` (nombres de pasos de validacion, definidos en app/core/machines/command_machine.py; el orden declarado
es el orden de los codigos de error). El recorrido de un comando (received, resolved o literal, authorized,
validated, executed, rejected) lo decide la maquina de comandos; este modulo solo guarda el catalogo y los
parsers puros de argumentos. La autorizacion se valida siempre en el servidor con el rol del JWT de la
sesion, nunca con lo que declare el cliente. Si quien escribe no esta autorizado, o el comando no existe o no
trae texto, resolve_command devuelve None y el mensaje se envia literal como cualquier otro.

Comandos actuales (solo admin):
  /test <texto>       mensaje como si lo hubiera escrito un usuario normal
  /testadmin <texto>  mensaje como si lo hubiera escrito un admin (soporte)
  /testnotify <seg> <texto>       como /test, pero se entrega pasados <seg> segundos
  /testnotifyadmin <seg> <texto>  como /testadmin, pero se entrega pasados <seg> segundos
Los diferidos sirven para probar el aviso de mensaje nuevo con el widget minimizado.
  /changestatus <estado>  cambia el estado del chat de Soporte actual (no envia mensaje)
  /ban <usuario> [dias] <motivo>  bloquea para enviar mensajes en cualquier chat. El motivo es obligatorio
      /ban ana spam          permanente (sin dias)
      /ban ana 7 spam        7 dias
  /unban <usuario>        quita el bloqueo
  /assign <usuario>       asigna el chat de Soporte actual a un admin o agente (usuario o correo, una sola
      palabra). No envia mensaje. Solo sirve dentro de un chat de Soporte

Comandos del staff (admin y agent) que solo sirven dentro de un chat directo (sala direct:a:b), feature 18:
  /close                  cierra el chat directo (solo lectura). Deja una marca de sistema en el chat
  /reopen                 reabre un chat directo cerrado
Dentro de un directo, /ban y /unban solo aceptan al OTRO participante como <usuario>.
"""
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from app.core.bans import MAX_BAN_DAYS


@dataclass(frozen=True)
class SimulatedIdentity:
    user_id: str
    username: str
    role: str


@dataclass(frozen=True)
class ChatCommand:
    name: str
    admin_only: bool
    # Clave en SIMULATED_IDENTITIES con la que se muestra el mensaje resultante.
    simulate_as: Optional[str] = None
    # El primer argumento es la espera en segundos antes de entregar el mensaje.
    delayed: bool = False
    # Ejecuta una accion en el servidor en vez de enviar un mensaje (p. ej. /changestatus).
    action: bool = False
    # Sin argumento el comando igual se resuelve (el servidor responde con el error de uso) en
    # vez de enviarse como texto literal. Para moderacion: un "/ban" a medias no debe
    # publicarse en el chat.
    argument_optional: bool = False
    # Pasos de validacion en orden (nombres del registro de command_machine). El primero que falla rechaza el
    # comando con su codigo de error.
    steps: Tuple[str, ...] = ()
    # Donde funciona: "any" (cualquier sala), "ticket" (solo dentro de un chat de Soporte) o "direct" (solo dentro de
    # un chat directo).
    room_kind: str = "any"
    # Lo pueden usar admin y agent (admin_only sigue siendo "solo admin"). Un client que lo escribe lo envia como texto.
    staff_only: bool = False
    # Argumentos tal como se muestran en la ayuda.
    usage: str = ""


# user_id con prefijo "sim:" nunca coincide con un id real (uuid), asi el mensaje no
# se considera propio de quien ejecuto el comando.
SIMULATED_IDENTITIES: Dict[str, SimulatedIdentity] = {
    "user": SimulatedIdentity(user_id="sim:user", username="Test User", role="client"),
    "admin": SimulatedIdentity(user_id="sim:admin", username="Test Admin", role="admin"),
}

_MESSAGE_STEPS = ("owner_room_open",)
_DELAYED_STEPS = ("owner_room_open", "delivery_capacity")

COMMANDS: Dict[str, ChatCommand] = {
    c.name: c
    for c in (
        ChatCommand(name="test", admin_only=True, simulate_as="user", steps=_MESSAGE_STEPS, usage="<text>"),
        ChatCommand(name="testadmin", admin_only=True, simulate_as="admin", steps=_MESSAGE_STEPS, usage="<text>"),
        ChatCommand(
            name="testnotify", admin_only=True, simulate_as="user", delayed=True, steps=_DELAYED_STEPS,
            usage="<seconds> <text>",
        ),
        ChatCommand(
            name="testnotifyadmin", admin_only=True, simulate_as="admin", delayed=True, steps=_DELAYED_STEPS,
            usage="<seconds> <text>",
        ),
        ChatCommand(
            name="changestatus", admin_only=True, action=True, room_kind="ticket", usage="<status>",
            steps=("require_ticket_room", "require_valid_status", "ticket_allows_set_status"),
        ),
        ChatCommand(
            name="ban", admin_only=True, action=True, argument_optional=True, usage="<user> [days] <reason>",
            steps=(
                "require_active_admin", "require_ban_args", "require_reason", "require_reason_length",
                "resolve_target_user", "require_direct_target", "require_not_admin_target",
            ),
        ),
        ChatCommand(
            name="unban", admin_only=True, action=True, argument_optional=True, usage="<user>",
            steps=(
                "require_active_admin", "require_single_token", "resolve_target_user", "require_direct_target",
                "require_target_banned",
            ),
        ),
        ChatCommand(
            name="assign", admin_only=True, action=True, argument_optional=True, room_kind="ticket", usage="<user>",
            steps=(
                "require_active_admin", "require_ticket_room", "require_ticket_exists", "require_single_token",
                "resolve_target_user", "ticket_allows_assign",
            ),
        ),
        ChatCommand(
            name="close", admin_only=False, staff_only=True, action=True, argument_optional=True, room_kind="direct",
            steps=("require_direct_room", "require_no_argument", "direct_allows_close"),
        ),
        ChatCommand(
            name="reopen", admin_only=False, staff_only=True, action=True, argument_optional=True, room_kind="direct",
            steps=("require_direct_room", "require_no_argument", "direct_allows_reopen"),
        ),
    )
}


def catalog() -> List[Dict[str, Any]]:
    """Catalogo serializable de comandos (nombre, solo admin, tipo de sala, argumentos, pasos), en orden."""
    return [
        {
            "name": c.name,
            "admin_only": c.admin_only,
            "staff_only": c.staff_only,
            "room": c.room_kind,
            "usage": c.usage,
            "action": c.action,
            "delayed": c.delayed,
            "steps": list(c.steps),
        }
        for c in COMMANDS.values()
    ]


# Espera maxima de un comando diferido.
MAX_DELAY_SECONDS = 300


def parse_delay(argument: str) -> Optional[Tuple[int, str]]:
    """
    Separa "<segundos> <texto>" de un comando diferido. Retorna None si los segundos no son
    un entero de 0 a MAX_DELAY_SECONDS o si falta el texto.
    """
    parts = argument.split(None, 1)
    if len(parts) < 2 or not parts[0].isascii() or not parts[0].isdigit():
        return None
    seconds = int(parts[0])
    text = parts[1].strip()
    if seconds > MAX_DELAY_SECONDS or not text:
        return None
    return seconds, text


def parse_ban_args(argument: str) -> Optional[Tuple[str, Optional[int], Optional[str]]]:
    """
    Separa "<usuario> [dias] <motivo>" de /ban. Retorna (usuario, dias, motivo):
      - "ana spam"      -> ("ana", None, "spam")   sin dias es permanente
      - "ana 7 spam"    -> ("ana", 7, "spam")      si lo que sigue al usuario es un entero, son los dias
      - "ana" o "ana 7" -> motivo None             quien llama responde que el motivo es obligatorio
    Retorna None si falta el usuario o los dias son un entero fuera de 1 a MAX_BAN_DAYS.

    Lo que no es un entero va al motivo: "/ban ana siete" es un bloqueo permanente con motivo "siete". Para
    que un motivo empiece con un numero hay que reescribirlo ("2 cuentas falsas" -> "cuentas falsas (2)").
    """
    parts = argument.split(None, 1)
    if not parts:
        return None
    user = parts[0]
    if len(parts) == 1:
        return user, None, None

    rest = parts[1].strip()
    first, _, after = rest.partition(" ")
    if first.isascii() and first.isdigit():
        days = int(first)
        if days < 1 or days > MAX_BAN_DAYS:
            return None
        return user, days, after.strip() or None
    return user, None, rest or None


def parse_unban_args(argument: str) -> Optional[str]:
    """Usuario de "/unban <usuario>", o None si falta o sobran palabras."""
    parts = argument.split()
    return parts[0] if len(parts) == 1 else None


def parse_assign_args(argument: str) -> Optional[str]:
    """Usuario de "/assign <usuario>", o None si falta o sobran palabras (exactamente un token)."""
    parts = argument.split()
    return parts[0] if len(parts) == 1 else None


def split_slash(content: str) -> Optional[Tuple[str, str]]:
    """
    Separa "/nombre argumentos" en (nombre en minusculas, argumentos sin espacios sobrantes). Retorna None si el
    texto no tiene la forma de un comando. El nombre va pegado a la barra: "/ test hola" es texto normal. No mira
    si el comando existe ni quien lo escribe: eso lo deciden las guardas de la maquina de comandos.
    """
    text = content.strip()
    if len(text) < 2 or text[0] != "/" or text[1].isspace():
        return None
    parts = text[1:].split(None, 1)
    if not parts:
        return None
    return parts[0].lower(), (parts[1].strip() if len(parts) > 1 else "")


def resolve_command(content: str, role: str) -> Optional[Tuple[ChatCommand, str]]:
    """
    Si `content` es un comando valido y `role` puede usarlo, retorna (comando, texto).
    En cualquier otro caso retorna None (el mensaje se trata como texto normal).
    La decision es el paso `received a resolved` de la maquina de comandos (si no aplica, el destino es `literal`).
    """
    # Import diferido: command_machine importa este modulo para leer el catalogo.
    from app.core.machines.command_machine import resolve

    return resolve(content, role)


def simulated_identity(key: Optional[str]) -> Optional[SimulatedIdentity]:
    """Identidad simulada para la clave guardada en messages.simulated_as, o None."""
    if not key:
        return None
    return SIMULATED_IDENTITIES.get(key)
