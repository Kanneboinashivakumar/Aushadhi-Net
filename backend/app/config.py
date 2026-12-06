from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./aushadhi_dev.db"
    jwt_secret: str = "dev-only-change-me-dev-only-change-me"
    jwt_ttl_minutes: int = 480
    cors_origins: str = "http://localhost:3000"
    cookie_secure: bool = False
    demo_mode: bool = True
    # Seconds between synthetic demo consumption events; 0 disables the simulator.
    demo_simulator_interval: int = 45
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    # Business dates (expiry, "today") follow the facilities' local calendar, not UTC.
    timezone: str = "Asia/Kolkata"

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
