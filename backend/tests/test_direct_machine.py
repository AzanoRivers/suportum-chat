"""
Maquina de los chats directos (b18): matriz completa de decisiones, politica de apps por rol y contrato con el frontend.

Es pura (sin base ni red). La matriz se compara contra un ORACULO escrito aparte en este archivo (el orden de los
codigos de error es el contrato), no contra la propia maquina.
"""
import itertools
import json
from typing import Optional

import pytest

from app.core.machines import direct_machine as dm
from app.core.machines.engine import Allowed, Denied
from app.core.machines.export_contract import (
    DIRECT_CONTRACT_PATH, REGENERATE_COMMAND, direct_contract_text, read_direct_contract,
)

ROLES = ("client", "agent", "admin")
STATUSES = (None, "open", "closed")
BOOLS = (True, False)


def code_of(decision) -> Optional[str]:
    return decision.code if isinstance(decision, Denied) else None


# ---------------------------------------------------------------------------
# can_open
# ---------------------------------------------------------------------------

def oracle_open(role, target_exists, same_project, is_self, target_active, target_banned) -> Optional[str]:
    if role not in ("admin", "agent"):
        return "FORBIDDEN"
    if not target_exists:
        return "USER_NOT_FOUND"
    if not same_project:
        return "USER_NOT_FOUND"
    if is_self:
        return "CANNOT_CHAT_SELF"
    if not target_active:
        return "TARGET_INACTIVE"
    if target_banned:
        return "TARGET_BANNED"
    return None


@pytest.mark.parametrize("existing", STATUSES)
@pytest.mark.parametrize("role", ROLES)
def test_can_open_matrix(role, existing):
    for facts in itertools.product(BOOLS, repeat=5):
        decision = dm.can_open(role, *facts, existing_status=existing)
        expected = oracle_open(role, *facts)
        assert code_of(decision) == expected, (role, facts, existing)
        if expected is None:
            # NEW pasa a open; una que ya existe se devuelve como esta (idempotente)
            assert decision == Allowed(existing or "open")


# ---------------------------------------------------------------------------
# can_send
# ---------------------------------------------------------------------------

def oracle_send(status, is_member, hidden, active, banned, other_active) -> Optional[str]:
    if status is None:
        return "NOT_FOUND"
    if not is_member:
        return "NOT_A_MEMBER"
    if not active:
        return "USER_INACTIVE"
    if banned:
        return "USER_BANNED"
    if hidden:
        return "DIRECT_HIDDEN"
    if status == "closed":
        return "DIRECT_CLOSED"
    if not other_active:
        return "TARGET_INACTIVE"
    return None


@pytest.mark.parametrize("status", STATUSES)
def test_can_send_matrix(status):
    for facts in itertools.product(BOOLS, repeat=5):
        is_member, hidden, active, banned, other_active = facts
        decision = dm.can_send(status, is_member, hidden, active, banned, other_active)
        assert code_of(decision) == oracle_send(status, *facts), (status, facts)


def test_can_send_documented_examples():
    assert dm.can_send("open", True, False, True, False, True) == Allowed("open")
    assert code_of(dm.can_send("closed", True, False, True, False, True)) == "DIRECT_CLOSED"
    assert code_of(dm.can_send("open", True, True, True, False, True)) == "DIRECT_HIDDEN"
    assert code_of(dm.can_send("open", False, False, True, False, True)) == "NOT_A_MEMBER"
    assert code_of(dm.can_send("open", True, False, True, False, False)) == "TARGET_INACTIVE"
    assert code_of(dm.can_send("open", True, False, True, True, True)) == "USER_BANNED"
    # Un chat cerrado con el otro inactivo dice cerrado (el cierre se evalua antes)
    assert code_of(dm.can_send("closed", True, False, True, False, False)) == "DIRECT_CLOSED"


# ---------------------------------------------------------------------------
# can_close / can_reopen / can_delete / can_read
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("status", STATUSES)
@pytest.mark.parametrize("role", ROLES)
@pytest.mark.parametrize("is_member", BOOLS)
def test_close_and_reopen_matrix(role, is_member, status):
    def oracle(already: str, wrong_state: str) -> Optional[str]:
        if status is None:
            return "NOT_FOUND"
        if not is_member:
            return "NOT_A_MEMBER"
        if role not in ("admin", "agent"):
            return "FORBIDDEN"
        return wrong_state if status == already else None

    close = dm.can_close(role, is_member, status)
    reopen = dm.can_reopen(role, is_member, status)
    assert code_of(close) == oracle("closed", "DIRECT_CLOSED")
    assert code_of(reopen) == oracle("open", "DIRECT_NOT_CLOSED")
    if isinstance(close, Allowed):
        assert close.target == "closed"
    if isinstance(reopen, Allowed):
        assert reopen.target == "open"


@pytest.mark.parametrize("status", STATUSES)
def test_delete_and_read_matrix(status):
    for is_member, hidden in itertools.product(BOOLS, repeat=2):
        delete = dm.can_delete(is_member, status)
        read = dm.can_read(is_member, hidden, status)
        if status is None:
            assert code_of(delete) == "NOT_FOUND" and code_of(read) == "NOT_FOUND"
            continue
        # Cualquier participante borra, tambien un cliente y tambien un chat cerrado
        assert code_of(delete) == (None if is_member else "NOT_A_MEMBER")
        assert code_of(read) == ("NOT_A_MEMBER" if not is_member else "DIRECT_HIDDEN" if hidden else None)


def test_only_staff_participants_moderate():
    assert dm.can_close("admin", True, "open").ok and dm.can_close("agent", True, "open").ok
    assert code_of(dm.can_close("client", True, "open")) == "FORBIDDEN"
    assert code_of(dm.can_close("admin", False, "open")) == "NOT_A_MEMBER"
    assert dm.can_reopen("agent", True, "closed").ok
    assert code_of(dm.can_reopen("client", True, "closed")) == "FORBIDDEN"


# ---------------------------------------------------------------------------
# Politica de acceso por rol
# ---------------------------------------------------------------------------

def test_apps_for_role():
    assert dm.apps_for_role("client") == ("chat", "support", "orders", "inbox", "notes", "wallet", "profile")
    assert dm.apps_for_role("agent") == ("chat", "support", "tickets", "orders", "inbox", "notes", "wallet", "profile")
    assert dm.apps_for_role("admin") == ("chat", "support", "tickets", "orders", "users", "inbox", "notes", "wallet", "settings")
    assert dm.apps_for_role("") == () and dm.apps_for_role("root") == () and dm.apps_for_role("ADMIN") == ()


def test_users_app_is_admin_only_and_everyone_sees_the_inbox():
    for role in ROLES:
        assert dm.can_see_app(role, "inbox"), role
        assert dm.can_see_app(role, "users") == (role == "admin"), role
    owners = [role for role in ROLES if "users" in dm.apps_for_role(role)]
    assert owners == ["admin"]
    assert dm.ADMIN_ONLY_APPS == ("users",)
    # Los ids de una lista no se repiten
    for role in ROLES:
        apps = dm.apps_for_role(role)
        assert len(apps) == len(set(apps))


# ---------------------------------------------------------------------------
# La tabla: definicion bien formada y contrato con el frontend
# ---------------------------------------------------------------------------

def test_machine_is_well_formed():
    assert dm.DIRECT_MACHINE.validate() == []
    assert dm.DIRECT_MACHINE.state_names == ("new", "open", "closed")
    assert set(dm.DIRECT_MACHINE.events) == {"open", "send", "close", "reopen", "delete", "read"}
    # Un estado desconocido y un evento desconocido no lanzan
    assert code_of(dm.DIRECT_MACHINE.fire("weird", "send", dm.DirectContext())) == "UNKNOWN_STATE"
    assert code_of(dm.DIRECT_MACHINE.fire("open", "weird", dm.DirectContext())) == "NO_TRANSITION"


def test_contract_file_matches_the_machine():
    on_disk = read_direct_contract()
    assert on_disk is not None, "contract file missing, run: " + REGENERATE_COMMAND
    assert json.loads(on_disk) == dm.DIRECT_MACHINE.to_dict(), "contract out of date, run: " + REGENERATE_COMMAND
    assert on_disk == direct_contract_text()
    assert DIRECT_CONTRACT_PATH.parts[-5:] == ("suportum-chat", "src", "lib", "machines", "directMachine.contract.json")


def test_contract_exposes_apps_and_markers_without_forbidden_characters():
    data = json.loads(direct_contract_text())
    assert data["meta"]["apps"]["admin"] == list(dm.apps_for_role("admin"))
    assert data["meta"]["admin_only_apps"] == ["users"]
    assert data["meta"]["markers"] == {"closed": "direct_closed", "reopened": "direct_reopened"}
    assert data["meta"]["preview_max_length"] == 80
    text = direct_contract_text()
    assert chr(0x2014) not in text and "&m" + "dash;" not in text and "\r" not in text and text.endswith("\n")
