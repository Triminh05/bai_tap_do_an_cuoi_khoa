from supabase import create_client, Client
from app.core.config import settings

# Dùng service_role_key ở Backend để tra cứu profile và thao tác dữ liệu sau khi đã xác thực quyền
supabase_admin: Client = create_client(
    settings.supabase_url,
    settings.supabase_service_role_key,
)
