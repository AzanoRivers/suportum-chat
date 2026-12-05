# b27: Modo mantenimiento (Danger zone) (backend)

## Objetivo
El admin puede poner el chat del proyecto en mantenimiento. Mientras dure, client y agent no pueden entrar y las sesiones
que tenian se vencen. Los admins entran con normalidad.

## Decisiones del usuario
- Las sesiones de client y agent se vencen de verdad: al terminar el mantenimiento deben iniciar sesion de nuevo.
- Texto opcional del admin al activar (maximo 200 caracteres), mostrado en la pagina de mantenimiento.

## Datos (migracion 018, SQL en `backend/migrations/` con la convencion de 015 a 017)
Columnas nuevas en `projects`:
- `maintenance_enabled INTEGER NOT NULL DEFAULT 0`
- `maintenance_message TEXT` (nullable, max 200)
- `sessions_valid_after INTEGER NOT NULL DEFAULT 0` (epoch en segundos). Un token de rol no admin con `iat` menor es invalido.

## Reglas
1. `PUT /projects/maintenance` (solo admin) body `{enabled: bool, message?: str}`. Activar: `maintenance_enabled=1`, guarda
   mensaje, `sessions_valid_after = now`. Desactivar: `maintenance_enabled=0`, mensaje a NULL (no tocar `sessions_valid_after`).
   Responde el estado. Evento de seguridad `maintenance_changed` (sin el texto del mensaje).
2. `GET /projects/maintenance-status` publico, pide `api_key` igual que `/projects/verify` y la misma validacion de dominio.
   Responde `{maintenance: bool, message: str|null}`. No revela nada mas. Misma respuesta generica ante key invalida que verify.
3. Con mantenimiento activo, en el guard comun (`_resolve_scope`) un token no admin recibe `503` con detail `MAINTENANCE` y
   cuerpo con `message`. Un token no admin con `iat < sessions_valid_after` recibe `401 AUTH_SESSION_EXPIRED` siempre
   (haya o no mantenimiento). El admin nunca se ve afectado.
4. Login: el frontend muestra el login siempre y la ventana de mantenimiento se superpone, asi que el login valida las
   credenciales normalmente primero. Credenciales invalidas: el error normal de siempre (`401 AUTH_INVALID_CREDENTIALS`),
   sin 503 y sin pistas. Credenciales validas de un rol que NO es admin con mantenimiento activo: `503 MAINTENANCE` con el
   `message`, sin emitir token ni cookie. Admin: login normal. El registro de client durante el mantenimiento responde
   `503 MAINTENANCE` sin crear la cuenta. La renovacion de sesion (`/auth/refresh`, `/auth/session`) tambien responde 503
   a un no admin.
5. Sockets: el handshake de no admin se rechaza igual. Al activar, desconectar ya los sockets conectados de no admin del
   proyecto (emitir `maintenance:started` y luego desconectar). Al desactivar emitir `maintenance:ended` al admin room.
6. `/auth/me` y `/projects/verify` siguen respondiendo para que el widget pueda mostrar la pagina (verify incluye
   `maintenance`). El 503 del guard no debe hacer que el cliente borre datos de otras cuentas.
7. Los endpoints de intake de pagos por `sk_live_` (b21) NO se bloquean: son servidor a servidor.

## Pruebas
Activar/desactivar solo admin (403 para otros); client con token previo recibe 503 y luego, tras desactivar, 401 con token
viejo y login nuevo OK; admin entra siempre; credenciales invalidas durante mantenimiento dan el error normal y no 503; credenciales validas de client dan 503 sin token; registro de client durante mantenimiento 503; socket rechazado y
desconexion de conectados; status publico con key valida e invalida; mensaje largo rechazado 422; evento de seguridad sin
el texto; intake `sk_live_` sigue funcionando; aislamiento por proyecto (otro proyecto no afectado).
