# b28: Moneda del chat y multi moneda (backend)

## Objetivo
El admin elige la moneda por defecto del chat (por defecto USD). Pueden llegar ordenes en distintas monedas y cada cuenta
puede tener saldo en varias, sin convertir.

## Estado actual a reutilizar
`wallet_entries.currency`, saldo por moneda en `core/wallet.py`, `project_currency()` lee `settings.wallet_currency`,
`order_currency()` lee `details.currency`.

## Decisiones del usuario
- Lista cerrada: USD, EUR, GBP, MXN, COP, CAD, AUD, BRL, ARS, CLP, PEN (constante unica en backend, con decimales por
  moneda; CLP y COP sin decimales segun el mapa que ya exista en `lib/money`, mantenerlos alineados).
- Cada orden y movimiento conserva su moneda, sin convertir. Cambiar la moneda por defecto no toca nada existente.
- Moneda fuera de la lista: rechazar con 422 `CURRENCY_NOT_SUPPORTED` y `supported` con la lista. Nunca guardar saldo en
  moneda desconocida.

## Reglas
1. `GET /projects/currency` (cualquier rol) responde `{default: "USD", supported: [...]}`.
2. `PUT /projects/currency` (solo admin) body `{default: "EUR"}`; valida contra la lista; guarda en `settings.wallet_currency`.
   Evento de seguridad `currency_changed`.
3. Intake de ordenes (b21), `POST /orders` y el pago de orden validan la moneda contra la lista (regla 422). Sin moneda en la
   orden usa la por defecto.
4. Una orden pagada en una moneda no puede recibir un pago en otra distinta mientras tenga pagos vigentes (ya existe, mantener
   y probar).
5. `POST /wallet/transfer`: el body ya lleva moneda; validar lista y que el saldo de ESA moneda alcance. Nunca mezclar
   monedas en un mismo movimiento.
6. `GET /wallet` mantiene la lista de saldos por moneda y agrega `default_currency`. Las monedas con saldo cero y sin
   movimientos no aparecen, excepto la por defecto, que siempre aparece.
7. Los filtros de `GET /wallet/entries` aceptan `currency` (y los totales se calculan por moneda, no sumados).

## Pruebas
Cambio de moneda por defecto solo admin; lista invalida 422 con `supported`; orden EUR y orden USD en el mismo proyecto
dan dos saldos; transferencia en EUR sin saldo EUR falla aunque haya USD; filtro por moneda; totales por moneda; el
cambio de defecto no altera saldos ni ordenes; compatibilidad con ordenes existentes sin moneda.
