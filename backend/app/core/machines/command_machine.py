"""
Maquina de estados del proceso de un comando de chat: unica fuente de verdad del recorrido de un comando y del
orden de sus validaciones. Pura (ver engine.py): los datos de la base llegan ya cargados en un `CommandContext`
(app/core/machines/facts.py) y quien la llama ejecuta los efectos.

Recorrido de un mensaje de texto:

  received --resolve--> resolved   es un comando de ese rol (existe, rol autorizado, argumento valido)
           --resolve--> literal    no aplica: se envia como texto normal (no es un error)
  resolved --authorize:<cmd>--> authorized   pasos de autorizacion del comando (p. ej. require_active_admin)
  authorized --validate:<cmd>--> validated   resto de los pasos de validacion, en el orden declarado
  validated --execute--> executed  el llamador ya ejecuto la accion
  (cualquier paso) --reject--> rejected      un paso fallo: el codigo es el del primer paso que falla
Terminales: literal, executed, rejected.

Cada `ChatCommand` declara `steps=(...)`: nombres que se resuelven en STEPS. Un paso es una guarda con nombre y
el codigo de error que devuelve. Pasos reutilizables: require_active_admin, require_ticket_room,
require_ticket_exists, require_single_token, resolve_target_user, require_valid_status, require_ban_args,
require_reason, require_reason_length, require_not_admin_target, require_target_banned, ticket_allows_set_status,
ticket_allows_assign, owner_room_open, delivery_capacity y, para los chats directos (feature 18),
require_direct_room, require_no_argument, direct_allows_close, direct_allows_reopen y require_direct_target. El orden
de errores de /ban, /unban, /assign, /changestatus, /close y /reopen vive solo en las listas `steps` de
app/core/chat_commands.py.
"""
from dataclasses import dataclass, replace
from typing import Any, Dict, List, Optional, Tuple

from app.core.bans import MAX_REASON_LENGTH
from app.core.chat_commands import COMMANDS, ChatCommand, parse_delay, split_slash
from app.core.machines import direct_machine as dm
from app.core.machines import ticket_machine as tm
from app.core.machines.engine import Allowed, Denied, Guard, Machine, State, Transition

RECEIVED = "received"
RESOLVED = "resolved"
LITERAL = "literal"
AUTHORIZED = "authorized"
VALIDATED = "validated"
EXECUTED = "executed"
REJECTED = "rejected"

TERMINAL_STATES = (LITERAL, EXECUTED, REJECTED)

# Etapa de cada paso: "authorize" (quien eres) o "validate" (si lo pedido tiene sentido).
AUTHORIZE = "authorize"
VALIDATE = "validate"

# Tope de entregas diferidas pendientes en el servidor (lo usa events.py).
MAX_PENDING_DELIVERIES = 20


@dataclass(frozen=True)
class CommandContext:
    """Entrada y hechos de un comando. Las guardas solo leen este objeto."""
    # Entrada
    content: str = ""
    role: str = ""
    actor_id: str = ""
    room_id: str = ""
    command: Optional[ChatCommand] = None
    argument: str = ""
    # Hechos leidos de la base (facts.py)
    actor_is_admin: bool = False
    ticket_id: Optional[str] = None
    ticket: tm.TicketContext = tm.TicketContext()
    # Argumentos ya separados (parsers puros de chat_commands)
    single_token: Optional[str] = None
    ban_args: Optional[Tuple[str, Optional[int], Optional[str]]] = None
    reason: Optional[str] = None
    # Cuenta destino: (id, username, role, email) si se resolvio, y el codigo si no
    target: Optional[tuple] = None
    target_code: str = ""
    target_facts: Optional[tm.TargetFacts] = None
    target_has_ban: bool = False
    # Hechos del chat directo de la sala (solo si la sala es direct:* y el comando los pide)
    direct: Optional[dm.DirectContext] = None
    # Entregas diferidas pendientes en el servidor
    pending_deliveries: int = 0


# ---------------------------------------------------------------------------
# Guardas del paso `received a resolved`
# ---------------------------------------------------------------------------

def _is_slash_form(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if split_slash(ctx.content) is not None else "NOT_A_COMMAND"


def _is_known_command(ctx: CommandContext, payload: object) -> Optional[str]:
    split = split_slash(ctx.content)
    return None if split is not None and split[0] in COMMANDS else "NOT_A_COMMAND"


def _role_is_allowed(ctx: CommandContext, payload: object) -> Optional[str]:
    split = split_slash(ctx.content)
    command = COMMANDS.get(split[0]) if split is not None else None
    if command is None:
        return "NOT_A_COMMAND"
    if command.admin_only and ctx.role != "admin":
        return "ROLE_NOT_ALLOWED"
    if command.staff_only and ctx.role not in dm.STAFF_ROLES:
        return "ROLE_NOT_ALLOWED"
    return None


def _has_argument(ctx: CommandContext, payload: object) -> Optional[str]:
    """Sin texto no hay nada que enviar, salvo los comandos de moderacion que responden con el error de uso."""
    split = split_slash(ctx.content)
    command = COMMANDS.get(split[0]) if split is not None else None
    if command is None:
        return "NOT_A_COMMAND"
    return None if split is not None and (split[1] or command.argument_optional) else "NO_ARGUMENT"


def _delay_is_valid(ctx: CommandContext, payload: object) -> Optional[str]:
    """Diferido con segundos o texto invalidos: no es comando, se envia literal."""
    split = split_slash(ctx.content)
    command = COMMANDS.get(split[0]) if split is not None else None
    if command is None or split is None:
        return "NOT_A_COMMAND"
    if command.delayed and split[1] and parse_delay(split[1]) is None:
        return "INVALID_DELAY"
    return None


# ---------------------------------------------------------------------------
# Pasos de validacion (cada uno: guarda con nombre + codigo que devuelve)
# ---------------------------------------------------------------------------

def _require_active_admin(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.actor_is_admin else "FORBIDDEN"


def _require_ticket_room(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.ticket_id is not None else "NOT_A_SUPPORT_CHAT"


def _require_ticket_exists(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.ticket.exists else "TICKET_NOT_FOUND"


def _require_single_token(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.single_token is not None else "INVALID_ARGS"


def _resolve_target_user(ctx: CommandContext, payload: object) -> Optional[str]:
    if ctx.target is None:
        return ctx.target_code or "USER_NOT_FOUND"
    return None


def _require_valid_status(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.argument.strip().lower() in tm.order() else "INVALID_STATUS"


def _require_ban_args(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.ban_args is not None else "INVALID_ARGS"


def _require_reason(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.reason is not None else "REASON_REQUIRED"


def _require_reason_length(ctx: CommandContext, payload: object) -> Optional[str]:
    return "REASON_TOO_LONG" if ctx.reason is not None and len(ctx.reason) > MAX_REASON_LENGTH else None


def _require_not_admin_target(ctx: CommandContext, payload: object) -> Optional[str]:
    return "CANNOT_BAN_ADMIN" if ctx.target is not None and ctx.target[2] == "admin" else None


def _require_target_banned(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.target_has_ban else "NOT_BANNED"


def _require_direct_room(ctx: CommandContext, payload: object) -> Optional[str]:
    return None if ctx.room_id.startswith("direct:") else "NOT_A_DIRECT_CHAT"


def _require_no_argument(ctx: CommandContext, payload: object) -> Optional[str]:
    """Un comando sin argumentos no acepta texto detras: "/close la puerta" no cierra nada."""
    return "INVALID_ARGS" if ctx.argument.strip() else None


def _direct_denial(ctx: CommandContext, event: str) -> Optional[str]:
    """Traduce la decision de la maquina de directos (close o reopen) al codigo que ve quien ejecuto el comando."""
    direct = ctx.direct
    if direct is None:
        return "NOT_FOUND"
    decision = dm.DIRECT_MACHINE.fire(direct.state, event, direct)
    return decision.code if isinstance(decision, Denied) else None


def _direct_allows_close(ctx: CommandContext, payload: object) -> Optional[str]:
    return _direct_denial(ctx, "close")


def _direct_allows_reopen(ctx: CommandContext, payload: object) -> Optional[str]:
    return _direct_denial(ctx, "reopen")


def _require_direct_target(ctx: CommandContext, payload: object) -> Optional[str]:
    """En un chat directo, /ban y /unban solo aceptan al OTRO participante. En otras salas no aplica."""
    if not ctx.room_id.startswith("direct:") or ctx.target is None:
        return None
    other = ctx.direct.other_id if ctx.direct is not None else None
    return None if other is not None and ctx.target[0] == other else "TARGET_NOT_PARTICIPANT"


def _ticket_denial(decision: object) -> Optional[str]:
    """Traduce el rechazo de la maquina del ticket al codigo que ve quien ejecuto el comando."""
    if isinstance(decision, Denied):
        return "TICKET_NOT_FOUND" if decision.code == "NOT_FOUND" else decision.code
    return None


def _ticket_allows_set_status(ctx: CommandContext, payload: object) -> Optional[str]:
    decision = tm.TICKET_MACHINE.fire(
        ctx.ticket.state, "set_status", ctx.ticket,
        {"status": ctx.argument.strip().lower()},
    )
    return _ticket_denial(decision)


def _ticket_allows_assign(ctx: CommandContext, payload: object) -> Optional[str]:
    decision = tm.TICKET_MACHINE.fire(
        ctx.ticket.state, "assign",
        replace(ctx.ticket, target=ctx.target_facts), None,
    )
    return _ticket_denial(decision)


def _owner_room_open(ctx: CommandContext, payload: object) -> Optional[str]:
    """Un chat de Soporte resuelto/cerrado no admite mensajes de su dueno (tambien los de comandos de mensaje)."""
    decision = tm.TICKET_MACHINE.fire(
        ctx.ticket.state, "owner_message", ctx.ticket,
    )
    return decision.code if isinstance(decision, Denied) else None


def _delivery_capacity(ctx: CommandContext, payload: object) -> Optional[str]:
    return "RATE_LIMITED" if ctx.pending_deliveries >= MAX_PENDING_DELIVERIES else None


@dataclass(frozen=True)
class Step:
    name: str
    stage: str
    guard: Guard


def _step(name: str, stage: str, check: Any) -> Step:
    return Step(name, stage, Guard(name, check))


STEPS: Dict[str, Step] = {
    s.name: s
    for s in (
        _step("require_active_admin", AUTHORIZE, _require_active_admin),
        _step("require_ticket_room", VALIDATE, _require_ticket_room),
        _step("require_ticket_exists", VALIDATE, _require_ticket_exists),
        _step("require_single_token", VALIDATE, _require_single_token),
        _step("resolve_target_user", VALIDATE, _resolve_target_user),
        _step("require_valid_status", VALIDATE, _require_valid_status),
        _step("require_ban_args", VALIDATE, _require_ban_args),
        _step("require_reason", VALIDATE, _require_reason),
        _step("require_reason_length", VALIDATE, _require_reason_length),
        _step("require_direct_room", VALIDATE, _require_direct_room),
        _step("require_no_argument", VALIDATE, _require_no_argument),
        _step("direct_allows_close", VALIDATE, _direct_allows_close),
        _step("direct_allows_reopen", VALIDATE, _direct_allows_reopen),
        _step("require_direct_target", VALIDATE, _require_direct_target),
        _step("require_not_admin_target", VALIDATE, _require_not_admin_target),
        _step("require_target_banned", VALIDATE, _require_target_banned),
        _step("ticket_allows_set_status", VALIDATE, _ticket_allows_set_status),
        _step("ticket_allows_assign", VALIDATE, _ticket_allows_assign),
        _step("owner_room_open", VALIDATE, _owner_room_open),
        _step("delivery_capacity", VALIDATE, _delivery_capacity),
    )
}

G_SLASH = Guard("is_slash_form", _is_slash_form)
G_KNOWN = Guard("is_known_command", _is_known_command)
G_ROLE = Guard("role_is_allowed", _role_is_allowed)
G_ARGUMENT = Guard("has_argument", _has_argument)
G_DELAY = Guard("delay_is_valid", _delay_is_valid)


def _stage_guards(command: ChatCommand, stage: str) -> Tuple[Guard, ...]:
    return tuple(STEPS[n].guard for n in command.steps if n in STEPS and STEPS[n].stage == stage)


def step_problems() -> List[str]:
    """Pasos declarados por un comando que no existen en el registro (lista vacia si todo esta bien)."""
    return [
        "%s: unknown step %s" % (c.name, n) for c in COMMANDS.values() for n in c.steps if n not in STEPS
    ]


def _build() -> Machine:
    transitions: List[Transition] = [
        Transition(
            RECEIVED, "resolve", RESOLVED, (G_SLASH, G_KNOWN, G_ROLE, G_ARGUMENT, G_DELAY), "it is a command for this role",
        ),
        Transition(RECEIVED, "resolve", LITERAL, (), "does not apply: send as normal text"),
    ]
    for c in COMMANDS.values():
        transitions.append(
            Transition(RESOLVED, "authorize:" + c.name, AUTHORIZED, _stage_guards(c, AUTHORIZE), "authorization steps")
        )
        transitions.append(
            Transition(AUTHORIZED, "validate:" + c.name, VALIDATED, _stage_guards(c, VALIDATE), "validation steps")
        )
    transitions.append(Transition(VALIDATED, "execute", EXECUTED, (), "the action ran"))
    transitions.append(
        Transition(
            frozenset({RECEIVED, RESOLVED, AUTHORIZED, VALIDATED}), "reject", REJECTED, (), "a step failed",
        )
    )
    return Machine(
        name="command",
        states=(
            State(RECEIVED), State(RESOLVED), State(AUTHORIZED), State(VALIDATED),
            State(LITERAL, final=True), State(EXECUTED, final=True), State(REJECTED, final=True),
        ),
        initial=RECEIVED,
        transitions=tuple(transitions),
        meta={"steps": {c.name: list(c.steps) for c in COMMANDS.values()}},
    )


COMMAND_MACHINE: Machine = _build()


@dataclass(frozen=True)
class CommandPlan:
    """Resultado de recorrer la maquina. `state` es literal, validated o rejected. `trail` es el camino."""
    state: str
    code: str = ""
    trail: Tuple[str, ...] = ()

    @property
    def ok(self) -> bool:
        return self.state == VALIDATED


def base_context(content: str, role: str) -> CommandContext:
    return CommandContext(content=content, role=role)


def resolve(content: str, role: str) -> Optional[Tuple[ChatCommand, str]]:
    """Paso `received` a `resolved` o `literal`. (comando, argumento) si es comando, None si es texto normal."""
    ctx = base_context(content, role)
    decision = COMMAND_MACHINE.fire(RECEIVED, "resolve", ctx)
    if not isinstance(decision, Allowed) or decision.target != RESOLVED:
        return None
    split = split_slash(content)
    if split is None:
        return None
    command = COMMANDS.get(split[0])
    return (command, split[1]) if command is not None else None


def evaluate(ctx: CommandContext) -> CommandPlan:
    """
    Recorre `resolved` a `authorized` a `validated` con los hechos de `ctx`. Devuelve validated (el llamador
    ejecuta la accion) o rejected con el codigo del primer paso que falla. Nunca lanza.
    """
    if ctx.command is None:
        return CommandPlan(LITERAL, "", (RECEIVED, LITERAL))
    name = ctx.command.name
    trail: List[str] = [RECEIVED, RESOLVED]
    state = RESOLVED
    for event in ("authorize:" + name, "validate:" + name):
        decision = COMMAND_MACHINE.fire(state, event, ctx)
        if isinstance(decision, Denied):
            return CommandPlan(REJECTED, decision.code, tuple(trail + [REJECTED]))
        state = decision.target
        trail.append(state)
    return CommandPlan(VALIDATED, "", tuple(trail))


def complete(plan: CommandPlan) -> str:
    """Cierra el recorrido tras ejecutar la accion: validated pasa a executed. Cualquier otro estado queda igual."""
    decision = COMMAND_MACHINE.fire(plan.state, "execute", None)
    return decision.target if isinstance(decision, Allowed) else plan.state


def rejection_extras(ctx: CommandContext, code: str) -> Dict[str, Any]:
    """
    Datos que acompanan al codigo en `command:result` (ademas de `command`, `ok` y `code`):
      /ban y /unban: user (lo escrito si no se resolvio, el nombre de usuario si ya se resolvio), max_length
      /assign: user (solo si la cuenta se resolvio)
      /changestatus: statuses (los estados validos)
    """
    name = ctx.command.name if ctx.command is not None else ""
    username = ctx.target[1] if ctx.target is not None else ""
    if name in ("ban", "unban"):
        if code == "REASON_TOO_LONG":
            return {"max_length": MAX_REASON_LENGTH}
        if code in ("USER_NOT_FOUND", "AMBIGUOUS_USER"):
            ref = ctx.ban_args[0] if (name == "ban" and ctx.ban_args is not None) else (ctx.single_token or "")
            return {"user": ref}
        if code in ("CANNOT_BAN_ADMIN", "NOT_BANNED", "TARGET_NOT_PARTICIPANT"):
            return {"user": username}
        return {}
    if name == "assign":
        after_resolution = (
            "NOT_STAFF", "USER_INACTIVE", "TARGET_BANNED", "IS_TICKET_OWNER", "TICKET_FINAL", "ALREADY_ASSIGNED",
        )
        return {"user": username} if username and code in after_resolution else {}
    if name == "changestatus" and code == "INVALID_STATUS":
        return {"statuses": list(tm.order())}
    return {}
