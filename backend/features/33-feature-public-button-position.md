# b33: Posicion por defecto del boton de chat en el endpoint publico de marca

Contexto: `projects.settings.position` (esquina del boton flotante) se guarda desde Ajustes pero nadie la lee. Pasa a ser la
posicion POR DEFECTO del proyecto; cada usuario puede elegir la suya en su dispositivo (eso es solo frontend, no hay nada de usuario en
el servidor). Mismo patron que b32 (`core/button_label.py`, `GET /setup/branding`).

## Contrato
- Valores validos: `bottom-right`, `bottom-left`, `top-right`, `top-left` (en minusculas, exactos).
- `GET /api/v1/setup/branding` agrega `position`: uno de los 4 valores si `settings.position` es un string valido tras recortar
  espacios y pasar a minusculas; `null` si falta, esta vacio, no es string o no es uno de los 4. Sin proyecto: `position: null`.
  Los campos existentes (`logo_url`, `project_name`, `button_label`) no cambian. Sin cambios de auth ni rate limit.
- `PATCH /projects/me` con `settings.position` presente: debe ser un string de los 4 valores (se normaliza recortando y a
  minusculas al guardar); si no, 422 `{"error": {"code": "POSITION_INVALID"}}` sin `message` (regla R3, igual que
  `BUTTON_LABEL_INVALID`), y no se guarda nada del PATCH. `null` o cadena vacia quitan la clave (vuelve a "sin valor del proyecto").
  Un PATCH sin la clave no la toca. Solo admin, como hoy. Sin socket ni evento de seguridad.
- Revisa los datos y tests existentes: si algun test o dato de ejemplo guarda otra posicion, ajustalo y reportalo. Posiciones
  invalidas ya guardadas en la DB no deben romper nada: el GET las devuelve como `null`.

## Docs
`backend/app/guide_ai.py`, `backend/app/guide_reference.py` (EN y ES) y `backend/README.md` (EN y ES, tabla de codigos con
`POSITION_INVALID`). Cero em dash. CRLF: conserva los saltos de linea de cada archivo.

## Pruebas
Marca con cada posicion valida, mayusculas y espacios (normaliza), invalida, vacia, no string, sin proyecto, campos existentes
intactos; PATCH valida (se guarda normalizada), invalida (422 solo codigo, no guarda nada del resto), null y vacia quitan la clave,
sin la clave no toca, permisos (403 agent y client, 401 sin sesion). Suite completa verde, import de `socket_app` OK. Python 3.9
(`Optional[X]`). Sin servidores, sin commit, sin tocar `backend/data`.
