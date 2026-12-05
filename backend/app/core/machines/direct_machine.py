"""
Maquina de los chats directos (el Buzon): unica fuente de verdad de quien puede abrir, escribir, cerrar, reabrir,
borrar (ocultar) y leer una conversacion directa, y de que apps ve cada rol. Pura (ver engine.py): sin base de datos
ni red. Los hechos llegan ya cargados en un `DirectContext` (app/core/machines/facts.py, `load_direct_context`).

Estados de la conversacion (NEW es el "todavia no existe"):
  open     admite mensajes
  closed   solo lectura hasta que el staff la reabre

Eventos (en cada uno el orden de las guardas es el orden de los codigos de error):
  open     abrir u obtener la conversacion con alguien. Solo staff. USER_NOT_FOUND (no existe, o es de otro proyecto),
           CANNOT_CHAT_SELF, TARGET_INACTIVE, TARGET_BANNED. NEW pasa a open, una existente queda igual (idempotente)
  send     escribir un mensaje: NOT_A_MEMBER, USER_INACTIVE, USER_BANNED, DIRECT_HIDDEN, DIRECT_CLOSED (si esta
           cerrada), TARGET_INACTIVE (el otro participante esta desactivado)
  close    solo staff participante: NOT_A_MEMBER, FORBIDDEN, DIRECT_CLOSED (ya estaba cerrada). open pasa a closed
  reopen   solo staff participante: NOT_A_MEMBER, FORBIDDEN, DIRECT_NOT_CLOSED (no estaba cerrada). closed pasa a open
  delete   "borrar para mi" (ocultar): cualquier participante. NOT_A_MEMBER
  read     marcar leido: NOT_A_MEMBER, DIRECT_HIDDEN
Un evento sobre una conversacion que no existe (NEW) responde NOT_FOUND, salvo `open` que la crea.

Politica de acceso por rol (`apps_for_role`): que apps muestra el launcher a cada rol. Es el contrato que comparten
backend y frontend (se publica en `meta.apps` del archivo de contrato). `users` es SOLO del admin.
Python 3.9: solo typing (Optional), nunca `X | None`.
"""
from dataclasses import dataclass
from typing import Dict, FrozenSet, Optional, Tuple

from app.core.machines.engine import STAY, Decision, Denied, Guard, Machine, State, Transition

NEW = "new"
OPEN = "open"
CLOSED = "closed"
STATUSES: Tuple[str, ...] = (OPEN, CLOSED)
STAFF_ROLES: Tuple[str, ...] = ("admin", "agent")

# Largo maximo de la vista previa del ultimo mensaje que se guarda en la conversacion.
PREVIEW_MAX_LENGTH = 80

# Marcas de sistema que quedan en el historial al cerrar y reabrir (content de un mensaje content_type=system).
MARKER_CLOSED = "direct_closed"
MARKER_REOPENED = "direct_reopened"


@dataclass(frozen=True)
class DirectContext:
    """Todo lo que las guardas necesitan saber. Se arma antes por facts.py; las guardas no hacen IO."""
    # Quien actua
    role: str = "client"
    actor_id: str = ""
    actor_active: bool = True
    actor_banned: bool = False
    # La conversacion y la relacion del actor con ella
    exists: bool = True
    status: Optional[str] = None
    is_member: bool = True
    hidden: bool = False
    # El otro participante (si la conversacion existe)
    other_id: Optional[str] = None
    other_role: Optional[str] = None
    other_active: bool = True
    # Para abrir: la persona con la que se quiere hablar
    target_exists: bool = True
    same_project: bool = True
    is_self: bool = False
    target_active: bool = True
    target_banned: bool = False

    @property
    def state(self) -> str:
        """Estado de la maquina: NEW si la conversacion no existe."""
        return state_of(self.status if self.exists else None)


def state_of(status: Optional[str]) -> str:
    return status if status in STATUSES else NEW


# ---------------------------------------------------------------------------
# Guardas (puras: leen el contexto y devuelven None o un codigo)
# ---------------------------------------------------------------------------

def _is_staff(ctx: DirectContext, payload: object) -> Optional[str]:
    return None if ctx.role in STAFF_ROLES else "FORBIDDEN"


def _target_exists(ctx: DirectContext, payload: object) -> Optional[str]:
    return None if ctx.target_exists else "USER_NOT_FOUND"


def _same_project(ctx: DirectContext, payload: object) -> Optional[str]:
    return None if ctx.same_project else "USER_NOT_FOUND"


def _not_self(ctx: DirectContext, payload: object) -> Optional[str]:
    return "CANNOT_CHAT_SELF" if ctx.is_self else None


def _target_active(ctx: DirectContext, payload: object) -> Optional[str]:
    return None if ctx.target_active else "TARGET_INACTIVE"


def _target_not_banned(ctx: DirectContext, payload: object) -> Optional[str]:
    return "TARGET_BANNED" if ctx.target_banned else None


def _chat_exists(ctx: DirectContext, payload: object) -> Optional[str]:
    return None if ctx.exists else "NOT_FOUND"


def _is_member(ctx: DirectContext, payload: object) -> Optional[str]:
    return None if ctx.is_member else "NOT_A_MEMBER"


def _sender_active(ctx: DirectContext, payload: object) -> Optional[str]:
    return None if ctx.actor_active else "USER_INACTIVE"


def _sender_not_banned(ctx: DirectContext, payload: object) -> Optional[str]:
    return "USER_BANNED" if ctx.actor_banned else None


def _not_hidden(ctx: DirectContext, payload: object) -> Optional[str]:
    return "DIRECT_HIDDEN" if ctx.hidden else None


def _other_active(ctx: DirectContext, payload: object) -> Optional[str]:
    return None if ctx.other_active else "TARGET_INACTIVE"


def _chat_is_closed(ctx: DirectContext, payload: object) -> Optional[str]:
    """Guarda del origen `closed` en `send`, `close` y similares: la conversacion esta cerrada."""
    return "DIRECT_CLOSED"


def _chat_is_not_closed(ctx: DirectContext, payload: object) -> Optional[str]:
    """Guarda del origen `open` en `reopen`: no hay nada que reabrir."""
    return "DIRECT_NOT_CLOSED"


G_STAFF = Guard("is_staff", _is_staff)
G_TARGET_EXISTS = Guard("target_exists", _target_exists)
G_SAME_PROJECT = Guard("same_project", _same_project)
G_NOT_SELF = Guard("not_self", _not_self)
G_TARGET_ACTIVE = Guard("target_active", _target_active)
G_TARGET_NOT_BANNED = Guard("target_not_banned", _target_not_banned)
G_EXISTS = Guard("chat_exists", _chat_exists)
G_MEMBER = Guard("is_member", _is_member)
G_SENDER_ACTIVE = Guard("sender_active", _sender_active)
G_SENDER_NOT_BANNED = Guard("sender_not_banned", _sender_not_banned)
G_NOT_HIDDEN = Guard("not_hidden", _not_hidden)
G_OTHER_ACTIVE = Guard("other_active", _other_active)
G_IS_CLOSED = Guard("chat_is_closed", _chat_is_closed)
G_NOT_CLOSED = Guard("chat_is_not_closed", _chat_is_not_closed)

_EXISTING: FrozenSet[str] = frozenset(STATUSES)
_OPEN_RULES = (G_STAFF, G_TARGET_EXISTS, G_SAME_PROJECT, G_NOT_SELF, G_TARGET_ACTIVE, G_TARGET_NOT_BANNED)
_SEND_RULES = (G_MEMBER, G_SENDER_ACTIVE, G_SENDER_NOT_BANNED, G_NOT_HIDDEN)
_MODERATE_RULES = (G_MEMBER, G_STAFF)

# ---------------------------------------------------------------------------
# Politica de acceso por rol: que apps ve cada uno (ids de las apps del launcher del frontend)
# ---------------------------------------------------------------------------

APPS_BY_ROLE: Dict[str, Tuple[str, ...]] = {
    "client": ("chat", "support", "orders", "inbox", "notes", "wallet", "profile"),
    "agent": ("chat", "support", "tickets", "orders", "inbox", "notes", "wallet", "profile"),
    "admin": ("chat", "support", "tickets", "orders", "users", "inbox", "notes", "wallet", "settings"),
}
# Apps que solo ve un rol (derivado de la tabla de arriba): `users` es solo del admin.
ADMIN_ONLY_APPS: Tuple[str, ...] = ("users",)

DIRECT_MACHINE: Machine = Machine(
    name="direct",
    states=(State(NEW), State(OPEN), State(CLOSED)),
    initial=NEW,
    transitions=(
        Transition(NEW, "open", OPEN, _OPEN_RULES, "start a direct chat"),
        Transition(_EXISTING, "open", STAY, _OPEN_RULES, "get the existing direct chat (idempotent)"),
        Transition(NEW, "send", STAY, (G_EXISTS,), "there is no chat to write in"),
        Transition(OPEN, "send", STAY, _SEND_RULES + (G_OTHER_ACTIVE,), "write a message"),
        Transition(CLOSED, "send", STAY, _SEND_RULES + (G_IS_CLOSED,), "a closed chat is read only"),
        Transition(NEW, "close", STAY, (G_EXISTS,), "there is no chat to close"),
        Transition(OPEN, "close", CLOSED, _MODERATE_RULES, "staff closes the chat"),
        Transition(CLOSED, "close", STAY, _MODERATE_RULES + (G_IS_CLOSED,), "already closed"),
        Transition(NEW, "reopen", STAY, (G_EXISTS,), "there is no chat to reopen"),
        Transition(CLOSED, "reopen", OPEN, _MODERATE_RULES, "staff reopens the chat"),
        Transition(OPEN, "reopen", STAY, _MODERATE_RULES + (G_NOT_CLOSED,), "not closed"),
        Transition(NEW, "delete", STAY, (G_EXISTS,), "there is no chat to delete"),
        Transition(_EXISTING, "delete", STAY, (G_MEMBER,), "delete for me (hide)"),
        Transition(NEW, "read", STAY, (G_EXISTS,), "there is no chat to read"),
        Transition(_EXISTING, "read", STAY, (G_MEMBER, G_NOT_HIDDEN), "mark as read"),
    ),
    meta={
        "statuses": list(STATUSES),
        "staff_roles": list(STAFF_ROLES),
        "preview_max_length": PREVIEW_MAX_LENGTH,
        "markers": {"closed": MARKER_CLOSED, "reopened": MARKER_REOPENED},
        "apps": {role: list(apps) for role, apps in APPS_BY_ROLE.items()},
        "admin_only_apps": list(ADMIN_ONLY_APPS),
    },
)


# ---------------------------------------------------------------------------
# Consultas con los nombres del contrato de politica. Todas devuelven la Decision de la maquina.
# ---------------------------------------------------------------------------

def can_open(
    viewer_role: str,
    target_exists: bool,
    same_project: bool,
    is_self: bool,
    target_active: bool,
    target_banned: bool,
    existing_status: Optional[str] = None,
) -> Decision:
    """Puede `viewer_role` abrir (u obtener) una conversacion con esa persona? `existing_status` si ya hay una."""
    ctx = DirectContext(
        role=viewer_role, exists=existing_status is not None, status=existing_status,
        target_exists=target_exists, same_project=same_project, is_self=is_self,
        target_active=target_active, target_banned=target_banned,
    )
    return DIRECT_MACHINE.fire(ctx.state, "open", ctx)


def can_send(
    chat_status: Optional[str],
    sender_is_member: bool,
    sender_hidden: bool,
    sender_active: bool,
    sender_banned: bool,
    other_active: bool,
) -> Decision:
    """Puede el remitente escribir ahora? `chat_status` None = la conversacion no existe."""
    ctx = DirectContext(
        exists=chat_status is not None, status=chat_status, is_member=sender_is_member, hidden=sender_hidden,
        actor_active=sender_active, actor_banned=sender_banned, other_active=other_active,
    )
    return DIRECT_MACHINE.fire(ctx.state, "send", ctx)


def can_close(role: str, is_member: bool, chat_status: Optional[str] = OPEN) -> Decision:
    """Solo el staff participante cierra. `chat_status` None = no existe."""
    ctx = DirectContext(role=role, is_member=is_member, exists=chat_status is not None, status=chat_status)
    return DIRECT_MACHINE.fire(ctx.state, "close", ctx)


def can_reopen(role: str, is_member: bool, chat_status: Optional[str] = CLOSED) -> Decision:
    """Solo el staff participante reabre. `chat_status` None = no existe."""
    ctx = DirectContext(role=role, is_member=is_member, exists=chat_status is not None, status=chat_status)
    return DIRECT_MACHINE.fire(ctx.state, "reopen", ctx)


def can_delete(is_member: bool, chat_status: Optional[str] = OPEN) -> Decision:
    """Cualquier participante borra (oculta) la conversacion para si."""
    ctx = DirectContext(is_member=is_member, exists=chat_status is not None, status=chat_status)
    return DIRECT_MACHINE.fire(ctx.state, "delete", ctx)


def can_read(is_member: bool, hidden: bool, chat_status: Optional[str] = OPEN) -> Decision:
    """Puede leer (y marcar leido) quien participa y no la tiene oculta."""
    ctx = DirectContext(is_member=is_member, hidden=hidden, exists=chat_status is not None, status=chat_status)
    return DIRECT_MACHINE.fire(ctx.state, "read", ctx)


def apps_for_role(role: str) -> Tuple[str, ...]:
    """Apps que ve un rol, en el orden del launcher. Un rol desconocido no ve ninguna."""
    return APPS_BY_ROLE.get(role, ())


def can_see_app(role: str, app_id: str) -> bool:
    return app_id in apps_for_role(role)


def deny_code(decision: object) -> str:
    """Codigo de un Denied, o cadena vacia si la decision fue Allowed."""
    return decision.code if isinstance(decision, Denied) else ""
