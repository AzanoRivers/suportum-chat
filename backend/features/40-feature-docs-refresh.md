# b40: Actualizacion de la documentacion (/guide, /guide-ai, README del backend y README del paquete)

Solo documentacion y una prueba guardiana. Sin cambios de comportamiento. La doc es TECNICA: contratos, ajustes, limites, operacion. El detalle de experiencia de
usuario (estilos del boton, insignias, sonido, modales, animaciones) NO va aqui; se queda en el CHANGELOG del paquete.

Estado de partida (revisado): cada feature de b31 a b39 ya esta en `app/guide_ai.py` (JSON de `/guide-ai`), `app/guide_reference.py` (capitulos EN y ES de `/guide`) y
`backend/README.md`. Lo que falta o esta viejo:

## 1. `/guide-ai` (`app/guide_ai.py`) y `/guide` (`app/guide.py`, `app/guide_reference.py`)
Agregar, siempre en los DOS (JSON y HTML, y el HTML en EN y ES, con su entrada en el menu lateral y respetando como `guide.py` arma capitulos y navegacion):
1. **Catalogo de ajustes del proyecto** (`projects.settings`): una tabla por clave con tipo y formato, validacion y limites, codigo de error, si es publica (y en que campo de
   `GET /setup/branding` sale) o solo admin, y por que endpoint se cambia (`PATCH /projects/me` `settings.<clave>`, `PUT /projects/role-names`, `POST/DELETE /projects/me/logo`).
   Claves: `theme`, `button_label`, `position`, `button_style`, `home_title`, `role_names`, `wallet_currency`, `logo_url`, `language`, y toda otra que encuentres leyendo el
   codigo (modo mantenimiento, `enforce_domain`, etc.: verificalas en `app/api/v1/projects.py`, `app/core/*.py` y `app/api/v1/setup.py`, no te fies de esta lista). Indicar cuales NO se
   validan hoy (por ejemplo `language`) y que `PATCH /projects/me` acepta otras claves sin validar (dato a conocer). Incluir la nota de precedencia con las props del widget
   (etiqueta, posicion, tema, estilo y titulo: el valor del proyecto manda sobre la prop; el tema personal de la cuenta manda sobre el del proyecto).
2. **Catalogo de limites de peticiones** (rate limits): tabla con clave del limite, tope, ventana y respuesta (429 `RATE_LIMITED`, `Retry-After`), sacada del codigo real
   (`app/core/rate_limit.py` y todos sus usos: exportacion, preferencias, registro de proyecto por IP, registro de usuarios y captcha, clave de servidor de pagos, login, etc.). Con
   archivo y funcion de origen en tu reporte, no en el documento publico.
3. **Catalogo de eventos de seguridad**: lista de tipos (`KIND_*` de `app/core/security_events.py`), severidad, cuando se emiten y que datos llevan (sin contenido libre), incluidos
   `data_exported` y `role_names_changed`.
4. **Operacion y actualizacion**: las migraciones corren solas al arrancar (`run_migrations`, `skip-if`, ahora varios bloques por script; la 019 a la 021 son las recientes), reiniciar el
   servicio, `pip install -r requirements.txt` (hoy suma `xlsxwriter`), el parametro `api_key` de `GET /setup/branding`, copias de seguridad de `backend/data` antes de actualizar.
   Verifica la seccion de despliegue del README y deja una sola version coherente.
5. **Cobertura de rutas**: escribe (en el scratchpad de la sesion, no en el repo) un script que liste todas las rutas HTTP registradas en la app (`app.routes`) y las compare con las
   que documenta `guide_ai.py` en `endpoints`; agrega las que falten (nombre, metodo, ruta, rol, descripcion, errores) y reporta cuales eran. Haz lo mismo con los eventos de Socket.IO que el
   servidor emite o escucha y `socketio` del JSON (por ejemplo los de roles, notas, wallet). Revisa tambien datos viejos en `meta` y `apps_by_role`.
6. Prueba guardiana nueva `tests/test_guide_coverage.py`: toda ruta registrada con prefijo `/api/v1` debe aparecer en `guide_ai.py` (lista blanca explicita y corta de excepciones, cada
   una con su motivo), y los catalogos nuevos existen en el JSON y en las dos versiones del HTML. Mensajes de fallo claros para que el siguiente que agregue una ruta sepa que documentar.

## 2. `backend/README.md` (EN y ES, sin romper el BOM ni el CRLF)
Version corta de los puntos 1 a 4 (tabla de ajustes, limites, eventos, actualizacion), con enlace a `/guide` y `/guide-ai`. Sin repetir lo que ya esta por feature.

## 3. README del paquete `frontend/packages/suportum-chat/README.md` (EN y ES) y `frontend/README.md` si repite el mismo contenido
- **Corregir lo desactualizado:** la fila de `position` dice que la ventana abierta se queda abajo a la derecha en escritorio (ya sigue la esquina del boton desde f40; la barra minimizada
  tambien); la fila de `persist` lista solo 3 claves de `localStorage` (agregar `suportum:position` y `suportum:button-style`, que ya estan en la tabla de almacenamiento); revisar el resto de
  las filas y la tabla de props contra `src/templates/FloatingWidget.tsx` (props reales) y reportar cualquier otra discrepancia.
- **Tabla "Que controla cada quien"** (precedencia por ajuste, mayor primero): etiqueta del boton, posicion, tema, estilo del boton, titulo del inicio, nombres de rol, idioma, con las
  columnas prop del sitio, valor del proyecto (admin, de que pantalla), eleccion del usuario (donde se guarda: dispositivo o cuenta) y el orden resultante. Verifica cada orden leyendo
  `lib/*.ts` (`resolveTheme`, `resolvePosition`, `resolveButtonStyle`, `resolveButtonLabel`, `resolveHomeTitle`, nombres de rol).
- **Requisitos de red y CSP para el sitio anfitrion:** primero investiga lo REAL en `src` (busca `fetch`, `XMLHttpRequest`, `io(`/socket, `new Audio`, `<img src`, `blob:`, `data:`, como se inyecta el
  CSS en el Shadow DOM: `adoptedStyleSheets` o un `<style>`, fuentes) y solo documenta lo que el codigo hace: a que origenes se conecta (API y WebSocket), que tipos de fuente de imagen y
  medios usa, si necesita `style-src 'unsafe-inline'` o no, y que el backend debe tener el origen del sitio en `CORS_ORIGINS` y respetar la validacion de dominio de la clave. Ejemplo de cabecera
  CSP minima. Si algo no se puede afirmar sin probar en navegador, dilo como "no verificado".
- **Nota de privacidad (corta):** que se guarda en el servidor por cuenta (tema personal, `preferences`) y que en el dispositivo solo hay claves `suportum:*`.
- **Peso del paquete:** el bundle ronda 1 MB por los sonidos embebidos (dato en "Limites conocidos"; verifica la cifra con `dist/` si existe).

## Reglas
Cero em dash. EN y ES completos y equivalentes. Conserva CRLF en cada archivo que lo use y el BOM del README del backend (`guide_ai.py`, `guide_reference.py` y `README.md` del backend son CRLF).
Python 3.9 (`Optional[X]`) en cualquier codigo de prueba. No cambies codigo de la aplicacion salvo textos de las guias. No toques `backend/data`. Sin servidores, sin navegador, sin commit.
La herramienta Edit convierte escapes `(guion largo)` en un em dash literal: evitalo. Corre las pruebas de las guias (`tests/test_guide*.py` y la nueva) y `python -c "from app.main import socket_app; print('OK')"`;
la suite completa NO hace falta (no hay cambios de comportamiento), pero corre cualquier prueba que lea `guide_ai.py` o `guide_reference.py`.

## Reporte final
Resultados de comandos primero; luego lo que encontraste desactualizado o ausente (rutas que faltaban, eventos de socket, datos viejos), las discrepancias de props, los requisitos CSP verificados y los
no verificados, y la lista de archivos tocados. Si el reporte se trunca, escribe primero los resultados de comandos.
