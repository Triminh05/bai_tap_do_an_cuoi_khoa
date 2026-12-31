"""
Dịch vụ quản lý Truy vấn & Biểu đồ đã lưu (Saved & Pinned Queries).
- Cô lập tuyệt đối theo (tenant_id, user_id).
- Mọi SQL khi lưu và khi chạy lại đều đi qua `sql_guard.validate_and_rewrite_sql(sql, role=user.role)`
  và thực thi qua `bi_readonly` + RLS `tenant_id`.
- Ưu tiên lưu vào bảng Supabase `public.saved_queries`; nếu bảng chưa được tạo trên Supabase,
  tự động chuyển sang bộ lưu cục bộ an toàn `backend/data/saved_queries.json` để dùng ngay không gián đoạn.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import threading
import time
from typing import Any
import uuid

from app.core.auth import CurrentUser
from app.core.supabase import supabase_admin
from app.services.audit import record_audit_log
from app.services.sql_executor import SqlExecutorError, execute_readonly_sql
from app.services.sql_guard import SqlValidationError, validate_and_rewrite_sql

_LOCAL_LOCK = threading.Lock()
_DEFAULT_STORE_PATH = Path(__file__).resolve().parents[2] / "data" / "saved_queries.json"


def _is_missing_table_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return (
        "saved_queries" in msg
        and (
            "does not exist" in msg
            or "could not find the table" in msg
            or "pgrst205" in msg
            or "42p01" in msg
            or "schema cache" in msg
        )
    )


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _read_local_records(store_path: Path) -> list[dict[str, Any]]:
    if not store_path.exists():
        return []
    try:
        raw = json.loads(store_path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, list) else []
    except Exception:
        return []


def _write_local_records(store_path: Path, records: list[dict[str, Any]]) -> None:
    store_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = store_path.with_suffix(".tmp")
    tmp_path.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_path.replace(store_path)


def _refresh_chart_data(
    existing_chart: dict[str, Any] | None,
    columns: list[str],
    rows: list[dict[str, Any]],
) -> dict[str, Any] | None:
    if not existing_chart or not rows:
        return existing_chart
    x_key = existing_chart.get("xKey")
    y_keys = existing_chart.get("yKeys") or []
    col_set = set(columns)
    if not isinstance(x_key, str) or x_key not in col_set:
        return existing_chart
    valid_y = [y for y in y_keys if isinstance(y, str) and y in col_set and y != x_key]
    if not valid_y:
        return existing_chart

    refreshed_rows: list[dict[str, Any]] = []
    for row in rows[:30]:
        item: dict[str, Any] = {x_key: row.get(x_key)}
        for y in valid_y:
            val = row.get(y)
            item[y] = float(val) if isinstance(val, (int, float)) else 0
        refreshed_rows.append(item)

    return {
        "type": existing_chart.get("type", "bar"),
        "title": existing_chart.get("title", "Biểu đồ dữ liệu"),
        "xKey": x_key,
        "yKeys": valid_y,
        "data": refreshed_rows,
    }


def list_saved_queries(
    user: CurrentUser,
    pinned_only: bool = False,
    *,
    local_store_path: Path | None = None,
    force_local: bool = False,
) -> tuple[list[dict[str, Any]], str]:
    store_path = local_store_path or _DEFAULT_STORE_PATH

    if not force_local:
        try:
            query = (
                supabase_admin.table("saved_queries")
                .select("*")
                .eq("tenant_id", user.tenant_id)
                .eq("user_id", user.id)
                .order("is_pinned", desc=True)
                .order("updated_at", desc=True)
                .limit(100)
            )
            if pinned_only:
                query = query.eq("is_pinned", True)
            res = query.execute()
            return (res.data or []), "supabase"
        except Exception as exc:
            if not _is_missing_table_error(exc):
                raise

    with _LOCAL_LOCK:
        records = _read_local_records(store_path)
    filtered = [
        r
        for r in records
        if r.get("tenant_id") == user.tenant_id
        and r.get("user_id") == user.id
        and (not pinned_only or bool(r.get("is_pinned")))
    ]
    filtered.sort(
        key=lambda r: (bool(r.get("is_pinned")), str(r.get("updated_at") or "")),
        reverse=True,
    )
    return filtered[:100], "local_fallback"


def create_saved_query(
    user: CurrentUser,
    *,
    title: str,
    question: str,
    sql_query: str | None = None,
    filters_applied: list[str] | None = None,
    chart_config: dict[str, Any] | None = None,
    columns: list[str] | None = None,
    rows_preview: list[dict[str, Any]] | None = None,
    row_count: int | None = None,
    tags: list[str] | None = None,
    is_pinned: bool = True,
    local_store_path: Path | None = None,
    force_local: bool = False,
) -> tuple[dict[str, Any], str]:
    clean_sql: str | None = None
    if sql_query and sql_query.strip():
        # Validate chặt chẽ trước khi lưu để chặn mọi SQL vi phạm RBAC/PII/DML
        validated = validate_and_rewrite_sql(sql_query, role=user.role)
        clean_sql = validated.sql

    now = _now_iso()
    record: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "tenant_id": user.tenant_id,
        "user_id": user.id,
        "title": title.strip()[:120],
        "question": question.strip()[:2000],
        "sql_query": clean_sql,
        "filters_applied": list(filters_applied or [])[:20],
        "chart_config": chart_config,
        "columns": list(columns or [])[:60],
        "rows_preview": list(rows_preview or [])[:50],
        "row_count": row_count,
        "tags": [t.strip()[:32] for t in (tags or []) if t.strip()][:8],
        "is_pinned": bool(is_pinned),
        "last_run_at": now,
        "created_at": now,
        "updated_at": now,
    }

    store_path = local_store_path or _DEFAULT_STORE_PATH

    if not force_local:
        try:
            res = supabase_admin.table("saved_queries").insert(record).execute()
            created = res.data[0] if res.data else record
            return created, "supabase"
        except Exception as exc:
            if not _is_missing_table_error(exc):
                raise

    with _LOCAL_LOCK:
        records = _read_local_records(store_path)
        records.insert(0, record)
        _write_local_records(store_path, records)
    return record, "local_fallback"


def update_saved_query(
    user: CurrentUser,
    query_id: str,
    *,
    title: str | None = None,
    is_pinned: bool | None = None,
    tags: list[str] | None = None,
    local_store_path: Path | None = None,
    force_local: bool = False,
) -> tuple[dict[str, Any] | None, str]:
    updates: dict[str, Any] = {"updated_at": _now_iso()}
    if title is not None and title.strip():
        updates["title"] = title.strip()[:120]
    if is_pinned is not None:
        updates["is_pinned"] = bool(is_pinned)
    if tags is not None:
        updates["tags"] = [t.strip()[:32] for t in tags if t.strip()][:8]

    store_path = local_store_path or _DEFAULT_STORE_PATH

    if not force_local:
        try:
            res = (
                supabase_admin.table("saved_queries")
                .update(updates)
                .eq("id", query_id)
                .eq("tenant_id", user.tenant_id)
                .eq("user_id", user.id)
                .execute()
            )
            if not res.data:
                return None, "supabase"
            return res.data[0], "supabase"
        except Exception as exc:
            if not _is_missing_table_error(exc):
                raise

    with _LOCAL_LOCK:
        records = _read_local_records(store_path)
        updated_item: dict[str, Any] | None = None
        for rec in records:
            if (
                rec.get("id") == query_id
                and rec.get("tenant_id") == user.tenant_id
                and rec.get("user_id") == user.id
            ):
                rec.update(updates)
                updated_item = dict(rec)
                break
        if updated_item is not None:
            _write_local_records(store_path, records)
    return updated_item, "local_fallback"


def delete_saved_query(
    user: CurrentUser,
    query_id: str,
    *,
    local_store_path: Path | None = None,
    force_local: bool = False,
) -> tuple[bool, str]:
    store_path = local_store_path or _DEFAULT_STORE_PATH

    if not force_local:
        try:
            existing = (
                supabase_admin.table("saved_queries")
                .select("id")
                .eq("id", query_id)
                .eq("tenant_id", user.tenant_id)
                .eq("user_id", user.id)
                .maybe_single()
                .execute()
            )
            if not existing.data:
                return False, "supabase"
            (
                supabase_admin.table("saved_queries")
                .delete()
                .eq("id", query_id)
                .eq("tenant_id", user.tenant_id)
                .eq("user_id", user.id)
                .execute()
            )
            return True, "supabase"
        except Exception as exc:
            if not _is_missing_table_error(exc):
                raise

    with _LOCAL_LOCK:
        records = _read_local_records(store_path)
        new_records = [
            rec
            for rec in records
            if not (
                rec.get("id") == query_id
                and rec.get("tenant_id") == user.tenant_id
                and rec.get("user_id") == user.id
            )
        ]
        deleted = len(new_records) < len(records)
        if deleted:
            _write_local_records(store_path, new_records)
    return deleted, "local_fallback"


def get_saved_query(
    user: CurrentUser,
    query_id: str,
    *,
    local_store_path: Path | None = None,
    force_local: bool = False,
) -> tuple[dict[str, Any] | None, str]:
    store_path = local_store_path or _DEFAULT_STORE_PATH

    if not force_local:
        try:
            res = (
                supabase_admin.table("saved_queries")
                .select("*")
                .eq("id", query_id)
                .eq("tenant_id", user.tenant_id)
                .eq("user_id", user.id)
                .maybe_single()
                .execute()
            )
            return res.data, "supabase"
        except Exception as exc:
            if not _is_missing_table_error(exc):
                raise

    with _LOCAL_LOCK:
        records = _read_local_records(store_path)
    for rec in records:
        if (
            rec.get("id") == query_id
            and rec.get("tenant_id") == user.tenant_id
            and rec.get("user_id") == user.id
        ):
            return dict(rec), "local_fallback"
    return None, "local_fallback"


def run_saved_query_live(
    user: CurrentUser,
    query_id: str,
    *,
    local_store_path: Path | None = None,
    force_local: bool = False,
) -> dict[str, Any]:
    """
    Chạy lại live SQL của 1 truy vấn đã lưu qua `sql_guard` (theo vai trò hiện tại)
    và `bi_readonly` + RLS `tenant_id`, sau đó cập nhật kết quả mới và ghi Audit Log.
    """
    item, storage_mode = get_saved_query(
        user,
        query_id,
        local_store_path=local_store_path,
        force_local=force_local,
    )
    if not item:
        raise KeyError("Không tìm thấy truy vấn đã lưu thuộc tài khoản của bạn.")

    sql_query = item.get("sql_query")
    if not sql_query or not str(sql_query).strip():
        raise ValueError("Truy vấn này chưa có câu lệnh SQL để chạy lại trực tiếp.")

    started = time.perf_counter()
    try:
        validated = validate_and_rewrite_sql(str(sql_query), role=user.role)
    except SqlValidationError as exc:
        record_audit_log(
            tenant_id=user.tenant_id,
            user_id=user.id,
            user_role=user.role,
            question=f"[SavedQuery: {item.get('title')}] {item.get('question')}",
            status="rejected",
            validation_passed=False,
            generated_sql=str(sql_query),
            rejection_reason=exc.reason,
            latency_ms=int((time.perf_counter() - started) * 1000),
        )
        raise

    try:
        exec_res = execute_readonly_sql(validated, tenant_id=user.tenant_id)
    except SqlExecutorError as exc:
        record_audit_log(
            tenant_id=user.tenant_id,
            user_id=user.id,
            user_role=user.role,
            question=f"[SavedQuery: {item.get('title')}] {item.get('question')}",
            status="error",
            validation_passed=True,
            generated_sql=validated.sql,
            rejection_reason=f"{exc.error_type}: {exc}",
            latency_ms=int((time.perf_counter() - started) * 1000),
        )
        raise

    latency_ms = int((time.perf_counter() - started) * 1000)
    now = _now_iso()
    new_chart = _refresh_chart_data(item.get("chart_config"), exec_res.columns, exec_res.rows)
    update_fields = {
        "columns": exec_res.columns,
        "rows_preview": exec_res.rows[:50],
        "row_count": exec_res.row_count,
        "chart_config": new_chart,
        "last_run_at": now,
        "updated_at": now,
    }

    store_path = local_store_path or _DEFAULT_STORE_PATH
    if storage_mode == "supabase":
        res = (
            supabase_admin.table("saved_queries")
            .update(update_fields)
            .eq("id", query_id)
            .eq("tenant_id", user.tenant_id)
            .eq("user_id", user.id)
            .execute()
        )
        updated_item = res.data[0] if res.data else {**item, **update_fields}
    else:
        with _LOCAL_LOCK:
            records = _read_local_records(store_path)
            updated_item = {**item, **update_fields}
            for rec in records:
                if (
                    rec.get("id") == query_id
                    and rec.get("tenant_id") == user.tenant_id
                    and rec.get("user_id") == user.id
                ):
                    rec.update(update_fields)
                    updated_item = dict(rec)
                    break
            _write_local_records(store_path, records)

    audit_id = record_audit_log(
        tenant_id=user.tenant_id,
        user_id=user.id,
        user_role=user.role,
        question=f"[SavedQuery: {item.get('title')}] {item.get('question')}",
        status="success",
        validation_passed=True,
        generated_sql=validated.sql,
        row_count=exec_res.row_count,
        latency_ms=latency_ms,
        tokens_used=0,
    )

    return {
        "item": updated_item,
        "storage_mode": storage_mode,
        "execution_ms": exec_res.execution_ms,
        "truncated": exec_res.truncated,
        "audit_id": audit_id,
    }
