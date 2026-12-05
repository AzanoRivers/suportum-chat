"""
Regresion estatica del alcance de las tablas `wallet_entries` y `order_payments` (b26): toda sentencia SQL sobre ellas debe
filtrar `project_id` (el dinero de un proyecto jamas se mezcla con el de otro). Un INSERT ... VALUES debe nombrar la columna
`project_id`. Misma tecnica que `test_notes_scope.py`.
"""
import ast
import re
from typing import List

from test_orders_project_scope import APP_DIR, _EXEC_NAMES, _literals, _scope_assignments

_TOUCHES = re.compile(r"\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:wallet_entries|order_payments)\b", re.IGNORECASE)
_TABLES = ("wallet_entries", "order_payments")


def wallet_violations(source: str, filename: str) -> List[str]:
    tree = ast.parse(source)
    module_assigns = _scope_assignments(tree)
    problems: List[str] = []
    scopes = [n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))] + [tree]
    seen = set()
    for scope in scopes:
        assigns = dict(module_assigns)
        for name, values in _scope_assignments(scope).items():
            assigns[name] = assigns.get(name, []) + values
        for call in ast.walk(scope):
            if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute) and call.func.attr in _EXEC_NAMES):
                continue
            if not call.args or id(call) in seen:
                continue
            seen.add(id(call))
            literals = _literals(call.args[0], assigns, set())
            text = " ".join(literals)
            if not _TOUCHES.search(text):
                continue
            if re.search(r"\bINSERT\b", text, re.IGNORECASE):
                if "project_id" not in text:
                    problems.append("%s:%d INSERT sin project_id" % (filename, call.lineno))
                continue
            where_literals = [lit for lit in literals if re.search(r"\bWHERE\b", lit, re.IGNORECASE)]
            if not where_literals:
                problems.append("%s:%d sin WHERE" % (filename, call.lineno))
            # El WHERE puede armarse por partes (lista de condiciones): se exige project_id en el conjunto de literales
            if where_literals and "project_id" not in text:
                problems.append("%s:%d WHERE sin project_id: %r" % (filename, call.lineno, text.strip()[:80]))
    return problems


def test_every_sql_on_wallet_tables_filters_by_project():
    problems: List[str] = []
    checked = 0
    for path in sorted(APP_DIR.rglob("*.py")):
        source = path.read_text(encoding="utf-8-sig")
        if not any(table in source for table in _TABLES):
            continue
        found = wallet_violations(source, path.relative_to(APP_DIR).as_posix())
        if _TOUCHES.search(source):
            checked += 1
        problems.extend(found)
    assert checked >= 2
    assert problems == []


def test_the_checker_catches_unscoped_statements():
    good = 'async def f(db):\n    await db.execute("SELECT id FROM wallet_entries WHERE project_id = ? AND user_id = ?", (1, 2))\n'
    assert wallet_violations(good, "x.py") == []
    no_project = 'async def f(db):\n    await db.execute("SELECT id FROM wallet_entries WHERE user_id = ?", (1,))\n'
    assert wallet_violations(no_project, "x.py")
    payments = 'async def f(db):\n    await db.execute("SELECT id FROM order_payments WHERE id = ?", (1,))\n'
    assert wallet_violations(payments, "x.py")
    no_where = 'async def f(db):\n    await db.execute("SELECT id FROM order_payments")\n'
    assert wallet_violations(no_where, "x.py")
    update = 'async def f(db):\n    await db.execute("UPDATE wallet_entries SET amount = 1 WHERE id = ?", (1,))\n'
    assert wallet_violations(update, "x.py")
    insert = 'async def f(db):\n    await db.execute("INSERT INTO wallet_entries (id, user_id) VALUES (?, ?)", (1, 2))\n'
    assert wallet_violations(insert, "x.py")
    insert_ok = 'async def f(db):\n    await db.execute("INSERT INTO wallet_entries (id, project_id) VALUES (?, ?)", (1, 2))\n'
    assert wallet_violations(insert_ok, "x.py") == []
    other = 'async def f(db):\n    await db.execute("SELECT id FROM tickets WHERE id = ?", (1,))\n'
    assert wallet_violations(other, "x.py") == []
