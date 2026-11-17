"""
Comandos de chat (/comando texto) ejecutados en el servidor.

El registro COMMANDS es la unica fuente de verdad: para agregar un comando basta
con declararlo ahi. La autorizacion se valida siempre aqui con el rol del JWT de la
sesion, nunca con lo que declare el cliente. Si quien escribe no esta autorizado, o
el comando no existe o no trae texto, resolve_command devuelve None y el mensaje se
envia literal como cualquier otro.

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
"""
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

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


# user_id con prefijo "sim:" nunca coincide con un id real (uuid), asi el mensaje no
# se considera propio de quien ejecuto el comando.
SIMULATED_IDENTITIES: Dict[str, SimulatedIdentity] = {
    "user": SimulatedIdentity(user_id="sim:user", username="Test User", role="client"),
    "admin": SimulatedIdentity(user_id="sim:admin", username="Test Admin", role="admin"),
}

COMMANDS: Dict[str, ChatCommand] = {
    c.name: c
    for c in (
        ChatCommand(name="test", admin_only=True, simulate_as="user"),
        ChatCommand(name="testadmin", admin_only=True, simulate_as="admin"),
        ChatCommand(name="testnotify", admin_only=True, simulate_as="user", delayed=True),
        ChatCommand(name="testnotifyadmin", admin_only=True, simulate_as="admin", delayed=True),
        ChatCommand(name="changestatus", admin_only=True, action=True),
        ChatCommand(name="ban", admin_only=True, action=True, argument_optional=True),
        ChatCommand(name="unban", admin_only=True, action=True, argument_optional=True),
    )
}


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


def resolve_command(content: str, role: str) -> Optional[Tuple[ChatCommand, str]]:
    """
    Si `content` es un comando valido y `role` puede usarlo, retorna (comando, texto).
    En cualquier otro caso retorna None (el mensaje se trata como texto normal).
    """
    text = content.strip()
    # El nombre va pegado a la barra: "/ test hola" es texto normal.
    if len(text) < 2 or text[0] != "/" or text[1].isspace():
        return None

    parts = text[1:].split(None, 1)
    if not parts:
        return None

    command = COMMANDS.get(parts[0].lower())
    if command is None:
        return None
    if command.admin_only and role != "admin":
        return None

    argument = parts[1].strip() if len(parts) > 1 else ""
    if not argument:
        # Sin texto no hay nada que enviar: se trata como texto normal, salvo los comandos de
        # moderacion, que se resuelven para responder con el error de uso.
        return (command, "") if command.argument_optional else None
    # Diferido con segundos o texto invalidos: no es comando, se envia literal.
    if command.delayed and parse_delay(argument) is None:
        return None
    return command, argument


def simulated_identity(key: Optional[str]) -> Optional[SimulatedIdentity]:
    """Identidad simulada para la clave guardada en messages.simulated_as, o None."""
    if not key:
        return None
    return SIMULATED_IDENTITIES.get(key)
