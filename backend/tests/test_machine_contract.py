"""
Contrato de la maquina del ticket con el frontend (b15).

`TICKET_MACHINE.to_dict()` se compara con el archivo
frontend/packages/suportum-chat/src/lib/machines/ticketMachine.contract.json (que se commitea). Si difieren la
prueba falla e indica como regenerarlo. No toca la base de datos ni el servidor.
"""
import json

from app.core.machines import export_contract
from app.core.machines.export_contract import CONTRACT_PATH, REGENERATE_COMMAND, contract_text, read_contract
from app.core.machines.direct_machine import DIRECT_MACHINE
from app.core.machines.ticket_machine import TICKET_MACHINE

# Armado por partes para que este archivo no contenga la entidad que prohibe.
MDASH_ENTITY = "&m" + "dash;"


def test_contract_file_matches_the_machine():
    on_disk = read_contract()
    assert on_disk is not None, "contract file missing, run: " + REGENERATE_COMMAND
    assert json.loads(on_disk) == TICKET_MACHINE.to_dict(), "contract out of date, run: " + REGENERATE_COMMAND
    # Tambien el texto exacto: evita diferencias de formato que ensucien el diff
    assert on_disk == contract_text(), "contract formatting out of date, run: " + REGENERATE_COMMAND


def test_contract_path_is_inside_the_frontend_package():
    assert CONTRACT_PATH.parts[-5:] == ("suportum-chat", "src", "lib", "machines", "ticketMachine.contract.json")
    assert "frontend" in CONTRACT_PATH.parts


def test_contract_text_is_stable_and_has_no_forbidden_characters():
    assert contract_text() == contract_text()
    text = contract_text()
    assert "\u2014" not in text and MDASH_ENTITY not in text
    assert text.endswith("\n") and "\r" not in text


def test_contract_exposes_what_the_frontend_needs():
    data = json.loads(contract_text())
    meta = data["meta"]
    assert data["initial"] == "new"
    assert meta["final"] == ["refund", "resolved", "closed"]
    assert meta["settable"] == ["open", "processing", "priority", "error", "refund", "resolved", "closed"]
    assert meta["staff_reply"]["pending"] == "open"
    assert meta["owner_can_write"]["closed"] is False and meta["owner_can_write"]["open"] is True
    events = {t["event"] for t in data["transitions"]}
    assert {"create", "staff_reply", "owner_message", "set_status", "assign", "unassign"} <= events


def test_check_mode_reports_up_to_date(capsys):
    assert export_contract.main(["--check"]) == 0
    assert "up to date" in capsys.readouterr().out


def test_check_mode_reports_stale_file_without_writing(monkeypatch, tmp_path, capsys):
    fake = tmp_path / "ticketMachine.contract.json"
    fake.write_text("{}\n", encoding="utf-8")
    monkeypatch.setattr(export_contract, "CONTRACT_PATH", fake)
    assert export_contract.main(["--check"]) == 1
    out = capsys.readouterr().out
    assert REGENERATE_COMMAND in out
    assert fake.read_text(encoding="utf-8") == "{}\n"


def test_write_mode_creates_the_folder(monkeypatch, tmp_path):
    target = tmp_path / "nested" / "dir" / "ticketMachine.contract.json"
    direct_target = tmp_path / "nested" / "dir" / "directMachine.contract.json"
    monkeypatch.setattr(export_contract, "CONTRACT_PATH", target)
    monkeypatch.setattr(export_contract, "DIRECT_CONTRACT_PATH", direct_target)
    assert export_contract.main([]) == 0
    assert json.loads(target.read_text(encoding="utf-8")) == TICKET_MACHINE.to_dict()
    # b18: el mismo comando escribe tambien el contrato de los chats directos
    assert json.loads(direct_target.read_text(encoding="utf-8")) == DIRECT_MACHINE.to_dict()


def test_guide_is_generated_from_the_catalog_and_the_machine():
    from app.core.chat_commands import COMMANDS
    from app.guide import get_guide

    page = get_guide().body.decode("utf-8")
    assert "__GUIDE_MACHINES" not in page
    for name, command in COMMANDS.items():
        assert "<code>/%s</code>" % name in page
        for step in command.steps:
            assert "<code>%s</code>" % step in page
    assert "Ticket state machine" in page and "M&aacute;quina de estados del ticket" in page
    assert "\u2014" not in page and MDASH_ENTITY not in page
