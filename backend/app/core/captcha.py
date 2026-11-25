"""
Captcha de suma validado por el servidor para el registro (b07 seccion 10).

El servidor genera `a + b`, guarda la respuesta en memoria y devuelve al cliente SOLO un desafio de dibujo
(polilineas para pintar en un <canvas>). El texto y los numeros nunca salen del servidor ni se loguean.

Limitacion honesta: es un freno contra bots simples, no una defensa contra un bot dedicado (un atacante con vision por
computadora lo resuelve). Ahi mandan los limites por IP, el global y el interruptor de circuito (signup_guard).

Reglas:
- Un solo uso: se consume al validar, acierte o falle. El id NO esta atado a la IP (en redes moviles y NAT la IP
  cambia entre pedir y enviar); la IP que lo pidio solo se guarda para auditoria.
- Memoria acotada: maximo CAPTCHA_MAX_ACTIVE desafios; al generar se limpian los vencidos y, si aun esta lleno, se
  desaloja el mas viejo.
- Contadores por IP (generacion y fallos): cada uno barre con su propia ventana (60 y 600 s), de forma amortizada, y
  tiene un tope duro de MAX_TRACKED_KEYS claves con desalojo de las mas viejas.
- Hacia afuera hay UN solo motivo de fallo (el router responde CAPTCHA_INVALID): faltante, vencido, reutilizado,
  inexistente o incorrecto no se distinguen. Aqui se devuelve el motivo interno solo para logs y eventos.
"""
import hmac
import math
import random
import secrets
import time
from collections import OrderedDict
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.config import settings

WIDTH = 220
HEIGHT = 80

Point = Tuple[float, float]
Polyline = List[Point]

# Fuente de trazos propia. Rejilla de 4 de ancho x 6 de alto, y hacia abajo.
FONT: Dict[str, List[List[Point]]] = {
    "0": [[(1, 0), (3, 0), (4, 1), (4, 5), (3, 6), (1, 6), (0, 5), (0, 1), (1, 0)]],
    "1": [[(1, 1), (2, 0), (2, 6)], [(1, 6), (3, 6)]],
    "2": [[(0, 1), (1, 0), (3, 0), (4, 1), (4, 2), (0, 6), (4, 6)]],
    "3": [[(0, 0), (4, 0), (2, 2.5), (3.5, 3), (4, 4), (4, 5), (3, 6), (1, 6), (0, 5)]],
    "4": [[(3, 0), (0, 4), (4, 4)], [(3, 0), (3, 6)]],
    "5": [[(4, 0), (0, 0), (0, 3), (3, 2.5), (4, 3.5), (4, 5), (3, 6), (1, 6), (0, 5)]],
    "6": [[(4, 0.5), (2, 0), (0.5, 1.5), (0, 3.5), (0, 5), (1, 6), (3, 6), (4, 5), (4, 3.5), (3, 2.5), (1, 2.5),
           (0, 3.5)]],
    "7": [[(0, 0), (4, 0), (1.5, 6)]],
    "8": [[(1, 0), (3, 0), (4, 1), (4, 2), (3, 3), (1, 3), (0, 2), (0, 1), (1, 0)],
          [(1, 3), (0, 4), (0, 5), (1, 6), (3, 6), (4, 5), (4, 4), (3, 3)]],
    "9": [[(0, 5.5), (2, 6), (3.5, 4.5), (4, 2.5), (4, 1), (3, 0), (1, 0), (0, 1), (0, 2.5), (1, 3.5), (3, 3.5),
           (4, 2.5)]],
    "+": [[(2, 1.5), (2, 4.5)], [(0.5, 3), (3.5, 3)]],
    "=": [[(0.5, 2), (3.5, 2)], [(0.5, 4), (3.5, 4)]],
    "?": [[(0, 1), (1, 0), (3, 0), (4, 1), (4, 2), (2, 3.5), (2, 4.5)], [(2, 5.8), (2, 6)]],
}

_GLYPH_CENTER: Point = (2.0, 3.0)
_BASE_SCALE = 6.5  # px por unidad de rejilla
_SUBDIVIDE_OVER = 2.2  # los segmentos mas largos se parten en dos para que el jitter los vuelva ondulados


# Tope duro de claves (IPs) por contador. Al superarlo se desalojan las de actividad mas vieja.
MAX_TRACKED_KEYS = 20000


class _Window:
    """
    Ventana deslizante por clave (IP) con SU propia ventana y memoria acotada.

    `hits` es un OrderedDict ordenado por ultimo acierto (cada `add` mueve la clave al final), asi el barrido de
    vencidos y el desalojo por tope duro solo miran el frente: costo amortizado O(1) por `add`, sin recorrer todo.
    """

    def __init__(self, window: int) -> None:
        self.window = window
        self.hits: "OrderedDict[str, List[float]]" = OrderedDict()

    def _recent(self, key: str, now: float) -> List[float]:
        recent = [t for t in self.hits.get(key, []) if t > now - self.window]
        if recent:
            self.hits[key] = recent
        else:
            self.hits.pop(key, None)
        return recent

    def is_full(self, key: str, limit: int) -> bool:
        return len(self._recent(key, _now())) >= limit

    def add(self, key: str) -> None:
        now = _now()
        self.hits.setdefault(key, []).append(now)
        self.hits.move_to_end(key)
        self.sweep(now)
        while len(self.hits) > MAX_TRACKED_KEYS:
            self.hits.popitem(last=False)

    def retry_after(self, key: str, limit: int) -> int:
        now = _now()
        recent = self._recent(key, now)
        if len(recent) < limit:
            return 0
        return max(1, int(math.ceil(recent[len(recent) - limit] + self.window - now)))

    def sweep(self, now: float) -> None:
        """Quita desde el frente las claves cuyo ultimo acierto ya salio de la ventana."""
        cutoff = now - self.window
        while self.hits:
            oldest = next(iter(self.hits))
            hits = self.hits[oldest]
            if hits and hits[-1] > cutoff:
                break
            self.hits.pop(oldest)


_challenges: "OrderedDict[str, Tuple[str, float, str]]" = OrderedDict()  # id -> (respuesta, expira, ip)
_GENERATION_WINDOW = 60
_FAIL_WINDOW = 600
_generation = _Window(_GENERATION_WINDOW)
_failures = _Window(_FAIL_WINDOW)


def _now() -> float:
    return time.monotonic()


def reset() -> None:
    """Vacia todo el estado en memoria (tests)."""
    _challenges.clear()
    _generation.hits.clear()
    _failures.hits.clear()


# ---------------------------------------------------------------- generador de glifos

def _subdivide(points: Sequence[Point]) -> Polyline:
    out: Polyline = [points[0]]
    for prev, cur in zip(points, points[1:]):
        if math.hypot(cur[0] - prev[0], cur[1] - prev[1]) > _SUBDIVIDE_OVER:
            out.append(((prev[0] + cur[0]) / 2.0, (prev[1] + cur[1]) / 2.0))
        out.append(cur)
    return out


def _clamp(value: float, upper: float) -> float:
    return round(min(max(value, 0.0), upper), 1)


def render_text(text: str, rng: random.Random) -> List[Polyline]:
    """Polilineas (px del canvas) de `text`, un glifo por caracter con escala, rotacion y desplazamiento aleatorios."""
    glyphs = [ch for ch in text if ch in FONT]
    slot = min(36.0, (WIDTH - 20.0) / max(1, len(glyphs)))
    start_x = (WIDTH - slot * len(glyphs)) / 2.0 + slot / 2.0
    strokes: List[Polyline] = []
    for index, ch in enumerate(glyphs):
        scale = _BASE_SCALE * rng.uniform(0.85, 1.2)
        angle = math.radians(rng.uniform(-18.0, 18.0))
        cos_a, sin_a = math.cos(angle), math.sin(angle)
        cx = start_x + index * slot + rng.uniform(-4.0, 4.0)
        cy = HEIGHT / 2.0 + rng.uniform(-6.0, 6.0)
        for stroke in FONT[ch]:
            poly: Polyline = []
            for (gx, gy) in _subdivide(stroke):
                dx = (gx - _GLYPH_CENTER[0]) * scale
                dy = (gy - _GLYPH_CENTER[1]) * scale
                x = cx + dx * cos_a - dy * sin_a + rng.uniform(-0.6, 0.6)
                y = cy + dx * sin_a + dy * cos_a + rng.uniform(-0.6, 0.6)
                poly.append((_clamp(x, WIDTH), _clamp(y, HEIGHT)))
            strokes.append(poly)
    rng.shuffle(strokes)
    return strokes


def render_noise(rng: random.Random) -> List[Polyline]:
    """Lineas senuelo, segmentos cortos y arcos como polilineas."""
    noise: List[Polyline] = []
    for _ in range(rng.randint(4, 6)):
        a = (rng.uniform(0, WIDTH), rng.uniform(0, HEIGHT))
        b = (rng.uniform(0, WIDTH), rng.uniform(0, HEIGHT))
        mid = ((a[0] + b[0]) / 2 + rng.uniform(-8, 8), (a[1] + b[1]) / 2 + rng.uniform(-8, 8))
        noise.append([(_clamp(x, WIDTH), _clamp(y, HEIGHT)) for (x, y) in (a, mid, b)])
    for _ in range(rng.randint(3, 5)):
        x, y = rng.uniform(10, WIDTH - 10), rng.uniform(10, HEIGHT - 10)
        theta = rng.uniform(0, math.tau)
        length = rng.uniform(8, 16)
        noise.append([(_clamp(x, WIDTH), _clamp(y, HEIGHT)),
                      (_clamp(x + length * math.cos(theta), WIDTH), _clamp(y + length * math.sin(theta), HEIGHT))])
    for _ in range(rng.randint(2, 3)):
        cx, cy = rng.uniform(0, WIDTH), rng.uniform(0, HEIGHT)
        radius = rng.uniform(15, 40)
        start = rng.uniform(0, math.tau)
        sweep = math.radians(rng.uniform(90, 200))
        arc: Polyline = []
        for step in range(14):
            t = start + sweep * step / 13.0
            arc.append((_clamp(cx + radius * math.cos(t), WIDTH), _clamp(cy + radius * math.sin(t), HEIGHT)))
        noise.append(arc)
    rng.shuffle(noise)
    return noise


def _as_json(polys: List[Polyline]) -> List[List[List[float]]]:
    return [[[x, y] for (x, y) in poly] for poly in polys]


# ---------------------------------------------------------------- almacen y validacion

def _purge(now: float) -> None:
    """Quita los vencidos hace mas de un TTL (se conservan un rato para no confundirlos con inexistentes en logs)."""
    ttl = settings.CAPTCHA_TTL_SECONDS
    while _challenges:
        oldest_id = next(iter(_challenges))
        if _challenges[oldest_id][1] + ttl < now:
            _challenges.pop(oldest_id)
        else:
            break
    while len(_challenges) >= settings.CAPTCHA_MAX_ACTIVE:
        _challenges.popitem(last=False)


def new_challenge(ip: str, rng: Optional[random.Random] = None) -> Dict[str, Any]:
    """Crea y guarda un desafio. `rng` solo se inyecta en tests (determinismo); en produccion usa SystemRandom."""
    source: random.Random = rng if rng is not None else random.SystemRandom()
    a = source.randint(2, 19)
    b = source.randint(2, 9)
    now = _now()
    _purge(now)
    captcha_id = secrets.token_urlsafe(24)
    _challenges[captcha_id] = (str(a + b), now + settings.CAPTCHA_TTL_SECONDS, ip)
    return {
        "captcha_id": captcha_id,
        "width": WIDTH,
        "height": HEIGHT,
        "strokes": _as_json(render_text("%d+%d=?" % (a, b), source)),
        "noise": _as_json(render_noise(source)),
        "expires_in": settings.CAPTCHA_TTL_SECONDS,
    }


def verify(captcha_id: Optional[str], answer: Optional[str]) -> Optional[str]:
    """
    Valida y CONSUME el desafio. Devuelve None si acierta, o el motivo INTERNO (solo para logs y eventos, nunca al
    cliente): 'missing', 'unknown', 'expired', 'wrong'.
    """
    if not captcha_id or answer is None or answer == "":
        if captcha_id:
            _challenges.pop(captcha_id, None)
        return "missing"
    entry = _challenges.pop(captcha_id, None)
    if entry is None:
        return "unknown"
    expected, expires_at, _ip = entry
    if _now() > expires_at:
        return "expired"
    if len(answer) > 3 or not answer.isascii() or not answer.isdigit():
        return "wrong"
    if not hmac.compare_digest(answer.encode(), expected.encode()):
        return "wrong"
    return None


def generation_retry_after(ip: str) -> int:
    """Segundos exactos hasta poder pedir otro desafio (0 si puede). El router lo redondea antes de exponerlo."""
    return _generation.retry_after(ip, settings.CAPTCHA_MAX_PER_MINUTE)


def register_generation(ip: str) -> None:
    _generation.add(ip)


def fail_limited(ip: str) -> bool:
    return _failures.is_full(ip, settings.CAPTCHA_MAX_FAILS_PER_10MIN)


def fail_retry_after(ip: str) -> int:
    return _failures.retry_after(ip, settings.CAPTCHA_MAX_FAILS_PER_10MIN)


def record_fail(ip: str) -> None:
    _failures.add(ip)


def active_count() -> int:
    return len(_challenges)
