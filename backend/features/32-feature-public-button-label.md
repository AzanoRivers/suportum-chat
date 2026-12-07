# b32: Etiqueta del boton de chat en el endpoint publico de marca

Contexto: `projects.settings.button_label` (texto del boton flotante del chat) se guarda desde Ajustes, pero ningun consumidor
lo lee. El widget necesita leerlo ANTES de iniciar sesion, igual que el logo y el nombre del proyecto.

## Contrato
- `GET /api/v1/setup/branding` (publico, sin cambios de auth ni de rate limit) agrega el campo `button_label`:
  - `string` si `settings.button_label` es un texto no vacio tras recortar espacios; se devuelve recortado.
  - `null` si no existe, esta vacio, solo espacios o no es string.
  - Se devuelve como maximo 60 caracteres (limite del campo en el frontend); si el guardado excede 60, se recorta a 60.
- Sin proyecto: `{"logo_url": null, "project_name": null, "button_label": null}`.
- Los campos existentes (`logo_url`, `project_name`) no cambian.
- Validacion de escritura: `PATCH /projects/me` ya guarda `settings` libre. Agregar validacion de `button_label` si no existe:
  debe ser string, recortada, maximo 60 caracteres, sin caracteres de control ni `<` `>`; vacio equivale a "quitar" (se guarda
  vacio o se elimina la clave, a decision tuya, pero GET devuelve null). Error 422 con codigo `BUTTON_LABEL_INVALID` y mensaje claro
  (ver como se hizo `ROLE_NAME_INVALID` en `core/role_names.py` y su registro de errores/README). Un cambio de `button_label` NO
  requiere socket. Reutiliza el patron de eventos de seguridad solo si encaja; no es obligatorio.

## Docs
- `backend/app/guide_ai.py` (descripcion del endpoint de marca) y `backend/README.md` (EN y ES, incluida la tabla de codigos de error si
  se agrega `BUTTON_LABEL_INVALID`).

## Pruebas
Marca con etiqueta, sin etiqueta, vacia, con espacios, no string, mas de 60 (recorta), sin proyecto; validacion en PATCH (valida,
invalida por largo, por `<`, por control, vacia); los campos existentes intactos. Suite completa verde. Python 3.9 (`Optional[X]`), sin
em dash, sin servidores, sin commit, sin tocar `backend/data`.
