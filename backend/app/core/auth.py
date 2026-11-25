from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import HTTPException
from jose import JWTError, ExpiredSignatureError, jwt

from app.config import settings

ALGORITHM = "HS256"

# bcrypt trunca silenciosamente en 72 bytes; lo hacemos explícito para evitar
# el ValueError que bcrypt 4.x lanza en passlib.detect_wrap_bug.
_BCRYPT_MAX = 72


def _to_bytes(plain: str) -> bytes:
    return plain.encode("utf-8")[:_BCRYPT_MAX]


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(_to_bytes(plain), bcrypt.gensalt()).decode()


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(_to_bytes(plain), hashed.encode())
    except Exception:
        return False


# Hash de relleno, calculado una vez al importar con la misma configuracion de rondas que hash_password. Sirve para que
# el login de un usuario inexistente o inactivo gaste el mismo trabajo de bcrypt que el de uno existente.
_DUMMY_PASSWORD_HASH = hash_password("suportum-dummy-password-never-matches")


def verify_dummy_password(plain: str) -> None:
    """Gasta el trabajo de una verificacion bcrypt contra el hash de relleno y descarta el resultado."""
    verify_password(plain, _DUMMY_PASSWORD_HASH)


def _build_token(payload: dict, expire_delta: timedelta) -> str:
    now = datetime.now(tz=timezone.utc)
    data = payload.copy()
    # iat y exp en segundos enteros: iat alimenta la revocacion global (SESSIONS_VALID_AFTER)
    data["iat"] = int(now.timestamp())
    data["exp"] = int((now + expire_delta).timestamp())
    return jwt.encode(data, settings.SECRET_KEY, algorithm=ALGORITHM)


def create_access_token(payload: dict, expire_minutes: int) -> str:
    return _build_token(payload, timedelta(minutes=expire_minutes))


def refresh_token_ttl() -> timedelta:
    """Vida del refresh token. REFRESH_TOKEN_EXPIRE_MINUTES, si esta definido, manda sobre REFRESH_TOKEN_EXPIRE_DAYS."""
    if settings.REFRESH_TOKEN_EXPIRE_MINUTES is not None:
        return timedelta(minutes=settings.REFRESH_TOKEN_EXPIRE_MINUTES)
    return timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)


def refresh_cookie_max_age() -> int:
    """max_age en segundos de la cookie de refresh: igual a la vida del JWT de refresh (minimo 0)."""
    return max(0, int(refresh_token_ttl().total_seconds()))


def create_refresh_token(payload: dict) -> str:
    return _build_token(payload, refresh_token_ttl())


def is_revoked(iat: object) -> bool:
    """
    True si un token emitido en `iat` (epoch en segundos) fue revocado por SESSIONS_VALID_AFTER. Con el corte activo
    (> 0) un token sin `iat` valido cuenta como revocado. Con SESSIONS_VALID_AFTER = 0 nada se revoca.
    """
    cutoff = settings.SESSIONS_VALID_AFTER
    if cutoff <= 0:
        return False
    if isinstance(iat, bool) or not isinstance(iat, (int, float)):
        return True
    return float(iat) < cutoff


def decode_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
    except ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="AUTH_TOKEN_EXPIRED")
    except JWTError:
        raise HTTPException(status_code=401, detail="AUTH_TOKEN_INVALID")
    if is_revoked(payload.get("iat")):
        raise HTTPException(status_code=401, detail="AUTH_SESSION_REVOKED")
    return payload
