# b30: Operaciones del admin en el Wallet: recargar, enviar y retirar (backend)

## Objetivo
Reemplazar el "ajuste" libre del admin por tres operaciones con contraparte y validacion de saldo, y dejar historial
claro en ambas cuentas. Es dinero digital de gestion (por ejemplo cuanto se le paga luego a los gestores).

## Decisiones del usuario
- Recargar: el admin se suma saldo a si mismo. Sin validacion de saldo, sin tope. Queda registrado como ingreso propio
  ("Recarga propia") y con evento de seguridad.
- Enviar: pasa saldo del admin a OTRA cuenta activa del proyecto (client, agent u otro admin). Exige saldo propio
  suficiente en ESA moneda (`INSUFFICIENT_BALANCE`, 409, nunca compensar con otra moneda). Descuenta al admin y suma al
  destino. Enviarse a si mismo se rechaza (para eso esta Recargar).
- Retirar: quita saldo de OTRA cuenta (exige que ESA cuenta tenga saldo suficiente en esa moneda) y se lo devuelve al
  admin. Retirarse a si mismo se rechaza.
- Historial: dos movimientos enlazados (uno por cuenta) con el mismo `transfer_id` y la contraparte visible. Recargar
  genera un solo movimiento.

## Datos (migracion 020, `ALTER TABLE ... ADD COLUMN`, sin reconstruir la tabla)
En `wallet_entries`:
- `operation TEXT` nullable: `topup`, `send_out`, `send_in`, `withdraw_out`, `withdraw_in`. Los movimientos viejos
  (ajuste del admin antes de este cambio, pagos de ordenes) quedan en NULL.
- `transfer_id TEXT` nullable (mismo valor en los dos movimientos de un envio o retiro).
- `counterparty_id TEXT` nullable (id de la otra cuenta; en `topup` es el propio admin).
Mantener `source = 'admin'` (el CHECK existente no se toca) y `kind` asset/liability como hasta ahora: sumar es asset,
restar es liability. Indice en `(project_id, transfer_id)`.

## API
`POST /wallet/transfer` (solo admin; mantener ruta, rate limit y `Idempotency-Key`). Nuevo body estricto:
`{operation: "topup"|"send"|"withdraw", user_id?: str, amount: int, currency: str, concept: str}`.
- `topup`: `user_id` debe faltar o ser el propio admin. Crea 1 movimiento asset `operation=topup`, `counterparty_id` = admin.
- `send`: `user_id` obligatorio y distinto del admin. Valida cuenta activa del proyecto (404 si no) y saldo del admin en esa
  moneda. Crea liability `send_out` en el admin y asset `send_in` en el destino, mismo `transfer_id`, todo atomico en una
  sola transaccion (`run_transaction`).
- `withdraw`: `user_id` obligatorio y distinto del admin. Valida saldo del destino en esa moneda. Crea liability
  `withdraw_out` en la cuenta y asset `withdraw_in` en el admin.
- Validaciones existentes de monto, moneda (lista cerrada b28), concepto 1 a 200 sin control, 429, 404, 409.
- Idempotencia: la misma clave con la misma operacion y datos devuelve el mismo resultado (`duplicate`); con datos
  distintos 409 `IDEMPOTENCY_CONFLICT`. Una clave nunca puede crear dos veces el par de movimientos.
- Respuesta 201: `{entries: [..], entry (el del admin), balances (del admin), duplicate}`.
- El campo antiguo `kind` ya no se acepta (400 `VALIDATION_ERROR`).
- Evento de seguridad `wallet_transfer` con `{operation, amount, currency, counterparty_id}` (sin concepto).
- Socket `wallet:updated` a las dos cuentas afectadas, cada una solo con su propio saldo.

## Lectura
`GET /wallet/entries` y el detalle incluyen en cada movimiento `operation` (o null), `transfer_id` (o null) y
`counterparty: {user_id, username} | null` (nombre actual de la cuenta, solo dentro del mismo proyecto; para cuentas
borradas o sin nombre, `null` en username). Un usuario solo ve sus propios movimientos como hoy; la contraparte no
revela saldos ni datos extra. El filtro `GET /wallet/entries` acepta `operation`.

## Pruebas
- topup: 1 movimiento, sin saldo previo, evento de seguridad, aparece como `topup` con contraparte propia.
- send: saldo insuficiente 409 (aunque haya saldo en otra moneda), exito crea 2 movimientos enlazados y los saldos
  cuadran, a client, agent y otro admin, a si mismo 400, a cuenta ajena/inactiva 404, a otro proyecto 404.
- withdraw: la cuenta sin saldo suficiente 409, exito crea 2 movimientos, a si mismo 400.
- Atomicidad: un fallo a mitad no deja un solo movimiento. Concurrencia: dos envios simultaneos que juntos exceden el
  saldo, solo uno pasa.
- Idempotencia (duplicado, conflicto, par unico), no-admin 403, `kind` antiguo rechazado, moneda invalida 422,
  historial de ambas cuentas con `counterparty`, aislamiento por proyecto, movimientos viejos con operation NULL.
- Actualizar el seed (`scripts/seed_orders.py`) si usa el ajuste viejo y las pruebas existentes de transfer.
