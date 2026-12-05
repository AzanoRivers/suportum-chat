"""
Datos de prueba de ordenes (f20). Lo ejecuta el usuario a mano; nada lo corre solo.

Uso (PowerShell, desde backend/ con el venv activo):

    python scripts\\seed_orders.py --project <slug o api_key>            # siembra (aborta si ya hay datos sembrados)
    python scripts\\seed_orders.py --project <slug o api_key> --reset    # borra lo sembrado y vuelve a sembrar
    python scripts\\seed_orders.py --project <slug o api_key> --clean    # solo borra lo sembrado
    python scripts\\seed_orders.py --list-projects                       # lista slugs disponibles

Toca la base de `app/config.py` (`DATABASE_URL`, que respeta la variable de entorno) y la imprime antes de actuar.
Si esa base NO es la de desarrollo por defecto (`backend/data/suportum.db`) imprime un aviso y exige `--yes` para sembrar o
limpiar.

Marca de lo sembrado, doble: `"_seed": "orders-v1"` en `details` Y la columna `idempotency_key` = `seed:orders-v1:NNN`
(un cliente puede enviar el mismo `details` por POST /orders, pero no controla esa columna). `--clean` solo borra ordenes con
ambas marcas, y usuarios `seed_*` con correo `@seed.invalid` y rol client o agent (jamas un admin). Una orden de chat ajena
que solo copie `_seed` en su `details` ni se borra ni bloquea la siembra. Una sola transaccion: se siembra todo o nada.

Migracion: `--clean-legacy` (con `--project`, y `--yes` si la base no es la de desarrollo) borra las ordenes de la version anterior
(`source='chat'`, sin `idempotency_key`, `_seed` y `details.reference` tipo ORD-1xxx, o details solo con la marca), solo del
proyecto indicado y en una transaccion, mostrando antes cuantas borra. Se puede combinar con `--reset` o `--clean`. Sembrar con
ordenes de la version anterior presentes se rechaza hasta limpiarlas. No borra usuarios: eso lo hace `--clean` o `--reset`.

Contrato de b21: la referencia `ORD-XXXXXXXX` la deriva el backend del id (no se siembra `details.reference`),
`details.items` es una lista de objetos {sku, name, quantity, unit_amount} y 12 de las 60 ordenes son de ingreso por API
(`source='api'`, invitados con `client_id` NULL, `payment_id`, `external_order_id`, `customer_email`, `details.payment`).

Contrato de b25: `estimated_at` (vencidas, cercanas y futuras en ordenes no finales), `extra_details` (lista label/value) y
`payment_state` (mezcla de paid, partial, underpaid, overpaid, held, voided y sin estado) en las ordenes sembradas.
"""
import argparse
import json
import random
import re
import secrets
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from uuid import uuid4

# Permite ejecutar el script directamente (python scripts\seed_orders.py) importando `app`
_BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from app.config import settings  # noqa: E402
from app.core.auth import hash_password  # noqa: E402

SEED_MARK = "orders-v1"
SEED_KEY_PREFIX = "seed:" + SEED_MARK + ":"  # columna idempotency_key: no la controla un cliente del chat
API_ORDERS = 12
DEFAULT_DB_PATH = _BACKEND_ROOT / "data" / "suportum.db"
SEED_USER_PREFIX = "seed_"
SEED_EMAIL_DOMAIN = "@seed.invalid"
SEED_ROLES = ("client", "agent")
RNG_SEED = 20260201
MIN_CLIENTS = 4
MIN_AGENTS = 3

STATUS_PLAN: List[Tuple[str, int]] = [
    ("pending", 12),
    ("active", 10),
    ("taken", 14),
    ("completed", 10),
    ("settled", 6),
    ("cancelled", 8),
]
TYPES: List[str] = ["purchase", "repair", "delivery", "subscription", "consulting", "custom"]

_TITLES: Dict[str, List[str]] = {
    "purchase": [
        "Compra de teclado mecánico",
        "Pedido de 20 cajas de papel térmico",
        "Compra de licencia anual de diseño",
        "Reposición de cartuchos de tinta",
        "Compra de monitor de 27 pulgadas",
        "Pedido urgente de cables HDMI y adaptadores USB-C para la sala de reuniones",
        "Compra mayorista de auriculares con cancelación de ruido para el equipo de soporte",
    ],
    "repair": [
        "Reparación de pantalla rota",
        "Cambio de batería de portátil",
        "El equipo no enciende después de actualizar",
        "Revisión de impresora que atasca el papel",
        "Limpieza y mantenimiento de servidor local",
        "Reparación de bisagra y reemplazo de carcasa en portátil de oficina, con garantía",
        "Diagnóstico de fallo intermitente en la red wifi del segundo piso del edificio",
    ],
    "delivery": [
        "Entrega en sucursal centro",
        "Envío de muestras a cliente",
        "Reenvío de paquete extraviado",
        "Entrega programada para el viernes",
        "Retiro de equipo usado en domicilio",
        "Entrega con instalación incluida en oficina, requiere firma de recepción del responsable",
        "Envío internacional de repuestos con seguimiento y seguro de transporte completo",
    ],
    "subscription": [
        "Alta de plan mensual",
        "Cambio a plan anual",
        "Renovación automática fallida",
        "Cancelación de suscripción al cierre del ciclo",
        "Ampliar cupo de usuarios del plan",
        "Migración de plan básico a plan profesional con facturación unificada y prorrateo",
        "Solicitud de factura corregida para la suscripción del último trimestre fiscal completo",
    ],
    "consulting": [
        "Asesoría de configuración inicial",
        "Revisión de permisos de usuarios",
        "Consultoría de flujos de atención",
        "Sesión de capacitación para el equipo",
        "Auditoría de buenas prácticas",
        "Acompañamiento de implementación por etapas con reuniones semanales y entrega de informe",
        "Diseño de un plan de migración de datos desde la plataforma anterior sin cortar el servicio",
    ],
    "custom": [
        "Solicitud especial",
        "Personalización de reporte mensual",
        "Integración con sistema contable",
        "Pedido fuera de catálogo",
        "Ajuste a medida del formulario de alta",
        "Desarrollo de un tablero a medida con indicadores por sucursal y exportación a hoja de cálculo",
        "Trabajo personalizado de etiquetado y empaquetado para campaña de fin de año completa",
    ],
}

_NOTES: List[str] = [
    "El cliente pide confirmación por correo antes de avanzar.",
    "Llamar antes de las 18:00. Pregunta por Marta en recepción.",
    "Revisar el presupuesto original, el importe cambió después de la última reunión. Confirmar con administración.",
    "Cliente recurrente, tiene prioridad en la agenda de la semana.",
    "Sin observaciones.",
    "Falta una pieza que llega con el próximo envío. Avisar al cliente apenas esté disponible. Si demora más de una semana, ofrecer una alternativa equivalente.",
    "Pidió factura a nombre de la empresa. Los datos fiscales ya están cargados en el perfil.",
    "Entrega solo en horario de mañana. El portero recibe el paquete.",
    "Se acordó una segunda visita para validar el resultado. Dejar la fecha anotada en el calendario del equipo y recordarla el día anterior.",
    "Todo listo, solo falta el pago.",
    "Revisar compatibilidad con el modelo anterior antes de comprar repuestos.",
    "El cliente quedó conforme con la propuesta. Pendiente de firma.",
    "Urgente por evento del sábado.",
    "Se pidió una copia de seguridad antes de tocar el equipo. Guardar el comprobante en la carpeta del cliente y confirmar que la copia abre sin errores.",
]

_CHANNELS = ["web", "email", "teléfono", "tienda", "chat"]
_WAREHOUSES = ["Central", "Norte", "Sur", "Depósito 2"]
_DEVICES = ["ThinkBook 14", "Latitude 5420", "MacBook Air M2", "Ender 3 V2", "LaserJet M404", "Galaxy Tab S8"]
_PLANS = ["basic", "pro", "team", "enterprise"]
_TAGS = ["garantía", "vip", "revisar", "frágil", "factura", "seguimiento", "mayorista"]

_ITEM_NAMES = [
    ("KB-MECH-01", "Teclado mecánico"), ("CBL-HDMI-2M", "Cable HDMI 2 m"), ("ADP-USBC", "Adaptador USB-C"),
    ("INK-BK-XL", "Cartucho de tinta negro"), ("PAPER-TH-20", "Caja de papel térmico"), ("LIC-DSGN-1Y", "Licencia anual de diseño"),
    ("SVC-SETUP", "Servicio de configuración inicial"), ("HP-NC-01", "Auriculares con cancelación de ruido"),
    ("MON-27", "Monitor de 27 pulgadas"), ("PLAN-PRO-M", "Plan profesional mensual"),
]
_PROVIDERS = ["stripe", "paypal", "mercadopago"]
_FIRST_NAMES = ["Ana", "Luis", "Marta", "Diego", "Carla", "Pablo", "Lucía", "Andrés", "Sofía", "Mateo", "Elena", "Bruno"]
_LAST_NAMES = ["Pérez", "Gómez", "Ruiz", "Soto", "Vega", "Rivas", "Mora", "Ibarra", "Lara", "Núñez", "Prieto", "Salas"]

_EXTRAS_BY_TYPE: Dict[str, List[str]] = {
    "purchase": ["channel", "warehouse", "items", "express", "tags"],
    "repair": ["device_model", "contact_phone", "tags", "channel"],
    "delivery": ["warehouse", "express", "items", "contact_phone"],
    "subscription": ["plan", "channel", "items"],
    "consulting": ["channel", "tags", "contact_phone"],
    "custom": ["channel", "plan", "items", "tags", "device_model", "express"],
}


def _fmt(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def _log(message: str) -> None:
    print(message)


# ---------------------------------------------------------------------------
# Generacion de ordenes (pura: no toca la base)
# ---------------------------------------------------------------------------

def _random_amount(rng: random.Random) -> float:
    band = rng.random()
    if band < 0.45:
        value = rng.uniform(9.90, 120.0)
    elif band < 0.85:
        value = rng.uniform(120.0, 900.0)
    else:
        value = rng.uniform(900.0, 4890.0)
    return round(min(max(value, 9.90), 4890.00), 2)


def _make_items(rng: random.Random, total: Optional[float]) -> List[Dict[str, Any]]:
    """Lista de items {sku, name, quantity, unit_amount}. Con `total`, la suma de quantity por unit_amount lo iguala."""
    picked = rng.sample(_ITEM_NAMES, rng.randint(1, 3))
    items: List[Dict[str, Any]] = []
    remaining = total
    for position, (sku, name) in enumerate(picked):
        last = position == len(picked) - 1
        if total is None:
            quantity = rng.randint(1, 4)
            unit = round(rng.uniform(5.0, 400.0), 2)
        elif last:
            quantity, unit = 1, round(max(remaining or 0.01, 0.01), 2)
        else:
            quantity = rng.randint(1, 3)
            unit = round(max((total * rng.uniform(0.1, 0.3)) / quantity, 0.01), 2)
            remaining = round((remaining or 0.0) - unit * quantity, 2)
        items.append({"sku": sku, "name": name, "quantity": quantity, "unit_amount": unit})
    return items


def _build_details(rng: random.Random, order_type: str, minimal: bool, due_at: Optional[str]) -> Dict[str, Any]:
    # Sin `reference`: la referencia ORD-XXXXXXXX la deriva el backend del id de la orden
    details: Dict[str, Any] = {"_seed": SEED_MARK}
    if minimal:
        return details
    if rng.random() < 0.9:
        details["priority"] = rng.choices(["low", "normal", "high", "urgent"], weights=[15, 50, 22, 13])[0]
    if rng.random() < 0.88:
        details["amount"] = _random_amount(rng)
        details["currency"] = rng.choice(["USD", "EUR"])
    if rng.random() < 0.75:
        details["notes"] = rng.choice(_NOTES)
        if rng.random() < 0.2:
            details["notes"] += " " + rng.choice(_NOTES)
    if due_at is not None:
        details["due_at"] = due_at
    extras = list(_EXTRAS_BY_TYPE[order_type])
    rng.shuffle(extras)
    for key in extras[: rng.randint(0, 3)]:
        if key == "channel":
            details[key] = rng.choice(_CHANNELS)
        elif key == "warehouse":
            details[key] = rng.choice(_WAREHOUSES)
        elif key == "device_model":
            details[key] = rng.choice(_DEVICES)
        elif key == "plan":
            details[key] = rng.choice(_PLANS)
        elif key == "express":
            details[key] = rng.random() < 0.4
        elif key == "items":
            details[key] = _make_items(rng, None)
        elif key == "tags":
            details[key] = rng.sample(_TAGS, rng.randint(1, 3))
        elif key == "contact_phone":
            details[key] = "+34 6" + str(rng.randint(10, 99)) + " " + str(rng.randint(100, 999)) + " " + str(rng.randint(100, 999))
    return details


def generate_orders(
    now: datetime,
    client_ids: List[str],
    agent_ids: List[str],
) -> List[Dict[str, Any]]:
    """60 ordenes reproducibles (semilla fija). Fechas relativas a `now`; titulos, referencias y reparto no dependen de el."""
    rng = random.Random(RNG_SEED)

    statuses: List[str] = []
    for status, count in STATUS_PLAN:
        statuses.extend([status] * count)
    rng.shuffle(statuses)

    title_pools: Dict[str, List[str]] = {}
    minimal_indexes = set(rng.sample(range(len(statuses)), 3))
    # Ordenes con actividad de hoy y de la ultima hora (para ver tiempos relativos)
    recent_indexes = rng.sample(range(len(statuses)), 6)
    last_hour_indexes = set(recent_indexes[:3])
    today_indexes = set(recent_indexes[3:])

    orders: List[Dict[str, Any]] = []
    for index, status in enumerate(statuses):
        order_type = rng.choice(TYPES)
        pool = title_pools.setdefault(order_type, [])
        if not pool:
            pool.extend(_TITLES[order_type])
            rng.shuffle(pool)
        title = pool.pop()

        if status == "pending":
            age_days = rng.uniform(0.05, 14) if rng.random() < 0.8 else rng.uniform(14, 40)
        elif status in ("completed", "settled"):
            age_days = rng.uniform(20, 90)
        elif status == "cancelled":
            age_days = rng.uniform(5, 80)
        else:
            age_days = rng.uniform(1, 60)
        created = now - timedelta(days=age_days)
        updated = min(created + timedelta(hours=rng.uniform(0.5, 24 * min(age_days, 20))), now)

        if index in last_hour_indexes:
            updated = now - timedelta(minutes=rng.randint(2, 55))
        elif index in today_indexes:
            updated = now - timedelta(hours=rng.uniform(2, 12))
        if created > updated:
            created = updated - timedelta(hours=rng.uniform(1, 72))

        due_at: Optional[str] = None
        if rng.random() < 0.55:
            if status in ("pending", "active", "taken"):
                if rng.random() < 0.4:
                    due_at = _fmt(now - timedelta(days=rng.uniform(1, 10)))  # vencida, no final
                else:
                    due_at = _fmt(now + timedelta(days=rng.uniform(1, 20)))
            else:
                due_at = _fmt(created + timedelta(days=rng.uniform(3, 20)))

        agent_id: Optional[str] = None
        if status in ("taken", "completed", "settled"):
            agent_id = rng.choice(agent_ids)
        elif status in ("active", "cancelled") and rng.random() < 0.5:
            agent_id = rng.choice(agent_ids)

        details = _build_details(rng, order_type, index in minimal_indexes, due_at)
        orders.append(
            {
                "type": order_type,
                "title": title,
                "details": details,
                "status": status,
                "client_id": rng.choice(client_ids),
                "agent_id": agent_id,
                "created_at": _fmt(created),
                "updated_at": _fmt(updated),
                "source": "chat",
                "payment_id": None,
                "external_order_id": None,
                "customer_email": None,
                "customer_name": None,
            }
        )

    # Subconjunto de ingreso por API (b21): invitados, con pago confirmado. Generador aparte para no alterar el resto.
    api_rng = random.Random(RNG_SEED + 1)
    candidates = [i for i in range(len(orders)) if i not in minimal_indexes]
    for number, index in enumerate(sorted(api_rng.sample(candidates, API_ORDERS)), start=1):
        _make_api_order(api_rng, orders[index], number)

    # b25: tiempo estimado, detalles adicionales y estado de pago. Generador aparte (como el de API) para no alterar el resto.
    exec_rng = random.Random(RNG_SEED + 2)
    for order in orders:
        _add_execution_fields(exec_rng, order, now)

    # b26: pagos y movimientos coherentes con el estado de pago de cada orden. Generador aparte para no alterar el resto.
    pay_rng = random.Random(RNG_SEED + 3)
    for order in orders:
        _add_payments(pay_rng, order)

    for number, order in enumerate(orders, start=1):
        order["marker"] = SEED_KEY_PREFIX + str(number).zfill(3)
    return orders


_EXTRA_POOL: List[Tuple[str, str]] = [
    ("Contacto de entrega", "Marta Ruiz, recepcion"),
    ("Horario preferido", "Lunes a viernes de 9:00 a 13:00"),
    ("Direccion", "Av. Libertador 1234, piso 5, oficina B"),
    ("Telefono", "+54 11 5555 0142"),
    ("Referencia interna", "PO-2026-0457"),
    ("Instrucciones", "Llamar 15 minutos antes de llegar.\nNo dejar con porteria."),
    ("Cuenta de usuario", "cliente_demo_88"),
    ("Servidor", "EU West"),
    ("Observaciones", "El cliente pidio factura a nombre de la empresa."),
    ("Codigo de acceso", "No aplica"),
]
# Mezcla de estados para ver como quedan: el pago confirmado de las ordenes por API pesa mas, las de chat suelen no tener estado
_PAYMENT_STATES_API: List[Optional[str]] = ["paid"] * 6 + ["partial", "underpaid", "overpaid", "held", "voided", None]
_PAYMENT_STATES_CHAT: List[Optional[str]] = [None] * 10 + ["paid", "paid", "partial", "held", "voided"]


def _add_execution_fields(rng: random.Random, order: Dict[str, Any], now: datetime) -> None:
    """estimated_at (futuras, cercanas y vencidas), extra_details variados y payment_state variado, en una orden generada."""
    status = order["status"]
    estimated: Optional[str] = None
    roll = rng.random()
    if status in ("pending", "active", "taken"):
        if roll < 0.2:
            estimated = _fmt(now - timedelta(hours=rng.uniform(2, 24 * 6)))  # vencida
        elif roll < 0.5:
            estimated = _fmt(now + timedelta(hours=rng.uniform(1, 30)))  # cercana
        elif roll < 0.85:
            estimated = _fmt(now + timedelta(days=rng.uniform(2, 45)))  # futura
    elif status in ("completed", "settled") and roll < 0.5:
        estimated = _fmt(now - timedelta(days=rng.uniform(1, 30)))  # ya entregada
    order["estimated_at"] = estimated

    extra: List[Dict[str, str]] = []
    if rng.random() < 0.55:
        for label, value in rng.sample(_EXTRA_POOL, rng.randint(1, 4)):
            extra.append({"label": label, "value": value})
    order["extra_details"] = extra

    pool = _PAYMENT_STATES_API if order["source"] == "api" else _PAYMENT_STATES_CHAT
    chosen = rng.choice(pool)
    # b26: reglas del pago. Una orden settled siempre esta paid; una completed no puede quedar en paid (se habria liquidado);
    # los estados que mueven dinero exigen agente y orden no cancelada.
    if status == "settled":
        chosen = "paid"
    elif status == "completed" and chosen == "paid":
        chosen = "overpaid"
    if chosen in _MONEY_STATES and (order["agent_id"] is None or status == "cancelled"):
        chosen = None
    order["payment_state"] = chosen


_MONEY_STATES = ("paid", "partial", "underpaid", "overpaid")


def _add_payments(rng: random.Random, order: Dict[str, Any]) -> None:
    """
    `order["payments"]`: lista de pagos en orden ({state, amount, currency}); el ultimo explica `payment_state`. Montos enteros en
    unidades menores. Un `voided` viene precedido de un pago (que se revierte), un `held` no mueve dinero.
    """
    state = order["payment_state"]
    payments: List[Dict[str, Any]] = []
    order["payments"] = payments
    if state is None:
        return
    details = order["details"]
    currency = details.get("currency") if isinstance(details.get("currency"), str) and len(details["currency"]) == 3 else "USD"
    raw = details.get("amount")
    total = int(round(float(raw) * 100)) if isinstance(raw, (int, float)) and raw > 0 else rng.randint(2000, 90000)
    total = max(total, 100)
    if state == "held":
        payments.append({"state": "held", "amount": 0, "currency": currency})
    elif state == "voided":
        if order["agent_id"] is not None and order["status"] != "cancelled":
            payments.append({"state": "paid", "amount": total, "currency": currency})
            payments.append({"state": "voided", "amount": total, "currency": currency})
        else:
            payments.append({"state": "voided", "amount": 0, "currency": currency})
    elif state == "paid":
        if rng.random() < 0.4:
            first = max(1, int(total * rng.uniform(0.3, 0.7)))
            payments.append({"state": "partial", "amount": first, "currency": currency})
            payments.append({"state": "paid", "amount": total - first if total > first else 1, "currency": currency})
        else:
            payments.append({"state": "paid", "amount": total, "currency": currency})
    else:
        factor = {"partial": (0.3, 0.7), "underpaid": (0.8, 0.95), "overpaid": (1.05, 1.3)}[state]
        payments.append({"state": state, "amount": max(1, int(total * rng.uniform(*factor))), "currency": currency})


_ASCII_FOLD = str.maketrans({"í": "i", "é": "e", "ú": "u", "ó": "o", "á": "a", "ñ": "n"})
_ID_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789"


def _make_api_order(rng: random.Random, order: Dict[str, Any], number: int) -> None:
    """Convierte una orden generada en una de ingreso por API: invitado, con pago, items y datos de comprador."""
    details = order["details"]
    amount = details.get("amount")
    if not isinstance(amount, (int, float)):
        amount = _random_amount(rng)
    amount = round(float(amount), 2)
    details["amount"] = amount
    details.setdefault("currency", rng.choice(["USD", "EUR"]))
    details.setdefault("priority", "normal")
    provider = rng.choice(_PROVIDERS)
    if provider == "stripe":
        payment_id = "pi_3" + "".join(rng.choice(_ID_CHARS) for _ in range(21))
    elif provider == "paypal":
        payment_id = "PAYID-" + "".join(rng.choice(_ID_CHARS.upper()) for _ in range(20))
    else:
        payment_id = str(rng.randint(10 ** 9, 10 ** 10 - 1))
    details["payment"] = {"id": payment_id, "provider": provider, "status": "paid"}
    details["items"] = _make_items(rng, amount)
    first, last = rng.choice(_FIRST_NAMES), rng.choice(_LAST_NAMES)
    local = (first + "." + last).lower().translate(_ASCII_FOLD)
    order["source"] = "api"
    order["client_id"] = None  # invitado: el correo no esta verificado, jamas se vincula a una cuenta del chat
    order["payment_id"] = payment_id
    order["external_order_id"] = "SHOP-" + str(2000 + number)
    order["customer_email"] = local + str(rng.randint(1, 99)) + "@example.com"
    order["customer_name"] = first + " " + last


# ---------------------------------------------------------------------------
# Acceso a la base (sqlite3 sincrono)
# ---------------------------------------------------------------------------

def _connect(db_path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def _find_project(conn: sqlite3.Connection, ref: str) -> Optional[sqlite3.Row]:
    return conn.execute(
        "SELECT id, name, slug FROM projects WHERE slug = ? OR api_key = ?", (ref, ref)
    ).fetchone()


def _seed_user_ids(conn: sqlite3.Connection, project_id: str) -> List[str]:
    rows = conn.execute(
        "SELECT id FROM users WHERE project_id = ? AND role IN ('client', 'agent')"
        " AND username LIKE ? ESCAPE '\\' AND email LIKE ? ESCAPE '\\'",
        (project_id, SEED_USER_PREFIX.replace("_", "\\_") + "%", "%" + SEED_EMAIL_DOMAIN),
    ).fetchall()
    return [row["id"] for row in rows]


def _marked_orders(conn: sqlite3.Connection, project_id: str) -> Tuple[List[str], int]:
    """
    (ids de ordenes sembradas, cantidad de ordenes ajenas con la marca copiada). Una orden es sembrada si su `details` lleva
    la marca Y ademas `idempotency_key` empieza con `seed:orders-v1:` (columna que un cliente del chat no controla). Las
    sembradas con la version anterior del script (sin esa columna) solo se reconocen si son de chat y su cliente o agente es
    un usuario seed_*.
    """
    seed_users = set(_seed_user_ids(conn, project_id))
    mine: List[str] = []
    foreign = 0
    rows = conn.execute(
        "SELECT id, details, source, client_id, agent_id, idempotency_key FROM orders"
        " WHERE project_id = ? AND details LIKE ?",
        (project_id, "%" + SEED_MARK + "%"),
    ).fetchall()
    for row in rows:
        try:
            parsed = json.loads(row["details"])
        except (TypeError, ValueError):
            continue
        if not (isinstance(parsed, dict) and parsed.get("_seed") == SEED_MARK):
            continue
        key = row["idempotency_key"] or ""
        legacy = row["source"] == "chat" and not key and (row["client_id"] in seed_users or row["agent_id"] in seed_users)
        if key.startswith(SEED_KEY_PREFIX) or legacy:
            mine.append(row["id"])
        else:
            foreign += 1
    return mine, foreign


def _seeded_order_ids(conn: sqlite3.Connection, project_id: str) -> List[str]:
    return _marked_orders(conn, project_id)[0]


_LEGACY_REFERENCE = re.compile(r"^ORD-1\d{3}$")


def _legacy_order_ids(conn: sqlite3.Connection, project_id: str, include_minimal: bool = False) -> List[str]:
    """
    Ordenes de la version anterior del script (migracion): source chat, sin idempotency_key, `_seed` == marca y
    `details.reference` con forma ORD-1xxx. Con include_minimal (solo al limpiar de forma explicita) tambien las ordenes minimas
    del script viejo (details solo con la marca); no se usan para bloquear la siembra porque un cliente podria enviar ese details.
    SOLO del proyecto indicado.
    """
    ids: List[str] = []
    rows = conn.execute(
        "SELECT id, details FROM orders WHERE project_id = ? AND source = 'chat' AND idempotency_key IS NULL"
        " AND details LIKE ?",
        (project_id, "%" + SEED_MARK + "%"),
    ).fetchall()
    for row in rows:
        try:
            parsed = json.loads(row["details"])
        except (TypeError, ValueError):
            continue
        if not isinstance(parsed, dict) or parsed.get("_seed") != SEED_MARK:
            continue
        reference = parsed.get("reference")
        if (isinstance(reference, str) and _LEGACY_REFERENCE.match(reference)) or (include_minimal and set(parsed) == {"_seed"}):
            ids.append(row["id"])
    return ids


def _clean_legacy(conn: sqlite3.Connection, project_id: str) -> int:
    ids = _legacy_order_ids(conn, project_id, include_minimal=True)
    _log("Ordenes de la version anterior a borrar: " + str(len(ids)))
    for order_id in ids:
        conn.execute("DELETE FROM orders WHERE id = ? AND project_id = ?", (order_id, project_id))
    return len(ids)


def _clean(conn: sqlite3.Connection, project_id: str) -> Tuple[int, int]:
    """Borra ordenes marcadas y despues los usuarios seed_* (client o agent) del proyecto. Retorna (ordenes, usuarios)."""
    order_ids, foreign = _marked_orders(conn, project_id)
    if foreign:
        _log("Aviso: " + str(foreign) + " orden(es) llevan la marca _seed pero no son de esta siembra. No se tocan.")
    for order_id in order_ids:
        # b26: el libro no tiene claves foraneas a orders, asi que sus filas se borran aqui (solo las de estas ordenes)
        conn.execute("DELETE FROM wallet_entries WHERE order_id = ? AND project_id = ?", (order_id, project_id))
        conn.execute("DELETE FROM order_payments WHERE order_id = ? AND project_id = ?", (order_id, project_id))
        conn.execute("DELETE FROM orders WHERE id = ? AND project_id = ?", (order_id, project_id))

    deleted_users = 0
    for user_id in _seed_user_ids(conn, project_id):
        try:
            conn.execute(
                "DELETE FROM users WHERE id = ? AND project_id = ? AND role IN ('client', 'agent')", (user_id, project_id)
            )
            deleted_users += 1
        except sqlite3.IntegrityError:
            # Tiene filas ajenas a la siembra que lo referencian: no se toca
            _log("Aviso: un usuario seed_* tiene datos propios asociados y se conserva.")
    return len(order_ids), deleted_users


def _staff_pool(conn: sqlite3.Connection, project_id: str, role: str) -> Tuple[List[str], List[str]]:
    """Retorna (ids reales, ids seed_*) de usuarios activos del rol. Los agentes bloqueados no se usan."""
    rows = conn.execute(
        "SELECT id, username, email FROM users WHERE project_id = ? AND role = ? AND is_active = 1 AND banned = 0"
        " ORDER BY created_at, id",
        (project_id, role),
    ).fetchall()
    real: List[str] = []
    seeded: List[str] = []
    for row in rows:
        if row["username"].startswith(SEED_USER_PREFIX) and row["email"].endswith(SEED_EMAIL_DOMAIN):
            seeded.append(row["id"])
        else:
            real.append(row["id"])
    return real, seeded


def _create_seed_users(conn: sqlite3.Connection, project_id: str, role: str, missing: int) -> List[str]:
    created: List[str] = []
    number = 1
    while len(created) < missing:
        username = SEED_USER_PREFIX + role + "_" + str(number)
        number += 1
        exists = conn.execute(
            "SELECT 1 FROM users WHERE project_id = ? AND (username = ? OR email = ?)",
            (project_id, username, username + SEED_EMAIL_DOMAIN),
        ).fetchone()
        if exists is not None:
            continue
        user_id = str(uuid4())
        # Contrasena aleatoria que no se imprime ni se guarda: nadie puede iniciar sesion con estas cuentas
        conn.execute(
            "INSERT INTO users (id, project_id, email, username, password, role, is_active)"
            " VALUES (?, ?, ?, ?, ?, ?, 1)",
            (user_id, project_id, username + SEED_EMAIL_DOMAIN, username, hash_password(secrets.token_urlsafe(32)), role),
        )
        created.append(user_id)
    return created


def seed(conn: sqlite3.Connection, project_id: str, now: datetime) -> Dict[str, Any]:
    """Siembra dentro de la transaccion abierta por el llamador. Retorna el resumen."""
    real_clients, seed_clients = _staff_pool(conn, project_id, "client")
    real_agents, seed_agents = _staff_pool(conn, project_id, "agent")

    new_clients = _create_seed_users(
        conn, project_id, "client", max(0, MIN_CLIENTS - len(real_clients) - len(seed_clients))
    )
    new_agents = _create_seed_users(
        conn, project_id, "agent", max(0, MIN_AGENTS - len(real_agents) - len(seed_agents))
    )
    client_ids = real_clients + seed_clients + new_clients
    agent_ids = real_agents + seed_agents + new_agents

    orders = generate_orders(now, client_ids, agent_ids)
    payment_rows = 0
    entry_rows = 0
    for order in orders:
        order_id = str(uuid4())
        conn.execute(
            "INSERT INTO orders (id, project_id, type, title, details, status, client_id, agent_id, created_at, updated_at,"
            " source, payment_id, external_order_id, customer_email, customer_name, idempotency_key,"
            " estimated_at, payment_state, extra_details)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                order_id,
                project_id,
                order["type"],
                order["title"],
                json.dumps(order["details"], ensure_ascii=False),
                order["status"],
                order["client_id"],
                order["agent_id"],
                order["created_at"],
                order["updated_at"],
                order["source"],
                order["payment_id"],
                order["external_order_id"],
                order["customer_email"],
                order["customer_name"],
                order["marker"],
                order["estimated_at"],
                order["payment_state"],
                json.dumps(order["extra_details"], ensure_ascii=False) if order["extra_details"] else None,
            ),
        )
        added_payments, added_entries = _insert_payments(conn, project_id, order_id, order)
        payment_rows += added_payments
        entry_rows += added_entries

    by_status: Dict[str, int] = {}
    by_type: Dict[str, int] = {}
    for order in orders:
        by_status[order["status"]] = by_status.get(order["status"], 0) + 1
        by_type[order["type"]] = by_type.get(order["type"], 0) + 1
    return {
        "total": len(orders),
        "api_orders": sum(1 for order in orders if order["source"] == "api"),
        "payments": payment_rows,
        "wallet_entries": entry_rows,
        "by_status": by_status,
        "by_type": by_type,
        "reused_clients": len(real_clients) + len(seed_clients),
        "reused_agents": len(real_agents) + len(seed_agents),
        "created_clients": len(new_clients),
        "created_agents": len(new_agents),
    }


SEED_ACTOR = "seed"


def _insert_payments(conn: sqlite3.Connection, project_id: str, order_id: str, order: Dict[str, Any]) -> Tuple[int, int]:
    """
    Pagos y movimientos de una orden sembrada, con las mismas reglas que `POST /orders/{id}/payment`: el agente recibe un activo,
    el cliente (si tiene cuenta) un pasivo, y un `voided` crea el contra-movimiento exacto de cada uno. Retorna (pagos, movimientos).
    """
    payments = 0
    entries = 0
    live: List[Tuple[str, str, str, int, str]] = []  # (id, user_id, kind, amount, currency) aun sin revertir
    at = order["updated_at"]
    for payment in order.get("payments", []):
        payment_id = str(uuid4())
        conn.execute(
            "INSERT INTO order_payments (id, project_id, order_id, state, amount, currency, note, idempotency_key,"
            " created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)",
            (payment_id, project_id, order_id, payment["state"], payment["amount"], payment["currency"], SEED_ACTOR, at),
        )
        payments += 1
        movements: List[Tuple[str, str, str, int, str, Optional[str]]] = []  # user, kind, concept, amount, currency, reversal_of
        if payment["state"] in _MONEY_STATES:
            movements.append((order["agent_id"], "asset", "ORDER_PAYMENT", payment["amount"], payment["currency"], None))
            if order["client_id"] is not None:
                movements.append((order["client_id"], "liability", "ORDER_PAYMENT", payment["amount"], payment["currency"], None))
        elif payment["state"] == "voided":
            for original_id, user_id, kind, amount, currency in live:
                opposite = "liability" if kind == "asset" else "asset"
                movements.append((user_id, opposite, "ORDER_REVERSAL", amount, currency, original_id))
            live = []
        for user_id, kind, concept, amount, currency, reversal_of in movements:
            entry_id = str(uuid4())
            conn.execute(
                "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, order_id,"
                " order_payment_id, reversal_of, idempotency_key, created_by, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, 'order', ?, ?, ?, NULL, ?, ?)",
                (entry_id, project_id, user_id, kind, amount, currency, concept, order_id, payment_id, reversal_of,
                 SEED_ACTOR, at),
            )
            entries += 1
            if reversal_of is None:
                live.append((entry_id, user_id, kind, amount, currency))
    return payments, entries


def _print_summary(summary: Dict[str, Any]) -> None:
    _log("Ordenes sembradas: " + str(summary["total"]) + " (de ingreso por API: " + str(summary["api_orders"]) + ")")
    _log("Pagos sembrados: " + str(summary["payments"]) + ", movimientos del wallet: " + str(summary["wallet_entries"]))
    _log("Por estado: " + ", ".join(k + "=" + str(v) for k, v in sorted(summary["by_status"].items())))
    _log("Por tipo: " + ", ".join(k + "=" + str(v) for k, v in sorted(summary["by_type"].items())))
    _log(
        "Usuarios reutilizados: clientes=" + str(summary["reused_clients"]) + ", agentes=" + str(summary["reused_agents"])
    )
    _log(
        "Usuarios creados (seed_*): clientes=" + str(summary["created_clients"]) + ", agentes=" + str(summary["created_agents"])
    )


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="seed_orders.py",
        description="Siembra ordenes de prueba en un proyecto (60 ordenes, reproducibles) y las puede borrar.",
    )
    parser.add_argument("--project", help="slug o api_key del proyecto")
    parser.add_argument("--reset", action="store_true", help="borra lo sembrado y vuelve a sembrar")
    parser.add_argument("--clean", action="store_true", help="solo borra lo sembrado")
    parser.add_argument("--yes", action="store_true", help="confirma sembrar o limpiar en una base que no es la de desarrollo")
    parser.add_argument("--clean-legacy", action="store_true", help="borra las ordenes sembradas por la version anterior del script (solo del proyecto indicado)")
    parser.add_argument("--list-projects", action="store_true", help="lista los slugs disponibles")
    return parser


def _is_default_db(db_path: str) -> bool:
    try:
        return Path(db_path).resolve() == DEFAULT_DB_PATH.resolve()
    except OSError:
        return False


def main(argv: Optional[List[str]] = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    if not args.project and not args.list_projects:
        parser.print_help()
        return 0
    if args.reset and args.clean:
        _log("Error: --reset y --clean no se pueden combinar.")
        return 2

    db_path = str(settings.DATABASE_URL)
    _log("Base de datos: " + db_path)
    if not Path(db_path).is_file():
        _log("Error: la base de datos no existe. Arranca la app una vez para crearla.")
        return 1

    if not args.list_projects and not _is_default_db(db_path) and not args.yes:
        _log("Aviso: esta base NO es la de desarrollo por defecto (" + str(DEFAULT_DB_PATH) + ").")
        _log("Sembrar o limpiar aqui modifica datos reales. Si es lo que quieres, repite el comando con --yes.")
        return 2

    try:
        conn = _connect(db_path)
    except sqlite3.Error:
        _log("Error: no se pudo abrir la base de datos.")
        return 1

    try:
        if args.list_projects:
            for row in conn.execute("SELECT slug, name FROM projects ORDER BY slug").fetchall():
                _log(row["slug"] + "  (" + row["name"] + ")")
            return 0

        project = _find_project(conn, args.project)
        if project is None:
            _log("Error: no existe un proyecto con ese slug o api_key. Usa --list-projects para ver los disponibles.")
            return 1
        project_id: str = project["id"]
        _log("Proyecto: " + project["slug"])

        conn.execute("BEGIN IMMEDIATE")
        try:
            if args.clean_legacy:
                legacy_deleted = _clean_legacy(conn, project_id)
                if not (args.clean or args.reset):
                    conn.execute("COMMIT")
                    _log("Borrado (version anterior): ordenes=" + str(legacy_deleted))
                    return 0
                _log("Borrado (version anterior): ordenes=" + str(legacy_deleted))

            if args.clean:
                orders_deleted, users_deleted = _clean(conn, project_id)
                conn.execute("COMMIT")
                _log("Borrado: ordenes=" + str(orders_deleted) + ", usuarios seed_*=" + str(users_deleted))
                return 0

            if args.reset:
                orders_deleted, users_deleted = _clean(conn, project_id)
                _log("Borrado previo: ordenes=" + str(orders_deleted) + ", usuarios seed_*=" + str(users_deleted))
            elif _legacy_order_ids(conn, project_id):
                conn.execute("ROLLBACK")
                _log("Hay ordenes de la version anterior del script. Usa --clean-legacy (o --reset --clean-legacy) antes de sembrar.")
                return 1
            elif _seeded_order_ids(conn, project_id):
                conn.execute("ROLLBACK")
                _log("Ya hay ordenes sembradas en este proyecto. Usa --reset para reemplazarlas o --clean para borrarlas.")
                return 1

            summary = seed(conn, project_id, datetime.utcnow().replace(microsecond=0))
            conn.execute("COMMIT")
        except Exception as exc:  # una sola transaccion: ante cualquier fallo no queda nada a medias
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            _log("Error: no se pudo completar la operacion (" + type(exc).__name__ + "). No se modifico nada.")
            return 1
        _print_summary(summary)
        return 0
    except sqlite3.Error as exc:
        _log("Error de base de datos (" + type(exc).__name__ + "). No se modifico nada.")
        return 1
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
