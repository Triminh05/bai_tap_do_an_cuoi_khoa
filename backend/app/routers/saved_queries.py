from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.auth import CurrentUser, get_current_user
from app.services.saved_queries import (
    create_saved_query,
    delete_saved_query,
    list_saved_queries,
    run_saved_query_live,
    update_saved_query,
)
from app.services.sql_executor import SqlExecutorError
from app.services.sql_guard import SqlValidationError

router = APIRouter(prefix="/api/saved-queries", tags=["Saved & Pinned Queries"])


class CreateSavedQueryRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    question: str = Field(..., min_length=1, max_length=2000)
    sql_query: str | None = Field(default=None, max_length=8000)
    filters_applied: list[str] = Field(default_factory=list)
    chart_config: dict[str, Any] | None = None
    columns: list[str] = Field(default_factory=list)
    rows_preview: list[dict[str, Any]] = Field(default_factory=list)
    row_count: int | None = None
    tags: list[str] = Field(default_factory=list)
    is_pinned: bool = True


class UpdateSavedQueryRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    is_pinned: bool | None = None
    tags: list[str] | None = None


@router.get("")
def get_saved_queries(
    pinned_only: bool = Query(default=False),
    user: CurrentUser = Depends(get_current_user),
):
    """Lấy danh sách truy vấn & biểu đồ đã lưu (hoặc đã ghim lên Dashboard) của user hiện tại."""
    items, storage_mode = list_saved_queries(user, pinned_only=pinned_only)
    return {
        "items": items,
        "total": len(items),
        "storage_mode": storage_mode,
    }


@router.post("", status_code=201)
def save_query(
    payload: CreateSavedQueryRequest,
    user: CurrentUser = Depends(get_current_user),
):
    """Lưu & ghim một kết quả phân tích (SQL + biểu đồ + câu hỏi) cho tài khoản hiện tại."""
    try:
        item, storage_mode = create_saved_query(
            user,
            title=payload.title,
            question=payload.question,
            sql_query=payload.sql_query,
            filters_applied=payload.filters_applied,
            chart_config=payload.chart_config,
            columns=payload.columns,
            rows_preview=payload.rows_preview,
            row_count=payload.row_count,
            tags=payload.tags,
            is_pinned=payload.is_pinned,
        )
        return {"item": item, "storage_mode": storage_mode}
    except SqlValidationError as exc:
        raise HTTPException(status_code=400, detail=exc.reason) from exc


@router.patch("/{query_id}")
def patch_saved_query(
    query_id: str,
    payload: UpdateSavedQueryRequest,
    user: CurrentUser = Depends(get_current_user),
):
    """Đổi tiêu đề, gắn nhãn hoặc bật/tắt ghim lên Dashboard Tổng quan."""
    item, storage_mode = update_saved_query(
        user,
        query_id,
        title=payload.title,
        is_pinned=payload.is_pinned,
        tags=payload.tags,
    )
    if not item:
        raise HTTPException(status_code=404, detail="Không tìm thấy truy vấn đã lưu.")
    return {"item": item, "storage_mode": storage_mode}


@router.delete("/{query_id}", status_code=204)
def remove_saved_query(
    query_id: str,
    user: CurrentUser = Depends(get_current_user),
):
    """Xóa truy vấn đã lưu khỏi tài khoản hiện tại."""
    deleted, _ = delete_saved_query(user, query_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Không tìm thấy truy vấn đã lưu.")


@router.post("/{query_id}/run")
def rerun_saved_query(
    query_id: str,
    user: CurrentUser = Depends(get_current_user),
):
    """Chạy lại câu SQL đã lưu trên PostgreSQL (bi_readonly + RLS) để làm mới dữ liệu & biểu đồ."""
    try:
        return run_saved_query_live(user, query_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SqlValidationError as exc:
        raise HTTPException(status_code=403, detail=exc.reason) from exc
    except SqlExecutorError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
