# f41: Boton de exportar a Excel (Ordenes y Wallet) y filtro "Asignadas a mi"

Contrato backend: `backend/features/35-feature-excel-export.md` (otro agente lo implementa en paralelo; no toques backend).
El archivo lo genera el servidor; el front solo lo pide y lo descarga.

## Exportar a Excel
- Quien lo ve: solo staff (`admin` y `agent`). Cliente nunca ve el boton (no lo renderices, no solo ocultarlo con CSS).
- Ordenes: boton en la barra de filtros de ordenes (`OrderFilters`, junto a buscar y tamano de pagina), solo en modo staff. Exporta
  con los filtros y el orden ACTUALES (los mismos parametros que arma `orderQueryString`, sin `page` ni `limit`), todas las filas que
  coinciden y no solo la pagina visible. Reutiliza esa funcion de consulta (no dupliques la logica de filtros).
- Wallet movimientos: boton en la vista de movimientos de la wallet, con los filtros actuales (kind, operation, currency, q, from,
  to, sort, dir) y la cuenta que se esta viendo (propia, o la de otro usuario cuando el admin consulta una cuenta ajena: `user_id`).
  Solo staff.
- Wallet cuentas (solo admin, `WalletAccounts`): boton para exportar la lista con sus filtros (rol, busqueda). El agente no ve
  esta vista ni este boton.
- Boton: icono de Lucide (`FileSpreadsheet` o `Download`), `title` y `aria-label` "Exportar a Excel" / "Export to Excel", mismo estilo
  y tamano que las otras acciones de la barra (target de 44 px en movil). Deshabilitado si no hay resultados (total 0) o mientras
  exporta, con spinner pequeno. Debe quedar bien en movil sin romper la barra.
- Descarga: `GET` autenticado con el cliente de API existente (mismos headers de siempre, sin cookies) pidiendo el blob, mas el
  parametro `lang` con el idioma activo del widget (`es`/`en`). Reutiliza el patron de descarga de `ImageLightbox` (blob mas
  `URL.createObjectURL`) y revoca la URL al terminar. El enlace temporal de descarga se crea dentro del shadow root y se retira al
  terminar: la pagina anfitriona NO se toca (nada en `document.head`/`body`, f19). Nombre del archivo
  `suportum-<ordenes|wallet|cuentas>-YYYY-MM-DD.xlsx` en fecha local, o el que dicte el servidor si es facil de leer sin exponer
  cabeceras extra (no hace falta tocar CORS: arma el nombre en el front).
- Errores sin lanzar (resultado controlado): 422 `EXPORT_TOO_LARGE` muestra un aviso claro ("Hay demasiados resultados para
  exportar (maximo 10 000). Afina los filtros."), 429 un aviso de espera, 403 y los demas el error generico, todo con claves i18n
  `errors.*` nuevas en es y en (el backend solo manda `code`). El aviso usa el mecanismo de feedback que ya tenga cada pantalla (banner,
  toast o similar), no `alert`.
- Mientras se exporta no se bloquea el resto de la pantalla; evitar doble clic (un solo pedido en vuelo por boton). Si el usuario
  cambia de pantalla o cierra sesion a mitad, descartar el resultado sin descargar (reutiliza el patron de `requestSeq` /
  `createFetchGate` de los otros hooks).
- Logica en un hook propio (p. ej. `hooks/useExcelExport.ts`) y funciones puras en `lib/excelExport.ts` (construir la URL y el
  nombre del archivo, mapear errores a claves i18n), con pruebas. El boton es una molecula reutilizable (p. ej.
  `molecules/ExportButton.tsx`) usada en las tres pantallas.

## Filtro "Asignadas a mi" (ordenes)
El filtro YA existe: `OrderFilters` tiene la fila "Asignacion" con `Todas | Mias | Sin asignar` (solo staff) y el servidor aplica
`assignment=mine` con cualquier estado (`o.agent_id = usuario`, combinado con AND con los filtros de estado). Falta que se vea y se
entienda mejor:
- Renombrar la opcion "Mias" a "Asignadas a mi" / en: "Assigned to me" (`orders.assignment.mine`) y revisar `orders.assignment.all`
  ("Todas") y `unassigned` ("Sin asignar") para que lean bien juntas. Title Case en espanol en etiquetas de campo. Si hay otro lugar
  donde se use `orders.assignment.mine`, que siga leyendo bien.
- Hacerlo visible sin abrir el panel: un chip/boton de acceso rapido "Asignadas a mi" en la barra de filtros (junto al contador de
  filtros aplicados o a las acciones), solo staff, que alterna `assignment` entre `mine` y `all` y se ve activo cuando esta aplicado;
  debe sumar al contador de filtros aplicados (ya lo hace `appliedOrderFilterCount`) y sincronizarse con el control segmentado del
  panel. Sin duplicar estado: usa `setAssignment` del `orderViewStore`. Respeta el espacio de la barra en movil (si no cabe, solo
  icono con `title`/`aria-label`).
- Funciona con cualquier estado (completadas, canceladas, activas...): no tocar el filtro de estados ni cambiarlo al activar este.
  Verifica por pruebas que `orderQueryString` envia `assignment=mine` y no agrega ni quita estados.
- Persistencia: igual que hoy para el resto de filtros de la vista (no agregar almacenamiento nuevo).

## Reglas
Aislamiento f19 (sin rem, sin @property, prefijo suportum-, almacenamiento solo `suportum:*`, listeners limpios), iOS (tap targets,
sin hover fuera de `@media (hover: hover)`), cero estilo inline salvo custom properties, atomico, tokens de tema (guardian de
literales de color y equivalencia de f35 con `--allow-additions`), i18n es y en completos sin em dash, nunca `throw` para flujo normal.
R5: nada de datos del negocio en el front. Sin navegador, sin servidores, sin commit. No correr `isolation-run.mjs` (lo corro yo).

## Pruebas
`lib/excelExport` (URL con los filtros actuales sin page ni limit, `lang`, nombre del archivo, mapeo de errores), lectura de fuente
de las tres pantallas (el boton solo existe en modo staff, no en cliente; `WalletAccounts` solo admin), hook (un pedido en vuelo,
descarta resultado viejo, errores controlados, revoca la URL), `orderQueryString` con `assignment=mine` sin tocar estados, claves
es/en simetricas y sin em dash, el chip alterna `mine`/`all` y suma al contador. typecheck, test, build, `node scripts/audit-css.mjs`,
equivalencia de f35 con `--allow-additions`.
