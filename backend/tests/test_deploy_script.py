"""
Flujo de scripts/linux/deploy.sh (el que corre en el VPS) con comandos simulados: git, pip, python, systemctl.

El detalle de los escenarios esta en tests/deploy_flow.sh. Aqui solo se ejecuta y se exige que pasen todos:
- Todo bien: instala, verifica, guarda el hash y reinicia el servicio.
- Falla la instalacion, el upgrade introduce conflictos NUEVOS o la app deja de importar: revierte paquetes Y
  repositorio al commit anterior y NO reinicia el servicio.
- Un conflicto que ya existia antes no bloquea el deploy.
- Deteccion de versiones nuevas con el hash igual al actual.

Necesita bash (en Windows, el de Git). Si no hay uno utilizable la prueba se omite.
"""
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional

import pytest

TESTS_DIR = Path(__file__).resolve().parent


def _find_bash() -> Optional[str]:
    candidates = []
    if sys.platform == "win32":
        # El bash de Git primero: bash.exe de System32 es el de WSL y no entiende las rutas de Windows
        candidates += [r"C:\Program Files\Git\bin\bash.exe", r"C:\Program Files\Git\usr\bin\bash.exe"]
    candidates.append(shutil.which("bash") or "")
    for candidate in candidates:
        if not candidate or not Path(candidate).exists():
            continue
        try:
            probe = subprocess.run([candidate, "-c", "echo ok"], capture_output=True, text=True, timeout=20)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if probe.returncode == 0 and probe.stdout.strip() == "ok":
            return candidate
    return None


def test_deploy_script_flow():
    bash = _find_bash()
    if bash is None:
        pytest.skip("No hay bash utilizable para probar deploy.sh")

    result = subprocess.run(
        [bash, "deploy_flow.sh"], cwd=str(TESTS_DIR), capture_output=True, text=True, timeout=180,
    )
    assert result.returncode == 0, result.stdout[-3000:] + result.stderr[-1000:]
    assert "TODO OK" in result.stdout
    assert "FALLA" not in result.stdout
