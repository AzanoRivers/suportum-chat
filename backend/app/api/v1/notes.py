"""
App Notas (b24): notas PERSONALES reordenables. Cada cuenta (admin, agent o client) ve y edita solo las suyas.

GET    /notes          -> { notes: [...] } ordenadas por position
POST   /notes          -> 201 { note }, entra al final (`color` opcional: `#RRGGBB`, null o ausente = sin color, 422 NOTE_COLOR_INVALID)
PATCH  /notes/{id}     -> { note } (`color: null` quita el color)
DELETE /notes/{id}     -> 204
PUT    /notes/order    -> { notes: [...] } con position 0..n-1 (ids = EXACTAMENTE el conjunto de la cuenta)

TODA sentencia sobre `notes` filtra `project_id` Y `user_id` con los valores del JWT. Una nota ajena responde 404 (nunca 403).
"""
import logging
import re
from typing import Any, List, Optional
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, Depends, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, StrictStr, field_validator, model_validator

from app.core.errors import error_response
from app.core.guards import require_any
from app.core.rate_limit import check_rate_limit
from app.core.utils import now_iso
from app.database import get_db

logger = logging.getLogger("suportum")

router = APIRouter()

TITLE_MAX = 100
BODY_MAX = 5000
NOTES_MAX_PER_USER = 200
WRITE_MAX_PER_MINUTE = 120

_COLUMNS = "id, title, body, color, position, created_at, updated_at"

# b29: SOLO `#RRGGBB` (se guarda en minusculas). Nada de CSS, nombres de color ni rgb(): evita inyeccion de estilos.
_COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")
COLOR_INVALID = "NOTE_COLOR_INVALID"


def _validate_title(value: Optional[str]) -> str:
    if value is None:
        raise ValueError("VALIDATION_ERROR")
    value = value.strip()
    if len(value) < 1 or len(value) > TITLE_MAX:
        raise ValueError("VALIDATION_ERROR")
    return value


def _validate_body(value: Optional[str]) -> str:
    if value is None or len(value) > BODY_MAX:
        raise ValueError("VALIDATION_ERROR")
    return value


def normalize_color(value: Any) -> Optional[str]:
    """Color normalizado a `#rrggbb` en minusculas, o None si `value` no es un hex de 6 digitos (pura; el llamador decide el error)."""
    if isinstance(value, str) and _COLOR_RE.fullmatch(value):
        return value.lower()
    return None


class NoteCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: StrictStr
    body: StrictStr = ""
    # Se valida a mano en el endpoint para responder 422 NOTE_COLOR_INVALID (null o ausente = sin color)
    color: Optional[Any] = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        return _validate_title(v)

    @field_validator("body")
    @classmethod
    def _body(cls, v: str) -> str:
        return _validate_body(v)


class NotePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: Optional[StrictStr] = None
    body: Optional[StrictStr] = None
    # `color: null` en el PATCH quita el color; si no viene, no se toca
    color: Optional[Any] = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: Optional[str]) -> str:
        return _validate_title(v)

    @field_validator("body")
    @classmethod
    def _body(cls, v: Optional[str]) -> str:
        return _validate_body(v)

    @model_validator(mode="after")
    def _at_least_one(self) -> "NotePatch":
        if not self.model_fields_set:
            raise ValueError("VALIDATION_ERROR")
        return self


class NoteOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ids: List[StrictStr]


def _rate_limited() -> JSONResponse:
    return error_response("RATE_LIMITED", 429, {"Retry-After": "60"})


def _write_allowed(user_id: str) -> bool:
    return check_rate_limit("notes_write:" + user_id, WRITE_MAX_PER_MINUTE, 60)


async def _fetch_note(db: aiosqlite.Connection, project_id: str, user_id: str, note_id: str) -> Optional[dict]:
    async with db.execute(
        "SELECT " + _COLUMNS + " FROM notes WHERE id = ? AND project_id = ? AND user_id = ?",
        (note_id, project_id, user_id),
    ) as cursor:
        row = await cursor.fetchone()
    return dict(row) if row is not None else None


async def _list_notes(db: aiosqlite.Connection, project_id: str, user_id: str) -> List[dict]:
    async with db.execute(
        "SELECT " + _COLUMNS + " FROM notes WHERE project_id = ? AND user_id = ?"
        " ORDER BY position ASC, created_at ASC, id ASC",
        (project_id, user_id),
    ) as cursor:
        rows = await cursor.fetchall()
    return [dict(r) for r in rows]


@router.get("")
async def list_notes(scoped: dict = require_any, db: aiosqlite.Connection = Depends(get_db)) -> dict:
    return {"notes": await _list_notes(db, scoped["project"]["id"], scoped["user_id"])}


@router.post("", status_code=201)
async def create_note(body: NoteCreate, scoped: dict = require_any, db: aiosqlite.Connection = Depends(get_db)):
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    if not _write_allowed(user_id):
        return _rate_limited()
    color: Optional[str] = None
    if body.color is not None:
        color = normalize_color(body.color)
        if color is None:
            return error_response(COLOR_INVALID, 422)
    note_id = str(uuid4())
    now = now_iso()
    # Un solo INSERT ... SELECT: el tope, la posicion final (max + 1) y el alta son atomicos aunque lleguen en paralelo
    cursor = await db.execute(
        "INSERT INTO notes (id, project_id, user_id, title, body, color, position, created_at, updated_at)"
        " SELECT ?, ?, ?, ?, ?, ?, s.next_position, ?, ? FROM"
        " (SELECT COUNT(*) AS total, COALESCE(MAX(position), -1) + 1 AS next_position"
        " FROM notes WHERE project_id = ? AND user_id = ?) AS s WHERE s.total < ?",
        (note_id, project_id, user_id, body.title, body.body, color, now, now, project_id, user_id, NOTES_MAX_PER_USER),
    )
    inserted = cursor.rowcount
    await cursor.close()
    await db.commit()
    if inserted != 1:
        return error_response("NOTES_LIMIT", 409)
    note = await _fetch_note(db, project_id, user_id, note_id)
    return JSONResponse(status_code=201, content={"note": note})


@router.put("/order")
async def reorder_notes(body: NoteOrder, scoped: dict = require_any, db: aiosqlite.Connection = Depends(get_db)):
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    if not _write_allowed(user_id):
        return _rate_limited()
    current = await _list_notes(db, project_id, user_id)
    own_ids = {n["id"] for n in current}
    if len(body.ids) != len(set(body.ids)) or set(body.ids) != own_ids:
        return error_response("VALIDATION_ERROR", 400)
    if body.ids:
        # Un solo UPDATE con CASE: todas las posiciones cambian en la misma sentencia (atomico)
        cases = " ".join("WHEN ? THEN ?" for _ in body.ids)
        params: list = []
        for index, note_id in enumerate(body.ids):
            params.extend([note_id, index])
        params.extend([now_iso(), project_id, user_id])
        cursor = await db.execute(
            "UPDATE notes SET position = CASE id " + cases + " END, updated_at = ? WHERE project_id = ? AND user_id = ?",
            params,
        )
        await cursor.close()
        await db.commit()
    return {"notes": await _list_notes(db, project_id, user_id)}


@router.patch("/{note_id}")
async def update_note(
    note_id: str, body: NotePatch, scoped: dict = require_any, db: aiosqlite.Connection = Depends(get_db)
):
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    if not _write_allowed(user_id):
        return _rate_limited()
    fields = {k: getattr(body, k) for k in ("title", "body") if k in body.model_fields_set}
    if "color" in body.model_fields_set:
        if body.color is None:
            fields["color"] = None  # quitar el color
        else:
            color = normalize_color(body.color)
            if color is None:
                return error_response(COLOR_INVALID, 422)
            fields["color"] = color
    sets = ", ".join("%s = ?" % column for column in fields)  # nombres fijos del codigo, nunca del cliente
    cursor = await db.execute(
        "UPDATE notes SET " + sets + ", updated_at = ? WHERE id = ? AND project_id = ? AND user_id = ?",
        list(fields.values()) + [now_iso(), note_id, project_id, user_id],
    )
    changed = cursor.rowcount
    await cursor.close()
    await db.commit()
    if changed != 1:
        return error_response("NOT_FOUND", 404)
    return {"note": await _fetch_note(db, project_id, user_id, note_id)}


@router.delete("/{note_id}", status_code=204)
async def delete_note(note_id: str, scoped: dict = require_any, db: aiosqlite.Connection = Depends(get_db)):
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    if not _write_allowed(user_id):
        return _rate_limited()
    cursor = await db.execute(
        "DELETE FROM notes WHERE id = ? AND project_id = ? AND user_id = ?", (note_id, project_id, user_id)
    )
    changed = cursor.rowcount
    await cursor.close()
    await db.commit()
    if changed != 1:
        return error_response("NOT_FOUND", 404)
    return Response(status_code=204)
