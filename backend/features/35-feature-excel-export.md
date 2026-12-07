# b35: Exportar a Excel (ordenes, movimientos de wallet y cuentas de wallet)

Solo admin y agente. El archivo se genera en el backend (R5: los datos salen del servidor con permisos y filtro por `project_id`;
el front solo descarga). Formato real `.xlsx`.

## Dependencia
`xlsxwriter` (Python puro, sin wheels nativas, sirve en ARM64 y Python 3.9). Instalar con `pip install xlsxwriter` en el venv y
anotarla en `requirements.txt` siguiendo la convencion que YA usa ese archivo (`nombre>=X` con la version que resolvio pip, en la
seccion que corresponda; no re-generar el archivo con `pip freeze`, conserva su formato y codificacion). Anotar en el reporte que el
VPS necesita `pip install -r requirements.txt` al desplegar.

## Endpoints (todos GET, sin limit/offset)
- `GET /api/v1/orders/export`: MISMOS filtros y orden que `GET /orders` (`status`, `type`, `priority`, `assignment`, `source`, `q`,
  `payment_state`, `sort`, `dir`, `client_id`, `agent_id`) con las MISMAS reglas y validaciones, factorizando la construccion del
  WHERE en una funcion compartida (no copiar y pegar). Declarar la ruta ANTES de `/{order_id}`. Solo `admin` y `agent`
  (`require_role`); `client` recibe 403 FORBIDDEN. Exporta TODAS las filas que cumplen los filtros (no una pagina).
- `GET /api/v1/wallet/entries/export`: mismos filtros que `GET /wallet/entries` (`kind`, `operation`, `currency`, `order_id`, `q`,
  `from`, `to`, `sort`, `dir`, `user_id`). Cuenta propia para admin y agente; `user_id` ajeno solo admin (misma regla actual: 404 si
  no es admin o la cuenta no existe en el proyecto). `client` recibe 403.
- `GET /api/v1/wallet/accounts/export`: mismos filtros que `GET /wallet/accounts` (`role`, `q`). Solo admin (igual que el listado).
- Parametro `lang` (`es` | `en`, validado con la constante de idiomas de `app/core/role_names.py`; ausente o invalido cae a `en`):
  idioma de los encabezados, de las etiquetas de estado, prioridad y operacion, y de los nombres de rol (los nombres personalizados
  de b34 para ese idioma, con el nombre por defecto si no hay). Los textos fijos viven en un modulo nuevo `app/core/exports.py`
  (diccionarios es y en), no en el front.
- Respuesta: `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment` con nombre
  `suportum-<recurso>-YYYY-MM-DD.xlsx` (UTC), `Cache-Control: no-store`. El archivo se arma en memoria y la generacion corre fuera
  del loop (`run_in_threadpool`) porque hay un solo worker.
- Tope de filas `MAX_EXPORT_ROWS = 10000` (constante en `exports.py`). Si hay mas, 422 `{"error": {"code": "EXPORT_TOO_LARGE"}}`
  (solo `code`, regla R3) y no se genera nada: el usuario debe afinar filtros. Sin filas, el archivo se genera solo con encabezados.
- Rate limit por usuario con la infraestructura de `app/core/rate_limit.py` (por ejemplo 10 exportaciones por minuto); al pasarse,
  la respuesta de rate limit existente del proyecto.
- Evento de seguridad nuevo `data_exported` (severidad `info`): quien (`user_id`), recurso (`orders` | `wallet_entries` |
  `wallet_accounts`), cantidad de filas y la IP. Nunca los filtros con texto libre ni el contenido. Registrarlo solo si el archivo se
  genero.

## Contenido de las hojas (una hoja por archivo)
- Orders: Id (`ORD-xxxxxxxx`), titulo, tipo, estado, prioridad, importe y moneda si existen en `details`, cliente, agente, origen,
  estado de pago (solo staff, ya lo es), email del cliente, referencia externa, creada, actualizada, entrega estimada. Toma de
  `_view_for_role`/`ORDER_SELECT` lo que ya ve el staff; no agregues campos que el listado no devuelva a staff.
- Wallet entries: fecha, tipo (activo/pasivo), operacion, importe, moneda, concepto, orden (titulo o id si existe).
- Wallet accounts: usuario, email, rol (con nombre personalizado del idioma), y una columna por moneda con movimientos (balance);
  una fila por cuenta. Define las columnas de moneda a partir de las monedas presentes en las filas exportadas.
- Importes como NUMEROS (unidades mayores, respetando como guarda el proyecto los montos: lee `wallet.py` y como formatea el front
  para no equivocarte con centavos), fechas como fechas reales de Excel (UTC) con formato. Encabezado en negrita, primera fila
  inmovilizada, autofiltro, anchos de columna razonables.
- SEGURIDAD de la hoja: ningun texto de usuario puede convertirse en formula. Escribir TODO texto con `write_string` (y usar
  `strings_to_formulas: False`, `strings_to_numbers: False`, `strings_to_urls: False` en el Workbook) y ademas, por si el archivo se
  reexporta a CSV, anteponer `'` a textos que empiecen por `=`, `+`, `-`, `@`, tab o retorno. Cubrir con pruebas.

## Docs
`backend/app/guide_ai.py`, `backend/app/guide_reference.py` (EN y ES), `backend/README.md` (EN y ES: endpoints, `lang`, tope,
`EXPORT_TOO_LARGE`, rate limit, evento). Cero em dash. CRLF: conserva los saltos de linea de cada archivo.

## Pruebas
Permisos de los tres (admin y agente 200, client 403, sin sesion 401, accounts solo admin 403 agente), filtros iguales al listado
(mismas filas que `GET /orders` con los mismos parametros, `assignment=mine` solo las del agente en cualquier estado), aislamiento
por proyecto (nunca filas de otro), `user_id` ajeno solo admin, `lang` es y en y valor invalido, `EXPORT_TOO_LARGE` (baja el tope
con monkeypatch), archivo valido (abrelo con `zipfile`/XML o con `openpyxl` si ya esta en el entorno de pruebas; si no, parsea
`xl/worksheets/sheet1.xml`) con encabezados y filas esperadas, inyeccion de formulas, sin filas, evento sin contenido, rate limit,
nombres de rol personalizados por idioma en accounts. Suite completa verde, import de `socket_app` OK. Python 3.9 (`Optional[X]`).
Sin servidores, sin commit, sin tocar `backend/data`.
