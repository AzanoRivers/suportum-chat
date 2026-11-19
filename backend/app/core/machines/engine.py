"""
Motor de maquinas de estados: pequeno, generico, puro y sincrono.

Sin base de datos, sin red, sin efectos y sin lanzar excepciones: toda consulta devuelve un resultado explicito,
`Allowed(target)` (la transicion procede y este es el estado siguiente) o `Denied(code)` (no procede, con el
codigo de error). La maquina DECIDE; quien la llama EJECUTA los efectos (SQL, emits). Si una guarda necesita
datos de la base, se cargan antes en un objeto de contexto (ver app/core/machines/facts.py) y las guardas solo
lo leen.

Piezas:
  State(name, final)          estado, con marca de final.
  Guard(name, check)          funcion pura (ctx, payload) -> None si pasa, o el codigo de error si no.
  Transition(source, event, target, guards, label)
      source: un estado, un conjunto de estados o ANY.
      target: un estado, STAY (queda donde esta) o una funcion pura (ctx, payload) -> estado.
  Machine(name, states, initial, transitions)

Reglas de evaluacion (son el contrato de errores):
  - Las transiciones se prueban en el orden en que se declararon; la primera que coincide con (estado, evento) y
    cuyas guardas pasan todas, gana.
  - Las guardas de una transicion se evaluan en orden y el primer fallo gana.
  - Si ninguna transicion pasa, se devuelve el fallo de la primera que coincidia. Si ninguna coincide:
    Denied(NO_TRANSITION), o Denied(UNKNOWN_STATE) si el estado no existe en la maquina.
Python 3.9: solo typing (Optional, Union, Generic), nunca `X | None`.
"""
import logging
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, FrozenSet, Generic, List, Optional, Tuple, TypeVar, Union

logger = logging.getLogger("suportum")

C = TypeVar("C")

NO_TRANSITION = "NO_TRANSITION"
UNKNOWN_STATE = "UNKNOWN_STATE"
GUARD_ERROR = "GUARD_ERROR"


class _Marker:
    """Centinela con nombre estable (aparece tal cual en to_dict)."""

    def __init__(self, name: str) -> None:
        self.name = name

    def __repr__(self) -> str:
        return self.name


ANY = _Marker("ANY")    # como origen: cualquier estado
STAY = _Marker("STAY")  # como destino: el estado no cambia


@dataclass(frozen=True)
class Allowed:
    """La transicion procede. `target` es el estado siguiente (el mismo si el evento no cambia el estado)."""
    target: str

    @property
    def ok(self) -> bool:
        return True


@dataclass(frozen=True)
class Denied:
    """La transicion no procede. `code` es el codigo de error (SCREAMING_SNAKE_CASE)."""
    code: str

    @property
    def ok(self) -> bool:
        return False


Decision = Union[Allowed, Denied]


@dataclass(frozen=True)
class State:
    name: str
    final: bool = False


@dataclass(frozen=True)
class Guard(Generic[C]):
    """Funcion pura con nombre. `check(ctx, payload)` devuelve None si pasa o el codigo de error."""
    name: str
    check: Callable[[Any, Any], Optional[str]]


Source = Union[str, FrozenSet[str], _Marker]
Target = Union[str, _Marker, Callable[[Any, Any], str]]


@dataclass(frozen=True)
class Transition:
    source: Source
    event: str
    target: Target
    guards: Tuple[Guard, ...] = ()
    label: Optional[str] = None

    def matches(self, state: str) -> bool:
        if self.source is ANY:
            return True
        if isinstance(self.source, frozenset):
            return state in self.source
        return self.source == state


def _run_guard(guard: Guard, ctx: Any, payload: Any) -> Optional[str]:
    """Evalua una guarda. Una guarda con un bug no tumba al llamador: se registra y se niega."""
    try:
        return guard.check(ctx, payload)
    except Exception:
        logger.exception("Guard %s failed", guard.name)
        return GUARD_ERROR


@dataclass(frozen=True)
class Machine(Generic[C]):
    name: str
    states: Tuple[State, ...]
    initial: str
    transitions: Tuple[Transition, ...]
    # Datos derivados y serializables que el contrato con el frontend necesita (se publican en to_dict).
    meta: Dict[str, Any] = field(default_factory=dict, hash=False, compare=False)

    # -- estados -----------------------------------------------------------

    @property
    def state_names(self) -> Tuple[str, ...]:
        return tuple(s.name for s in self.states)

    @property
    def final_states(self) -> FrozenSet[str]:
        return frozenset(s.name for s in self.states if s.final)

    def has_state(self, state: str) -> bool:
        return state in self.state_names

    def is_final(self, state: str) -> bool:
        return state in self.final_states

    @property
    def events(self) -> Tuple[str, ...]:
        seen: List[str] = []
        for t in self.transitions:
            if t.event not in seen:
                seen.append(t.event)
        return tuple(seen)

    # -- decision ----------------------------------------------------------

    def _candidates(self, state: str, event: str) -> List[Transition]:
        return [t for t in self.transitions if t.event == event and t.matches(state)]

    def _first_failure(self, transition: Transition, ctx: Any, payload: Any) -> Optional[str]:
        for guard in transition.guards:
            code = _run_guard(guard, ctx, payload)
            if code is not None:
                return code
        return None

    def _resolve(self, state: str, event: str, ctx: Any, payload: Any) -> Tuple[Optional[Transition], Optional[str]]:
        """(transicion ganadora, None) o (None, codigo de error)."""
        if not self.has_state(state):
            return None, UNKNOWN_STATE
        candidates = self._candidates(state, event)
        if not candidates:
            return None, NO_TRANSITION
        first_code: Optional[str] = None
        for transition in candidates:
            code = self._first_failure(transition, ctx, payload)
            if code is None:
                return transition, None
            if first_code is None:
                first_code = code
        return None, first_code or NO_TRANSITION

    def fire(self, state: str, event: str, ctx: Any, payload: Any = None) -> Decision:
        """Decide si `event` procede desde `state` y a que estado lleva. No ejecuta efectos."""
        transition, code = self._resolve(state, event, ctx, payload)
        if transition is None:
            return Denied(code or NO_TRANSITION)
        target = transition.target
        if target is STAY:
            return Allowed(state)
        if isinstance(target, str):
            return Allowed(target)
        if callable(target):
            try:
                return Allowed(target(ctx, payload))
            except Exception:
                logger.exception("Target of %s.%s failed", self.name, event)
                return Denied(GUARD_ERROR)
        return Denied(NO_TRANSITION)

    def can(self, state: str, event: str, ctx: Any, payload: Any = None) -> Decision:
        """Igual que fire: consulta sin ejecutar nada. Se mantiene el nombre por claridad en el llamador."""
        return self.fire(state, event, ctx, payload)

    def allowed_events(self, state: str, ctx: Any, payload: Any = None) -> Tuple[str, ...]:
        """Eventos cuyas guardas pasan desde `state` con este contexto, en orden de declaracion."""
        return tuple(e for e in self.events if self.fire(state, e, ctx, payload).ok)

    # -- serializacion -----------------------------------------------------

    def to_dict(self) -> Dict[str, Any]:
        """Tabla serializable y estable (mismo orden siempre) de la maquina."""
        transitions: List[Dict[str, Any]] = []
        for t in self.transitions:
            if isinstance(t.source, frozenset):
                source: Any = sorted(t.source)
            elif isinstance(t.source, _Marker):
                source = t.source.name
            else:
                source = t.source
            if isinstance(t.target, _Marker):
                target: Any = t.target.name
            elif isinstance(t.target, str):
                target = t.target
            else:
                target = {"computed": getattr(t.target, "__name__", "computed")}
            transitions.append({
                "source": source,
                "event": t.event,
                "target": target,
                "guards": [g.name for g in t.guards],
                "label": t.label,
            })
        return {
            "name": self.name,
            "initial": self.initial,
            "states": [{"name": s.name, "final": s.final} for s in self.states],
            "events": list(self.events),
            "transitions": transitions,
            "meta": self.meta,
        }

    def describe(self) -> str:
        """Texto legible de la tabla, para depurar."""
        lines = ["machine %s (initial=%s)" % (self.name, self.initial)]
        for row in self.to_dict()["transitions"]:
            lines.append("  %s --%s--> %s  guards=%s" % (row["source"], row["event"], row["target"], row["guards"]))
        return "\n".join(lines)

    def validate(self) -> List[str]:
        """Problemas de la definicion (lista vacia si esta bien). No lanza: sirve para las pruebas."""
        problems: List[str] = []
        names = self.state_names
        if len(set(names)) != len(names):
            problems.append("duplicate states")
        if self.initial not in names:
            problems.append("initial state is not declared")
        for t in self.transitions:
            sources = t.source if isinstance(t.source, frozenset) else (
                () if isinstance(t.source, _Marker) else (t.source,))
            for s in sources:
                if s not in names:
                    problems.append("unknown source %s in event %s" % (s, t.event))
            if isinstance(t.target, str) and t.target not in names:
                problems.append("unknown target %s in event %s" % (t.target, t.event))
        return problems
