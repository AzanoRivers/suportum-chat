import html
from typing import List

from fastapi.responses import HTMLResponse

from app.core.chat_commands import catalog as command_catalog
from app.core.machines.direct_machine import APPS_BY_ROLE
from app.core.machines.ticket_machine import TICKET_MACHINE

_GUIDE_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Suportum API - Guide</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0a0a0f; color: #c9d1d9; line-height: 1.6;
    }
    a { color: #00d4ff; text-decoration: none; }
    a:hover { text-decoration: underline; }

    .header {
      background: linear-gradient(135deg, #111118 0%, #0a0a0f 100%);
      border-bottom: 1px solid #1e1e2e;
      padding: 2.5rem 2rem 2rem;
      text-align: center;
    }
    .header h1 { font-size: 2rem; color: #e8e8f0; letter-spacing: -0.5px; }
    .header p  { margin-top: 0.4rem; color: #8888a8; font-size: 0.95rem; }
    .header-links {
      margin-top: 1rem;
      display: flex; gap: 1.2rem; justify-content: center; flex-wrap: wrap;
    }
    .header-links a {
      color: #8888a8; font-size: 0.8rem; text-decoration: none;
      display: flex; align-items: center; gap: 0.3rem;
      transition: color 0.15s;
    }
    .header-links a:hover { color: #00d4ff; }
    .badge {
      display: inline-block; margin-top: 0.8rem;
      background: #003d52; color: #00d4ff; font-size: 0.75rem;
      padding: 0.2rem 0.7rem; border-radius: 20px; font-weight: 600;
      border: 1px solid #00d4ff44;
    }

    .container { max-width: 860px; margin: 0 auto; padding: 2rem 1rem 4rem; }

    .lang-picker {
      display: flex; gap: 1rem; justify-content: center; flex-wrap: wrap;
      margin-bottom: 2.5rem;
    }
    .lang-card {
      display: flex; align-items: center; gap: 0.75rem;
      background: #111118; border: 2px solid #1e1e2e; border-radius: 12px;
      padding: 0.9rem 1.5rem; cursor: pointer;
      transition: border-color 0.15s, background 0.15s;
      user-select: none; flex: 1 1 140px; max-width: 220px;
    }
    .lang-card:hover { border-color: #00d4ff; background: #14141e; }
    .lang-card.active {
      border-color: #00d4ff; background: #14141e;
      box-shadow: 0 0 0 3px rgba(0,212,255,.12);
    }
    .lang-card .flag  { font-size: 1.8rem; line-height: 1; }
    .lang-card .label { display: flex; flex-direction: column; }
    .lang-card .label strong { font-size: 0.95rem; color: #e8e8f0; }
    .lang-card .label span   { font-size: 0.75rem; color: #8888a8; }

    .lang-content         { display: none; }
    .lang-content.visible { display: block; }

    .toc {
      background: #111118; border: 1px solid #1e1e2e; border-radius: 8px;
      padding: 1.25rem 1.5rem; margin-bottom: 2.5rem;
    }
    .toc h2 {
      font-size: 0.8rem; text-transform: uppercase; letter-spacing: 1px;
      color: #8888a8; margin-bottom: 0.75rem;
    }
    .toc ol { padding-left: 1.25rem; }
    .toc li { margin: 0.25rem 0; font-size: 0.9rem; }

    section { margin-bottom: 2.5rem; }
    h2 {
      font-size: 1.2rem; color: #e8e8f0;
      border-bottom: 1px solid #1a1a24;
      padding-bottom: 0.4rem; margin-bottom: 1rem;
    }
    h3 { font-size: 1rem; color: #c8c8e0; margin: 1.25rem 0 0.5rem; }
    p, li { font-size: 0.9rem; color: #c9d1d9; }
    ul, ol { padding-left: 1.25rem; margin-top: 0.4rem; }
    li { margin: 0.2rem 0; }

    code {
      background: #111118; border: 1px solid #1e1e2e;
      border-radius: 4px; padding: 0.1rem 0.4rem;
      font-family: "SFMono-Regular", Consolas, monospace; font-size: 0.82rem;
      color: #e6edf3; word-break: break-word;
    }
    pre {
      background: #111118; border: 1px solid #1e1e2e; border-radius: 8px;
      padding: 1rem 1.25rem; overflow-x: auto; margin-top: 0.75rem;
    }
    pre code {
      background: none; border: none; padding: 0; word-break: normal;
      font-size: 0.82rem; color: #e6edf3; line-height: 1.7;
    }

    .endpoint {
      background: #111118; border: 1px solid #1e1e2e; border-radius: 8px;
      padding: 1rem 1.25rem; margin-bottom: 1rem;
    }
    .endpoint-header {
      display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem;
    }
    .method {
      display: inline-block; padding: 0.2rem 0.5rem; border-radius: 4px;
      font-size: 0.75rem; font-weight: 700; margin-right: 0.25rem;
      font-family: monospace; white-space: nowrap;
    }
    .get    { background: #0e3a20; color: #3fb950; }
    .post   { background: #001a33; color: #00d4ff; }
    .patch  { background: #2d1a00; color: #f0883e; }
    .delete { background: #3a1010; color: #ff7b72; }
    .path { font-family: monospace; font-size: 0.85rem; color: #e8e8f0; word-break: break-all; }
    .auth-badge {
      margin-left: auto; font-size: 0.72rem; padding: 0.15rem 0.5rem;
      border-radius: 12px; border: 1px solid #1e1e2e; color: #8888a8;
      white-space: nowrap;
    }
    .auth-badge.required { border-color: #00d4ff44; color: #00d4ff; }
    .auth-badge.admin    { border-color: #f0883e66; color: #f0883e; }

    .table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; margin-top: 0.75rem; }
    table {
      width: 100%; border-collapse: collapse; font-size: 0.85rem;
      min-width: 400px;
    }
    th {
      background: #111118; color: #8888a8; text-align: left;
      padding: 0.5rem 0.75rem; border-bottom: 1px solid #1e1e2e;
      font-weight: 600; font-size: 0.78rem; text-transform: uppercase;
      white-space: nowrap;
    }
    td { padding: 0.5rem 0.75rem; border-bottom: 1px solid #14141e; }
    tr:last-child td { border-bottom: none; }
    td code { font-size: 0.78rem; }

    .note {
      background: #001a33; border-left: 3px solid #00d4ff;
      border-radius: 0 6px 6px 0;
      padding: 0.75rem 1rem; font-size: 0.85rem; margin-top: 0.75rem;
    }

    .role-pill {
      display: inline-block; font-size: 0.7rem; padding: 0.1rem 0.45rem;
      border-radius: 10px; font-family: monospace; font-weight: 600;
      margin-right: 0.2rem;
    }
    .role-client { background: #1a2d1a; color: #3fb950; }
    .role-agent  { background: #001a2d; color: #00d4ff; }
    .role-admin  { background: #2d1a00; color: #f0883e; }

    @media (max-width: 600px) {
      .header h1 { font-size: 1.4rem; }
      .container { padding: 1.25rem 0.75rem 3rem; }
      .lang-card { padding: 0.75rem 1rem; flex: 1 1 100%; max-width: 100%; }
      .lang-picker { flex-direction: column; align-items: stretch; }
      .endpoint-header { gap: 0.3rem; }
      .auth-badge { margin-left: 0; }
      pre { padding: 0.75rem; }
      th, td { padding: 0.4rem 0.5rem; font-size: 0.78rem; }
    }
  </style>
</head>
<body>

<div class="header">
  <h1>&#x1F4AC; Suportum API</h1>
  <p>Real-time support platform &middot; REST + Socket.IO reference</p>
  <span class="badge">v1</span>
  <div class="header-links">
    <a href="https://www.azanolabs.com/suportum" target="_blank" rel="noopener">&#x1F4E6; Product page</a>
    <a href="https://github.com/azanoRivers" target="_blank" rel="noopener">&#x1F4BB; GitHub</a>
    <a href="/guide-ai" rel="noopener">&#x1F916; AI-readable guide</a>
  </div>
</div>

<div class="container">

  <div class="lang-picker">
    <div class="lang-card active" onclick="switchLang('en', this)">
      <span class="flag">&#x1F1FA;&#x1F1F8;</span>
      <div class="label">
        <strong>English</strong>
        <span>Documentation in English</span>
      </div>
    </div>
    <div class="lang-card" onclick="switchLang('es', this)">
      <span class="flag">&#x1F1EA;&#x1F1F8;</span>
      <div class="label">
        <strong>Espa&ntilde;ol</strong>
        <span>Documentaci&oacute;n en espa&ntilde;ol</span>
      </div>
    </div>
  </div>

  <!-- ==================== ENGLISH ==================== -->
  <div id="lang-en" class="lang-content visible">

    <div class="toc">
      <h2>Contents</h2>
      <ol>
        <li><a href="#en-overview">Overview</a></li>
        <li><a href="#en-auth">Authentication</a></li>
        <li><a href="#en-setup">Setup endpoints</a></li>
        <li><a href="#en-auth-endpoints">Auth endpoints</a></li>
        <li><a href="#en-messages">Messages</a></li>
        <li><a href="#en-tickets">Tickets</a></li>
        <li><a href="#en-orders">Orders</a></li>
        <li><a href="#en-users">Users</a></li>
        <li><a href="#en-upload">Upload</a></li>
        <li><a href="#en-projects">Projects</a></li>
        <li><a href="#en-direct">Direct chats (Inbox)</a></li>
        <li><a href="#en-socketio">Socket.IO events</a></li>
        <li><a href="#en-errors">Error codes</a></li>
      </ol>
    </div>

    <section id="en-overview">
      <h2>Overview</h2>
      <p>Suportum is a multi-tenant real-time support platform. A single backend instance serves multiple independent <strong>projects</strong>. Each project has its own users, messages, tickets, and orders isolated by <code>project_id</code>.</p>
      <h3>Roles</h3>
      <ul>
        <li><span class="role-pill role-client">client</span> End user. Can chat, create tickets, and track their own orders.</li>
        <li><span class="role-pill role-agent">agent</span> Support staff. Can respond to chats, manage assigned tickets, and work the order board.</li>
        <li><span class="role-pill role-admin">admin</span> Project administrator. Full access: users, settings, all tickets and orders.</li>
      </ul>
      <h3>Base URL</h3>
      <pre><code>https://chat.azanolabs.com</code></pre>
    </section>

    <section id="en-auth">
      <h2>Authentication</h2>
      <p>Most endpoints require a short-lived <strong>JWT access token</strong> obtained via <code>POST /api/v1/auth/login</code> or <code>POST /api/v1/auth/register</code>.</p>
      <pre><code>Authorization: Bearer &lt;access_token&gt;</code></pre>
      <p>Access tokens expire after 15 minutes. Use the refresh endpoint to renew without re-login.</p>
      <h3>Project API key</h3>
      <p>Login and register endpoints require the project <code>api_key</code> in the request body. This identifies which project the user belongs to. The API key is a <strong>public project identifier</strong>, not a secret: it is safe to embed it in client-side code. Data access always requires valid user credentials on top of it.</p>
      <h3>Socket.IO namespace</h3>
      <p>The Socket.IO connection uses the <code>api_key</code> as the namespace:</p>
      <pre><code>io("https://chat.azanolabs.com/&lt;api_key&gt;", {
  auth: { token: "&lt;access_token&gt;" },
  transports: ["websocket"]
})</code></pre>
      <p>Public endpoints (no auth required): <code>GET /guide</code>, <code>GET /guide-ai</code>, <code>GET /api/v1/setup/health</code>, <code>GET /api/v1/setup/branding</code>, <code>GET /api/v1/setup/check-slug/{slug}</code>.</p>
    </section>

    <section id="en-setup">
      <h2>Setup endpoints</h2>
      <p>Used by the widget wizard on first installation. Rate-limited to 3 project creations per IP per 24 hours.</p>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/setup</span>
          <span class="auth-badge">public</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Create a new project. Returns the <code>api_key</code> used in all subsequent requests.</p>
        <pre><code>{
  "name": "My Support Project",
  "admin_email": "admin@example.com",
  "admin_username": "admin",
  "admin_password": "min8chars",
  "language": "en",          // "en" | "es"
  "slug": "my-project",      // optional, auto-generated from name if absent
  "logo_data": "data:image/png;base64,..."  // optional
}</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Response: <code>{ api_key, project_id, admin: { user_id, username } }</code></p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/setup/health</span>
          <span class="auth-badge">public</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">API liveness check. Response: <code>{ status: "ok", version: "1.0.0" }</code></p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/setup/check-slug/{slug}</span>
          <span class="auth-badge">public</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Check if a project slug is available. Response: <code>{ available: boolean }</code></p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/setup/branding</span>
          <span class="auth-badge">public</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Returns the project logo and name for the login screen. Response: <code>{ logo_url, project_name }</code></p>
      </div>
    </section>

    <section id="en-auth-endpoints">
      <h2>Auth endpoints</h2>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/auth/login</span>
          <span class="auth-badge">public</span>
        </div>
        <pre><code>{ "api_key": "sproj_...", "email": "user@example.com", "password": "..." }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Response: <code>{ access_token, role, user_id, project_id }</code>. Sets <code>refresh_token</code> HttpOnly cookie.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/auth/register</span>
          <span class="auth-badge">public</span>
        </div>
        <pre><code>{ "api_key": "sproj_...", "email": "...", "username": "...", "password": "...", "captcha_id": "...", "captcha_answer": "17" }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Registers a new user with role <code>client</code>. Same response shape as login. Protected by a server-validated sum captcha and creation limits. Any block answers <code>429 RATE_LIMITED</code> with a coarse <code>Retry-After</code> (30 to 300 s), the same for every cause. Any captcha failure answers <code>400 CAPTCHA_INVALID</code> with a fresh <code>error.captcha</code> challenge ready to draw (the old id is dead).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/auth/captcha</span>
          <span class="auth-badge">public</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Drawing challenge for the sign-up sum: <code>{ captcha_id, width: 220, height: 80, strokes: [[[x, y], ...]], noise: [[[x, y], ...]], expires_in }</code>. Paint <code>strokes</code> and <code>noise</code> as polylines on a canvas; the user types the sum result. Single use, 120 s. The text never travels. Limited per IP (<code>RATE_LIMITED</code>). It is a brake against simple bots, not a defence against a dedicated one.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/auth/refresh</span>
          <span class="auth-badge">cookie</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Renew the access token using the <code>refresh_token</code> cookie. No body needed. Response: new <code>{ access_token, role, user_id, project_id }</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/auth/session</span>
          <span class="auth-badge">Bearer + cookie</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Cheap session check, no database query when the access token is valid. Valid token: <code>{ valid: true, renewed: false, role, user_id, project_id }</code>. Missing or expired token with a valid <code>refresh_token</code> cookie: renews like <code>/refresh</code> and answers <code>{ valid: true, renewed: true, access_token, role, user_id, project_id }</code>. Otherwise 401 with <code>AUTH_TOKEN_EXPIRED</code>, <code>AUTH_REFRESH_EXPIRED</code> or <code>AUTH_SESSION_REVOKED</code>. The refresh cookie lifetime is <code>REFRESH_TOKEN_EXPIRE_MINUTES</code> (if set) or <code>REFRESH_TOKEN_EXPIRE_DAYS</code>. Setting <code>SESSIONS_VALID_AFTER</code> (epoch seconds) in the environment and restarting revokes every token issued before it.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/auth/logout</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Clears the refresh token cookie. Returns 204.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/auth/me</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Returns <code>{ user_id, role, project_id, username }</code> for the authenticated user.</p>
      </div>
    </section>

    <section id="en-messages">
      <h2>Messages</h2>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/messages/{room_id}</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Fetch message history for a room, same contract as the socket history (<code>user_id</code>, <code>username</code>, <code>role</code>, <code>attachment</code>). Query params: <code>before_id</code> (id of the oldest message you already have, for pagination), <code>limit</code> (default 50, max 100). Returns <code>{ room_id, messages[], has_more }</code>. Room IDs follow the pattern: <code>general</code>, <code>direct:{uid_a}:{uid_b}</code>, <code>ticket:{ticket_id}</code>.</p>
      </div>
      <div class="note">Real-time messages are delivered via Socket.IO <code>message:new</code> events, not by polling this endpoint.</div>
    </section>

    <section id="en-tickets">
      <h2>Tickets</h2>
      <p>Clients see only their own tickets. Agents see tickets assigned to them. Admins see all tickets.</p>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/tickets</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">List tickets. Query params: <code>status</code>, <code>priority</code>, <code>page</code>, <code>limit</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/tickets</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <pre><code>{ "title": "...", "description": "...", "priority": "normal" }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Priority: <code>low</code> | <code>normal</code> | <code>high</code> | <code>urgent</code>. Returns the created ticket.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/tickets/{ticket_id}</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Get a single ticket by ID.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/tickets/assignees</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Who a ticket can be assigned to with <code>/assign</code>: <code>{ assignees: [{ id, username, role }] }</code>. Active admins and agents of the project, without agents that have an active ban, admins first and then by name. Other roles get <code>FORBIDDEN</code> (403).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method patch">PATCH</span>
          <span class="path">/api/v1/tickets/{ticket_id}</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Staff changes the ticket status (any status except <code>pending</code>) and/or assigns an agent (<code>agent_id</code>; an agent can only assign themselves). Assigning applies the same rules as <code>/assign</code>: the target must be an active admin or agent, not banned, not the ticket owner, the ticket must not be final and the target must not already be the assigned agent. With <code>status</code> and <code>agent_id</code> together both are validated before anything is written. The rules and their error order come from the ticket state machine described below. Errors, first failure wins: <code>FORBIDDEN</code> (403), <code>NOT_FOUND</code> (404), <code>VALIDATION_ERROR</code> (400), <code>USER_NOT_FOUND</code> (404), <code>TARGET_BANNED</code> (403), <code>IS_TICKET_OWNER</code> (409), <code>TICKET_FINAL</code> (409), <code>ALREADY_ASSIGNED</code> (409).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/tickets/{ticket_id}/agent</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Unassign a ticket (<code>agent_id</code> becomes null). Admins can unassign anyone, an agent only their own tickets. Returns <code>{ ticket }</code>, emits <code>ticket:updated</code> once, does not change the status or add messages. Errors, first failure wins: <code>FORBIDDEN</code> (403, client), <code>NOT_FOUND</code> (404, missing or not visible to the agent), <code>NOT_ASSIGNED</code> (409), <code>FORBIDDEN</code> (403, an agent and it is assigned to someone else), <code>TICKET_FINAL</code> (409). <code>PATCH</code> cannot unassign.</p>
      </div>
      __GUIDE_MACHINES_EN__
    </section>

    <section id="en-orders">
      <h2>Orders</h2>
      <p>Clients see only their own orders. Agents and admins see all orders for the project.</p>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/orders</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">List orders. Query params: <code>status</code>, <code>page</code>, <code>limit</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/orders</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <pre><code>{ "type": "...", "title": "...", "details": {} }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem"><code>type</code> and <code>details</code> are project-defined. Returns the created order.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method patch">PATCH</span>
          <span class="path">/api/v1/orders/{order_id}</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Update order status or agent assignment. States: <code>pending</code> &rarr; <code>active</code> &rarr; <code>taken</code> &rarr; <code>completed</code> | <code>cancelled</code>.</p>
      </div>
    </section>

    <section id="en-users">
      <h2>Users</h2>
      <span class="auth-badge admin" style="font-size:0.8rem;padding:0.2rem 0.6rem;border-radius:8px;border:1px solid #f0883e66;color:#f0883e">Admin only</span>
      <div class="endpoint" style="margin-top:1rem">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/users</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">List all users in the project. Query params: <code>role</code>, <code>page</code>, <code>limit</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/users</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <pre><code>{ "email": "...", "username": "...", "password": "...", "role": "agent" }</code></pre>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method patch">PATCH</span>
          <span class="path">/api/v1/users/{user_id}</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Update username, role, or active status.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/users/{user_id}</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Deactivate a user (soft delete).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/users/{user_id}/ban</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Ban a user from sending messages in any chat (general, direct, Support, images and new chats). Body: <code>{ "days"?: 1-3650, "reason": string }</code>. The <code>reason</code> is required (max 200 characters: <code>REASON_REQUIRED</code> / <code>REASON_TOO_LONG</code>); without <code>days</code> the ban is permanent. An admin cannot ban another admin (<code>CANNOT_BAN_ADMIN</code>). The user receives <code>user:ban</code> in real time. Returns <code>{ user }</code> with <code>banned</code>, <code>banned_until</code>, <code>banned_at</code> and <code>banned_by_username</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/users/{user_id}/ban</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Remove a ban. <code>NOT_BANNED</code> (409) if the user has no active ban.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/users/{user_id}/bans</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Ban history of a person, newest first (max 200 events): <code>{ bans: [{ action, until, username, actor_username, source, created_at, reason }] }</code>. <code>action</code> is <code>ban</code> or <code>unban</code>; <code>source</code> is <code>command</code> or <code>users_screen</code>. It is found by user id or by email, so it survives an email edit. Users also expose <code>banned_reason</code> and <code>ban_count</code>.</p>
      </div>
    </section>

    <section id="en-upload">
      <h2>Upload</h2>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/upload/{room_id}</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Upload an image to a chat room. Accepts <code>multipart/form-data</code> with a single <code>file</code> field. Allowed types: JPEG, PNG, GIF, WebP. Images are compressed to WebP on the server. Returns <code>{ message_id, attachment: { url, width, height, size_bytes } }</code>. The upload also emits a <code>message:new</code> Socket.IO event to all room participants.</p>
        <div class="note">Max file size: 10 MB. Max dimension: 1920 px (proportionally scaled).</div>
      </div>
    </section>

    <section id="en-projects">
      <h2>Projects</h2>
      <span class="auth-badge admin" style="font-size:0.8rem;padding:0.2rem 0.6rem;border-radius:8px;border:1px solid #f0883e66;color:#f0883e">Admin only</span>
      <div class="endpoint" style="margin-top:1rem">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/projects/me</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Get project metadata: name, slug, settings (theme, language, logo), plan, timestamps.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method patch">PATCH</span>
          <span class="path">/api/v1/projects/me</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <pre><code>{ "name": "New Name", "settings": { "language": "es" } }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Update project name or settings. Settings are deep-merged (existing keys not sent are preserved).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/projects/me/rotate-key</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Generate a new API key. All active widget instances using the old key will be disconnected on their next reconnect. Returns <code>{ api_key, warning }</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/projects/me/logo</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Upload a project logo. <code>multipart/form-data</code>, field <code>file</code>. Returns <code>{ logo_url }</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/projects/me/logo</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Remove the current project logo.</p>
      </div>
    </section>

    <section id="en-direct">
      <h2>Direct chats (Inbox)</h2>
      <p>A direct chat is one conversation per pair of users, with the room id <code>direct:{min_id}:{max_id}</code>. Only admins and agents start chats, with anyone in the project; clients see the chats opened with them in their Inbox and answer there. <strong>Only the two participants can read or write in it</strong>: no admin exception. Anyone else gets <code>404 NOT_FOUND</code> from these endpoints and <code>FORBIDDEN_ROOM</code> from the socket and from <code>GET /messages</code> and <code>POST /upload</code>. A closed chat is read only. Closed chats are deleted after the retention period (60 days by default); open ones are never deleted. The rules live in a pure state machine (<code>app/core/machines/direct_machine.py</code>) whose table is shared with the frontend.</p>
      <h3>Apps by role</h3>
      <p>Which apps the launcher shows each role. <code>users</code> is admin only.</p>
      __GUIDE_APPS_EN__
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/direct-chats</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">List the caller's direct chats (the ones they did not delete), most recent first, in one response (no pagination: the client filters and paginates). Returns <code>{ chats: [{ id, room_id, status, opened_by, created_at, closed_by, closed_at, last_message_at, last_message_sender_id, last_message_preview, last_message_type, unread_count, other: { id, username, role, is_active, banned } }] }</code>. <code>status</code> is <code>open</code> or <code>closed</code>. <code>last_message_preview</code> is the text cut to 80 characters, or <code>null</code> when the last message is only an image: label it with <code>last_message_type</code> (<code>text</code> | <code>image</code> | <code>text+image</code>). <code>unread_count</code> and <code>other</code> are the caller's.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/direct-chats</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Open or get the single chat of a pair. Body: <code>{ target_user_id }</code>. <code>201</code> when it is created, <code>200</code> when it already existed (closed ones too, and it reappears if the caller had deleted it). Returns <code>{ chat }</code>. Clients never start chats (<code>FORBIDDEN</code>). Errors: <code>USER_NOT_FOUND</code>, <code>CANNOT_CHAT_SELF</code>, <code>TARGET_INACTIVE</code>, <code>TARGET_BANNED</code>, <code>VALIDATION_ERROR</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/direct-chats/search-users?q=</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Find users to start a chat with: active users of the project whose username contains <code>q</code> (1 to 40 characters, case and accent insensitive, <code>%</code> and <code>_</code> are literal), without the caller, alphabetical, at most 10. Returns <code>{ users: [{ id, username, role, banned }] }</code>. Banned users are returned marked, but opening a chat with them fails with <code>TARGET_BANNED</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/direct-chats/{id}/close</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Close the chat (read only for everybody) and leave a system mark in it. Only an admin or agent who takes part in it. <code>409 DIRECT_CLOSED</code> if it already was. Returns <code>{ chat }</code>. Same effect as <code>/close</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/direct-chats/{id}/reopen</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Reopen a closed chat. Only an admin or agent who takes part in it. <code>409 DIRECT_NOT_CLOSED</code> if it was not closed. Returns <code>{ chat }</code>. Same effect as <code>/reopen</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/direct-chats/{id}</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Delete for me: hides the chat only for the caller (the other person still sees it) and resets their unread count. Returns 204, and is idempotent. The same chat reappears when the other person writes again or when staff opens it again. While a client has it hidden, they cannot send in it.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/direct-chats/{id}/read</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Mark the chat as read (unread count to 0). Returns <code>{ chat }</code>. <code>409 DIRECT_HIDDEN</code> if the caller deleted it. Joining the room with <code>room:join</code> also marks it as read.</p>
      </div>
      <div class="note">Real-time: <code>direct:updated</code> and <code>direct:removed</code> arrive in the personal room of each participant (see Socket.IO events). A message in a direct chat is rejected with <code>DIRECT_CLOSED</code>, <code>DIRECT_HIDDEN</code>, <code>USER_INACTIVE</code>, <code>TARGET_INACTIVE</code> or <code>USER_BANNED</code>; in <code>POST /upload</code> the same codes answer with HTTP 403.</div>
    </section>

    <section id="en-socketio">
      <h2>Socket.IO events</h2>
      <p>Connect to <code>wss://chat.azanolabs.com/&lt;api_key&gt;</code> with <code>auth: { token: "&lt;access_token&gt;" }</code>.</p>
      <h3>Client &rarr; Server</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>Event</th><th>Payload</th><th>Description</th></tr></thead>
        <tbody>
          <tr><td><code>room:join</code></td><td><code>{ room_id }</code></td><td>Join a chat room and receive its history. Joining a direct chat marks it as read (and emits <code>direct:updated</code> to the user)</td></tr>
          <tr><td><code>room:leave</code></td><td><code>{ room_id }</code></td><td>Leave a chat room</td></tr>
          <tr><td><code>message:send</code></td><td><code>{ room_id, content, content_type }</code></td><td>Send a message. <code>content_type</code>: <code>text</code> | <code>image</code> | <code>text+image</code></td></tr>
          <tr><td><code>message:load_more</code></td><td><code>{ room_id, before_id }</code></td><td>Load the previous page of history (50 messages before <code>before_id</code>, the oldest one loaded). Answered with <code>message:history_more</code></td></tr>
          <tr><td><code>auth:refresh</code></td><td><code>{ token }</code></td><td>Send a fresh access token without reconnecting. Acknowledged with <code>{ ok: true }</code> or <code>{ ok: false, code }</code>. The token must belong to the same user and project as the socket. When the token of an open socket expires, every other event is rejected with an <code>error</code> event <code>{ code: "AUTH_TOKEN_EXPIRED", event }</code> and the client has a grace window (30 s by default) to send <code>auth:refresh</code> before the server disconnects it</td></tr>
          <tr><td><code>ban:state</code></td><td><code>{}</code></td><td>Ask for the user's own ban state. The server replies with <code>user:ban</code></td></tr>
          <tr><td><code>typing:start</code></td><td><code>{ room_id }</code></td><td>Notify others you are typing</td></tr>
          <tr><td><code>typing:stop</code></td><td><code>{ room_id }</code></td><td>Notify others you stopped typing</td></tr>
          <tr><td><code>message:delete</code></td><td><code>{ message_id, room_id }</code></td><td>Delete a message (admin only; in a direct chat, only if the admin takes part in it)</td></tr>
        </tbody>
      </table></div>
      <h3>Server &rarr; Client</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>Event</th><th>Payload</th><th>Description</th></tr></thead>
        <tbody>
          <tr><td><code>message:history</code></td><td><code>{ room_id, messages[], has_more }</code></td><td>Last 50 messages after <code>room:join</code>. <code>has_more</code>: older messages exist</td></tr>
          <tr><td><code>message:history_more</code></td><td><code>{ room_id, messages[], has_more }</code></td><td>Page of older messages requested with <code>message:load_more</code></td></tr>
          <tr><td><code>message:notify</code></td><td><code>{ room_id }</code></td><td>Sent to the recipient's personal room when someone else writes in a direct, Support or General chat they may not have open. No content</td></tr>
          <tr><td><code>command:result</code></td><td><code>{ command, ok, code?, status?, statuses? }</code></td><td>Reply to an action command such as <code>/changestatus</code>, <code>/ban</code>, <code>/unban</code>, <code>/assign</code> (admin only), <code>/close</code> or <code>/reopen</code> (admin and agent, direct chats only). Sent only to the sender. <code>/assign &lt;user&gt;</code> works only inside a Support chat and answers <code>{ command: "assign", ok: true, user, role }</code> (and emits <code>ticket:updated</code>) or <code>ok: false</code> with a <code>code</code> (see the error codes)</td></tr>
          <tr><td><code>session:expired</code></td><td><code>{ code }</code></td><td>Proactive notice when the token of an open socket reaches its expiry without a valid <code>auth:refresh</code>. <code>code</code> is <code>AUTH_TOKEN_EXPIRED</code> or <code>AUTH_SESSION_REVOKED</code>. The server disconnects the socket after the grace window unless a valid <code>auth:refresh</code> arrives</td></tr>
          <tr><td><code>user:ban</code></td><td><code>{ banned, until }</code></td><td>Sent to a user's personal room when an admin bans or unbans them with <code>/ban</code> or <code>/unban</code>, and as the reply to <code>ban:state</code>. <code>until</code> is an ISO date, or <code>null</code> for a permanent ban. A banned user cannot send messages in any chat (<code>USER_BANNED</code>) but can still read</td></tr>
          <tr><td><code>message:new</code></td><td><code>{ id, room_id, user_id, username, role, content, content_type, created_at }</code></td><td>New message broadcast to the room</td></tr>
          <tr><td><code>message:deleted</code></td><td><code>{ message_id, room_id }</code></td><td>Message removed by admin</td></tr>
          <tr><td><code>typing</code></td><td><code>{ room_id, username, active }</code></td><td>Typing indicator update</td></tr>
          <tr><td><code>direct:updated</code></td><td><code>{ chat }</code></td><td>Sent to the personal room (<code>user:&lt;id&gt;</code>) of each participant, with the chat as THAT user sees it (same shape as <code>GET /direct-chats</code> items): new message (unread count, last message, the chat reappears if it was deleted), close, reopen, read from another tab. Not sent to someone who deleted the chat</td></tr>
          <tr><td><code>direct:removed</code></td><td><code>{ id, room_id }</code></td><td>Sent to the personal room of the user who deleted the chat for themselves, so their other tabs remove it</td></tr>
          <tr><td><code>error</code></td><td><code>{ code }</code></td><td>See error codes section</td></tr>
        </tbody>
      </table></div>
    </section>

    <section id="en-errors">
      <h2>Error codes</h2>
      <p>All HTTP error responses: <code>{ "error": { "code": "ERROR_CODE" } }</code><br>
      Socket.IO errors: <code>{ "code": "ERROR_CODE" }</code></p>
      <div class="table-wrap"><table>
        <thead><tr><th>Code</th><th>HTTP</th><th>Trigger</th></tr></thead>
        <tbody>
          <tr><td><code>VALIDATION_ERROR</code></td><td>400</td><td>Malformed or missing request fields</td></tr>
          <tr><td><code>AUTH_MISSING_TOKEN</code></td><td>401</td><td>Authorization header absent</td></tr>
          <tr><td><code>AUTH_TOKEN_INVALID</code></td><td>401</td><td>JWT signature invalid or malformed</td></tr>
          <tr><td><code>AUTH_TOKEN_EXPIRED</code></td><td>401</td><td>Access token past expiry (also on an open socket: renew it with <code>auth:refresh</code>)</td></tr>
          <tr><td><code>AUTH_REFRESH_EXPIRED</code></td><td>401</td><td>Refresh cookie absent or expired</td></tr>
          <tr><td><code>AUTH_SESSION_REVOKED</code></td><td>401</td><td>Token issued before <code>SESSIONS_VALID_AFTER</code>: all sessions were revoked, log in again</td></tr>
          <tr><td><code>AUTH_INVALID_CREDENTIALS</code></td><td>401</td><td>Wrong email, password, or api_key</td></tr>
          <tr><td><code>FORBIDDEN</code></td><td>403</td><td>User lacks required role</td></tr>
          <tr><td><code>FORBIDDEN_ROOM</code></td><td>403</td><td>User not allowed in that room (a direct chat is only for its two participants; it does not reveal whether it exists)</td></tr>
          <tr><td><code>NOT_FOUND</code></td><td>404</td><td>Resource not found</td></tr>
          <tr><td><code>PROJECT_NOT_FOUND</code></td><td>404</td><td>Unknown api_key or inactive project</td></tr>
          <tr><td><code>USERNAME_TAKEN</code></td><td>409</td><td>Username already registered in this project</td></tr>
          <tr><td><code>EMAIL_TAKEN</code></td><td>409</td><td>Email already registered in this project</td></tr>
          <tr><td><code>DATA_IN_USE</code></td><td>409</td><td>Public sign-up: email or username already in use (does not say which)</td></tr>
          <tr><td><code>SLUG_TAKEN</code></td><td>409</td><td>Project slug already in use</td></tr>
          <tr><td><code>UPLOAD_TOO_LARGE</code></td><td>413</td><td>File exceeds size limit</td></tr>
          <tr><td><code>UPLOAD_TYPE_NOT_SUPPORTED</code></td><td>415</td><td>File type not allowed</td></tr>
          <tr><td><code>UPLOAD_CORRUPT</code></td><td>422</td><td>File bytes do not match declared MIME type</td></tr>
          <tr><td><code>INVALID_TRANSITION</code></td><td>422</td><td>State machine transition not allowed</td></tr>
          <tr><td><code>MESSAGE_TOO_LONG</code></td><td>422</td><td>Message exceeds 4000 characters</td></tr>
          <tr><td><code>INVALID_ROOM_ID</code></td><td>422</td><td>Room ID format invalid</td></tr>
          <tr><td><code>RATE_LIMITED</code></td><td>429</td><td>Too many requests, or any sign-up block (limits, circuit breaker, captcha abuse). Coarse <code>Retry-After</code></td></tr>
          <tr><td><code>CAPTCHA_INVALID</code></td><td>400</td><td>Sign-up captcha missing, expired, reused or wrong. Carries a new <code>captcha</code> challenge</td></tr>
          <tr><td><code>USER_BANNED</code></td><td>403</td><td>The user was banned by an admin and cannot send messages, upload images or create Support chats</td></tr>
          <tr><td><code>REASON_REQUIRED</code></td><td>400</td><td>A ban needs a reason (<code>/ban</code> and <code>POST /users/{id}/ban</code>)</td></tr>
          <tr><td><code>REASON_TOO_LONG</code></td><td>400</td><td>The ban reason is longer than 200 characters</td></tr>
          <tr><td><code>NOT_A_SUPPORT_CHAT</code></td><td>-</td><td>Command result: <code>/assign</code> and <code>/changestatus</code> only work inside a Support chat</td></tr>
          <tr><td><code>TICKET_NOT_FOUND</code></td><td>-</td><td>Command result: the ticket does not exist in the project</td></tr>
          <tr><td><code>INVALID_ARGS</code></td><td>-</td><td>Command result: wrong arguments. <code>/assign</code> takes exactly one word (username or email)</td></tr>
          <tr><td><code>USER_NOT_FOUND</code> / <code>AMBIGUOUS_USER</code></td><td>-</td><td>Command result: nobody matches, or several accounts match the name</td></tr>
          <tr><td><code>NOT_STAFF</code></td><td>-</td><td><code>/assign</code>: the target is a client, only admins and agents can be assigned</td></tr>
          <tr><td><code>USER_INACTIVE</code></td><td>-</td><td><code>/assign</code>: the target account is deactivated. In a direct chat: the sender's own account is deactivated (HTTP 403 in uploads)</td></tr>
          <tr><td><code>TARGET_BANNED</code></td><td>-</td><td><code>/assign</code>: the target is an agent with an active ban. <code>POST /direct-chats</code> (409): the person has an active ban</td></tr>
          <tr><td><code>DIRECT_CLOSED</code></td><td>409</td><td>The direct chat is closed (read only). In <code>POST /upload</code>: 403</td></tr>
          <tr><td><code>DIRECT_NOT_CLOSED</code></td><td>409</td><td>Reopen a direct chat that is not closed</td></tr>
          <tr><td><code>DIRECT_HIDDEN</code></td><td>409</td><td>The caller deleted this direct chat for themselves, so they cannot join it or write in it until it reappears. In <code>room:join</code>, <code>GET /messages</code> and <code>POST /upload</code> the answer is <code>DIRECT_HIDDEN</code> (HTTP 403)</td></tr>
          <tr><td><code>TARGET_INACTIVE</code></td><td>409</td><td>The other person's account is deactivated: no chat can be started with them and messages to them are rejected</td></tr>
          <tr><td><code>CANNOT_CHAT_SELF</code></td><td>400</td><td>A chat cannot be opened with yourself</td></tr>
          <tr><td><code>NOT_A_DIRECT_CHAT</code></td><td>-</td><td>Command result: <code>/close</code> and <code>/reopen</code> are reserved staff commands that only work inside a direct chat. Typed in General or Support they answer this code and the message is NOT sent as text</td></tr>
          <tr><td><code>TARGET_NOT_PARTICIPANT</code></td><td>-</td><td>Command result: inside a direct chat <code>/ban</code> and <code>/unban</code> only accept the other participant</td></tr>
          <tr><td><code>IS_TICKET_OWNER</code></td><td>-</td><td><code>/assign</code>: a ticket cannot be assigned to the person who opened it</td></tr>
          <tr><td><code>TICKET_FINAL</code></td><td>-</td><td><code>/assign</code>: the ticket is resolved, closed or refunded. Change its status first with <code>/changestatus</code></td></tr>
          <tr><td><code>ALREADY_ASSIGNED</code></td><td>-</td><td><code>/assign</code>: the target is already the assigned agent. Nothing changes</td></tr>
          <tr><td><code>NOT_ASSIGNED</code></td><td>409</td><td><code>DELETE /tickets/{id}/agent</code>: the ticket has nobody assigned</td></tr>
          <tr><td><code>TICKET_CHANGED</code></td><td>409</td><td><code>DELETE /tickets/{id}/agent</code>: the assigned agent changed while unassigning. Nothing changes, retry</td></tr>
          <tr><td><code>INTERNAL_ERROR</code></td><td>500</td><td>Unhandled server error</td></tr>
        </tbody>
      </table></div>
    </section>

  </div><!-- #lang-en -->

  <!-- ==================== ESPANOL ==================== -->
  <div id="lang-es" class="lang-content">

    <div class="toc">
      <h2>Contenido</h2>
      <ol>
        <li><a href="#es-overview">Descripci&oacute;n</a></li>
        <li><a href="#es-auth">Autenticaci&oacute;n</a></li>
        <li><a href="#es-setup">Endpoints de setup</a></li>
        <li><a href="#es-auth-endpoints">Endpoints de auth</a></li>
        <li><a href="#es-messages">Mensajes</a></li>
        <li><a href="#es-tickets">Tickets</a></li>
        <li><a href="#es-orders">Ordenes</a></li>
        <li><a href="#es-users">Usuarios</a></li>
        <li><a href="#es-upload">Upload</a></li>
        <li><a href="#es-projects">Proyectos</a></li>
        <li><a href="#es-direct">Chats directos (Buz&oacute;n)</a></li>
        <li><a href="#es-socketio">Eventos Socket.IO</a></li>
        <li><a href="#es-errors">C&oacute;digos de error</a></li>
      </ol>
    </div>

    <section id="es-overview">
      <h2>Descripci&oacute;n</h2>
      <p>Suportum es una plataforma de soporte en tiempo real multi-tenant. Una sola instancia del backend atiende m&uacute;ltiples <strong>proyectos</strong> independientes. Cada proyecto tiene sus propios usuarios, mensajes, tickets y &oacute;rdenes, aislados por <code>project_id</code>.</p>
      <h3>Roles</h3>
      <ul>
        <li><span class="role-pill role-client">client</span> Usuario final. Puede chatear, crear tickets y seguir sus propias &oacute;rdenes.</li>
        <li><span class="role-pill role-agent">agent</span> Personal de soporte. Responde chats, gestiona tickets asignados y trabaja el tablero de &oacute;rdenes.</li>
        <li><span class="role-pill role-admin">admin</span> Administrador del proyecto. Acceso total: usuarios, configuraci&oacute;n, todos los tickets y &oacute;rdenes.</li>
      </ul>
      <h3>URL base</h3>
      <pre><code>https://chat.azanolabs.com</code></pre>
    </section>

    <section id="es-auth">
      <h2>Autenticaci&oacute;n</h2>
      <p>La mayor&iacute;a de endpoints requieren un <strong>JWT access token</strong> de corta duraci&oacute;n obtenido via <code>POST /api/v1/auth/login</code> o <code>POST /api/v1/auth/register</code>.</p>
      <pre><code>Authorization: Bearer &lt;access_token&gt;</code></pre>
      <p>Los access tokens expiran a los 15 minutos. Usa el endpoint de refresh para renovar sin re-login.</p>
      <h3>API key del proyecto</h3>
      <p>Los endpoints de login y registro requieren el <code>api_key</code> del proyecto en el cuerpo de la petici&oacute;n. Identifica a qu&eacute; proyecto pertenece el usuario. La API key es un <strong>identificador p&uacute;blico del proyecto</strong>, no un secreto: es seguro incluirla en c&oacute;digo del cliente. El acceso a datos siempre requiere credenciales de usuario v&aacute;lidas adicionalmente.</p>
      <h3>Namespace de Socket.IO</h3>
      <p>La conexi&oacute;n Socket.IO usa el <code>api_key</code> como namespace:</p>
      <pre><code>io("https://chat.azanolabs.com/&lt;api_key&gt;", {
  auth: { token: "&lt;access_token&gt;" },
  transports: ["websocket"]
})</code></pre>
      <p>Endpoints p&uacute;blicos (sin auth): <code>GET /guide</code>, <code>GET /guide-ai</code>, <code>GET /api/v1/setup/health</code>, <code>GET /api/v1/setup/branding</code>, <code>GET /api/v1/setup/check-slug/{slug}</code>.</p>
    </section>

    <section id="es-setup">
      <h2>Endpoints de setup</h2>
      <p>Usados por el wizard del widget en la primera instalaci&oacute;n. Rate limit: 3 creaciones de proyecto por IP cada 24 horas.</p>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/setup</span>
          <span class="auth-badge">p&uacute;blico</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Crea un nuevo proyecto. Retorna el <code>api_key</code> usado en todas las peticiones siguientes.</p>
        <pre><code>{
  "name": "Mi Proyecto de Soporte",
  "admin_email": "admin@ejemplo.com",
  "admin_username": "admin",
  "admin_password": "min8chars",
  "language": "es",          // "en" | "es"
  "slug": "mi-proyecto",     // opcional, se auto-genera del nombre si no se env&iacute;a
  "logo_data": "data:image/png;base64,..."  // opcional
}</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Respuesta: <code>{ api_key, project_id, admin: { user_id, username } }</code></p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/setup/health</span>
          <span class="auth-badge">p&uacute;blico</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Verificaci&oacute;n de disponibilidad del API. Respuesta: <code>{ status: "ok", version: "1.0.0" }</code></p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/setup/check-slug/{slug}</span>
          <span class="auth-badge">p&uacute;blico</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Verifica si un slug de proyecto est&aacute; disponible. Respuesta: <code>{ available: boolean }</code></p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/setup/branding</span>
          <span class="auth-badge">p&uacute;blico</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Retorna el logo y nombre del proyecto para la pantalla de login. Respuesta: <code>{ logo_url, project_name }</code></p>
      </div>
    </section>

    <section id="es-auth-endpoints">
      <h2>Endpoints de auth</h2>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/auth/login</span>
          <span class="auth-badge">p&uacute;blico</span>
        </div>
        <pre><code>{ "api_key": "sproj_...", "email": "usuario@ejemplo.com", "password": "..." }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Respuesta: <code>{ access_token, role, user_id, project_id }</code>. Establece cookie HttpOnly <code>refresh_token</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/auth/register</span>
          <span class="auth-badge">p&uacute;blico</span>
        </div>
        <pre><code>{ "api_key": "sproj_...", "email": "...", "username": "...", "password": "...", "captcha_id": "...", "captcha_answer": "17" }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Registra un nuevo usuario con rol <code>client</code>. Misma forma de respuesta que login. Protegido por un captcha de suma validado en el servidor y l&iacute;mites de creaci&oacute;n. Cualquier bloqueo responde <code>429 RATE_LIMITED</code> con un <code>Retry-After</code> grueso (30 a 300 s), igual para toda causa. Cualquier fallo de captcha responde <code>400 CAPTCHA_INVALID</code> con un desaf&iacute;o <code>error.captcha</code> nuevo listo para dibujar (el id viejo ya no sirve).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/auth/captcha</span>
          <span class="auth-badge">p&uacute;blico</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Desaf&iacute;o de dibujo de la suma del registro: <code>{ captcha_id, width: 220, height: 80, strokes: [[[x, y], ...]], noise: [[[x, y], ...]], expires_in }</code>. Pintar <code>strokes</code> y <code>noise</code> como polil&iacute;neas en un canvas; el usuario escribe el resultado de la suma. Un solo uso, 120 s. El texto nunca viaja. Limitado por IP (<code>RATE_LIMITED</code>). Es un freno contra bots simples, no una defensa contra uno dedicado.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/auth/refresh</span>
          <span class="auth-badge">cookie</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Renueva el access token usando la cookie <code>refresh_token</code>. Sin body. Respuesta: nuevo <code>{ access_token, role, user_id, project_id }</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/auth/session</span>
          <span class="auth-badge">Bearer + cookie</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Verificaci&oacute;n liviana de la sesi&oacute;n, sin consultar la base de datos si el access token es v&aacute;lido. Token v&aacute;lido: <code>{ valid: true, renewed: false, role, user_id, project_id }</code>. Token ausente o vencido con cookie <code>refresh_token</code> v&aacute;lida: renueva como <code>/refresh</code> y responde <code>{ valid: true, renewed: true, access_token, role, user_id, project_id }</code>. En otro caso 401 con <code>AUTH_TOKEN_EXPIRED</code>, <code>AUTH_REFRESH_EXPIRED</code> o <code>AUTH_SESSION_REVOKED</code>. La vida de la cookie de refresh es <code>REFRESH_TOKEN_EXPIRE_MINUTES</code> (si est&aacute; definido) o <code>REFRESH_TOKEN_EXPIRE_DAYS</code>. Definir <code>SESSIONS_VALID_AFTER</code> (epoch en segundos) en el entorno y reiniciar revoca todo token emitido antes.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/auth/logout</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Elimina la cookie de refresh token. Retorna 204.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/auth/me</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Retorna <code>{ user_id, role, project_id, username }</code> del usuario autenticado.</p>
      </div>
    </section>

    <section id="es-messages">
      <h2>Mensajes</h2>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/messages/{room_id}</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Historial de mensajes de una sala, con el mismo contrato que el historial por socket (<code>user_id</code>, <code>username</code>, <code>role</code>, <code>attachment</code>). Query params: <code>before_id</code> (id del mensaje m&aacute;s viejo que ya ten&eacute;s, para paginaci&oacute;n), <code>limit</code> (default 50, max 100). Responde <code>{ room_id, messages[], has_more }</code>. IDs de sala: <code>general</code>, <code>direct:{uid_a}:{uid_b}</code>, <code>ticket:{ticket_id}</code>.</p>
      </div>
      <div class="note">Los mensajes en tiempo real se entregan por el evento Socket.IO <code>message:new</code>, no por polling de este endpoint.</div>
    </section>

    <section id="es-tickets">
      <h2>Tickets</h2>
      <p>Los clients ven solo sus tickets. Los agents ven los asignados a ellos. Los admins ven todos.</p>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/tickets</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Listar tickets. Query params: <code>status</code>, <code>priority</code>, <code>page</code>, <code>limit</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/tickets</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <pre><code>{ "title": "...", "description": "...", "priority": "normal" }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Prioridad: <code>low</code> | <code>normal</code> | <code>high</code> | <code>urgent</code>. Retorna el ticket creado.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/tickets/assignees</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">A qui&eacute;n se puede asignar un ticket con <code>/assign</code>: <code>{ assignees: [{ id, username, role }] }</code>. Admins y agentes activos del proyecto, sin agentes con bloqueo vigente, admins primero y luego por nombre. Otros roles reciben <code>FORBIDDEN</code> (403).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method patch">PATCH</span>
          <span class="path">/api/v1/tickets/{ticket_id}</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">El staff cambia el estado del ticket (cualquiera salvo <code>pending</code>) y/o asigna un agente (<code>agent_id</code>; un agente solo puede asignarse a s&iacute; mismo). Asignar aplica las mismas reglas que <code>/assign</code>: el destino debe ser admin o agente activo, sin bloqueo, no puede ser el due&ntilde;o del ticket, el ticket no puede estar en estado final y el destino no puede ser ya el agente asignado. Con <code>status</code> y <code>agent_id</code> juntos se validan ambos antes de escribir. Errores, gana el primer fallo: <code>FORBIDDEN</code> (403), <code>NOT_FOUND</code> (404), <code>VALIDATION_ERROR</code> (400), <code>USER_NOT_FOUND</code> (404), <code>TARGET_BANNED</code> (403), <code>IS_TICKET_OWNER</code> (409), <code>TICKET_FINAL</code> (409), <code>ALREADY_ASSIGNED</code> (409).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/tickets/{ticket_id}/agent</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Desasigna un ticket (<code>agent_id</code> queda en null). Un admin desasigna a cualquiera, un agente solo sus propios tickets. Retorna <code>{ ticket }</code>, emite <code>ticket:updated</code> una vez, no cambia el estado ni agrega mensajes. Errores, gana el primer fallo: <code>FORBIDDEN</code> (403, cliente), <code>NOT_FOUND</code> (404, no existe o el agente no lo ve), <code>NOT_ASSIGNED</code> (409), <code>FORBIDDEN</code> (403, es agente y est&aacute; asignado a otra persona), <code>TICKET_FINAL</code> (409). <code>PATCH</code> no puede desasignar.</p>
      </div>
      __GUIDE_MACHINES_ES__
    </section>

    <section id="es-orders">
      <h2>&Oacute;rdenes</h2>
      <p>Los clients ven solo sus &oacute;rdenes. Agents y admins ven todas las del proyecto.</p>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/orders</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Listar &oacute;rdenes. Query params: <code>status</code>, <code>page</code>, <code>limit</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/orders</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <pre><code>{ "type": "...", "title": "...", "details": {} }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem"><code>type</code> y <code>details</code> son definidos por el proyecto. Retorna la orden creada.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method patch">PATCH</span>
          <span class="path">/api/v1/orders/{order_id}</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Actualiza estado o agente asignado. Estados: <code>pending</code> &rarr; <code>active</code> &rarr; <code>taken</code> &rarr; <code>completed</code> | <code>cancelled</code>.</p>
      </div>
    </section>

    <section id="es-users">
      <h2>Usuarios</h2>
      <span class="auth-badge admin" style="font-size:0.8rem;padding:0.2rem 0.6rem;border-radius:8px;border:1px solid #f0883e66;color:#f0883e">Solo admin</span>
      <div class="endpoint" style="margin-top:1rem">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/users</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Lista todos los usuarios del proyecto. Query params: <code>role</code>, <code>page</code>, <code>limit</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/users</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <pre><code>{ "email": "...", "username": "...", "password": "...", "role": "agent" }</code></pre>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method patch">PATCH</span>
          <span class="path">/api/v1/users/{user_id}</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Actualiza username, rol o estado activo.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/users/{user_id}</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Desactiva un usuario (soft delete).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/users/{user_id}/ban</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Bloquea a un usuario para enviar mensajes en cualquier chat (general, directo, Soporte, im&aacute;genes y chats nuevos). Body: <code>{ "days"?: 1-3650, "reason": string }</code>. El <code>reason</code> es obligatorio (m&aacute;x. 200 caracteres: <code>REASON_REQUIRED</code> / <code>REASON_TOO_LONG</code>); sin <code>days</code> el bloqueo es permanente. Un admin no puede bloquear a otro admin (<code>CANNOT_BAN_ADMIN</code>). El usuario recibe <code>user:ban</code> en vivo. Devuelve <code>{ user }</code> con <code>banned</code>, <code>banned_until</code>, <code>banned_at</code> y <code>banned_by_username</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/users/{user_id}/ban</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Quita un bloqueo. <code>NOT_BANNED</code> (409) si el usuario no tiene un bloqueo vigente.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/users/{user_id}/bans</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Historial de bloqueos de una persona, del m&aacute;s reciente al m&aacute;s antiguo (m&aacute;x. 200 eventos): <code>{ bans: [{ action, until, username, actor_username, source, created_at, reason }] }</code>. <code>action</code> es <code>ban</code> o <code>unban</code>; <code>source</code> es <code>command</code> o <code>users_screen</code>. Se busca por id de usuario o por correo, as&iacute; que sobrevive a una edici&oacute;n del correo. Los usuarios tambi&eacute;n exponen <code>banned_reason</code> y <code>ban_count</code>.</p>
      </div>
    </section>

    <section id="es-upload">
      <h2>Upload</h2>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/upload/{room_id}</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Sube una imagen a una sala de chat. Acepta <code>multipart/form-data</code> con campo <code>file</code>. Tipos permitidos: JPEG, PNG, GIF, WebP. El servidor las comprime a WebP. Retorna <code>{ message_id, attachment: { url, width, height, size_bytes } }</code>. Tambi&eacute;n emite un evento <code>message:new</code> por Socket.IO a todos los participantes.</p>
        <div class="note">Tama&ntilde;o m&aacute;ximo: 10 MB. Dimensi&oacute;n m&aacute;xima: 1920 px (escalado proporcional).</div>
      </div>
    </section>

    <section id="es-projects">
      <h2>Proyectos</h2>
      <span class="auth-badge admin" style="font-size:0.8rem;padding:0.2rem 0.6rem;border-radius:8px;border:1px solid #f0883e66;color:#f0883e">Solo admin</span>
      <div class="endpoint" style="margin-top:1rem">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/projects/me</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Obtiene metadatos del proyecto: nombre, slug, settings (tema, idioma, logo), plan, timestamps.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method patch">PATCH</span>
          <span class="path">/api/v1/projects/me</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <pre><code>{ "name": "Nuevo Nombre", "settings": { "language": "es" } }</code></pre>
        <p style="margin-top:0.5rem;font-size:0.85rem">Actualiza nombre o settings. Los settings se fusionan (las claves no enviadas se preservan).</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/projects/me/rotate-key</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Genera una nueva API key. Todas las instancias del widget con la clave anterior se desconectar&aacute;n en su pr&oacute;xima reconexión. Retorna <code>{ api_key, warning }</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/projects/me/logo</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Sube el logo del proyecto. <code>multipart/form-data</code>, campo <code>file</code>. Retorna <code>{ logo_url }</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/projects/me/logo</span>
          <span class="auth-badge admin">admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Elimina el logo actual del proyecto.</p>
      </div>
    </section>

    <section id="es-direct">
      <h2>Chats directos (Buz&oacute;n)</h2>
      <p>Un chat directo es una conversaci&oacute;n por pareja de usuarios, con la sala <code>direct:{id_menor}:{id_mayor}</code>. Solo admin y agent inician chats, con cualquiera del proyecto; el client ve en su Buz&oacute;n los chats que le abrieron y responde ah&iacute;. <strong>Solo los dos participantes pueden leer o escribir</strong>: sin excepci&oacute;n para admin. Cualquier otra persona recibe <code>404 NOT_FOUND</code> en estos endpoints y <code>FORBIDDEN_ROOM</code> en el socket, en <code>GET /messages</code> y en <code>POST /upload</code>. Un chat cerrado es de solo lectura. Los chats cerrados se borran pasado el per&iacute;odo de retenci&oacute;n (60 d&iacute;as por defecto); los abiertos nunca se borran. Las reglas viven en una m&aacute;quina de estados pura (<code>app/core/machines/direct_machine.py</code>) cuya tabla se comparte con el frontend.</p>
      <h3>Apps por rol</h3>
      <p>Qu&eacute; apps muestra el launcher a cada rol. <code>users</code> es solo del admin.</p>
      __GUIDE_APPS_ES__
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/direct-chats</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Lista los chats directos de quien consulta (los que no borr&oacute;), del m&aacute;s reciente al m&aacute;s viejo, en una sola respuesta (sin paginar: el cliente filtra y pagina). Devuelve <code>{ chats: [{ id, room_id, status, opened_by, created_at, closed_by, closed_at, last_message_at, last_message_sender_id, last_message_preview, last_message_type, unread_count, other: { id, username, role, is_active, banned } }] }</code>. <code>status</code> es <code>open</code> o <code>closed</code>. <code>last_message_preview</code> es el texto cortado a 80 caracteres, o <code>null</code> si el &uacute;ltimo mensaje es solo una imagen: se rotula con <code>last_message_type</code> (<code>text</code> | <code>image</code> | <code>text+image</code>). <code>unread_count</code> y <code>other</code> son los de quien consulta.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/direct-chats</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Abre u obtiene el chat &uacute;nico de una pareja. Body: <code>{ target_user_id }</code>. <code>201</code> si lo crea, <code>200</code> si ya exist&iacute;a (tambi&eacute;n cerrado, y reaparece si quien lo abre lo hab&iacute;a borrado). Devuelve <code>{ chat }</code>. Un client nunca inicia chats (<code>FORBIDDEN</code>). Errores: <code>USER_NOT_FOUND</code>, <code>CANNOT_CHAT_SELF</code>, <code>TARGET_INACTIVE</code>, <code>TARGET_BANNED</code>, <code>VALIDATION_ERROR</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method get">GET</span>
          <span class="path">/api/v1/direct-chats/search-users?q=</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Busca usuarios con quienes iniciar un chat: usuarios activos del proyecto cuyo nombre de usuario contiene <code>q</code> (1 a 40 caracteres, sin distinguir may&uacute;sculas ni acentos, <code>%</code> y <code>_</code> son literales), sin quien consulta, en orden alfab&eacute;tico, m&aacute;ximo 10. Devuelve <code>{ users: [{ id, username, role, banned }] }</code>. Los bloqueados vienen marcados, pero abrir un chat con ellos falla con <code>TARGET_BANNED</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/direct-chats/{id}/close</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Cierra el chat (solo lectura para todos) y deja una marca de sistema en &eacute;l. Solo un admin o agent que participa. <code>409 DIRECT_CLOSED</code> si ya lo estaba. Devuelve <code>{ chat }</code>. Mismo efecto que <code>/close</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/direct-chats/{id}/reopen</span>
          <span class="auth-badge admin">agent | admin</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Reabre un chat cerrado. Solo un admin o agent que participa. <code>409 DIRECT_NOT_CLOSED</code> si no estaba cerrado. Devuelve <code>{ chat }</code>. Mismo efecto que <code>/reopen</code>.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method delete">DELETE</span>
          <span class="path">/api/v1/direct-chats/{id}</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Borrar para m&iacute;: oculta el chat solo para quien lo borra (la otra persona lo sigue viendo) y pone sus no le&iacute;dos en 0. Devuelve 204 y es idempotente. El mismo chat reaparece cuando la otra persona vuelve a escribir o cuando el staff lo abre de nuevo. Mientras un client lo tiene oculto no puede enviar en &eacute;l.</p>
      </div>
      <div class="endpoint">
        <div class="endpoint-header">
          <span class="method post">POST</span>
          <span class="path">/api/v1/direct-chats/{id}/read</span>
          <span class="auth-badge required">Bearer</span>
        </div>
        <p style="margin-top:0.5rem;font-size:0.85rem">Marca el chat como le&iacute;do (no le&iacute;dos en 0). Devuelve <code>{ chat }</code>. <code>409 DIRECT_HIDDEN</code> si quien consulta lo borr&oacute;. Unirse a la sala con <code>room:join</code> tambi&eacute;n lo marca como le&iacute;do.</p>
      </div>
      <div class="note">Tiempo real: <code>direct:updated</code> y <code>direct:removed</code> llegan a la sala personal de cada participante (ver eventos Socket.IO). Un mensaje en un chat directo se rechaza con <code>DIRECT_CLOSED</code>, <code>DIRECT_HIDDEN</code>, <code>USER_INACTIVE</code>, <code>TARGET_INACTIVE</code> o <code>USER_BANNED</code>; en <code>POST /upload</code> los mismos c&oacute;digos responden con HTTP 403.</div>
    </section>

    <section id="es-socketio">
      <h2>Eventos Socket.IO</h2>
      <p>Conectar a <code>wss://chat.azanolabs.com/&lt;api_key&gt;</code> con <code>auth: { token: "&lt;access_token&gt;" }</code>.</p>
      <h3>Cliente &rarr; Servidor</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>Evento</th><th>Payload</th><th>Descripci&oacute;n</th></tr></thead>
        <tbody>
          <tr><td><code>room:join</code></td><td><code>{ room_id }</code></td><td>Unirse a una sala y recibir historial. Unirse a un chat directo lo marca como le&iacute;do (y emite <code>direct:updated</code> al usuario)</td></tr>
          <tr><td><code>room:leave</code></td><td><code>{ room_id }</code></td><td>Salir de una sala</td></tr>
          <tr><td><code>message:send</code></td><td><code>{ room_id, content, content_type }</code></td><td>Enviar mensaje. <code>content_type</code>: <code>text</code> | <code>image</code> | <code>text+image</code></td></tr>
          <tr><td><code>message:load_more</code></td><td><code>{ room_id, before_id }</code></td><td>Cargar la p&aacute;gina anterior del historial (50 mensajes previos a <code>before_id</code>, el m&aacute;s viejo cargado). Se responde con <code>message:history_more</code></td></tr>
          <tr><td><code>auth:refresh</code></td><td><code>{ token }</code></td><td>Enviar un access token nuevo sin reconectar. Responde por ack <code>{ ok: true }</code> o <code>{ ok: false, code }</code>. El token debe ser del mismo usuario y proyecto del socket. Cuando vence el token de un socket abierto, el resto de eventos se rechazan con un evento <code>error</code> <code>{ code: "AUTH_TOKEN_EXPIRED", event }</code> y el cliente tiene una ventana de gracia (30 s por defecto) para enviar <code>auth:refresh</code> antes de que el servidor lo desconecte</td></tr>
          <tr><td><code>ban:state</code></td><td><code>{}</code></td><td>Pedir el estado de bloqueo propio. El servidor responde con <code>user:ban</code></td></tr>
          <tr><td><code>typing:start</code></td><td><code>{ room_id }</code></td><td>Notificar que est&aacute;s escribiendo</td></tr>
          <tr><td><code>typing:stop</code></td><td><code>{ room_id }</code></td><td>Notificar que dejaste de escribir</td></tr>
          <tr><td><code>message:delete</code></td><td><code>{ message_id, room_id }</code></td><td>Eliminar mensaje (solo admin; en un chat directo, solo si el admin participa)</td></tr>
        </tbody>
      </table></div>
      <h3>Servidor &rarr; Cliente</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>Evento</th><th>Payload</th><th>Descripci&oacute;n</th></tr></thead>
        <tbody>
          <tr><td><code>message:history</code></td><td><code>{ room_id, messages[], has_more }</code></td><td>&Uacute;ltimos 50 mensajes al hacer <code>room:join</code>. <code>has_more</code>: hay mensajes m&aacute;s viejos</td></tr>
          <tr><td><code>message:history_more</code></td><td><code>{ room_id, messages[], has_more }</code></td><td>P&aacute;gina de mensajes m&aacute;s viejos pedida con <code>message:load_more</code></td></tr>
          <tr><td><code>message:notify</code></td><td><code>{ room_id }</code></td><td>Se env&iacute;a a la sala personal del destinatario cuando otra persona escribe en un chat directo, de Soporte o General que quiz&aacute; no tiene abierto. Sin contenido</td></tr>
          <tr><td><code>command:result</code></td><td><code>{ command, ok, code?, status?, statuses? }</code></td><td>Respuesta a un comando de acci&oacute;n como <code>/changestatus</code>, <code>/ban</code>, <code>/unban</code>, <code>/assign</code> (solo admin), <code>/close</code> o <code>/reopen</code> (admin y agent, solo en chats directos). Se env&iacute;a solo a quien lo ejecut&oacute;. <code>/assign &lt;usuario&gt;</code> solo funciona dentro de un chat de Soporte y responde <code>{ command: "assign", ok: true, user, role }</code> (y emite <code>ticket:updated</code>) u <code>ok: false</code> con un <code>code</code> (ver los c&oacute;digos de error)</td></tr>
          <tr><td><code>session:expired</code></td><td><code>{ code }</code></td><td>Aviso proactivo cuando el token de un socket abierto llega a su vencimiento sin un <code>auth:refresh</code> v&aacute;lido. <code>code</code> es <code>AUTH_TOKEN_EXPIRED</code> o <code>AUTH_SESSION_REVOKED</code>. El servidor desconecta el socket tras la ventana de gracia salvo que llegue un <code>auth:refresh</code> v&aacute;lido</td></tr>
          <tr><td><code>user:ban</code></td><td><code>{ banned, until }</code></td><td>Se env&iacute;a a la sala personal del usuario cuando un admin lo bloquea o desbloquea con <code>/ban</code> o <code>/unban</code>, y como respuesta a <code>ban:state</code>. <code>until</code> es una fecha ISO, o <code>null</code> si el bloqueo es permanente. Un usuario bloqueado no puede enviar mensajes en ning&uacute;n chat (<code>USER_BANNED</code>) pero s&iacute; leer</td></tr>
          <tr><td><code>message:new</code></td><td><code>{ id, room_id, user_id, username, role, content, content_type, created_at }</code></td><td>Nuevo mensaje broadcast a la sala</td></tr>
          <tr><td><code>message:deleted</code></td><td><code>{ message_id, room_id }</code></td><td>Mensaje eliminado por admin</td></tr>
          <tr><td><code>typing</code></td><td><code>{ room_id, username, active }</code></td><td>Indicador de escritura</td></tr>
          <tr><td><code>direct:updated</code></td><td><code>{ chat }</code></td><td>Se env&iacute;a a la sala personal (<code>user:&lt;id&gt;</code>) de cada participante, con el chat tal como lo ve ESE usuario (misma forma que los items de <code>GET /direct-chats</code>): mensaje nuevo (no le&iacute;dos, &uacute;ltimo mensaje, el chat reaparece si estaba borrado), cierre, reapertura, lectura desde otra pesta&ntilde;a. No se env&iacute;a a quien borr&oacute; el chat</td></tr>
          <tr><td><code>direct:removed</code></td><td><code>{ id, room_id }</code></td><td>Se env&iacute;a a la sala personal de quien borr&oacute; el chat para s&iacute;, para que sus otras pesta&ntilde;as lo quiten</td></tr>
          <tr><td><code>error</code></td><td><code>{ code }</code></td><td>Ver secci&oacute;n de c&oacute;digos de error</td></tr>
        </tbody>
      </table></div>
    </section>

    <section id="es-errors">
      <h2>C&oacute;digos de error</h2>
      <p>Todas las respuestas de error HTTP: <code>{ "error": { "code": "CODIGO_DE_ERROR" } }</code><br>
      Errores Socket.IO: <code>{ "code": "CODIGO_DE_ERROR" }</code></p>
      <div class="table-wrap"><table>
        <thead><tr><th>C&oacute;digo</th><th>HTTP</th><th>Causa</th></tr></thead>
        <tbody>
          <tr><td><code>VALIDATION_ERROR</code></td><td>400</td><td>Campos faltantes o malformados</td></tr>
          <tr><td><code>AUTH_MISSING_TOKEN</code></td><td>401</td><td>Header Authorization ausente</td></tr>
          <tr><td><code>AUTH_TOKEN_INVALID</code></td><td>401</td><td>Firma JWT inv&aacute;lida o malformada</td></tr>
          <tr><td><code>AUTH_TOKEN_EXPIRED</code></td><td>401</td><td>Access token vencido (tambi&eacute;n en un socket abierto: renovarlo con <code>auth:refresh</code>)</td></tr>
          <tr><td><code>AUTH_REFRESH_EXPIRED</code></td><td>401</td><td>Cookie de refresh ausente o vencida</td></tr>
          <tr><td><code>AUTH_SESSION_REVOKED</code></td><td>401</td><td>Token emitido antes de <code>SESSIONS_VALID_AFTER</code>: todas las sesiones fueron revocadas, volver a iniciar sesi&oacute;n</td></tr>
          <tr><td><code>AUTH_INVALID_CREDENTIALS</code></td><td>401</td><td>Email, password o api_key incorrectos</td></tr>
          <tr><td><code>FORBIDDEN</code></td><td>403</td><td>Usuario sin el rol requerido</td></tr>
          <tr><td><code>FORBIDDEN_ROOM</code></td><td>403</td><td>Usuario no tiene acceso a esa sala (un chat directo es solo de sus dos participantes; no revela si existe)</td></tr>
          <tr><td><code>NOT_FOUND</code></td><td>404</td><td>Recurso no encontrado</td></tr>
          <tr><td><code>PROJECT_NOT_FOUND</code></td><td>404</td><td>api_key desconocido o proyecto inactivo</td></tr>
          <tr><td><code>USERNAME_TAKEN</code></td><td>409</td><td>Nombre de usuario ya registrado en este proyecto</td></tr>
          <tr><td><code>EMAIL_TAKEN</code></td><td>409</td><td>Email ya registrado en este proyecto</td></tr>
          <tr><td><code>DATA_IN_USE</code></td><td>409</td><td>Registro publico: correo o usuario ya en uso (no indica cual)</td></tr>
          <tr><td><code>SLUG_TAKEN</code></td><td>409</td><td>Slug de proyecto ya en uso</td></tr>
          <tr><td><code>UPLOAD_TOO_LARGE</code></td><td>413</td><td>Archivo supera el l&iacute;mite de tama&ntilde;o</td></tr>
          <tr><td><code>UPLOAD_TYPE_NOT_SUPPORTED</code></td><td>415</td><td>Tipo de archivo no permitido</td></tr>
          <tr><td><code>UPLOAD_CORRUPT</code></td><td>422</td><td>Los bytes del archivo no coinciden con el MIME declarado</td></tr>
          <tr><td><code>INVALID_TRANSITION</code></td><td>422</td><td>Transici&oacute;n de estado no permitida</td></tr>
          <tr><td><code>MESSAGE_TOO_LONG</code></td><td>422</td><td>Mensaje supera 4000 caracteres</td></tr>
          <tr><td><code>INVALID_ROOM_ID</code></td><td>422</td><td>Formato de room_id inv&aacute;lido</td></tr>
          <tr><td><code>RATE_LIMITED</code></td><td>429</td><td>Demasiadas peticiones, o cualquier bloqueo del registro (l&iacute;mites, circuito, abuso de captcha). <code>Retry-After</code> grueso</td></tr>
          <tr><td><code>CAPTCHA_INVALID</code></td><td>400</td><td>Captcha del registro faltante, vencido, reutilizado o incorrecto. Trae un desaf&iacute;o <code>captcha</code> nuevo</td></tr>
          <tr><td><code>USER_BANNED</code></td><td>403</td><td>Un admin bloque&oacute; al usuario: no puede enviar mensajes, subir im&aacute;genes ni crear chats de Soporte</td></tr>
          <tr><td><code>REASON_REQUIRED</code></td><td>400</td><td>Un bloqueo necesita un motivo (<code>/ban</code> y <code>POST /users/{id}/ban</code>)</td></tr>
          <tr><td><code>REASON_TOO_LONG</code></td><td>400</td><td>El motivo del bloqueo supera los 200 caracteres</td></tr>
          <tr><td><code>NOT_A_SUPPORT_CHAT</code></td><td>-</td><td>Resultado de comando: <code>/assign</code> y <code>/changestatus</code> solo funcionan dentro de un chat de Soporte</td></tr>
          <tr><td><code>TICKET_NOT_FOUND</code></td><td>-</td><td>Resultado de comando: el ticket no existe en el proyecto</td></tr>
          <tr><td><code>INVALID_ARGS</code></td><td>-</td><td>Resultado de comando: argumentos incorrectos. <code>/assign</code> recibe exactamente una palabra (usuario o correo)</td></tr>
          <tr><td><code>USER_NOT_FOUND</code> / <code>AMBIGUOUS_USER</code></td><td>-</td><td>Resultado de comando: nadie coincide, o varias cuentas coinciden con el nombre</td></tr>
          <tr><td><code>NOT_STAFF</code></td><td>-</td><td><code>/assign</code>: el destino es cliente, solo se asigna a admins y agentes</td></tr>
          <tr><td><code>USER_INACTIVE</code></td><td>-</td><td><code>/assign</code>: la cuenta destino est&aacute; desactivada. En un chat directo: la cuenta de quien env&iacute;a est&aacute; desactivada (HTTP 403 en subidas)</td></tr>
          <tr><td><code>TARGET_BANNED</code></td><td>-</td><td><code>/assign</code>: el destino es un agente con bloqueo vigente. <code>POST /direct-chats</code> (409): la persona tiene un bloqueo vigente</td></tr>
          <tr><td><code>DIRECT_CLOSED</code></td><td>409</td><td>El chat directo est&aacute; cerrado (solo lectura). En <code>POST /upload</code>: 403</td></tr>
          <tr><td><code>DIRECT_NOT_CLOSED</code></td><td>409</td><td>Reabrir un chat directo que no est&aacute; cerrado</td></tr>
          <tr><td><code>DIRECT_HIDDEN</code></td><td>409</td><td>Quien consulta borr&oacute; este chat directo para s&iacute;: no puede unirse ni escribir hasta que reaparezca. En <code>room:join</code>, <code>GET /messages</code> y <code>POST /upload</code> la respuesta es <code>DIRECT_HIDDEN</code> (HTTP 403)</td></tr>
          <tr><td><code>TARGET_INACTIVE</code></td><td>409</td><td>La cuenta de la otra persona est&aacute; desactivada: no se puede iniciar un chat con ella y los mensajes a ella se rechazan</td></tr>
          <tr><td><code>CANNOT_CHAT_SELF</code></td><td>400</td><td>No se puede abrir un chat con uno mismo</td></tr>
          <tr><td><code>NOT_A_DIRECT_CHAT</code></td><td>-</td><td>Resultado de comando: <code>/close</code> y <code>/reopen</code> son comandos reservados de staff que solo funcionan dentro de un chat directo. Escritos en General o Soporte responden este c&oacute;digo y el mensaje NO se env&iacute;a como texto</td></tr>
          <tr><td><code>TARGET_NOT_PARTICIPANT</code></td><td>-</td><td>Resultado de comando: dentro de un chat directo <code>/ban</code> y <code>/unban</code> solo aceptan a la otra persona</td></tr>
          <tr><td><code>IS_TICKET_OWNER</code></td><td>-</td><td><code>/assign</code>: un ticket no se asigna a quien lo abri&oacute;</td></tr>
          <tr><td><code>TICKET_FINAL</code></td><td>-</td><td><code>/assign</code>: el ticket est&aacute; resuelto, cerrado o reembolsado. Primero cambia el estado con <code>/changestatus</code></td></tr>
          <tr><td><code>ALREADY_ASSIGNED</code></td><td>-</td><td><code>/assign</code>: el destino ya es el agente asignado. No cambia nada</td></tr>
          <tr><td><code>NOT_ASSIGNED</code></td><td>409</td><td><code>DELETE /tickets/{id}/agent</code>: el ticket no tiene a nadie asignado</td></tr>
          <tr><td><code>TICKET_CHANGED</code></td><td>409</td><td><code>DELETE /tickets/{id}/agent</code>: el agente asignado cambio mientras se desasignaba. No cambia nada, reintentar</td></tr>
          <tr><td><code>INTERNAL_ERROR</code></td><td>500</td><td>Error de servidor no controlado</td></tr>
        </tbody>
      </table></div>
    </section>

  </div><!-- #lang-es -->

</div><!-- .container -->

<script>
  function switchLang(lang, card) {
    document.querySelectorAll('.lang-card').forEach(function(c) { c.classList.remove('active'); });
    card.classList.add('active');
    document.querySelectorAll('.lang-content').forEach(function(el) { el.classList.remove('visible'); });
    document.getElementById('lang-' + lang).classList.add('visible');
    document.documentElement.lang = lang;
  }
</script>

</body>
</html>"""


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


def get_guide() -> HTMLResponse:
    content = (
        _GUIDE_HTML.replace("__GUIDE_MACHINES_EN__", render_machines("en"))
        .replace("__GUIDE_MACHINES_ES__", render_machines("es"))
        .replace("__GUIDE_APPS_EN__", render_apps("en"))
        .replace("__GUIDE_APPS_ES__", render_apps("es"))
    )
    return HTMLResponse(content=content)
