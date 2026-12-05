# 24 - App Notas (notas personales reordenables) - Backend

> **Feature ID:** b24
> **Contraparte:** `frontend/features/25-feature-notes-ui.md` (f25)
> **Origen:** pedido del usuario (2026-12-04), punto 3.1.

## 1. Modelo
Notas PERSONALES: cada cuenta (admin, agent o client) ve y edita solo las suyas. Nadie mas las ve, ni el admin.
Migracion nueva idempotente (`-- skip-if`, siguiente numero libre, no editar anteriores):
```
notes(id TEXT PK, project_id TEXT NOT NULL, user_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)
INDEX idx_notes_owner ON notes(project_id, user_id, position)
```
Limites: titulo 1 a 100 caracteres, cuerpo hasta 5000, maximo 200 notas por cuenta (409 `NOTES_LIMIT`). Texto plano (el
frontend lo pinta como texto, nunca HTML).

## 2. Endpoints (`app/api/v1/notes.py`, todos con JWT, cualquier rol)
- `GET /api/v1/notes` => `{ notes: [...] }` ordenadas por `position` asc. Cada nota: `id, title, body, position, created_at, updated_at`.
- `POST /api/v1/notes` `{ title, body? }` => 201, la nota entra AL FINAL (`position = max + 1`).
- `PATCH /api/v1/notes/{id}` `{ title?, body? }` (al menos uno).
- `DELETE /api/v1/notes/{id}` => 204.
- `PUT /api/v1/notes/order` `{ ids: [id, ...] }`: reordena. `ids` debe ser EXACTAMENTE el conjunto de ids de las notas de la
  cuenta (sin faltar, sobrar ni repetir; si no, 400 `VALIDATION_ERROR`). Reasigna `position` 0..n-1 en una transaccion.
Siempre `WHERE project_id = ? AND user_id = ?` con los valores del JWT; una nota ajena responde `404 NOT_FOUND` (nunca 403).
Cuerpo con `extra = forbid`. Rate limit razonable de escritura por usuario (por ejemplo 120/min) con `429 RATE_LIMITED`.
Sin sockets: la app refresca al abrirse.

## 3. Tests
CRUD completo; orden al crear; reordenar valido, con id faltante, sobrante, repetido, o ajeno (400); IDOR (otra cuenta del
mismo proyecto y de otro proyecto reciben 404 al leer, editar, borrar y reordenar); limites de longitud y de cantidad; cuerpo con
campos extra; rate limit; texto con HTML se guarda tal cual; aislamiento entre proyectos; el listado de otra cuenta no incluye
notas ajenas ni siquiera para admin. Extender el test estatico de alcance (patron de `test_orders_project_scope.py`) para que toda
SQL sobre `notes` filtre `project_id` y `user_id`.

## 4. Reglas
Python 3.9, sin dependencias, sin em dash (en tests `chr(0x2014)`), sin `throw` de control de flujo, errores genericos, solo bases
temporales, sin commit ni reviewers por iniciativa propia. Documentar en README y en `/guide` y `/guide-ai`. Agregar
"Decisiones" al final.

## 5. Decisiones (implementacion backend)
- `app/api/v1/notes.py`, migracion `015_notes.sql` (`skip-if` sobre `sqlite_master`). FK a `projects` y `users` con `ON DELETE CASCADE`.
- Auth: `require_any` (`get_scoped_project`), cualquier rol. Un agente bloqueado recibe `403 USER_BANNED` como en el resto de REST.
- Alta atomica: un solo `INSERT ... SELECT` sobre una subconsulta con `COUNT(*)` y `MAX(position) + 1`, filtrada por proyecto y
  usuario; `rowcount = 0` significa tope alcanzado (`409 NOTES_LIMIT`). Una rafaga paralela no pasa de 200 ni repite posicion.
- Reorden atomico: un solo `UPDATE ... SET position = CASE id WHEN ? THEN ? ... END`. El conjunto de ids se compara antes con las notas
  de la cuenta (sin faltar, sobrar ni repetir; con 0 notas solo vale `[]`). Cualquier incumplimiento es `400 VALIDATION_ERROR` sin cambios.
- Tras borrar quedan huecos de `position`; la nota nueva usa `max + 1` y el reorden vuelve a numerar 0..n-1. El listado desempata por
  `created_at` e `id`.
- Cuerpos con `extra = forbid` y tipos estrictos (`StrictStr`): `title` se recorta y debe quedar entre 1 y 100; `body` hasta 5000; en
  PATCH un campo en `null` es 400 y un cuerpo vacio es 400. El texto se guarda tal cual (HTML incluido).
- Rate limit de escritura: 120 por minuto por usuario (`notes_write:<user_id>`, en memoria), `429 RATE_LIMITED` con `Retry-After: 60`.
  GET no cuenta. No se agrego evento de seguridad (no hay comportamiento de abuso que auditar mas alla del limite).
- Formas: `GET` => `{ "notes": [Note] }`; `POST` => `201 { "note": Note }`; `PATCH` => `{ "note": Note }`; `DELETE` => `204` sin cuerpo;
  `PUT /notes/order` con `{ "ids": [..] }` => `{ "notes": [Note] }` ya en el nuevo orden. `Note` = `id, title, body, position,
  created_at, updated_at`. `NOTES_LIMIT` es 409.
- Tests: `tests/test_notes.py` y `tests/test_notes_scope.py` (estatico, exige `project_id` y `user_id` en toda SQL sobre `notes`).
- Documentacion: README (EN y ES, tabla de errores incluida), `/guide` (seccion Notes/Notas), `/guide-ai` (bloque `notes`).
