"""
Exporta la tabla de la maquina del ticket al archivo de contrato que comparte con el frontend.

  python -m app.core.machines.export_contract           escribe el archivo
  python -m app.core.machines.export_contract --check   no escribe: sale con 1 si el archivo esta desactualizado

El archivo (frontend/packages/suportum-chat/src/lib/machines/ticketMachine.contract.json) se commitea. La prueba
tests/test_machine_contract.py compara `TICKET_MACHINE.to_dict()` con el y falla si difieren. Este script no toca
la base de datos ni el servidor: solo serializa la definicion pura de la maquina.
"""
import json
import sys
from pathlib import Path
from typing import List, Optional

from app.core.machines.ticket_machine import TICKET_MACHINE

# backend/app/core/machines/export_contract.py -> raiz del repo es parents[4]
REPO_ROOT = Path(__file__).resolve().parents[4]
CONTRACT_PATH = (
    REPO_ROOT / "frontend" / "packages" / "suportum-chat" / "src" / "lib" / "machines" / "ticketMachine.contract.json"
)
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


def main(argv: Optional[List[str]] = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if "--check" in args:
        if read_contract() == contract_text():
            print("contract up to date: %s" % CONTRACT_PATH)
            return 0
        print("contract out of date, run: %s" % REGENERATE_COMMAND)
        return 1
    print("written: %s" % write_contract())
    return 0


if __name__ == "__main__":
    sys.exit(main())
