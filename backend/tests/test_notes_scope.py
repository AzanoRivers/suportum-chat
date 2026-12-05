"""
Regresion estatica del alcance de la tabla `notes` (b24): toda sentencia SQL sobre `notes` debe filtrar `project_id` Y
`user_id` (las notas son personales). Misma tecnica que `test_orders_project_scope.py`: se reunen los literales del primer
argumento de cada `.execute(...)`, siguiendo nombres hasta sus asignaciones.
"""
import ast
import re
from pathlib import Path
from typing import List

from test_orders_project_scope import APP_DIR, _EXEC_NAMES, _literals, _scope_assignments

_TOUCHES = re.compile(r"\b(?:FROM|JOIN|INTO|UPDATE)\s+notes\b", re.IGNORECASE)
_REQUIRED = ("project_id", "user_id")


def notes_violations(source: str, filename: str) -> List[str]:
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
            where_literals = [lit for lit in literals if re.search(r"\bWHERE\b", lit, re.IGNORECASE)]
            if not where_literals:
                problems.append("%s:%d sin WHERE" % (filename, call.lineno))
            for lit in where_literals:
                condition = re.split(r"\bWHERE\b", lit, maxsplit=1, flags=re.IGNORECASE)[1]
                for column in _REQUIRED:
                    if condition.strip() and column not in lit:
                        problems.append("%s:%d WHERE sin %s: %r" % (filename, call.lineno, column, lit.strip()[:80]))
            if re.search(r"\bINSERT\b", text, re.IGNORECASE):
                for column in _REQUIRED:
                    if column not in text:
                        problems.append("%s:%d INSERT sin %s" % (filename, call.lineno, column))
    return problems


def test_every_sql_on_notes_filters_by_project_and_user():
    problems: List[str] = []
    checked = 0
    for path in sorted(APP_DIR.rglob("*.py")):
        source = path.read_text(encoding="utf-8-sig")
        if "notes" not in source:
            continue
        found = notes_violations(source, path.relative_to(APP_DIR).as_posix())
        if _TOUCHES.search(source) or "FROM notes" in source:
            checked += 1
        problems.extend(found)
    assert checked >= 1
    assert problems == []


def test_the_checker_catches_unscoped_statements():
    good = 'async def f(db):\n    await db.execute("SELECT id FROM notes WHERE id = ? AND project_id = ? AND user_id = ?", (1, 2, 3))\n'
    assert notes_violations(good, "x.py") == []
    no_user = 'async def f(db):\n    await db.execute("SELECT id FROM notes WHERE id = ? AND project_id = ?", (1, 2))\n'
    assert notes_violations(no_user, "x.py")
    no_project = 'async def f(db):\n    await db.execute("DELETE FROM notes WHERE id = ? AND user_id = ?", (1, 2))\n'
    assert notes_violations(no_project, "x.py")
    no_where = 'async def f(db):\n    await db.execute("SELECT id FROM notes")\n'
    assert notes_violations(no_where, "x.py")
    insert = 'async def f(db):\n    await db.execute("INSERT INTO notes (id, project_id) VALUES (?, ?)", (1, 2))\n'
    assert notes_violations(insert, "x.py")
    other = 'async def f(db):\n    await db.execute("SELECT id FROM tickets WHERE id = ?", (1,))\n'
    assert notes_violations(other, "x.py") == []
