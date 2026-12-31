from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.core.auth import CurrentUser, get_current_user
from app.services.dashboard_analytics import get_dashboard_kpis
from app.services.report_export import (
    build_dashboard_csv_bytes,
    build_dashboard_xlsx_bytes,
    build_query_csv_bytes,
    build_query_xlsx_bytes,
    slugify_filename,
)
from app.services.sql_executor import DatabaseConfigError, SqlExecutorError, execute_readonly_sql
from app.services.sql_guard import SqlValidationError, validate_and_rewrite_sql

router = APIRouter(prefix="/api/reports", tags=["Advanced Report Exports (Excel & CSV)"])

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
CSV_MIME = "text/csv; charset=utf-8"


class QueryExportRequest(BaseModel):
    title: str = Field(default="Bao cao phan tich Blitz AI", max_length=160)
    columns: list[str] = Field(default_factory=list, max_length=60)
    rows: list[dict[str, Any]] = Field(default_factory=list, max_length=1000)
    sql: str | None = Field(default=None, max_length=8000)
    filters_applied: list[str] = Field(default_factory=list)
    question: str | None = Field(default=None, max_length=2000)
    format: Literal["xlsx", "csv"] = "xlsx"
    rerun_full: bool = Field(
        default=True,
        description="Khi có kèm câu lệnh SQL, tự động kiểm duyệt qua sql_guard và chạy lại trên bi_readonly để xuất đủ dữ liệu (tối đa 500 dòng) thay vì chỉ bản preview 20-50 dòng.",
    )


@router.get("/dashboard/export")
def export_dashboard_report(
    format: Literal["xlsx", "csv"] = Query(default="xlsx"),
    months: int = Query(default=12),
    channel: str = Query(default="all"),
    user: CurrentUser = Depends(get_current_user),
):
    """Xuất báo cáo KPI Tổng quan của Tenant hiện tại ra Excel (.xlsx đa sheet) hoặc CSV."""
    data = get_dashboard_kpis(
        tenant_id=user.tenant_id,
        tenant_name=user.tenant_name,
        role=user.role,
        months=months,
        channel=channel,
    )
    if not data.get("ready"):
        raise HTTPException(
            status_code=503,
            detail=data.get("error") or "Không thể truy vấn dữ liệu KPI để xuất báo cáo.",
        )

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    tenant_slug = slugify_filename(user.tenant_name, "tenant")

    if format == "csv":
        content = build_dashboard_csv_bytes(data)
        filename = f"blitz_ai_kpi_{tenant_slug}_{months}m_{stamp}.csv"
        return Response(
            content=content,
            media_type=CSV_MIME,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    content = build_dashboard_xlsx_bytes(dashboard_data=data, user_email=user.email)
    filename = f"blitz_ai_kpi_{tenant_slug}_{months}m_{stamp}.xlsx"
    return Response(
        content=content,
        media_type=XLSX_MIME,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/query/export")
def export_query_result(
    payload: QueryExportRequest,
    user: CurrentUser = Depends(get_current_user),
):
    """
    Xuất bảng dữ liệu từ Trợ lý AI / Truy vấn đã lưu ra Excel (.xlsx kèm sheet Kiểm chứng SQL) hoặc CSV.
    - Luôn chống Excel/CSV Formula Injection.
    - Nếu có `sql` và `rerun_full=True`: kiểm duyệt qua `sql_guard` theo role hiện tại rồi thực thi
      lại trên `bi_readonly` + RLS để lấy trọn bộ kết quả (tối đa 500 dòng) thay vì bị cắt ở bản preview.
    """
    export_columns = list(payload.columns)
    export_rows = list(payload.rows)
    verified_sql = payload.sql.strip() if payload.sql and payload.sql.strip() else None

    if verified_sql:
        try:
            validated = validate_and_rewrite_sql(verified_sql, role=user.role)
            verified_sql = validated.sql
        except SqlValidationError as exc:
            raise HTTPException(status_code=403, detail=exc.reason) from exc

        if payload.rerun_full:
            try:
                exec_res = execute_readonly_sql(validated, tenant_id=user.tenant_id)
                export_columns = exec_res.columns
                export_rows = exec_res.rows
            except DatabaseConfigError:
                # Cho phép fallback về payload.rows nếu môi trường chưa cấu hình DATABASE_READONLY_URL
                if not export_columns:
                    raise HTTPException(
                        status_code=503,
                        detail="Chưa cấu hình DATABASE_READONLY_URL và không có dữ liệu dòng dự phòng để xuất.",
                    )
            except SqlExecutorError as exc:
                raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not export_columns:
        if export_rows:
            export_columns = list(export_rows[0].keys())
        else:
            raise HTTPException(
                status_code=400,
                detail="Không có cột dữ liệu hợp lệ để xuất báo cáo.",
            )

    slug = slugify_filename(payload.title, "blitz_ai_query")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M")

    if payload.format == "csv":
        content = build_query_csv_bytes(columns=export_columns, rows=export_rows)
        filename = f"{slug}_{stamp}.csv"
        return Response(
            content=content,
            media_type=CSV_MIME,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    content = build_query_xlsx_bytes(
        title=payload.title,
        tenant_name=user.tenant_name,
        user_email=user.email,
        user_role=user.role,
        columns=export_columns,
        rows=export_rows,
        sql=verified_sql,
        filters_applied=payload.filters_applied,
        question=payload.question,
    )
    filename = f"{slug}_{stamp}.xlsx"
    return Response(
        content=content,
        media_type=XLSX_MIME,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
