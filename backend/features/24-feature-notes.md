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
