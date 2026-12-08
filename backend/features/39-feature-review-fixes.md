# b39: Correcciones de la revision amplia (seguridad por proyecto, marca por api key, auditoria, migracion 020)

Origen: una revision amplia de solo lectura del rango `f615fed~1..HEAD`. Los hallazgos de abajo estan confirmados leyendo el codigo; verifica cada
uno al empezar (si alguno ya no aplica, dilo y sigue). Contrato del front: `frontend/features/48-feature-review-fixes.md` (otro agente en paralelo;
no toques el front). Lee `.claude/CHECKPOINTS.md` (R1, R3, R5).

## 1. ALTA (R1): un admin puede borrar archivos de otro proyecto
- `PATCH /api/v1/projects/me` hace `merged = {**existing, **body.settings}` y deja guardar cualquier clave en `settings`, incluida `logo_url`, sin
  validarla (`app/api/v1/projects.py`, bloque de ajustes). `_delete_logo_file` (~linea 100) acepta cualquier ruta que empiece por `/uploads/` y solo comprueba
  que quede bajo `UPLOAD_DIR`, no que sea del proyecto. `POST/DELETE /me/logo` la llaman con el valor guardado, y `GET /setup/branding` publica el
  `logo_url` completo (con el UUID del proyecto), asi que un admin de otro proyecto (cualquiera obtiene uno por `/setup`) puede borrar el logo ajeno.
- Arreglo (defensa en profundidad, las dos):
  a) `PATCH /projects/me`: la clave `logo_url` en `settings` solo se acepta con `null` (quita el logo y su archivo, igual que `DELETE /me/logo`) o con una
     ruta EXACTAMENTE de la forma `/uploads/<project_id del admin>/branding/<nombre de archivo simple>` (sin `..`, sin barras extra, sin
     caracteres raros, y que el valor sea igual al actual o a un archivo que exista en ese directorio de ese proyecto). Cualquier otra cosa: 422
     `{"error": {"code": "LOGO_URL_INVALID"}}` (solo `code`) sin guardar nada del PATCH. (El front hoy envia `logo_url` en el PATCH despues de subir: debe seguir
     funcionando con la ruta que devolvio el `POST /me/logo`; verifica el flujo y la prueba.) Alternativa aceptable si es mas simple y segura: ignorar la
     clave `logo_url` en el PATCH (el logo solo cambia por `POST/DELETE /me/logo`) devolviendo el valor vigente, pero entonces el front deja de enviarla; elige la que
     rompa menos y reportala.
  b) `_delete_logo_file`: exigir el prefijo `/uploads/{project_id}/branding/` del proyecto que llama (pasa el `project_id` como argumento) y usar la
     comparacion de rutas correcta de Python 3.9: `target.relative_to(base_del_proyecto)` dentro de `try` (no `str(target).startswith(str(base))`, que no
     pone separador). Una ruta de otro proyecto no se borra nunca.
- Revisa otras claves de `settings` que alguien pueda usar para apuntar a archivos o a datos ajenos, y reporta.

## 2. MEDIA: `GET /api/v1/setup/branding` ignora el proyecto
Hoy hace `WHERE is_active = 1 LIMIT 1` sin `ORDER BY` y sin `project_id`: devuelve la marca del primer proyecto activo a cualquier widget. Arreglo: acepta la clave
publica del proyecto con el MISMO mecanismo que ya usan los demas endpoints publicos del widget (revisa como lo mandan `login`/`register`/`setup status`: cabecera o
parametro; el front la agrega en paralelo, contrato: la misma que ya usa el widget). Con clave valida devuelve SOLO la marca de ese proyecto; sin clave (widgets
viejos) conserva el comportamiento anterior pero determinista (`ORDER BY created_at ASC, id ASC`); con clave desconocida o inactiva devuelve la misma forma vacia
(todos los campos `null`), sin distinguir los casos (R3: sin pistas de enumeracion). No expongas mas de lo que hoy se expone. La ruta del logo se queda como esta.
Documentalo y agrega pruebas de dos proyectos (cada clave ve su marca, nunca la del otro).

## 3. BAJA: `role_names` por `PATCH /projects/me` sin evento de auditoria
`PUT /projects/role-names` registra `KIND_ROLE_NAMES_CHANGED`; cambiar `role_names` por `PATCH /projects/me` hace el broadcast pero no registra el evento. Haz que
las dos vias registren el mismo evento (misma carga, sin contenido libre) cuando los nombres cambian de verdad.

## 4. BAJA: migracion 020 no es atomica ante un corte
`migrations/020_wallet_operations.sql` tiene 3 `ALTER` y el `skip-if` solo mira la columna `operation`; si el proceso muere tras el primero, las otras dos columnas no
se crean nunca. Un `skip-if` por columna (o sentencias separadas, segun el formato que acepte `run_migrations`: verifica en `app/core/startup.py`), conservando el
resultado final identico en bases que ya la aplicaron. Prueba: una base parcial (solo la primera columna) termina completa; una completa no cambia; ejecutar dos
veces no falla. `019` y `021` estan bien.

## Fuera de alcance (no lo hagas, solo mencionalo si lo ves)
Dividir `orders.py` o `projects.py`, el registro generico de ajustes, VALIDATION_ERROR 400 vs 422, y la tabla de calificaciones/historial de ordenes (eso va con el
diseno de reputacion).

## Docs y pruebas
`guide_ai.py`, `guide_reference.py` (EN y ES), `README.md` (EN y ES) al dia con lo que cambie (codigo `LOGO_URL_INVALID` si lo usas, branding por clave). Cero em dash,
CRLF y BOM conservados. Pruebas por cada punto (incluido el intento de borrar un archivo de otro proyecto con un `logo_url` ajeno y con `..`). Suite completa verde
(lanzala en segundo plano, unos 12 minutos), import de `socket_app` OK. Sin servidores, sin commit, sin tocar `backend/data`. Python 3.9.
