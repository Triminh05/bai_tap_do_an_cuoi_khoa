"""
Dịch vụ ghi nhận, tra cứu, lọc và tổng hợp chỉ số kiểm toán `public.query_audit_logs`.
- Lưu đầy đủ: người hỏi, vai trò, kế hoạch (`plan_json` kèm lịch sử `sql_repair_history` nếu có),
  SQL sinh ra, kết quả kiểm tra AST, lý do từ chối, số dòng, thời gian chạy (`latency_ms`) và token.
- Hỗ trợ tra cứu kèm thông tin thành viên trong đơn vị (`user_email`, `user_full_name`), bộ lọc theo
  trạng thái / vai trò / từ khóa, và tính sẵn thống kê Observability (tỷ lệ chặn, P50/P95 latency, tổng token).
- Có chế độ local fallback an toàn (`backend/data/audit_logs.json`) nếu bảng Supabase chưa được khởi tạo.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import math
from pathlib import Path
import threading
from typing import Any, Literal
import uuid

from app.core.supabase import supabase_admin

AuditStatus = Literal["success", "clarify", "rejected", "error"]

_LOCAL_AUDIT_LOCK = threading.Lock()
_DEFAULT_AUDIT_STORE_PATH = (
    Path(__file__).resolve().parents[2] / "data" / "audit_logs.json"
)
_MAX_LOCAL_AUDIT_RECORDS = 1000


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _read_local_audit_records(store_path: Path) -> list[dict[str, Any]]:
    if not store_path.exists():
        return []
    try:
        raw = json.loads(store_path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, list) else []
    except Exception:
        return []


def _write_local_audit_records(
    store_path: Path, records: list[dict[str, Any]]
) -> None:
    store_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = store_path.with_suffix(".tmp")
    tmp_path.write_text(
        json.dumps(records[:_MAX_LOCAL_AUDIT_RECORDS], ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    tmp_path.replace(store_path)


def record_audit_log(
    *,
    tenant_id: str,
    user_id: str,
    user_role: str,
    question: str,
    status: AuditStatus,
    validation_passed: bool,
    plan_json: dict[str, Any] | None = None,
    generated_sql: str | None = None,
    rejection_reason: str | None = None,
    row_count: int | None = None,
    latency_ms: int | None = None,
    tokens_used: int | None = None,
    local_store_path: Path | None = None,
    force_local: bool = False,
) -> str | None:
    """Ghi 1 bản ghi kiểm toán vào `query_audit_logs` (kèm local fallback an toàn)."""
    payload: dict[str, Any] = {
        "tenant_id": tenant_id,
        "user_id": user_id,
        "user_role": user_role,
        "question": question[:2000],
        "plan_json": plan_json,
        "generated_sql": generated_sql,
        "validation_passed": validation_passed,
        "rejection_reason": rejection_reason[:1000] if rejection_reason else None,
        "row_count": row_count,
        "latency_ms": latency_ms,
        "tokens_used": tokens_used,
        "status": status,
    }

    if not force_local:
        try:
            res = supabase_admin.table("query_audit_logs").insert(payload).execute()
            if res.data:
                return str(res.data[0]["id"])
        except Exception:
            pass

    # Fallback ghi cục bộ để không mất dấu vết kiểm toán khi bảng DB chưa sẵn sàng
    store_path = local_store_path or _DEFAULT_AUDIT_STORE_PATH
    fallback_id = str(uuid.uuid4())
    local_record = {
        "id": fallback_id,
        **payload,
        "created_at": _now_iso(),
    }
    try:
        with _LOCAL_AUDIT_LOCK:
            records = _read_local_audit_records(store_path)
            records.insert(0, local_record)
            _write_local_audit_records(store_path, records)
        return fallback_id
    except Exception:
        return None


def _load_tenant_member_map(tenant_id: str) -> dict[str, dict[str, str | None]]:
    """Tra cứu danh sách email & họ tên thành viên trong cùng tenant để hiển thị rõ trên Audit UI."""
    try:
        res = (
            supabase_admin.table("profiles")
            .select("id, email, full_name, role")
            .eq("tenant_id", tenant_id)
            .execute()
        )
        mapping: dict[str, dict[str, str | None]] = {}
        for row in res.data or []:
            uid = str(row.get("id") or "")
            if uid:
                mapping[uid] = {
                    "email": row.get("email"),
                    "full_name": row.get("full_name"),
                }
        return mapping
    except Exception:
        return {}


def summarize_audit_logs(items: list[dict[str, Any]]) -> dict[str, Any]:
    """Tính các chỉ số quan sát (Observability) trên tập nhật ký kiểm toán."""
    total = len(items)
    success_count = sum(1 for i in items if i.get("status") == "success")
    rejected_count = sum(1 for i in items if i.get("status") == "rejected")
    clarify_count = sum(1 for i in items if i.get("status") == "clarify")
    error_count = sum(1 for i in items if i.get("status") == "error")

    self_corrected_count = 0
    latencies: list[int] = []
    total_tokens = 0

    for item in items:
        plan = item.get("plan_json")
        if isinstance(plan, dict) and plan.get("self_corrected"):
            self_corrected_count += 1

        lat = item.get("latency_ms")
        if isinstance(lat, (int, float)) and lat >= 0:
            latencies.append(int(lat))

        tok = item.get("tokens_used")
        if isinstance(tok, (int, float)) and tok > 0:
            total_tokens += int(tok)

    avg_latency_ms = round(sum(latencies) / len(latencies)) if latencies else 0
    p95_latency_ms = 0
    if latencies:
        sorted_lat = sorted(latencies)
        idx = min(len(sorted_lat) - 1, max(0, math.ceil(0.95 * len(sorted_lat)) - 1))
        p95_latency_ms = sorted_lat[idx]

    block_rate_pct = round((rejected_count / total) * 100.0, 1) if total > 0 else 0.0

    return {
        "total_queries": total,
        "success_count": success_count,
        "rejected_count": rejected_count,
        "clarify_count": clarify_count,
        "error_count": error_count,
        "self_corrected_count": self_corrected_count,
        "block_rate_pct": block_rate_pct,
        "avg_latency_ms": avg_latency_ms,
        "p95_latency_ms": p95_latency_ms,
        "total_tokens": total_tokens,
    }


def list_tenant_audit_logs(
    tenant_id: str,
    status: AuditStatus | None = None,
    user_role: str | None = None,
    search: str | None = None,
    limit: int = 100,
    *,
    local_store_path: Path | None = None,
    force_local: bool = False,
) -> list[dict[str, Any]]:
    """Dành cho Manager: xem và lọc lịch sử truy vấn AI & các ca bị chặn trong đơn vị của mình."""
    safe_limit = min(max(1, limit), 200)
    search_term = (search or "").strip().lower()
    raw_items: list[dict[str, Any]] = []
    used_local = force_local

    if not force_local:
        try:
            # Lấy rộng hơn nếu có lọc search phía ứng dụng
            fetch_limit = min(200, safe_limit * 2) if search_term else safe_limit
            query = (
                supabase_admin.table("query_audit_logs")
                .select("*")
                .eq("tenant_id", tenant_id)
                .order("created_at", desc=True)
                .limit(fetch_limit)
            )
            if status:
                query = query.eq("status", status)
            if user_role in ("manager", "analyst"):
                query = query.eq("user_role", user_role)
            res = query.execute()
            raw_items = list(res.data or [])
        except Exception:
            used_local = True

    if used_local:
        store_path = local_store_path or _DEFAULT_AUDIT_STORE_PATH
        with _LOCAL_AUDIT_LOCK:
            all_local = _read_local_audit_records(store_path)
        raw_items = [
            rec
            for rec in all_local
            if rec.get("tenant_id") == tenant_id
            and (not status or rec.get("status") == status)
            and (
                user_role not in ("manager", "analyst")
                or rec.get("user_role") == user_role
            )
        ]

    member_map = {} if force_local else _load_tenant_member_map(tenant_id)
    enriched: list[dict[str, Any]] = []

    for item in raw_items:
        uid = str(item.get("user_id") or "")
        member = member_map.get(uid) or {}
        record = {
            **item,
            "user_email": item.get("user_email") or member.get("email"),
            "user_full_name": item.get("user_full_name") or member.get("full_name"),
        }

        if search_term:
            haystack = " ".join(
                str(part or "")
                for part in (
                    record.get("question"),
                    record.get("rejection_reason"),
                    record.get("generated_sql"),
                    record.get("user_email"),
                    record.get("user_full_name"),
                )
            ).lower()
            if search_term not in haystack:
                continue

        enriched.append(record)
        if len(enriched) >= safe_limit:
            break

    return enriched
