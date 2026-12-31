from datetime import datetime, timezone
from typing import Any, Literal
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.core.auth import CurrentUser, get_current_user, require_manager
from app.core.rate_limit import RateLimitExceededError, chat_rate_limiter
from app.core.supabase import supabase_admin
from app.services.ai_orchestrator import run_chat_turn
from app.services.audit import (
    AuditStatus,
    list_tenant_audit_logs,
    record_audit_log,
    summarize_audit_logs,
)
from app.services.report_export import build_query_csv_bytes, slugify_filename

router = APIRouter(prefix="/api", tags=["AI Business Assistant (Chat & Audit)"])


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    session_id: str | None = None


def _get_or_create_session(user: CurrentUser, session_id: str | None, first_message: str) -> str:
    """Xác thực session_id thuộc đúng (tenant_id, user.id) hoặc tạo phiên mới."""
    if session_id:
        res = (
            supabase_admin.table("chat_sessions")
            .select("id")
            .eq("id", session_id)
            .eq("tenant_id", user.tenant_id)
            .eq("user_id", user.id)
            .maybe_single()
            .execute()
        )
        if not res.data:
            raise HTTPException(
                status_code=404,
                detail="Không tìm thấy phiên trò chuyện hợp lệ thuộc tài khoản của bạn.",
            )
        return str(res.data["id"])

    new_id = str(uuid.uuid4())
    title = first_message.strip()[:80]
    supabase_admin.table("chat_sessions").insert(
        {
            "id": new_id,
            "tenant_id": user.tenant_id,
            "user_id": user.id,
            "title": title,
        }
    ).execute()
    return new_id


@router.get("/chat/sessions")
def list_chat_sessions(user: CurrentUser = Depends(get_current_user)):
    """Lấy danh sách phiên chat của user hiện tại trong tenant."""
    res = (
        supabase_admin.table("chat_sessions")
        .select("id, title, created_at, updated_at")
        .eq("tenant_id", user.tenant_id)
        .eq("user_id", user.id)
        .order("updated_at", desc=True)
        .limit(50)
        .execute()
    )
    return {"items": res.data or []}


@router.get("/chat/sessions/{session_id}/messages")
def get_session_messages(
    session_id: str,
    user: CurrentUser = Depends(get_current_user),
):
    """Lấy toàn bộ lịch sử tin nhắn của 1 phiên chat (kiểm tra quyền sở hữu)."""
    sess_res = (
        supabase_admin.table("chat_sessions")
        .select("id, title")
        .eq("id", session_id)
        .eq("tenant_id", user.tenant_id)
        .eq("user_id", user.id)
        .maybe_single()
        .execute()
    )
    if not sess_res.data:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên trò chuyện.")

    msg_res = (
        supabase_admin.table("chat_messages")
        .select("id, role, content, citations, chart_config, created_at")
        .eq("session_id", session_id)
        .eq("tenant_id", user.tenant_id)
        .order("created_at", desc=False)
        .execute()
    )
    return {
        "session": sess_res.data,
        "messages": msg_res.data or [],
    }


@router.delete("/chat/sessions/{session_id}", status_code=204)
def delete_chat_session(
    session_id: str,
    user: CurrentUser = Depends(get_current_user),
):
    """Xóa 1 phiên chat của chính user (cascade xóa chat_messages)."""
    sess_res = (
        supabase_admin.table("chat_sessions")
        .select("id")
        .eq("id", session_id)
        .eq("tenant_id", user.tenant_id)
        .eq("user_id", user.id)
        .maybe_single()
        .execute()
    )
    if not sess_res.data:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên trò chuyện.")

    supabase_admin.table("chat_sessions").delete().eq("id", session_id).eq(
        "tenant_id", user.tenant_id
    ).eq("user_id", user.id).execute()


@router.post("/chat")
def send_chat_message(
    payload: ChatRequest,
    user: CurrentUser = Depends(get_current_user),
):
    """Gửi câu hỏi phân tích kinh doanh, chạy pipeline có kiểm soát và lưu lịch sử."""
    question = payload.message.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Nội dung câu hỏi không được để trống.")

    # 1. Rate Limit theo user_id (ghi Audit Log nếu vượt giới hạn)
    try:
        chat_rate_limiter.check(user.id)
    except RateLimitExceededError as exc:
        record_audit_log(
            tenant_id=user.tenant_id,
            user_id=user.id,
            user_role=user.role,
            question=question,
            status="rejected",
            validation_passed=False,
            rejection_reason=f"rate_limit_exceeded: {exc}",
        )
        raise HTTPException(
            status_code=429,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc

    # 2. Lấy hoặc tạo session_id thuộc đúng (tenant_id, user.id)
    session_id = _get_or_create_session(user, payload.session_id, question)

    # 3. Đọc tối đa 6 tin nhắn gần nhất để hỗ trợ hội thoại nhiều lượt (clarify -> bổ sung định nghĩa)
    history_res = (
        supabase_admin.table("chat_messages")
        .select("role, content")
        .eq("session_id", session_id)
        .eq("tenant_id", user.tenant_id)
        .order("created_at", desc=True)
        .limit(6)
        .execute()
    )
    chat_history = list(reversed(history_res.data or []))

    # 4. Lưu tin nhắn user
    supabase_admin.table("chat_messages").insert(
        {
            "session_id": session_id,
            "tenant_id": user.tenant_id,
            "role": "user",
            "content": question,
            "citations": [],
            "chart_config": None,
        }
    ).execute()

    # 5. Chạy lõi điều phối AI (RAG + Structured Plan + sql_guard + bi_readonly + Synthesis + Audit)
    result = run_chat_turn(user=user, question=question, chat_history=chat_history)

    # Gắn thông tin kiểm chứng (plan, filters, rows_preview, status, audit_id) vào metadata citations
    persisted_citations: list[dict[str, Any]] = list(result["citations"])
    persisted_citations.append(
        {
            "source_type": "meta",
            "status": result["status"],
            "plan": result["plan"],
            "filters_applied": result["filters_applied"],
            "queried_at": result["queried_at"],
            "columns": result["columns"],
            "rows_preview": result["rows_preview"][:20],
            "row_count": result["row_count"],
            "truncated": result["truncated"],
            "audit_id": result["audit_id"],
            "latency_ms": result["latency_ms"],
            "tokens_used": result["tokens_used"],
        }
    )

    # 6. Lưu phản hồi assistant & cập nhật thời gian session
    assistant_res = (
        supabase_admin.table("chat_messages")
        .insert(
            {
                "session_id": session_id,
                "tenant_id": user.tenant_id,
                "role": "assistant",
                "content": result["answer"],
                "citations": persisted_citations,
                "chart_config": result["chart_config"],
            }
        )
        .execute()
    )
    message_id = str(assistant_res.data[0]["id"]) if assistant_res.data else None

    supabase_admin.table("chat_sessions").update(
        {"updated_at": datetime.now(timezone.utc).isoformat()}
    ).eq("id", session_id).execute()

    return {
        "session_id": session_id,
        "message_id": message_id,
        **result,
    }


@router.get("/audit-logs")
def get_audit_logs(
    status: AuditStatus | None = None,
    role: Literal["manager", "analyst"] | None = None,
    search: str | None = None,
    limit: int = Query(default=100, ge=1, le=200),
    user: CurrentUser = Depends(require_manager),
):
    """Chỉ Manager: xem, lọc và thống kê nhật ký kiểm soát truy vấn AI của đơn vị mình."""
    items = list_tenant_audit_logs(
        tenant_id=user.tenant_id,
        status=status,
        user_role=role,
        search=search,
        limit=limit,
    )
    return {
        "items": items,
        "total": len(items),
        "summary": summarize_audit_logs(items),
    }


@router.get("/audit-logs/export")
def export_audit_logs_csv(
    status: AuditStatus | None = None,
    role: Literal["manager", "analyst"] | None = None,
    search: str | None = None,
    limit: int = Query(default=200, ge=1, le=200),
    user: CurrentUser = Depends(require_manager),
):
    """Chỉ Manager: xuất nhật ký kiểm toán ra CSV UTF-8 BOM (đã khử Formula Injection)."""
    items = list_tenant_audit_logs(
        tenant_id=user.tenant_id,
        status=status,
        user_role=role,
        search=search,
        limit=limit,
    )
    columns = [
        "created_at",
        "user_email",
        "user_role",
        "status",
        "validation_passed",
        "self_corrected",
        "question",
        "rejection_reason",
        "row_count",
        "latency_ms",
        "tokens_used",
        "generated_sql",
    ]
    rows = []
    for item in items:
        plan = item.get("plan_json") if isinstance(item.get("plan_json"), dict) else {}
        rows.append(
            {
                "created_at": item.get("created_at") or "",
                "user_email": item.get("user_email") or item.get("user_id") or "",
                "user_role": item.get("user_role") or "",
                "status": item.get("status") or "",
                "validation_passed": "PASS" if item.get("validation_passed") else "BLOCKED",
                "self_corrected": "YES" if plan.get("self_corrected") else "NO",
                "question": item.get("question") or "",
                "rejection_reason": item.get("rejection_reason") or "",
                "row_count": item.get("row_count") if item.get("row_count") is not None else "",
                "latency_ms": item.get("latency_ms") if item.get("latency_ms") is not None else "",
                "tokens_used": item.get("tokens_used") if item.get("tokens_used") is not None else "",
                "generated_sql": item.get("generated_sql") or "",
            }
        )

    csv_bytes = build_query_csv_bytes(columns=columns, rows=rows)
    tenant_slug = slugify_filename(user.tenant_name, "tenant")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M")
    filename = f"blitz_ai_audit_{tenant_slug}_{stamp}.csv"
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
