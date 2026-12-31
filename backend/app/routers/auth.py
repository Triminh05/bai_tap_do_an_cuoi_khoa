from fastapi import APIRouter, Depends

from app.core.auth import CurrentUser, get_current_user
from app.core.supabase import supabase_admin

router = APIRouter(prefix="/api", tags=["Auth & Tenant"])


@router.get("/me")
def get_me(user: CurrentUser = Depends(get_current_user)):
    """Trả về thông tin người dùng, đơn vị hiện tại và danh sách thành viên cùng đơn vị."""
    members_res = (
        supabase_admin.table("profiles")
        .select("id, email, full_name, role")
        .eq("tenant_id", user.tenant_id)
        .execute()
    )
    return {
        "user": user.model_dump(),
        "tenant_members": members_res.data or [],
    }
