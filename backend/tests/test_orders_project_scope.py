"""
Regresion estatica del aislamiento entre proyectos (b21 seccion 7b).

Recorre `app/**/*.py`, encuentra cada `.execute(...)` cuyo SQL toca `orders` o `project_server_keys` y falla si alguna
sentencia no filtra por `project_id`. Las sentencias se arman con varios literales (`ORDER_SELECT + " WHERE ..."`), asi que
para cada llamada se reunen los literales de su primer argumento, siguiendo los nombres (`query`, `where_clause`,
`conditions.append(...)`) hasta sus asignaciones dentro de la funcion y del modulo.

Reglas por sentencia:
- Salvo un INSERT, debe tener al menos un literal con WHERE, y TODO literal con WHERE y condicion debe nombrar `project_id` (asi una
  variante de `if role == ...` sin filtro no se esconde detras de otra que si lo tiene).
- Un INSERT debe nombrar `project_id` en alguno de sus literales.

Excepciones (EXCEPTIONS), cada una justificada: solo la resolucion de una clave de servidor por su hash, que es justamente la
que descubre el proyecto.
"""
import ast
import re
from pathlib import Path
from typing import Dict, List, Set

APP_DIR = Path(__file__).resolve().parent.parent / "app"
_TOUCHES = re.compile(r"\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:orders|project_server_keys)\b", re.IGNORECASE)
_EXEC_NAMES = {"execute", "executemany", "executescript"}

# (archivo relativo a app/, fragmento unico del SQL) -> motivo
EXCEPTIONS = {
    ("core/server_keys.py", "k.key_hash = ?"): "resuelve el proyecto a partir del hash de la clave de servidor (no hay proyecto todavia)",
}


def _scope_assignments(scope: ast.AST) -> Dict[str, List[ast.AST]]:
    """name -> nodos que le dan valor en este alcance (asignaciones, +=, y `name.append(x)`)."""
    result: Dict[str, List[ast.AST]] = {}
    for node in ast.walk(scope):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    result.setdefault(target.id, []).append(node.value)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.value is not None:
            result.setdefault(node.target.id, []).append(node.value)
        elif isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Name):
            result.setdefault(node.target.id, []).append(node.value)
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "append"
            and isinstance(node.func.value, ast.Name)
            and node.args
        ):
            result.setdefault(node.func.value.id, []).append(node.args[0])
    return result


def _literals(node: ast.AST, assigns: Dict[str, List[ast.AST]], seen: Set[str]) -> List[str]:
    out: List[str] = []
    for child in ast.walk(node):
        if isinstance(child, ast.Constant) and isinstance(child.value, str):
            out.append(child.value)
        elif isinstance(child, ast.Name) and child.id in assigns and child.id not in seen:
            seen.add(child.id)
            for value in assigns[child.id]:
                out.extend(_literals(value, assigns, seen))
    return out


def sql_violations(source: str, filename: str) -> List[str]:
    tree = ast.parse(source)
    module_assigns = _scope_assignments(tree)
    problems: List[str] = []
    scopes = [n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))] + [tree]
    checked: Set[int] = set()
    for scope in scopes:
        assigns = dict(module_assigns)
        for name, values in _scope_assignments(scope).items():
            assigns[name] = assigns.get(name, []) + values
        for call in ast.walk(scope):
            if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute) and call.func.attr in _EXEC_NAMES):
                continue
            if not call.args or id(call) in checked:
                continue
            checked.add(id(call))
            literals = _literals(call.args[0], assigns, set())
            text = " ".join(literals)
            if not _TOUCHES.search(text):
                continue
            if any(filename == f and frag in text for (f, frag) in EXCEPTIONS):
                continue
            where_literals = [lit for lit in literals if re.search(r"\bWHERE\b", lit, re.IGNORECASE)]
            is_insert = text.lstrip().upper().startswith("INSERT")
            if not where_literals and not is_insert:
                problems.append("%s:%d sin WHERE" % (filename, call.lineno))
            for lit in where_literals:
                condition = re.split(r"\bWHERE\b", lit, maxsplit=1, flags=re.IGNORECASE)[1]
                if condition.strip() and "project_id" not in lit:
                    problems.append("%s:%d WHERE sin project_id: %r" % (filename, call.lineno, lit.strip()[:80]))
            if re.search(r"\bINSERT\b", text, re.IGNORECASE) and "project_id" not in text:
                problems.append("%s:%d INSERT sin project_id" % (filename, call.lineno))
    return problems


def test_every_sql_on_orders_and_server_keys_filters_by_project():
    problems: List[str] = []
    checked_files = 0
    for path in sorted(APP_DIR.rglob("*.py")):
        rel = path.relative_to(APP_DIR).as_posix()
        source = path.read_text(encoding="utf-8-sig")
        if "orders" not in source and "project_server_keys" not in source:
            continue
        checked_files += 1
        problems.extend(sql_violations(source, rel))
    assert checked_files >= 3
    assert problems == []


def test_the_checker_catches_unscoped_statements():
    good = 'async def f(db):\n    await db.execute("SELECT id FROM orders WHERE id = ? AND project_id = ?", (1, 2))\n'
    assert sql_violations(good, "x.py") == []

    no_where = 'async def f(db):\n    await db.execute("SELECT id FROM orders")\n'
    assert sql_violations(no_where, "x.py")

    only_id = 'async def f(db):\n    await db.execute("SELECT id FROM orders WHERE id = ?", (1,))\n'
    assert sql_violations(only_id, "x.py")

    # Una variante sin filtro no se esconde detras de otra que si lo tiene
    variant = (
        "BASE = 'SELECT id FROM orders o'\n"
        "async def f(db, admin):\n"
        "    if admin:\n"
        "        q = BASE + ' WHERE o.id = ? AND o.project_id = ?'\n"
        "    else:\n"
        "        q = BASE + ' WHERE o.id = ?'\n"
        "    await db.execute(q, (1,))\n"
    )
    assert sql_violations(variant, "x.py")

    # Condiciones armadas en una lista
    listed = (
        "async def f(db, extra):\n"
        "    conditions = ['o.project_id = ?']\n"
        "    conditions.append('o.id = ?')\n"
        "    q = 'SELECT id FROM orders o WHERE ' + ' AND '.join(conditions)\n"
        "    await db.execute(q, ())\n"
    )
    assert sql_violations(listed, "x.py") == []

    insert = 'async def f(db):\n    await db.execute("INSERT INTO orders (id, title) VALUES (?, ?)", (1, 2))\n'
    assert sql_violations(insert, "x.py")

    keys = 'async def f(db):\n    await db.execute("UPDATE project_server_keys SET revoked_at = 1 WHERE id = ?", (1,))\n'
    assert sql_violations(keys, "x.py")

    other_table = 'async def f(db):\n    await db.execute("SELECT id FROM tickets WHERE id = ?", (1,))\n'
    assert sql_violations(other_table, "x.py") == []
