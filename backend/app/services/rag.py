"""
Dịch vụ HybridRAG truy xuất ngữ cảnh KPI & tài liệu nội bộ:
1. Dense Retrieval (Semantic): OpenAI `text-embedding-3-small` (1536 chiều) qua RPC `match_document_chunks`
   với ràng buộc cứng `filter_tenant_id` (Multi-tenant) và `filter_role` (RBAC).
2. Sparse Retrieval (Lexical BM25Okapi): Bộ chỉ mục BM25 tiếng Việt (hỗ trợ cả có dấu, bỏ dấu, bigram từ ghép
   nghiệp vụ và mã kỹ thuật KPI/SKU/bảng) cô lập tuyệt đối theo `(tenant_id, role)` kèm TTL cache.
3. Reciprocal Rank Fusion (RRF, k=60) + Cross-Feature Reranker: Kết hợp thứ hạng Dense & BM25,
   thưởng điểm khớp chính xác mã KPI / cụm từ chuyên ngành và lọc ngưỡng chất lượng chống nhiễu.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import math
import re
from threading import Lock
import time
from typing import Any, Literal
import unicodedata

from app.core.auth import CurrentUser
from app.core.supabase import supabase_admin
from app.services.embeddings import embed_query

RetrievalMethod = Literal["hybrid", "vector", "bm25"]

_TOKEN_RE = re.compile(r"[0-9a-zA-ZÀ-ỹ_]+(?:-[0-9a-zA-ZÀ-ỹ_]+)*")
_CODE_TOKEN_RE = re.compile(r"\b(?:[a-z]+_[a-z_]+|wh-[a-z0-9]+|sku-[a-z0-9-]+)\b", re.IGNORECASE)

_VI_STOPWORDS: set[str] = {
    "là",
    "la",
    "của",
    "cua",
    "và",
    "va",
    "các",
    "cac",
    "cho",
    "trong",
    "theo",
    "như",
    "nhu",
    "thế",
    "the",
    "nào",
    "nao",
    "có",
    "co",
    "được",
    "duoc",
    "với",
    "voi",
    "những",
    "nhung",
    "một",
    "mot",
    "này",
    "nay",
    "khi",
    "từ",
    "tu",
    "đến",
    "den",
    "trên",
    "tren",
    "hay",
    "hoặc",
    "hoac",
    "hãy",
    "hay",
    "tôi",
    "toi",
    "bạn",
    "ban",
    "gì",
    "gi",
    "bao",
    "nhiêu",
    "nhieu",
    "the",
    "and",
    "for",
    "with",
    "from",
}


@dataclass(slots=True)
class RagChunk:
    chunk_id: int
    document_id: str
    file_name: str
    page: int | None
    content: str
    similarity: float
    retrieval_method: RetrievalMethod = "vector"
    vector_score: float | None = None
    bm25_score: float = 0.0
    rrf_score: float = 0.0


def strip_vietnamese_accents(text: str) -> str:
    """Chuyển chuỗi tiếng Việt có dấu sang không dấu để tăng recall cho BM25."""
    replaced = text.replace("đ", "d").replace("Đ", "D")
    decomposed = unicodedata.normalize("NFKD", replaced)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def tokenize_hybrid_vi(text: str) -> list[str]:
    """
    Tách từ đa tầng cho BI tiếng Việt:
    - Giữ nguyên token gốc chữ thường (có dấu + mã kỹ thuật như `net_revenue`, `wh-hn`).
    - Sinh thêm biến thể bỏ dấu (`loi`, `nhuan`) để khớp truy vấn gõ thiếu dấu.
    - Sinh bigram không dấu cho từ ghép tiếng Việt (`doanh_thu`, `loi_nhuan`, `ton_kho`).
    """
    if not text:
        return []

    raw_words = [m.group(0).lower() for m in _TOKEN_RE.finditer(text)]
    filtered = [w for w in raw_words if len(w) > 1 and w not in _VI_STOPWORDS]
    if not filtered:
        return []

    tokens: list[str] = []
    folded_words: list[str] = []
    for w in filtered:
        tokens.append(w)
        folded = strip_vietnamese_accents(w)
        folded_words.append(folded)
        if folded != w and folded not in _VI_STOPWORDS:
            tokens.append(folded)

    # Bigram giúp phân biệt cụm từ chuyên ngành ("doanh thu rong" vs "loi nhuan gop")
    for i in range(len(folded_words) - 1):
        w1, w2 = folded_words[i], folded_words[i + 1]
        if "_" not in w1 and "_" not in w2:
            tokens.append(f"{w1}__{w2}")

    return tokens


@dataclass(slots=True)
class _CorpusDoc:
    chunk_id: int
    document_id: str
    file_name: str
    page: int | None
    content: str
    tf: Counter[str]
    doc_len: int


class BM25OkapiIndex:
    """Chỉ mục BM25Okapi gọn nhẹ trên bộ nhớ cho tập chunk của từng (tenant_id, role)."""

    def __init__(
        self,
        docs: list[_CorpusDoc],
        *,
        k1: float = 1.5,
        b: float = 0.75,
    ) -> None:
        self.docs = docs
        self.k1 = k1
        self.b = b
        self.num_docs = len(docs)
        self.avgdl = (
            sum(d.doc_len for d in docs) / self.num_docs if self.num_docs > 0 else 1.0
        )
        df: Counter[str] = Counter()
        for d in docs:
            for term in d.tf.keys():
                df[term] += 1

        self.idf: dict[str, float] = {
            term: math.log(1.0 + (self.num_docs - freq + 0.5) / (freq + 0.5))
            for term, freq in df.items()
        }

    def search(self, query: str, top_k: int = 12) -> list[tuple[_CorpusDoc, float]]:
        if not self.docs:
            return []
        q_terms = tokenize_hybrid_vi(query)
        if not q_terms:
            return []

        q_counts = Counter(q_terms)
        scored: list[tuple[_CorpusDoc, float]] = []
        for doc in self.docs:
            score = 0.0
            norm_denom_part = self.k1 * (
                1.0 - self.b + self.b * (doc.doc_len / max(self.avgdl, 1.0))
            )
            for term, q_weight in q_counts.items():
                idf = self.idf.get(term)
                if not idf:
                    continue
                freq = doc.tf.get(term, 0)
                if freq <= 0:
                    continue
                tf_norm = (freq * (self.k1 + 1.0)) / (freq + norm_denom_part)
                # Từ ghép bigram được tăng trọng số nhẹ để ưu tiên khớp cụm từ chính xác
                bigram_boost = 1.25 if "__" in term else 1.0
                score += idf * tf_norm * bigram_boost * (1.0 + 0.1 * (q_weight - 1))

            if score > 0:
                scored.append((doc, score))

        scored.sort(key=lambda item: item[1], reverse=True)
        return scored[:top_k]


@dataclass(slots=True)
class _CachedIndexEntry:
    built_at: float
    index: BM25OkapiIndex


_BM25_CACHE_TTL_SECONDS = 120.0
_BM25_MAX_CORPUS_CHUNKS = 2000
_BM25_CACHE: dict[tuple[str, str], _CachedIndexEntry] = {}
_BM25_LOCK = Lock()


def invalidate_tenant_rag_cache(tenant_id: str | None = None) -> None:
    """Xóa cache chỉ mục BM25 của tenant sau khi upload, reprocess hoặc xóa tài liệu PDF."""
    with _BM25_LOCK:
        if tenant_id is None:
            _BM25_CACHE.clear()
            return
        keys_to_remove = [k for k in _BM25_CACHE if k[0] == tenant_id]
        for k in keys_to_remove:
            _BM25_CACHE.pop(k, None)


def _load_tenant_bm25_index(user: CurrentUser) -> tuple[BM25OkapiIndex | None, str | None]:
    """
    Tải và lập chỉ mục BM25 trên các chunk sẵn sàng của đúng `user.tenant_id`
    và đúng quyền `access_level` theo vai trò (`analyst` chỉ đọc `access_level='all'`).
    """
    cache_key = (user.tenant_id, user.role)
    now = time.monotonic()

    with _BM25_LOCK:
        cached = _BM25_CACHE.get(cache_key)
        if cached and (now - cached.built_at) < _BM25_CACHE_TTL_SECONDS:
            return cached.index, None

    try:
        query = (
            supabase_admin.table("document_chunks")
            .select(
                "id, document_id, content, metadata, documents!inner(file_name, access_level, status, tenant_id)"
            )
            .eq("tenant_id", user.tenant_id)
            .eq("documents.tenant_id", user.tenant_id)
            .eq("documents.status", "ready")
            .limit(_BM25_MAX_CORPUS_CHUNKS)
        )
        if user.role != "manager":
            query = query.eq("documents.access_level", "all")

        res = query.execute()
        rows = res.data or []
    except Exception as exc:
        return None, f"bm25_corpus_load_error: {exc}"

    corpus_docs: list[_CorpusDoc] = []
    for row in rows:
        doc_rel = row.get("documents") or {}
        if isinstance(doc_rel, list):
            doc_rel = doc_rel[0] if doc_rel else {}

        # Bảo vệ cứng lớp 2 ở tầng ứng dụng phòng trường hợp join trả dữ liệu lệch quyền
        if user.role != "manager" and doc_rel.get("access_level") == "manager_only":
            continue

        meta = row.get("metadata") or {}
        raw_page = meta.get("page")
        page = int(raw_page) if isinstance(raw_page, (int, float)) else None
        file_name = str(
            doc_rel.get("file_name") or meta.get("file_name") or "document.pdf"
        )
        content = str(row.get("content") or "").strip()
        if not content:
            continue

        searchable_text = f"{file_name}\n{content}"
        tokens = tokenize_hybrid_vi(searchable_text)
        if not tokens:
            continue

        corpus_docs.append(
            _CorpusDoc(
                chunk_id=int(row["id"]),
                document_id=str(row["document_id"]),
                file_name=file_name,
                page=page,
                content=content,
                tf=Counter(tokens),
                doc_len=len(tokens),
            )
        )

    built_index = BM25OkapiIndex(corpus_docs)
    with _BM25_LOCK:
        _BM25_CACHE[cache_key] = _CachedIndexEntry(built_at=now, index=built_index)
    return built_index, None


def fuse_and_rerank_chunks(
    *,
    question: str,
    dense_candidates: list[RagChunk],
    bm25_candidates: list[tuple[RagChunk, float]],
    match_threshold: float = 0.28,
    min_bm25_score: float = 1.6,
    match_count: int = 4,
    rrf_k: int = 60,
    dense_weight: float = 0.55,
    bm25_weight: float = 0.45,
) -> list[RagChunk]:
    """
    Hợp nhất kết quả Dense Vector và Sparse BM25 bằng Reciprocal Rank Fusion (RRF)
    kèm bước Cross-Feature Reranking ưu tiên khớp mã KPI/SKU/cụm từ chính xác.
    """
    merged: dict[int, RagChunk] = {}
    dense_ranks: dict[int, int] = {}
    bm25_ranks: dict[int, int] = {}

    for rank, ch in enumerate(dense_candidates, start=1):
        dense_ranks[ch.chunk_id] = rank
        merged[ch.chunk_id] = RagChunk(
            chunk_id=ch.chunk_id,
            document_id=ch.document_id,
            file_name=ch.file_name,
            page=ch.page,
            content=ch.content,
            similarity=ch.similarity,
            retrieval_method="vector",
            vector_score=ch.vector_score if ch.vector_score is not None else ch.similarity,
            bm25_score=0.0,
            rrf_score=0.0,
        )

    max_bm25 = max((score for _, score in bm25_candidates), default=0.0)

    for rank, (ch, b_score) in enumerate(bm25_candidates, start=1):
        bm25_ranks[ch.chunk_id] = rank
        if ch.chunk_id in merged:
            existing = merged[ch.chunk_id]
            existing.bm25_score = round(b_score, 4)
            existing.retrieval_method = "hybrid"
        else:
            merged[ch.chunk_id] = RagChunk(
                chunk_id=ch.chunk_id,
                document_id=ch.document_id,
                file_name=ch.file_name,
                page=ch.page,
                content=ch.content,
                similarity=0.0,
                retrieval_method="bm25",
                vector_score=None,
                bm25_score=round(b_score, 4),
                rrf_score=0.0,
            )

    # Tách các mã kỹ thuật (VD: net_revenue, unit_cost, sku-01) và cụm từ truy vấn đã chuẩn hóa
    query_codes = {m.group(0).lower() for m in _CODE_TOKEN_RE.finditer(question)}
    folded_q = strip_vietnamese_accents(question.lower()).strip()
    folded_q_clean = re.sub(r"[^\w\s]", " ", folded_q)
    folded_q_words = [w for w in folded_q_clean.split() if len(w) > 2 and w not in _VI_STOPWORDS]

    qualified: list[RagChunk] = []
    for cid, chunk in merged.items():
        v_score = chunk.vector_score or 0.0
        b_score = chunk.bm25_score

        # Lọc ngưỡng chất lượng: phải đạt ngưỡng semantic HOẶC đạt ngưỡng từ khóa BM25 rõ ràng
        if v_score < match_threshold and b_score < min_bm25_score:
            continue

        rrf = 0.0
        if cid in dense_ranks:
            rrf += dense_weight / (rrf_k + dense_ranks[cid])
        if cid in bm25_ranks:
            rrf += bm25_weight / (rrf_k + bm25_ranks[cid])

        # Cross-feature reranking bonuses
        content_lower = chunk.content.lower()
        folded_content = strip_vietnamese_accents(content_lower)

        exact_code_hits = sum(1 for code in query_codes if code in content_lower)
        if exact_code_hits > 0:
            rrf += 0.0045 * min(exact_code_hits, 3)

        # Thưởng khi khớp nguyên cụm từ truy vấn (>= 2 từ khóa liên tiếp)
        phrase_hits = 0
        for i in range(len(folded_q_words) - 1):
            phrase = f"{folded_q_words[i]} {folded_q_words[i + 1]}"
            if phrase in folded_content:
                phrase_hits += 1
        if phrase_hits > 0:
            rrf += 0.002 * min(phrase_hits, 4)

        # Thưởng đồng thuận khi cả Vector và BM25 cùng tìm thấy đoạn tài liệu này
        if chunk.retrieval_method == "hybrid" and v_score >= match_threshold:
            rrf += 0.003

        chunk.rrf_score = round(rrf, 6)

        # Chuẩn hóa điểm `similarity` hiển thị [0..1] trực quan cho UI
        norm_bm25 = (b_score / max_bm25) if max_bm25 > 0 else 0.0
        if chunk.retrieval_method == "hybrid":
            calibrated = min(0.99, round(0.6 * v_score + 0.4 * max(v_score, norm_bm25 * 0.85), 4))
        elif chunk.retrieval_method == "vector":
            calibrated = round(v_score, 4)
        else:
            calibrated = round(min(0.92, 0.35 + 0.55 * norm_bm25), 4)
        chunk.similarity = calibrated
        qualified.append(chunk)

    qualified.sort(
        key=lambda c: (c.rrf_score, c.similarity, c.bm25_score),
        reverse=True,
    )
    return qualified[:match_count]


def retrieve_rag_context(
    user: CurrentUser,
    question: str,
    match_threshold: float = 0.28,
    match_count: int = 4,
) -> tuple[list[RagChunk], str | None]:
    """
    Truy xuất HybridRAG (Dense pgvector + Sparse BM25Okapi + RRF Reranking)
    trong phạm vi `tenant_id` & `role` của user.
    Trả về `(chunks, warning_or_error)`. Không làm sập luồng SQL nếu kho PDF trống.
    """
    dense_candidates: list[RagChunk] = []
    bm25_candidates: list[tuple[RagChunk, float]] = []
    errors: list[str] = []

    candidate_pool_size = max(match_count * 3, 10)
    dense_recall_threshold = max(0.18, match_threshold - 0.08)

    # 1. Nhánh Dense Semantic Search (pgvector RPC)
    try:
        query_vector = embed_query(question)
        res = supabase_admin.rpc(
            "match_document_chunks",
            {
                "query_embedding": query_vector,
                "filter_tenant_id": user.tenant_id,
                "filter_role": user.role,
                "match_threshold": dense_recall_threshold,
                "match_count": candidate_pool_size,
            },
        ).execute()
        for row in res.data or []:
            meta = row.get("metadata") or {}
            raw_page = meta.get("page")
            page = int(raw_page) if isinstance(raw_page, (int, float)) else None
            v_sim = round(float(row.get("similarity") or 0.0), 4)
            dense_candidates.append(
                RagChunk(
                    chunk_id=int(row["id"]),
                    document_id=str(row["document_id"]),
                    file_name=str(
                        row.get("file_name") or meta.get("file_name") or "document.pdf"
                    ),
                    page=page,
                    content=str(row.get("content") or ""),
                    similarity=v_sim,
                    retrieval_method="vector",
                    vector_score=v_sim,
                )
            )
    except Exception as exc:
        errors.append(f"dense_vector_error: {exc}")

    # 2. Nhánh Sparse Lexical Search (BM25Okapi cô lập theo tenant + role)
    bm25_index, bm25_err = _load_tenant_bm25_index(user)
    if bm25_err:
        errors.append(bm25_err)
    elif bm25_index is not None:
        for doc, score in bm25_index.search(question, top_k=candidate_pool_size):
            bm25_candidates.append(
                (
                    RagChunk(
                        chunk_id=doc.chunk_id,
                        document_id=doc.document_id,
                        file_name=doc.file_name,
                        page=doc.page,
                        content=doc.content,
                        similarity=0.0,
                        retrieval_method="bm25",
                        bm25_score=round(score, 4),
                    ),
                    score,
                )
            )

    # 3. Hợp nhất RRF + Reranking
    fused_chunks = fuse_and_rerank_chunks(
        question=question,
        dense_candidates=dense_candidates,
        bm25_candidates=bm25_candidates,
        match_threshold=match_threshold,
        match_count=match_count,
    )

    err_msg = " | ".join(errors) if errors and not fused_chunks else (
        f"hybrid_partial_degraded ({' | '.join(errors)})" if errors else None
    )
    return fused_chunks, err_msg


def format_rag_context_for_prompt(chunks: list[RagChunk]) -> str:
    """Định dạng các đoạn ngữ cảnh HybridRAG kèm nhãn nguồn, phương thức truy xuất & số trang."""
    if not chunks:
        return "Không có tài liệu RAG liên quan."

    blocks: list[str] = []
    for idx, ch in enumerate(chunks, start=1):
        page_str = f", trang {ch.page}" if ch.page else ""
        method_label = ch.retrieval_method.upper()
        blocks.append(
            f"[Tài liệu {idx}: {ch.file_name}{page_str} | nguồn: {method_label} | điểm liên quan {ch.similarity:.2f}]\n"
            f"{ch.content}"
        )
    return "\n\n".join(blocks)


def build_rag_citations(chunks: list[RagChunk]) -> list[dict[str, Any]]:
    """Tạo danh sách citation chuẩn cho Frontend kèm thông tin HybridRAG (Vector + BM25 + RRF)."""
    return [
        {
            "source_type": "pdf",
            "document_id": ch.document_id,
            "file_name": ch.file_name,
            "page": ch.page,
            "similarity": ch.similarity,
            "retrieval_method": ch.retrieval_method,
            "vector_score": ch.vector_score,
            "bm25_score": ch.bm25_score,
            "rrf_score": ch.rrf_score,
            "snippet": (ch.content[:280] + "…") if len(ch.content) > 280 else ch.content,
        }
        for ch in chunks
    ]
