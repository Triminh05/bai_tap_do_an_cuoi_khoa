from typing import Literal

from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.core.config import settings
from app.core.supabase import supabase_admin
from app.services.embeddings import embed_query, embed_texts  # noqa: F401 (re-export)
from app.services.extractor import extract_pdf_pages
from app.services.rag import invalidate_tenant_rag_cache


def _update_document_status(
    document_id: str,
    status: Literal["processing", "ready", "failed"],
    metadata_patch: dict,
) -> None:
    """Cập nhật trạng thái và merge thông tin vào cột documents.metadata (jsonb)."""
    existing = (
        supabase_admin.table("documents")
        .select("metadata")
        .eq("id", document_id)
        .maybe_single()
        .execute()
    )
    current_meta = (existing.data or {}).get("metadata") or {}
    supabase_admin.table("documents").update(
        {"status": status, "metadata": {**current_meta, **metadata_patch}}
    ).eq("id", document_id).execute()


def process_pdf(
    document_id: str,
    file_bytes: bytes,
    file_name: str,
    tenant_id: str,
) -> None:
    """
    Pipeline trích xuất và lập chỉ mục tài liệu PDF:
    Extract theo từng trang -> RecursiveCharacterTextSplitter ->
    OpenAI text-embedding-3-small (1536 chiều) -> pgvector (document_chunks).
    """
    try:
        pages = extract_pdf_pages(file_bytes)
        pages_with_text = [p for p in pages if p.text]

        if not pages_with_text:
            _update_document_status(
                document_id,
                status="failed",
                metadata_patch={
                    "page_count": len(pages),
                    "chunk_count": 0,
                    "no_text": True,
                    "status_message": (
                        "Không trích xuất được text. MVP hiện chưa hỗ trợ PDF scan/OCR."
                    ),
                },
            )
            return

        splitter = RecursiveCharacterTextSplitter(
            chunk_size=settings.chunk_size,
            chunk_overlap=settings.chunk_overlap,
            separators=["\n\n", "\n", ". ", " ", ""],
        )

        chunk_payloads: list[tuple[str, int, int, str | None]] = []
        chunk_index = 0
        for page in pages_with_text:
            section_hint = " > ".join(page.headings[:2]) if page.headings else None
            pieces = splitter.split_text(page.text)
            for p_idx, piece in enumerate(pieces):
                cleaned = piece.strip()
                if not cleaned:
                    continue
                # Gắn tiêu đề mục của trang vào các chunk giữa trang để bảo toàn ngữ cảnh cho cả Vector và BM25
                if p_idx > 0 and section_hint and section_hint.lower() not in cleaned.lower():
                    contextualized = f"[Mục: {section_hint}]\n{cleaned}"
                else:
                    contextualized = cleaned
                chunk_payloads.append((contextualized, page.page_number, chunk_index, section_hint))
                chunk_index += 1

        if not chunk_payloads:
            _update_document_status(
                document_id,
                status="failed",
                metadata_patch={
                    "page_count": len(pages),
                    "chunk_count": 0,
                    "status_message": "Không tạo được chunk văn bản hợp lệ.",
                },
            )
            return

        vectors = embed_texts([item[0] for item in chunk_payloads])

        # Idempotent: xóa chunks cũ trước khi chèn mới (an toàn khi reprocess)
        supabase_admin.table("document_chunks").delete().eq(
            "document_id", document_id
        ).execute()

        rows = [
            {
                "document_id": document_id,
                "tenant_id": tenant_id,
                "content": content,
                "metadata": {
                    "file_name": file_name,
                    "page": page_number,
                    "chunk_index": idx,
                    "section": section_hint,
                    "token_count": max(1, len(content) // 4),
                },
                "embedding": vector,
            }
            for (content, page_number, idx, section_hint), vector in zip(
                chunk_payloads, vectors, strict=True
            )
        ]

        # Batch insert để tránh vượt giới hạn payload PostgREST
        for start in range(0, len(rows), 50):
            supabase_admin.table("document_chunks").insert(
                rows[start : start + 50]
            ).execute()

        # Làm mới ngay cache chỉ mục Hybrid BM25 của tenant
        invalidate_tenant_rag_cache(tenant_id)

        _update_document_status(
            document_id,
            status="ready",
            metadata_patch={
                "page_count": len(pages),
                "chunk_count": len(rows),
                "embedding_model": settings.embedding_model,
                "rag_mode": "hybrid_vector_bm25",
                "status_message": f"Đã lập chỉ mục HybridRAG ({len(rows)} đoạn từ {len(pages)} trang).",
            },
        )
    except Exception as exc:
        _update_document_status(
            document_id,
            status="failed",
            metadata_patch={"status_message": f"Lỗi xử lý PDF: {str(exc)[:500]}"},
        )
