"""
Pagina publica /guide (HTML autocontenido, sin CDN ni fuentes externas). Se arma en tres piezas:
- app/guide_assets.py: CSS y JS inline (tema claro/oscuro, idioma, menu, pestanas de codigo, copiar).
- app/guide_payments.py: "Empezar en 5 minutos" y "Recibir pagos" (ingreso de ordenes), en ingles y espanol.
- app/guide_reference.py: secciones de referencia de la API (generadas con las maquinas de estado y el catalogo de comandos).
"""
import html
import re
from typing import Dict, List, Tuple

from fastapi.responses import HTMLResponse

from app.core.chat_commands import catalog as command_catalog
from app.core.machines.direct_machine import APPS_BY_ROLE
from app.core.machines.ticket_machine import TICKET_MACHINE
from app.guide_assets import CSS, JS, THEME_BOOT_JS
from app.guide_payments import BASE_URL, payment_sections, start_sections
from app.guide_reference import REFERENCE




_TEXT = {
    "en": {
        "states_title": "Ticket state machine",
        "states_intro": "The lifecycle, transitions and permissions of a ticket live in one pure state machine "
                        "(<code>app/core/machines/ticket_machine.py</code>) shared by the REST API and the sockets.",
        "all": "States", "final": "Final states (the owner cannot write, no assign or unassign)",
        "settable": "Statuses staff can set, in order", "auto": "Automatic",
        "auto_text": "<code>pending</code> on creation, and <code>pending</code> becomes <code>open</code> with the first staff reply",
        "cmd_title": "Chat commands",
        "cmd_intro": "Commands are resolved on the server, for admins (and <code>/close</code> and <code>/reopen</code>, for admins and agents). Each one runs through a command state machine "
                     "(received, resolved or literal, authorized, validated, executed or rejected) and its validation steps "
                     "run in the listed order: the first failing step decides the error code.",
        "cols": ("Command", "Arguments", "Where", "Validation steps, in order"),
        "any": "any chat", "ticket": "Support chat only", "direct": "direct chat only",
        "apps": {"client": "Client", "agent": "Agent", "admin": "Admin"},
    },
    "es": {
        "states_title": "M&aacute;quina de estados del ticket",
        "states_intro": "El ciclo de vida, las transiciones y los permisos de un ticket viven en una sola m&aacute;quina de estados pura "
                        "(<code>app/core/machines/ticket_machine.py</code>) compartida por la API REST y los sockets.",
        "all": "Estados", "final": "Estados finales (el due&ntilde;o no escribe, no se asigna ni desasigna)",
        "settable": "Estados que el staff puede fijar, en orden", "auto": "Autom&aacute;ticos",
        "auto_text": "<code>pending</code> al crear, y <code>pending</code> pasa a <code>open</code> con la primera respuesta del staff",
        "cmd_title": "Comandos de chat",
        "cmd_intro": "Los comandos los resuelve el servidor, para admins (y <code>/close</code> y <code>/reopen</code>, para admins y agentes). Cada uno recorre una m&aacute;quina de estados de comandos "
                     "(received, resolved o literal, authorized, validated, executed o rejected) y sus pasos de validaci&oacute;n "
                     "corren en el orden indicado: el primer paso que falla decide el c&oacute;digo de error.",
        "cols": ("Comando", "Argumentos", "D&oacute;nde", "Pasos de validaci&oacute;n, en orden"),
        "any": "cualquier chat", "ticket": "solo chat de Soporte", "direct": "solo chat directo",
        "apps": {"client": "Client", "agent": "Agent", "admin": "Admin"},
    },
}


def _codes(items: List[str]) -> str:
    return ", ".join("<code>%s</code>" % i for i in items)


def render_machines(lang: str) -> str:
    """HTML de la maquina del ticket y del catalogo de comandos, generado desde las propias definiciones."""
    t = _TEXT[lang]
    meta = TICKET_MACHINE.meta
    rows = "".join(
        "<tr><td><code>/%s</code></td><td><code>%s</code></td><td>%s</td><td>%s</td></tr>" % (
            c["name"], html.escape(c["usage"]) or "-", t.get(c["room"], t["any"]),
            _codes(c["steps"]),
        )
        for c in command_catalog()
    )
    head = "".join("<th>%s</th>" % col for col in t["cols"])
    return (
        "<h3>%s</h3><p>%s</p><ul>"
        "<li>%s: %s</li><li>%s: %s</li><li>%s: %s</li><li>%s: %s</li></ul>"
        "<h3>%s</h3><p>%s</p>"
        "<div class=\"table-wrap\"><table><thead><tr>%s</tr></thead><tbody>%s</tbody></table></div>"
    ) % (
        t["states_title"], t["states_intro"],
        t["all"], _codes(meta["statuses"]), t["final"], _codes(meta["final"]),
        t["settable"], _codes(meta["settable"]), t["auto"], t["auto_text"],
        t["cmd_title"], t["cmd_intro"], head, rows,
    )


def render_apps(lang: str) -> str:
    """Apps que ve cada rol, generadas desde la politica de acceso de la maquina de directos (una sola fuente de verdad)."""
    names = _TEXT[lang]["apps"]
    items = "".join(
        "<li><strong>%s</strong>: %s</li>" % (names[role], _codes(list(apps))) for role, apps in APPS_BY_ROLE.items()
    )
    return "<ul>%s</ul>" % items


# ---------------------------------------------------------------------------
# Ensamblado de la pagina
# ---------------------------------------------------------------------------

# "Para que sirve" de cada seccion de referencia (se muestra antes del detalle)
_PURPOSE = {
    "overview": ("Learn how Suportum is organised: projects, roles and the base URL.",
                 "Aprende cómo se organiza Suportum: proyectos, roles y la URL base."),
    "auth": ("Learn which credential each kind of request needs and how the chat connects in real time.",
             "Aprende qué credencial necesita cada tipo de petición y cómo se conecta el chat en tiempo real."),
    "setup": ("Create a project and check that the API is alive. The widget wizard uses these on first install.",
              "Crea un proyecto y comprueba que la API está viva. El asistente del widget las usa en la primera instalación."),
    "auth-endpoints": ("Log in, sign up, renew and close sessions, and read who you are.",
                       "Inicia sesión, regístrate, renueva y cierra sesiones, y consulta quién eres."),
    "messages": ("Read the history of a chat room over REST.", "Lee el historial de una sala de chat por REST."),
    "tickets": ("Open and follow support tickets, and move them through their states.",
                "Abre y sigue tickets de soporte, y muévelos por sus estados."),
    "orders": ("List, filter, search and manage orders, and let buyers claim their purchase with the receipt.",
               "Lista, filtra, busca y gestiona órdenes, y deja que los compradores reclamen su compra con el comprobante."),
    "users": ("Create, edit, deactivate and block people in your project. Admin only.",
              "Crea, edita, desactiva y bloquea personas de tu proyecto. Solo admin."),
    "upload": ("Send images to a chat room.", "Envía imágenes a una sala de chat."),
    "projects": ("Read and change your project settings, logo and key.", "Lee y cambia los ajustes, el logo y la clave de tu proyecto."),
    "direct": ("Talk one to one with a person of your project. Only the two people can read it.",
               "Habla uno a uno con una persona de tu proyecto. Solo las dos personas pueden leerlo."),
    "notes": ("Keep your own private notes and reorder them. Nobody else can read them.",
              "Guarda tus propias notas privadas y reordénalas. Nadie más puede leerlas."),
    "wallet": ("Read your balance and movements, pay orders (admin) and move money between accounts (admin).",
               "Consulta tu saldo y tus movimientos, paga órdenes (admin) y mueve dinero entre cuentas (admin)."),
    "socketio": ("Receive messages, tickets and orders in real time and send events from the client.",
                 "Recibe mensajes, tickets y órdenes en tiempo real y envía eventos desde el cliente."),
    "settings": ("Every option an admin can set on a project: type, limits, error code, who sees it and how it combines with the widget props.",
                 "Cada opción que un admin puede fijar en un proyecto: tipo, límites, código de error, quién la ve y cómo se combina con las props del widget."),
    "rate-limits": ("Know how many requests each endpoint allows, per what, and what you get when you go over.",
                    "Conoce cuántas peticiones permite cada endpoint, por qué clave y qué recibes al pasarte."),
    "security-events": ("What the security log records, how serious each event is, when it is written and what its payload carries.",
                        "Qué registra el log de seguridad, qué tan grave es cada evento, cuándo se escribe y qué datos lleva."),
    "operations": ("Update the server: automatic migrations, restart, new dependencies, backup of the data and the public branding by key.",
                   "Actualiza el servidor: migraciones automáticas, reinicio, dependencias nuevas, copia de los datos y el branding público por clave."),
    "errors": ("Look up what an error code means.", "Consulta qué significa un código de error."),
}

_UI = {
    "en": {
        "title": "Suportum API and payments guide",
        "sub": "Connect your website to Suportum in minutes: get paid orders into your support app in real time, and use the full REST and Socket.IO reference.",
        "cta1": "Get started in 5 minutes", "cta2": "Receive payments", "cta3": "API reference",
        "meta": 'Version 1 &middot; REST + Socket.IO &middot; <a href="/guide-ai">Guide for AI (JSON)</a>',
        "g_start": "Start", "g_pay": "Receive payments", "g_ref": "API reference",
        "expand": "Expand all", "collapse": "Collapse all", "skip": "Skip to content",
        "foot": "Suportum by AzanoLabs. This page is public and needs no login.",
    },
    "es": {
        "title": "Guía de la API y de pagos de Suportum",
        "sub": "Conecta tu sitio web con Suportum en minutos: recibe órdenes pagadas en tu app de soporte en tiempo real y consulta la referencia completa de REST y Socket.IO.",
        "cta1": "Empezar en 5 minutos", "cta2": "Recibir pagos", "cta3": "Referencia de la API",
        "meta": 'Versión 1 &middot; REST + Socket.IO &middot; <a href="/guide-ai">Guía para IA (JSON)</a>',
        "g_start": "Empezar", "g_pay": "Recibir pagos", "g_ref": "Referencia de la API",
        "expand": "Desplegar todo", "collapse": "Plegar todo", "skip": "Saltar al contenido",
        "foot": "Suportum de AzanoLabs. Esta página es pública y no pide iniciar sesión.",
    },
}

_TOKEN = re.compile(r"<div\b|</div>")


def _fold_endpoints(markup: str) -> str:
    """Convierte cada `<div class="endpoint">` en una tarjeta plegable <details> con su cabecera como <summary>."""
    out: List[str] = []
    pos = 0
    marker = '<div class="endpoint"'
    while True:
        start = markup.find(marker, pos)
        if start < 0:
            out.append(markup[pos:])
            break
        out.append(markup[pos:start])
        depth = 0
        end = -1
        for m in _TOKEN.finditer(markup, start):
            depth += 1 if m.group(0) == "<div" else -1
            if depth == 0:
                end = m.end()
                break
        if end < 0:
            out.append(markup[start:])
            break
        block = markup[start:end]
        head_start = block.find('<div class="endpoint-header">')
        if head_start < 0:
            out.append(block)
            pos = end
            continue
        head_end = block.find("</div>", head_start)
        header = block[head_start + len('<div class="endpoint-header">'):head_end]
        rest = block[head_end + len("</div>"):]
        rest = rest[: rest.rfind("</div>")]  # cierra el div exterior del endpoint
        out.append('<details class="endpoint"><summary>%s</summary><div class="endpoint-body">%s</div></details>' % (header, rest))
        pos = end
    return "".join(out)


def _reference_section(lang: str, name: str, body: str) -> Tuple[str, str]:
    """(titulo para el indice, html de la seccion) con "para que sirve" y los endpoints plegables."""
    ui = _UI[lang]
    title_match = re.search(r"<h2>(.*?)</h2>", body, re.S)
    title = title_match.group(1) if title_match else name
    purpose = _PURPOSE.get(name, ("", ""))[0 if lang == "en" else 1]
    inject = ""
    if purpose:
        inject += '<p class="purpose">%s</p>' % purpose
    folded = _fold_endpoints(body)
    if 'class="endpoint"' in folded:
        inject += '<div class="expand-all"><button type="button" data-expand="open">%s</button><button type="button" data-expand="close">%s</button></div>' % (
            ui["expand"], ui["collapse"],
        )
    if title_match:
        folded = folded.replace(title_match.group(0), title_match.group(0) + inject, 1)
    return title, '<section id="%s-%s">%s</section>' % (lang, name, folded)


def _hero(lang: str) -> str:
    ui = _UI[lang]
    return (
        '<div class="hero"><h1>%s</h1><p>%s</p><div class="hero-actions">'
        '<a class="btn btn-primary" href="#%s-quickstart">%s</a>'
        '<a class="btn btn-cyan" href="#%s-pay-overview">%s</a>'
        '<a class="btn" href="#%s-reference-start">%s</a></div>'
        '<div class="hero-meta"><span>%s</span><span><code>%s</code></span></div></div>'
    ) % (ui["title"], ui["sub"], lang, ui["cta1"], lang, ui["cta2"], lang, ui["cta3"], ui["meta"], BASE_URL)


def _nav_group(lang: str, title: str, items: List[Tuple[str, str]]) -> str:
    links = "".join('<a href="#%s-%s">%s</a>' % (lang, sid, label) for sid, label in items)
    return '<div class="side-group"><p class="side-title">%s</p>%s</div>' % (title, links)


_PRE_OPEN = re.compile(r"<pre(?![^>]*tabindex)([^>]*)>")
_WRAP_OPEN = '<div class="table-wrap">'


def _make_scrollers_focusable(markup: str, lang: str) -> str:
    """Los `pre` y las tablas con scroll horizontal reciben foco de teclado (tabindex, role y nombre accesible)."""
    code_label, table_label = ("Ejemplo de código", "Tabla") if lang == "es" else ("Code sample", "Table")
    markup = _PRE_OPEN.sub(lambda m: '<pre tabindex="0" role="region" aria-label="%s"%s>' % (code_label, m.group(1)), markup)
    return markup.replace(_WRAP_OPEN, '<div class="table-wrap" tabindex="0" role="region" aria-label="%s">' % table_label)


def _language_block(lang: str) -> str:
    ui = _UI[lang]
    start = start_sections(lang)
    pay = payment_sections(lang)
    reference = [(name, _reference_section(lang, name, body)) for name, body in REFERENCE[lang]]

    parts: List[str] = [_hero(lang)]
    parts.append('<div class="chapter"><h2>%s</h2></div>' % ui["g_start"])
    parts.extend(sec[2] for sec in start)
    parts.append('<div class="chapter"><h2>%s</h2></div>' % ui["g_pay"])
    parts.extend(sec[2] for sec in pay)
    parts.append('<div class="chapter" id="%s-reference-start"><h2>%s</h2></div>' % (lang, ui["g_ref"]))
    parts.extend(sec[1] for _name, sec in reference)
    parts.append('<p class="foot">%s</p>' % ui["foot"])
    return _make_scrollers_focusable("".join(parts), lang)


def _nav(lang: str) -> str:
    ui = _UI[lang]
    start = start_sections(lang)
    pay = payment_sections(lang)
    reference = [(name, _reference_section(lang, name, body)[0]) for name, body in REFERENCE[lang]]
    groups = (
        _nav_group(lang, ui["g_start"], [(sid, label) for sid, label, _h in start])
        + _nav_group(lang, ui["g_pay"], [(sid, label) for sid, label, _h in pay])
        + _nav_group(lang, ui["g_ref"], reference)
    )
    return '<nav class="side-nav" data-lang="%s" aria-label="%s"%s>%s</nav>' % (
        lang, "Contents" if lang == "en" else "Contenido", "" if lang == "en" else " hidden", groups,
    )


def build_guide_html() -> str:
    shell_head = (
        '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />'
        '<meta name="viewport" content="width=device-width, initial-scale=1" />'
        "<title>Suportum: API and payments guide</title>"
        '<meta name="description" content="Suportum guide: receive paid orders from your website and use the REST and Socket.IO API." />'
        "<script>" + THEME_BOOT_JS + "</script>"
        "<style>" + CSS + "</style></head>"
    )
    topbar = (
        '<a class="skip" href="#main">Skip to content / Saltar al contenido</a>'
        '<header class="topbar">'
        '<button type="button" class="btn-icon" id="menu-btn" aria-expanded="false" aria-controls="sidebar">&#9776; Menu</button>'
        '<a class="brand" href="#"><span class="brand-mark" aria-hidden="true">S</span><span class="brand-name">Suportum</span></a>'
        '<div class="seg" role="group" aria-label="Language / Idioma">'
        '<button type="button" data-set-lang="en" aria-pressed="true">EN</button>'
        '<button type="button" data-set-lang="es" aria-pressed="false">ES</button></div>'
        '<button type="button" class="btn-icon" id="theme-btn" aria-pressed="false">'
        '<span data-theme-label="light">&#9728; Light</span><span data-theme-label="dark" hidden>&#9790; Dark</span></button>'
        "</header>"
    )
    layout = (
        '<div class="layout"><aside class="sidebar" id="sidebar">' + _nav("en") + _nav("es") + "</aside>"
        '<main id="main">'
        '<div id="lang-en" class="lang-content visible">' + _language_block("en") + "</div>"
        '<div id="lang-es" class="lang-content">' + _language_block("es") + "</div>"
        "</main></div>"
    )
    return shell_head + "<body>" + topbar + layout + "<script>" + JS + "</script></body></html>"


_PAGE_CACHE: Dict[str, str] = {}


def _render_page() -> str:
    return (
        build_guide_html().replace("__GUIDE_MACHINES_EN__", _make_scrollers_focusable(render_machines("en"), "en"))
        .replace("__GUIDE_MACHINES_ES__", _make_scrollers_focusable(render_machines("es"), "es"))
        .replace("__GUIDE_APPS_EN__", render_apps("en"))
        .replace("__GUIDE_APPS_ES__", render_apps("es"))
    )


def get_guide() -> HTMLResponse:
    """La pagina es estatica (sale del codigo): se arma una sola vez por proceso y se reutiliza en cada peticion."""
    content = _PAGE_CACHE.get("html")
    if content is None:
        content = _render_page()
        _PAGE_CACHE["html"] = content
    return HTMLResponse(content=content)
