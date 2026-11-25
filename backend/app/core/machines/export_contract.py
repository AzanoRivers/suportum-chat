"""
Exporta las tablas de las maquinas compartidas con el frontend a sus archivos de contrato.

  python -m app.core.machines.export_contract           escribe el archivo
  python -m app.core.machines.export_contract --check   no escribe: sale con 1 si el archivo esta desactualizado

Los archivos se commitean en frontend/packages/suportum-chat/src/lib/machines/:
  ticketMachine.contract.json   TICKET_MACHINE.to_dict()
  directMachine.contract.json   DIRECT_MACHINE.to_dict() (Buzon: chats directos y apps por rol)
La prueba tests/test_machine_contract.py compara cada `to_dict()` con su archivo y falla si difieren. Este script no
toca la base de datos ni el servidor: solo serializa la definicion pura de las maquinas.
"""
import json
import sys
from pathlib import Path
from typing import List, Optional

from app.core.machines.direct_machine import DIRECT_MACHINE
from app.core.machines.ticket_machine import TICKET_MACHINE

# backend/app/core/machines/export_contract.py -> raiz del repo es parents[4]
REPO_ROOT = Path(__file__).resolve().parents[4]
CONTRACT_PATH = (
    REPO_ROOT / "frontend" / "packages" / "suportum-chat" / "src" / "lib" / "machines" / "ticketMachine.contract.json"
)
DIRECT_CONTRACT_PATH = CONTRACT_PATH.with_name("directMachine.contract.json")
REGENERATE_COMMAND = "python -m app.core.machines.export_contract"


def contract_text() -> str:
    """Texto exacto del archivo de contrato (JSON con sangria de 2, UTF-8, terminado en salto de linea)."""
    return json.dumps(TICKET_MACHINE.to_dict(), indent=2, ensure_ascii=False) + "\n"


def read_contract() -> Optional[str]:
    """Contenido actual del archivo (saltos de linea normalizados a \\n), o None si no existe."""
    if not CONTRACT_PATH.is_file():
        return None
    return CONTRACT_PATH.read_text(encoding="utf-8").replace("\r\n", "\n")


def write_contract() -> Path:
    CONTRACT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(CONTRACT_PATH, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(contract_text())
    return CONTRACT_PATH


def direct_contract_text() -> str:
    """Texto exacto del archivo de contrato de los chats directos (mismo formato que el del ticket)."""
    return json.dumps(DIRECT_MACHINE.to_dict(), indent=2, ensure_ascii=False) + "\n"


def read_direct_contract() -> Optional[str]:
    if not DIRECT_CONTRACT_PATH.is_file():
        return None
    return DIRECT_CONTRACT_PATH.read_text(encoding="utf-8").replace("\r\n", "\n")


def write_direct_contract() -> Path:
    DIRECT_CONTRACT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(DIRECT_CONTRACT_PATH, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(direct_contract_text())
    return DIRECT_CONTRACT_PATH


def main(argv: Optional[List[str]] = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if "--check" in args:
        if read_contract() == contract_text() and read_direct_contract() == direct_contract_text():
            print("contract up to date: %s, %s" % (CONTRACT_PATH, DIRECT_CONTRACT_PATH))
            return 0
        print("contract out of date, run: %s" % REGENERATE_COMMAND)
        return 1
    print("written: %s" % write_contract())
    print("written: %s" % write_direct_contract())
    return 0


if __name__ == "__main__":
    sys.exit(main())
