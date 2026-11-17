#!/usr/bin/env bash
# Prueba del flujo de scripts/linux/deploy.sh con comandos simulados (git, pip, python, systemctl, sudo, sleep).
# No toca nada real: todo ocurre en un directorio temporal que se borra siempre al terminar. Lo ejecuta
# tests/test_deploy_script.py, pero tambien se puede correr a mano: bash tests/deploy_flow.sh
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/../scripts/linux/deploy.sh"
H="$(mktemp -d)"
trap 'rm -rf "$H"' EXIT
FAILS=0

make_env() {
  rm -rf "${H:?}"/*
  mkdir -p "$H/proj/backend/scripts/linux" "$H/proj/backend/.venv/bin" "$H/bin" "$H/state"
  cp "$SRC" "$H/proj/backend/scripts/linux/deploy.sh"
  echo "fastapi" > "$H/proj/backend/requirements.txt"
  : > "$H/proj/backend/.venv/bin/activate"
  : > "$H/log"

  cat > "$H/bin/git" <<'E'
#!/usr/bin/env bash
echo "git $*" >> "$LOG"
if [ "$1" = "rev-parse" ]; then
  case "$2" in HEAD) echo AAA;; origin/master) echo BBB;; esac
fi
exit 0
E
  cat > "$H/bin/pip" <<'E'
#!/usr/bin/env bash
echo "pip $*" >> "$LOG"
case "$1" in
  freeze) echo "fastapi==1.0";;
  check)
    if [ -f "$STATE/installed" ]; then printf '%s\n' "${CHECK_AFTER:-No broken requirements found.}"
    else printf '%s\n' "${CHECK_BEFORE:-No broken requirements found.}"; fi
    exit 0;;
  install)
    if [[ "$*" == *"--upgrade -r"* ]]; then
      [ -n "${FAIL_INSTALL:-}" ] && exit 1
      touch "$STATE/installed"
    fi
    exit 0;;
esac
exit 0
E
  cat > "$H/bin/python" <<'E'
#!/usr/bin/env bash
echo "python $1" >> "$LOG"
if [ "$1" = "-" ]; then cat > /dev/null; printf '%s' "${FAKE_OUTDATED:-}"; exit 0; fi
if [ "$1" = "-c" ]; then [ -n "${IMPORT_FAIL:-}" ] && exit 1; exit 0; fi
exit 0
E
  cat > "$H/bin/sudo" <<'E'
#!/usr/bin/env bash
exec "$@"
E
  cat > "$H/bin/systemctl" <<'E'
#!/usr/bin/env bash
echo "systemctl $*" >> "$LOG"
exit 0
E
  printf '#!/usr/bin/env bash\nexit 0\n' > "$H/bin/sleep"
  chmod +x "$H/bin/"*
}

run() {  # corre deploy.sh y deja el codigo de salida en $RC
  ( cd "$H/proj/backend" && PATH="$H/bin:$PATH" LOG="$H/log" STATE="$H/state" bash scripts/linux/deploy.sh > "$H/out" 2>&1 )
  RC=$?
}
saw() { grep -q -- "$1" "$H/log"; }
check() {  # nombre, condicion (0 = bien)
  if [ "$2" -eq 0 ]; then echo "  ok    $1"; else echo "  FALLA $1"; FAILS=$((FAILS+1)); fi
}

echo "S1 todo bien (sin hash previo)"
make_env; run
check "sale con 0" $([ $RC -eq 0 ]; echo $?)
check "instalo con --upgrade" $(saw "pip install --upgrade -r requirements.txt"; echo $?)
check "NO hizo rollback del repo" $(! saw "git reset --hard"; echo $?)
check "reinicio el servicio" $(saw "systemctl restart suportum"; echo $?)
check "guardo el hash" $([ -s "$H/proj/backend/.requirements.hash" ]; echo $?)

echo "S2 falla pip install"
make_env; export FAIL_INSTALL=1; run; unset FAIL_INSTALL
check "sale con error" $([ $RC -ne 0 ]; echo $?)
check "reinstalo el set previo" $(saw "pip install -r .requirements.prev"; echo $?)
check "revirtio el repo al commit anterior (AAA)" $(saw "git reset --hard AAA"; echo $?)
check "NO reinicio el servicio" $(! saw "systemctl restart"; echo $?)
check "NO guardo el hash" $([ ! -s "$H/proj/backend/.requirements.hash" ]; echo $?)

echo "S3 el upgrade introduce conflictos NUEVOS"
make_env; export CHECK_AFTER="foo 1.0 requires bar, which is not installed."; run; unset CHECK_AFTER
check "sale con error" $([ $RC -ne 0 ]; echo $?)
check "rollback de paquetes y de repo" $(saw "pip install -r .requirements.prev" && saw "git reset --hard AAA"; echo $?)
check "NO reinicio el servicio" $(! saw "systemctl restart"; echo $?)

echo "S4 conflicto que YA existia antes (no debe bloquear el deploy)"
make_env; export CHECK_BEFORE="old 1.0 requires gone, which is not installed." CHECK_AFTER="old 1.0 requires gone, which is not installed."; run; unset CHECK_BEFORE CHECK_AFTER
check "sale con 0" $([ $RC -eq 0 ]; echo $?)
check "NO hizo rollback" $(! saw "git reset --hard"; echo $?)
check "reinicio el servicio" $(saw "systemctl restart suportum"; echo $?)

echo "S5 la app ya no importa tras el upgrade"
make_env; export IMPORT_FAIL=1; run; unset IMPORT_FAIL
check "sale con error" $([ $RC -ne 0 ]; echo $?)
check "rollback de paquetes y de repo" $(saw "pip install -r .requirements.prev" && saw "git reset --hard AAA"; echo $?)
check "NO reinicio el servicio" $(! saw "systemctl restart"; echo $?)

echo "S6 deteccion de versiones nuevas (hash igual al actual)"
make_env; ( cd "$H/proj/backend" && sha256sum requirements.txt > .requirements.hash )
export FAKE_OUTDATED="fastapi 1.0 -> 2.0"; run; unset FAKE_OUTDATED
check "sale con 0" $([ $RC -eq 0 ]; echo $?)
check "al haber version nueva instalo con --upgrade" $(saw "pip install --upgrade -r requirements.txt"; echo $?)
make_env; ( cd "$H/proj/backend" && sha256sum requirements.txt > .requirements.hash ); export FAKE_OUTDATED=""; run; unset FAKE_OUTDATED
check "sin version nueva NO instalo" $(! saw "pip install --upgrade -r"; echo $?)
check "pero igual reinicio el servicio" $(saw "systemctl restart suportum"; echo $?)

echo
if [ $FAILS -eq 0 ]; then echo "TODO OK (6 escenarios)"; exit 0; fi
echo "$FAILS comprobaciones fallaron"
echo "--- ultima salida de deploy.sh:"; tail -15 "$H/out"
exit 1
