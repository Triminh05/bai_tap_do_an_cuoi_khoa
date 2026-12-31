from fastapi import APIRouter, Depends, Query

from app.core.auth import CurrentUser, get_current_user
from app.services.dashboard_analytics import get_dashboard_kpis

router = APIRouter(prefix="/api/dashboard", tags=["Executive KPI Dashboard"])


@router.get("/kpis")
def dashboard_kpis(
    months: int = Query(default=12, description="Số tháng phân tích: 3, 6 hoặc 12"),
    channel: str = Query(default="all", description="Lọc kênh bán: all, Online, Store, B2B, unknown"),
    user: CurrentUser = Depends(get_current_user),
):
    """
    Trả về bộ chỉ tiêu KPI và dữ liệu biểu đồ thật từ PostgreSQL (bi_readonly + RLS tenant_id).
    Tự động ẩn nhóm chỉ tiêu Giá vốn / Lợi nhuận gộp với vai trò Analyst.
    """
    return get_dashboard_kpis(
        tenant_id=user.tenant_id,
        tenant_name=user.tenant_name,
        role=user.role,
        months=months,
        channel=channel,
    )
