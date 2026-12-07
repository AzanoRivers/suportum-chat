import re
from typing import Optional

from pydantic import BaseModel, EmailStr, field_validator


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    api_key: str


class RegisterRequest(BaseModel):
    email: EmailStr
    username: str
    password: str
    api_key: str
    # Captcha de suma (GET /auth/captcha). Opcionales a proposito: si faltan, el registro responde CAPTCHA_INVALID
    # con un desafio nuevo en vez de VALIDATION_ERROR, igual que cualquier otro fallo de captcha.
    captcha_id: Optional[str] = None
    captcha_answer: Optional[str] = None

    @field_validator("username")
    @classmethod
    def username_valid(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 3 or len(v) > 30:
            raise ValueError("VALIDATION_ERROR")
        if not re.match(r"^[a-zA-Z0-9_]+$", v):
            raise ValueError("VALIDATION_ERROR")
        return v

    @field_validator("password")
    @classmethod
    def password_valid(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("VALIDATION_ERROR")
        return v


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    user_id: str
    project_id: str


class MePreferences(BaseModel):
    """Preferencias de cuenta (b37). Hoy solo el tema personal; None si no hay o el guardado no es valido."""
    theme: Optional[str] = None


class PreferencesResponse(BaseModel):
    """Respuesta de PATCH /auth/me/preferences: las preferencias completas tras el cambio."""
    preferences: MePreferences


class MeResponse(BaseModel):
    user_id: str
    role: str
    project_id: str
    username: str
    preferences: MePreferences = MePreferences()


class SessionResponse(BaseModel):
    """Estado de la sesion. `access_token` solo viene si el servidor renovo con la cookie de refresh."""
    valid: bool = True
    renewed: bool = False
    access_token: Optional[str] = None
    token_type: str = "bearer"
    role: str
    user_id: str
    project_id: str
