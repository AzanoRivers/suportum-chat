# 20 - Datos de prueba para Ordenes - Backend

> **Feature ID:** f20 (contraparte de `frontend/features/20-feature-orders-cards.md`)
> **Alcance:** solo un script de datos de prueba y su test. Sin cambios de API, de esquema ni de migraciones.
> **Origen:** pedido del usuario (2026-12-01): hace falta data de prueba de ordenes para trabajar el nuevo diseno.

## 1. Objetivo

Un script que el usuario ejecuta a mano para poblar un proyecto con ordenes realistas y variadas, y que puede deshacer solo lo
suyo. Nada se ejecuta contra `backend/data/suportum.db` por cuenta del agente: el agente solo prueba el script sobre una base
temporal creada con las migraciones.

## 2. Script `backend/scripts/seed_orders.py`

Uso (PowerShell, desde `backend/` con el venv activo):

```powershell
python scripts\seed_orders.py --project <slug o api_key>            # siembra (aborta si ya hay datos sembrados)
python scripts\seed_orders.py --project <slug o api_key> --reset    # borra lo sembrado y vuelve a sembrar
python scripts\seed_orders.py --project <slug o api_key> --clean    # solo borra lo sembrado
python scripts\seed_orders.py --list-projects                       # lista slugs disponibles
```

Reglas:
- Usa la misma ruta de base que la app (`app/config.py`, `DATABASE_URL`), por lo que respeta la variable de entorno para apuntar
  a una base temporal. Usa `sqlite3` de la libreria estandar (sin async). Imprime la ruta de la base que va a tocar antes de actuar.
- Sin `--project` y sin `--list-projects`: muestra la ayuda y sale sin tocar nada. Proyecto inexistente: mensaje claro y codigo
  de salida distinto de 0. Nunca `throw` sin capturar: errores a mensaje legible y codigo de salida.
- **Marca de lo sembrado**: cada orden lleva `"_seed": "orders-v1"` en `details` y los usuarios creados llevan el prefijo `seed_` en
  el `username` y el dominio `@seed.invalid` en el correo. `--clean` borra unicamente filas con esa marca (ordenes) y los
  usuarios `seed_*` de ese proyecto (despues de sus ordenes). Nunca toca nada que no tenga la marca.
- **Usuarios**: reutiliza los clientes y agentes reales activos del proyecto. Si hay menos de 4 clientes o menos de 3 agentes,
  completa con usuarios `seed_*` (roles `client` y `agent`, `is_active = 1`, hash bcrypt de una contrasena aleatoria que no se
  imprime ni se guarda: no se puede iniciar sesion con ellos). Usa las mismas funciones/columnas que `app` (revisar el esquema y
  migraciones 001 a 011 para no violar restricciones, por ejemplo columnas nuevas de `users`).
- **Cantidad y reparto**: 60 ordenes con semilla fija (`random.Random(20260201)`) para que sea reproducible. Estados:
  pending 12, active 10, taken 14, completed 16, cancelled 8. Coherencia con la maquina de estados: `pending` sin agente;
  `active` con o sin agente; `taken` y `completed` siempre con agente (rol `agent`, del proyecto); `cancelled` con o sin agente.
- **Fechas**: `created_at` repartido en los ultimos 90 dias (formato `%Y-%m-%dT%H:%M:%SZ` UTC), `updated_at >= created_at`; las
  `pending` mayormente recientes, las `completed` mas antiguas; algunas con `updated_at` de hoy y de la ultima hora para ver
  los tiempos relativos; algunas ordenes con `due_at` vencido (no finales) y otras futuras.
- **Tipos**: 6 tipos genericos de proposito general (`purchase`, `repair`, `delivery`, `subscription`, `consulting`, `custom`).
- **`details`** (convencion del frontend, ver seccion 2 de la spec del frontend): `reference` unica tipo `ORD-1001...`,
  `priority` variada (`low`, `normal`, `high`, `urgent`, con mayoria `normal`), `amount` y `currency` (`USD` y `EUR`, importes
  desde 9.90 hasta 4890.00, con decimales), `notes` de una a tres frases en espanol natural (algunas largas, algunas ausentes),
  `due_at` en parte de ellas, y claves extra variadas para probar el detalle: por ejemplo `channel`, `warehouse`,
  `device_model`, `plan`, `express` (booleano), `items` (numero), `tags` (lista corta), `contact_phone`; no todas las ordenes
  tienen las mismas. Algunas ordenes casi vacias (solo `_seed`) y alguna con `details` ausente para probar los respaldos.
  Titulos variados y de largo distinto (algunos de ~80 caracteres para probar el recorte a 2 lineas), en espanol.
- Idempotencia: sin `--reset`, si ya hay filas con la marca en el proyecto, aborta con mensaje y no modifica nada.
- Una sola transaccion: o se siembra todo o nada.
- Al terminar imprime un resumen: ordenes por estado y por tipo, usuarios reutilizados y creados.

## 3. Test `backend/tests/test_seed_orders.py`

Sobre una base temporal (migraciones aplicadas a un archivo en `tmp_path`, nunca la real):
- siembra deja 60 ordenes con el reparto por estado pedido y `details` con `_seed`;
- coherencia: `pending` sin agente, `taken` y `completed` con agente de rol `agent` del mismo proyecto, `updated_at >= created_at`;
- reproducible (dos siembras con `--reset` dan los mismos titulos y referencias);
- sin `--reset` sobre datos ya sembrados aborta y no cambia nada;
- `--clean` borra lo sembrado y los usuarios `seed_*` y deja intactas ordenes y usuarios reales previamente creados;
- reutiliza usuarios reales y solo completa con `seed_*` lo que falta;
- las ordenes sembradas se leen bien por `GET /api/v1/orders` (usar el cliente de pruebas existente en `conftest.py`) y su
  `details` hace round-trip.

## 4. Reglas

Python 3.9 (`Optional[X]`, nunca `X | None`), sin dependencias nuevas, sin em dash, comentarios en espanol sin acentos como el
resto del backend, no tocar `backend/.env`, `backend/data/suportum.db` ni `backend/uploads`.
