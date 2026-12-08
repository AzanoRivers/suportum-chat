# b41: Cerrar el robo de sesion entre sitios (refresh ligado al sitio de origen)

## Problema (confirmado leyendo el codigo)
- `app/core/cors.py` (`DynamicCORSMiddleware`) responde a CUALQUIER `Origin` reflejandolo con `Access-Control-Allow-Credentials: true`.
- La cookie `refresh_token` (HttpOnly, `Secure`, `SameSite=None`) la usan `POST /api/v1/auth/refresh` y `GET /api/v1/auth/session` (`_renew_from_cookie` en
  `app/api/v1/auth.py`) para emitir un access token nuevo, SIN comprobar de que sitio viene la peticion.
- Efecto: un sitio cualquiera puede hacer `fetch(<api>/api/v1/auth/refresh, {credentials: 'include'})` desde el navegador de un visitante con sesion abierta (en navegadores
  que aun envian cookies de terceros, como Chrome), leer la respuesta (el CORS se lo permite) y quedarse con un access token de esa cuenta (admin incluido) y renovarlo.
- El interruptor `enforce_domain` y el dominio vinculado solo se comprueban en login, registro, verify y el handshake del socket: NO cubren el refresh, y con el interruptor apagado
  la lista de dominios no sirve de defensa. La correccion debe funcionar con el interruptor encendido o apagado.

## Arreglo: la cookie queda ligada al sitio donde se inicio la sesion
1. **Sitio de origen normalizado:** funcion pura nueva (modulo nuevo `app/core/origin.py`, estilo de `button_position.py`, no lanza, `Optional[X]` por Python 3.9)
   `normalize_origin(value) -> Optional[str]`: del encabezado `Origin` devuelve `esquema://host[:puerto]` en minusculas, sin barra final ni ruta, sin puerto por defecto (80 en
   http y 443 en https), solo `http` y `https`; `None` para vacio, `"null"`, otros esquemas, texto raro o con ruta/consulta/usuario.
2. **Al iniciar sesion** (login, registro y cualquier otro punto que emita la cookie de refresh: busca todos los `set_cookie("refresh_token"` y la emision del token) el JWT de
   refresh lleva un claim nuevo `org` con el origen normalizado de esa peticion. Si la peticion no trae `Origin` valido (cliente que no es navegador, o origen `null`), el token NO lleva `org`.
3. **Al usar la cookie** (`_renew_from_cookie`, por lo tanto `/refresh` y `/session`, y cualquier otro endpoint que lea `request.cookies.get("refresh_token")`, como logout si
   corresponde: revisalo): leer el `Origin` de la peticion.
   - Sin `Origin` en la peticion (cliente que no es navegador o una lectura del mismo origen): se permite como hoy. Un navegador SIEMPRE manda `Origin` en una peticion entre sitios
     que pueda leer la respuesta, y la pagina no puede quitarlo ni falsificarlo.
   - Con `Origin`: el token debe llevar `org` y ser IGUAL al origen normalizado de la peticion. Si no lleva `org` (token anterior a este cambio o emitido sin origen) o es distinto
     o el origen no es normalizable: rechazar con el MISMO error que una cookie ausente o vencida (`401 AUTH_REFRESH_EXPIRED`, solo `code`, R3), sin pistas de por que, sin emitir token y
     sin borrar la cookie del usuario legitimo. Registrar un evento de seguridad nuevo `refresh_origin_mismatch` (severidad `warning`, con `user_id` del token, el origen recibido
     truncado y la IP; limitado en frecuencia para no inundar `security_events`: como maximo uno por usuario y origen cada pocos minutos, sin crecer en memoria sin limite).
   - Si el refresh o la sesion rotan o reemiten la cookie, el token nuevo CONSERVA el `org` del anterior (no se reasigna al origen de quien renueva).
4. **CORS:** el reflejo del `Origin` puede quedar para las rutas con Bearer (no se autentican solo con cookie), pero para los endpoints que leen la cookie de refresh,
   ya no se puede leer la respuesta desde otro sitio porque se rechaza antes. No hagas mas cambios a `cors.py` salvo que lo exija algun caso que encuentres; reportalo.
5. **Compatibilidad:** las cookies emitidas antes del cambio dejan de servir en peticiones de navegador (el usuario inicia sesion de nuevo una vez). No hace falta migracion. Las
   respuestas y la forma de los endpoints no cambian. El widget no necesita cambios (envia `credentials: 'include'` y el navegador agrega `Origin`); verifica en `frontend/packages/suportum-chat/src`
   como maneja `AUTH_REFRESH_EXPIRED` (debe cerrar sesion limpio) y reportalo sin modificar el front.

## Docs
`guide_ai.py` (autenticacion: el refresh queda ligado al origen de inicio de sesion, comportamiento sin `Origin`, el error uniforme, el evento nuevo en `security_events`),
`guide_reference.py` (EN y ES, capitulos de autenticacion, eventos de seguridad y la nota de CORS que decia que CORS no decide nada: ajustarla con precision), `backend/README.md`
(EN y ES, seccion de CORS y sesion). Actualiza la prueba guardiana de cobertura si el catalogo de eventos cambia. Cero em dash, CRLF y BOM conservados.

## Pruebas
`normalize_origin` (mayusculas, barra final, puerto por defecto y explicito, `null`, esquema raro, ruta o consulta, vacio, `None`, espacios); login desde el origen A y refresh desde A OK;
refresh desde B 401 `AUTH_REFRESH_EXPIRED` sin cuerpo con pistas y sin emitir token; la cookie no se borra; token sin `org` y con `Origin` en la peticion es rechazado; sin `Origin` se permite;
`/session` con la cookie desde otro origen no renueva; la rotacion conserva `org`; registro tambien liga la cookie; origen `null` no liga; evento `refresh_origin_mismatch` registrado y limitado en
frecuencia; el Bearer sigue funcionando desde cualquier origen sin cookie; las pruebas existentes (TestClient sin `Origin`) siguen verdes. Suite completa verde (lanzala en segundo plano, unos 12
minutos), import de `socket_app` OK. Python 3.9. Sin servidores, sin commit, sin tocar `backend/data`.
