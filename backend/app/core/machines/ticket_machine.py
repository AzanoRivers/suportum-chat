"""
Maquina de estados del ciclo de vida de un ticket (chat de Soporte): unica fuente de verdad de estados,
transiciones y permisos. Pura: no toca la base ni la red (ver engine.py). Los datos que las guardas necesitan
llegan en un `TicketContext` que arma app/core/machines/facts.py.

Estados (NEW es el "todavia no existe": origen de la creacion y estado de un ticket que no se encontro):
  pending     automatico al crear: soporte aun no contesta
  open        automatico cuando contesta el staff
  processing, priority, error, refund, resolved, closed: los marca el staff
  Finales: resolved, closed, refund. El dueno ya no escribe, no se asigna ni desasigna, y libera su cupo.

Eventos (en cada uno, el orden de las guardas es el orden de los codigos de error y es identico al de siempre):
  precheck_create  usuario bloqueado: USER_BANNED (la API lo evalua antes de validar el formulario)
  create           USER_BANNED, SUPPORT_LIMIT_REACHED. NEW pasa a pending
  staff_reply      respuesta del staff: pending pasa a open, el resto no cambia
  owner_message    el dueno escribe: en un estado final, TICKET_CLOSED
  manage           acceso del staff al ticket: FORBIDDEN, NOT_FOUND (no existe o un agente no lo ve)
  set_status       manage + INVALID_STATUS (no es asignable: pending no lo es). Destino: payload["status"]
  staff_assign     asignar desde PATCH: manage + FORBIDDEN (un agente solo se asigna a si mismo) + USER_NOT_FOUND,
                   luego las mismas reglas que /assign: TARGET_BANNED, IS_TICKET_OWNER, TICKET_FINAL (si es final),
                   ALREADY_ASSIGNED
  assign           asignar con /assign (admin): FORBIDDEN, NOT_FOUND, NOT_STAFF, USER_INACTIVE, TARGET_BANNED,
                   IS_TICKET_OWNER, TICKET_FINAL (si es final), ALREADY_ASSIGNED
  unassign         FORBIDDEN, NOT_FOUND (x2), NOT_ASSIGNED, FORBIDDEN (agente y es de otro), TICKET_FINAL
Un evento que depende del estado final se declara en dos transiciones (origen final y origen activo), asi las
guardas no necesitan conocer el estado: solo leen el contexto.
"""
from dataclasses import dataclass
from typing import FrozenSet, Optional, Tuple

from app.core.machines.engine import ANY, STAY, Allowed, Denied, Guard, Machine, State, Transition

NEW = "new"
PENDING = "pending"
OPEN = "open"
FINAL_STATE_NAMES = ("refund", "resolved", "closed")
# Orden de declaracion: tambien es el orden en que se ofrecen los estados asignables (/changestatus).
_STATUS_ORDER: Tuple[str, ...] = (
    PENDING, OPEN, "processing", "priority", "error", "refund", "resolved", "closed",
)
STAFF_ROLES = ("admin", "agent")


@dataclass(frozen=True)
class TargetFacts:
    """La cuenta a la que se quiere asignar el ticket (ya cargada de la base)."""
    user_id: str
    username: str
    role: str
    is_active: bool = True
    banned: bool = False


@dataclass(frozen=True)
class TicketContext:
    """Todo lo que las guardas necesitan saber. Se arma antes por facts.py; las guardas no hacen IO."""
    role: str = "client"
    actor_id: str = ""
    exists: bool = True
    client_id: Optional[str] = None
    agent_id: Optional[str] = None
    banned: bool = False
    active_chats: int = 0
    max_active: int = 3
    is_staff_reply: bool = False
    target: Optional[TargetFacts] = None
    # Estado guardado del ticket (None si no existe). Solo informativo: la maquina recibe el estado aparte.
    status: Optional[str] = None

    @property
    def state(self) -> str:
        """Estado de la maquina para este ticket: NEW si no existe."""
        return state_of(self.status if self.exists else None)


def state_of(status: Optional[str]) -> str:
    """Estado de la maquina para el `status` guardado: un ticket que no existe esta en NEW."""
    return status if status else NEW


# ---------------------------------------------------------------------------
# Guardas (puras: leen el contexto y devuelven None o un codigo)
# ---------------------------------------------------------------------------

def _not_banned(ctx: TicketContext, payload: object) -> Optional[str]:
    return "USER_BANNED" if ctx.banned else None


def _under_limit(ctx: TicketContext, payload: object) -> Optional[str]:
    return "SUPPORT_LIMIT_REACHED" if ctx.active_chats >= ctx.max_active else None


def _is_staff_reply(ctx: TicketContext, payload: object) -> Optional[str]:
    return None if ctx.is_staff_reply else "NOT_STAFF_REPLY"


def _owner_may_not_write(ctx: TicketContext, payload: object) -> Optional[str]:
    return "TICKET_CLOSED" if ctx.client_id is not None and ctx.actor_id == ctx.client_id else None


def _is_staff(ctx: TicketContext, payload: object) -> Optional[str]:
    return None if ctx.role in STAFF_ROLES else "FORBIDDEN"


def _is_admin(ctx: TicketContext, payload: object) -> Optional[str]:
    return None if ctx.role == "admin" else "FORBIDDEN"


def _exists(ctx: TicketContext, payload: object) -> Optional[str]:
    return None if ctx.exists else "NOT_FOUND"


def _visible_to_actor(ctx: TicketContext, payload: object) -> Optional[str]:
    """Un agente no ve los tickets de otro agente (salvo los suyos como dueno)."""
    hidden = (
        ctx.role == "agent"
        and ctx.agent_id not in (None, ctx.actor_id)
        and ctx.client_id != ctx.actor_id
    )
    return "NOT_FOUND" if hidden else None


def _status_is_settable(ctx: TicketContext, payload: object) -> Optional[str]:
    status = payload.get("status") if isinstance(payload, dict) else None
    return None if status in _SETTABLE else "INVALID_STATUS"


def _agent_assigns_self(ctx: TicketContext, payload: object) -> Optional[str]:
    wanted = payload.get("agent_id") if isinstance(payload, dict) else None
    return "FORBIDDEN" if ctx.role == "agent" and wanted != ctx.actor_id else None


def _target_is_valid_account(ctx: TicketContext, payload: object) -> Optional[str]:
    t = ctx.target
    return None if t is not None and t.role in STAFF_ROLES and t.is_active else "USER_NOT_FOUND"


def _has_target(ctx: TicketContext, payload: object) -> Optional[str]:
    return None if ctx.target is not None else "USER_NOT_FOUND"


def _target_is_staff(ctx: TicketContext, payload: object) -> Optional[str]:
    return None if ctx.target is not None and ctx.target.role in STAFF_ROLES else "NOT_STAFF"


def _target_is_active(ctx: TicketContext, payload: object) -> Optional[str]:
    return None if ctx.target is not None and ctx.target.is_active else "USER_INACTIVE"


def _target_not_banned(ctx: TicketContext, payload: object) -> Optional[str]:
    return "TARGET_BANNED" if ctx.target is not None and ctx.target.banned else None


def _target_not_owner(ctx: TicketContext, payload: object) -> Optional[str]:
    return "IS_TICKET_OWNER" if ctx.target is not None and ctx.target.user_id == ctx.client_id else None


def _ticket_final(ctx: TicketContext, payload: object) -> Optional[str]:
    return "TICKET_FINAL"


def _not_already_assigned(ctx: TicketContext, payload: object) -> Optional[str]:
    return "ALREADY_ASSIGNED" if ctx.target is not None and ctx.agent_id == ctx.target.user_id else None


def _is_assigned(ctx: TicketContext, payload: object) -> Optional[str]:
    return None if ctx.agent_id is not None else "NOT_ASSIGNED"


def _assignee_or_admin(ctx: TicketContext, payload: object) -> Optional[str]:
    return "FORBIDDEN" if ctx.role == "agent" and ctx.agent_id != ctx.actor_id else None


def _status_from_payload(ctx: TicketContext, payload: object) -> str:
    return str(payload["status"]) if isinstance(payload, dict) else ""


G_NOT_BANNED = Guard("not_banned", _not_banned)
G_UNDER_LIMIT = Guard("under_limit", _under_limit)
G_STAFF_REPLY = Guard("is_staff_reply", _is_staff_reply)
G_OWNER_BLOCKED = Guard("owner_cannot_write_when_final", _owner_may_not_write)
G_STAFF = Guard("is_staff", _is_staff)
G_ADMIN = Guard("is_admin", _is_admin)
G_EXISTS = Guard("exists", _exists)
G_VISIBLE = Guard("visible_to_actor", _visible_to_actor)
G_SETTABLE = Guard("status_is_settable", _status_is_settable)
G_AGENT_SELF = Guard("agent_assigns_self", _agent_assigns_self)
G_VALID_ACCOUNT = Guard("target_is_valid_account", _target_is_valid_account)
G_HAS_TARGET = Guard("has_target", _has_target)
G_T_STAFF = Guard("target_is_staff", _target_is_staff)
G_T_ACTIVE = Guard("target_is_active", _target_is_active)
G_T_NOT_BANNED = Guard("target_not_banned", _target_not_banned)
G_T_NOT_OWNER = Guard("target_not_owner", _target_not_owner)
G_FINAL = Guard("ticket_is_final", _ticket_final)
G_NOT_ALREADY = Guard("not_already_assigned", _not_already_assigned)
G_ASSIGNED = Guard("is_assigned", _is_assigned)
G_ASSIGNEE_OR_ADMIN = Guard("assignee_or_admin", _assignee_or_admin)

# ---------------------------------------------------------------------------
# Declaracion de la maquina
# ---------------------------------------------------------------------------

_STATUSES: FrozenSet[str] = frozenset(_STATUS_ORDER)
_FINAL: FrozenSet[str] = frozenset(FINAL_STATE_NAMES)
_ACTIVE: FrozenSet[str] = _STATUSES - _FINAL
# "pending" solo se asigna automaticamente al crear.
_SETTABLE: FrozenSet[str] = _STATUSES - {PENDING}
# Un ticket inexistente (NEW) cae del lado "activo" de los eventos que dependen de ser final: sus guardas de
# existencia lo rechazan antes de llegar a lo demas.
_NOT_FINAL: FrozenSet[str] = _ACTIVE | {NEW}

_MANAGE = (G_STAFF, G_EXISTS, G_VISIBLE)
# Reglas de destino que comparten /assign y PATCH (mismo orden relativo): bloqueo y dueno.
_ASSIGN_TARGET_RULES = (G_T_NOT_BANNED, G_T_NOT_OWNER)
_STAFF_ASSIGN_HEAD = _MANAGE + (G_AGENT_SELF, G_VALID_ACCOUNT) + _ASSIGN_TARGET_RULES
_ASSIGN_HEAD = (G_ADMIN, G_EXISTS, G_HAS_TARGET, G_T_STAFF, G_T_ACTIVE) + _ASSIGN_TARGET_RULES

TICKET_MACHINE: Machine = Machine(
    name="ticket",
    states=(State(NEW),) + tuple(State(s, final=s in _FINAL) for s in _STATUS_ORDER),
    initial=NEW,
    transitions=(
        Transition(NEW, "precheck_create", STAY, (G_NOT_BANNED,), "validates the ban before the form"),
        Transition(NEW, "create", PENDING, (G_NOT_BANNED, G_UNDER_LIMIT), "create a chat"),
        Transition(PENDING, "staff_reply", OPEN, (G_STAFF_REPLY,), "first staff reply opens the chat"),
        Transition(_STATUSES, "staff_reply", STAY, (G_STAFF_REPLY,), "later staff replies change nothing"),
        Transition(_FINAL, "owner_message", STAY, (G_OWNER_BLOCKED,), "the owner cannot write in a final chat"),
        Transition(_NOT_FINAL, "owner_message", STAY, (), "the owner writes"),
        Transition(ANY, "manage", STAY, _MANAGE, "staff access to the ticket"),
        Transition(ANY, "set_status", _status_from_payload, _MANAGE + (G_SETTABLE,), "staff sets a status"),
        Transition(_FINAL, "staff_assign", STAY, _STAFF_ASSIGN_HEAD + (G_FINAL,), "assign from PATCH (blocked: final)"),
        Transition(_NOT_FINAL, "staff_assign", STAY, _STAFF_ASSIGN_HEAD + (G_NOT_ALREADY,), "assign from PATCH"),
        Transition(_FINAL, "assign", STAY, _ASSIGN_HEAD + (G_FINAL,), "assign with /assign (blocked: final)"),
        Transition(_NOT_FINAL, "assign", STAY, _ASSIGN_HEAD + (G_NOT_ALREADY,), "assign with /assign"),
        Transition(
            _FINAL, "unassign", STAY, _MANAGE + (G_ASSIGNED, G_ASSIGNEE_OR_ADMIN, G_FINAL), "unassign (blocked: final)",
        ),
        Transition(_NOT_FINAL, "unassign", STAY, _MANAGE + (G_ASSIGNED, G_ASSIGNEE_OR_ADMIN), "unassign"),
    ),
    meta={
        "statuses": list(_STATUS_ORDER),
        "final": [s for s in _STATUS_ORDER if s in _FINAL],
        "active": [s for s in _STATUS_ORDER if s in _ACTIVE],
        "settable": [s for s in _STATUS_ORDER if s in _SETTABLE],
        "staff_reply": {s: ("open" if s == PENDING else s) for s in _STATUS_ORDER},
        "owner_can_write": {s: s not in _FINAL for s in _STATUS_ORDER},
    },
)

# Contextos de sonda para derivar consultas de la propia maquina.
_PROBE_STAFF = TicketContext(role="admin", actor_id="probe-admin", exists=True)
_PROBE_OWNER = TicketContext(role="client", actor_id="probe-owner", exists=True, client_id="probe-owner")


# ---------------------------------------------------------------------------
# Consultas derivadas de la maquina (reemplazan las constantes sueltas)
# ---------------------------------------------------------------------------

def statuses() -> Tuple[str, ...]:
    """Todos los estados de un ticket que existe, en orden de declaracion (sin NEW)."""
    return tuple(s for s in TICKET_MACHINE.state_names if s != NEW)


def is_final(state: str) -> bool:
    return state != NEW and TICKET_MACHINE.is_final(state)


def final_statuses() -> FrozenSet[str]:
    return frozenset(s for s in statuses() if is_final(s))


def active_statuses() -> FrozenSet[str]:
    return frozenset(statuses()) - final_statuses()


def settable_statuses() -> FrozenSet[str]:
    """Estados que el staff puede fijar: los que la maquina deja alcanzar con `set_status`."""
    return frozenset(
        s for s in statuses()
        if TICKET_MACHINE.fire(OPEN, "set_status", _PROBE_STAFF, {"status": s}).ok
    )


def order() -> Tuple[str, ...]:
    """Estados asignables por el staff en orden de presentacion (ayuda de /changestatus)."""
    settable = settable_statuses()
    return tuple(s for s in statuses() if s in settable)


def owner_can_write(state: str) -> bool:
    """True si el dueno puede escribir en un ticket en ese estado."""
    return TICKET_MACHINE.fire(state, "owner_message", _PROBE_OWNER).ok


def staff_reply_target(state: str) -> str:
    """Estado al que lleva una respuesta del staff (pending pasa a open, el resto queda igual)."""
    decision = TICKET_MACHINE.fire(state, "staff_reply", TicketContext(role="admin", is_staff_reply=True))
    return decision.target if isinstance(decision, Allowed) else state


def deny_code(decision: object) -> str:
    """Codigo de un Denied, o cadena vacia si la decision fue Allowed."""
    return decision.code if isinstance(decision, Denied) else ""
