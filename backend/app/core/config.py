from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE_PATH = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    supabase_url: str
    supabase_anon_key: str
    supabase_service_role_key: str
    supabase_storage_bucket: str = "tenant-documents"
    frontend_url: str = "http://localhost:3000"

    # Kết nối PostgreSQL chỉ đọc (role bi_readonly) dùng cho truy vấn phân tích an toàn
    database_readonly_url: str | None = None
    sql_timeout_seconds: int = 5
    sql_max_rows: int = 500
    rate_limit_per_minute: int = 20

    max_upload_size_mb: int = 25

    # Cấu hình LLM & Embedding (OpenAI)
    openai_api_key: str | None = None
    embedding_model: str = "text-embedding-3-small"
    embedding_dimensions: int = 1536
    openai_chat_model: str = "gpt-4.1-mini"
    chunk_size: int = 900
    chunk_overlap: int = 120

    model_config = SettingsConfigDict(env_file=str(_ENV_FILE_PATH), extra="ignore")


settings = Settings()
