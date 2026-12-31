from functools import lru_cache
from typing import Protocol

from app.core.config import settings


class Embeddings(Protocol):
    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...
    def embed_query(self, text: str) -> list[float]: ...


@lru_cache
def get_embeddings() -> Embeddings:
    if not settings.openai_api_key:
        raise RuntimeError("OPENAI_API_KEY chưa được cấu hình trong backend/.env.")

    from langchain_openai import OpenAIEmbeddings

    return OpenAIEmbeddings(
        model=settings.embedding_model,
        dimensions=settings.embedding_dimensions,
        api_key=settings.openai_api_key,
    )


def validate_vector(vector: list[float]) -> list[float]:
    if len(vector) != settings.embedding_dimensions:
        raise ValueError(
            "Số chiều embedding không khớp cấu hình: "
            f"nhận {len(vector)}, cần {settings.embedding_dimensions}."
        )
    return vector


def embed_texts(texts: list[str], batch_size: int = 64) -> list[list[float]]:
    """Tạo embedding 1536 chiều theo batch cho danh sách đoạn văn bản."""
    if not texts:
        return []
    client = get_embeddings()
    all_vectors: list[list[float]] = []
    for start in range(0, len(texts), batch_size):
        batch = texts[start : start + batch_size]
        vectors = client.embed_documents(batch)
        all_vectors.extend(validate_vector(vec) for vec in vectors)
    return all_vectors


def embed_query(text: str) -> list[float]:
    """Tạo vector embedding 1536 chiều cho câu hỏi truy vấn."""
    return validate_vector(get_embeddings().embed_query(text))
