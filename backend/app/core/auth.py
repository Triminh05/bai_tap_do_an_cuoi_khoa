from typing import Literal
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel

from app.core.supabase import supabase_admin

security = HTTPBearer()

class CurrentUser(BaseModel):
    id: str
    email: str
    full_name: str | None = None
    tenant_id: str
    tenant_name: str
    role: Literal["manager","analyst"]

async def get_current_user(
        credentials: HTTPAuthorizationCredentials = Depends(security)
) -> CurrentUser:
    token = credentials.credentials

    try:
        auth_response = supabase_admin.auth.get_user(token)
        if not auth_response or not auth_response.user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token không hợp lệ hoặc đã hết hạn.",
            )
        user_id = auth_response.user.id
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Không thể xác thực phiên đăng nhập.",
        )

    profile_res = (
        supabase_admin.table("profiles")
        .select("id, email, full_name, tenant_id, role, tenants(name)")
        .eq("id", user_id)
        .maybe_single()
        .execute()
    )

    if not profile_res.data:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản chưa được gắn vào doanh nghiệp (Tenant) nào.",
        )

    data = profile_res.data
    tenant_info = data.get("tenants") or {}

    return CurrentUser(
        id=data["id"],
        email=data["email"],
        full_name=data.get("full_name"),
        tenant_id=data["tenant_id"],
        tenant_name=tenant_info.get("name", "Unknown Tenant"),
        role=data["role"],
    )


def require_manager(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    """Dependency dùng cho các API chỉ Manager mới được gọi."""
    if user.role != "manager":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chức năng này chỉ dành cho vai trò Manager.",
        )
    return user