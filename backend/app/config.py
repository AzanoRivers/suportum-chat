from pathlib import Path
from typing import Any, Dict, Optional

from pydantic import PositiveInt, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Directorio base dentro del proyecto backend (no en el temp del sistema operativo).
# El temp del SO puede limpiarse en cualquier reboot (por ejemplo /tmp en Linux),
# lo cual borraria la base de datos y los uploads de produccion.
# Ubicacion: backend/data/suportum.db y backend/uploads/, relativo a este archivo.
_BACKEND_ROOT = Path(__file__).resolve().parent.parent
_DEFAULT_DB = str(_BACKEND_ROOT / "data" / "suportum.db")
_DEFAULT_UPLOADS = str(_BACKEND_ROOT / "uploads")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env")

    PROJECT_NAME: str = "suportum-api"
    API_VERSION: str = "1.0.0"
    SECRET_KEY: str
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 1
    # Si esta definido, manda sobre REFRESH_TOKEN_EXPIRE_DAYS (JWT de refresh y max_age de la cookie)
    REFRESH_TOKEN_EXPIRE_MINUTES: Optional[int] = None
    # Epoch en segundos: todo token emitido antes (iat) se rechaza. 0 = sin corte ("boton de panico" via env + reinicio)
    SESSIONS_VALID_AFTER: int = 0
    DATABASE_URL: str = _DEFAULT_DB
    CORS_ORIGINS: str = "http://localhost:5173"
    ENVIRONMENT: str = "development"
    PORT: int = 8001
    UPLOAD_DIR: str = _DEFAULT_UPLOADS
    MAX_IMAGE_SIZE_MB: int = 10
    MAX_IMAGE_DIMENSION_PX: int = 1920
    MAX_LOGO_SIZE_MB: int = 2
    MAX_LOGO_DIMENSION_PX: int = 512
    SOCKET_MSG_RATE_MAX: int = 30
    SOCKET_MSG_RATE_WINDOW: int = 60
    # Segundos que un socket con el token vencido tiene para enviar `auth:refresh` antes de ser desconectado
    SOCKET_AUTH_GRACE_SECONDS: int = 30
    LOGIN_RATE_LIMIT_MAX: int = 5
    LOGIN_RATE_LIMIT_WINDOW: int = 300
    LOGIN_IP_RATE_LIMIT_MAX: int = 30
    LOGIN_IP_RATE_LIMIT_WINDOW: int = 300
    LOG_LEVEL: str = "INFO"
    MESSAGE_RETENTION_DAYS: int = 60
    # Proxies de confianza (CIDR separados por coma): solo si el socket llega de uno de ellos se creen CF-Connecting-IP y
    # X-Forwarded-For. Vacio = por defecto (loopback y rangos privados: Nginx corre en el mismo host).
    TRUSTED_PROXY_CIDRS: str = ""
    # Chats de Soporte activos (no resueltos ni cerrados) permitidos por usuario
    SUPPORT_MAX_ACTIVE_CHATS: int = 3

    # Registro seguro (b07 seccion 10). Todos enteros positivos: un valor 0 o negativo hace fallar el arranque.
    # Limite por IP en ventana movil de 1 h, contado desde account_creations
    REGISTER_IP_MAX_PER_HOUR: PositiveInt = 10
    # Limites estrictos por minuto: por IP y global (todas las IPs)
    REGISTER_IP_MAX_PER_MINUTE: PositiveInt = 2
    REGISTER_GLOBAL_MAX_PER_MINUTE: PositiveInt = 30
    # Interruptor de circuito: cuentas creadas en los ultimos 60 min (global) a partir de las cuales todo registro responde 429 RATE_LIMITED
    REGISTER_GLOBAL_MAX_PER_HOUR: PositiveInt = 1000
    # Captcha de suma servidor-validado. Solo se desactiva en tests o desarrollo
    REGISTER_CAPTCHA_ENABLED: bool = True
    CAPTCHA_TTL_SECONDS: PositiveInt = 120
    CAPTCHA_MAX_FAILS_PER_10MIN: PositiveInt = 10
    CAPTCHA_MAX_PER_MINUTE: PositiveInt = 20
    CAPTCHA_MAX_ACTIVE: PositiveInt = 5000
    # Retencion de account_creations y security_events (dias)
    ACCOUNT_CREATIONS_RETENTION_DAYS: PositiveInt = 7
    SECURITY_EVENTS_RETENTION_DAYS: PositiveInt = 180

    # AWS SES: todos opcionales, el servicio de email se deshabilita si no están presentes
    AWS_SES_ACCESS_KEY_ID: Optional[str] = None
    AWS_SES_SECRET_ACCESS_KEY: Optional[str] = None
    AWS_SES_FROM_EMAIL: Optional[str] = None
    AWS_SES_REGION: str = "us-east-1"

    @model_validator(mode="before")
    @classmethod
    def resolve_empty_paths(cls, values: Dict[str, Any]) -> Dict[str, Any]:
        # Pydantic-settings reads DATABASE_URL= as "" (empty string).
        # Fall back to the project-relative default when the value is blank.
        if not values.get("DATABASE_URL"):
            values["DATABASE_URL"] = _DEFAULT_DB
        if not values.get("UPLOAD_DIR"):
            values["UPLOAD_DIR"] = _DEFAULT_UPLOADS
        # Convertir strings vacíos de SES a None para que ses_enabled() funcione correctamente
        for key in ("AWS_SES_ACCESS_KEY_ID", "AWS_SES_SECRET_ACCESS_KEY", "AWS_SES_FROM_EMAIL"):
            if not values.get(key):
                values[key] = None
        # REFRESH_TOKEN_EXPIRE_MINUTES= (vacio) equivale a no definido
        if values.get("REFRESH_TOKEN_EXPIRE_MINUTES") in ("", None):
            values.pop("REFRESH_TOKEN_EXPIRE_MINUTES", None)
        return values


settings = Settings()
