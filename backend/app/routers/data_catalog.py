from fastapi import APIRouter, Depends

from app.core.auth import CurrentUser, get_current_user
from app.services.data_overview import get_tenant_data_overview

router = APIRouter(prefix="/api/data", tags=["Relational Data & KPI Catalog"])


@router.get("/overview")
def data_overview(user: CurrentUser = Depends(get_current_user)):
    """
    Trả về thống kê 5 bảng quan hệ (customers, products, orders, order_items, inventory)
    thuộc Tenant hiện tại, chỉ số chất lượng dữ liệu và Từ điển KPI theo vai trò.
    """
    return get_tenant_data_overview(tenant_id=user.tenant_id, role=user.role)
