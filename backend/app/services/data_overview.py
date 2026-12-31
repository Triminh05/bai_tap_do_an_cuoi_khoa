

from datetime import datetime, timezone

from app.core.kpi_dictionary import (
    ALLOWED_TABLES,
    RoleType,
    get_data_dictionary_for_role,
    get_kpis_for_role,
)
from app.core.supabase import supabase_admin


def _count_rows(table: str, tenant_id: str, extra_filters: list[tuple[str, str, object]] | None = None) -> int:
    query = (
        supabase_admin.table(table)
        .select("id", count="exact")
        .eq("tenant_id", tenant_id)
        .limit(1)
    )
    for op, col, val in extra_filters or []:
        if op == "eq":
            query = query.eq(col, val)
        elif op == "is":
            query = query.is_(col, val)
        elif op == "gt":
            query = query.gt(col, val)
    res = query.execute()
    return int(res.count or 0)


def get_tenant_data_overview(tenant_id: str, role: RoleType) -> dict:
    """Trả về số dòng 5 bảng, chỉ số chất lượng dữ liệu (huỷ/hoàn/NULL) và Từ điển KPI theo quyền."""
    table_counts: dict[str, int] = {}
    tables_ready = True
    setup_error: str | None = None

    for table in ALLOWED_TABLES:
        try:
            table_counts[table] = _count_rows(table, tenant_id)
        except Exception as exc:
            tables_ready = False
            table_counts[table] = 0
            setup_error = (
                f"Chưa tìm thấy hoặc chưa khởi tạo đầy đủ 5 bảng quan hệ trên Supabase ({exc}). "
                "Vui lòng chạy SQL Schema 5 bảng và script seed_business_data.py."
            )

    quality = {
        "completed_orders": 0,
        "cancelled_orders": 0,
        "returned_orders": 0,
        "processing_orders": 0,
        "partial_or_full_return_items": 0,
        "null_customer_regions": 0,
        "null_order_channels": 0,
        "null_item_discounts": 0,
        "min_order_date": None,
        "max_order_date": None,
    }

    if tables_ready:
        try:
            quality["completed_orders"] = _count_rows("orders", tenant_id, [("eq", "status", "completed")])
            quality["cancelled_orders"] = _count_rows("orders", tenant_id, [("eq", "status", "cancelled")])
            quality["returned_orders"] = _count_rows("orders", tenant_id, [("eq", "status", "returned")])
            quality["processing_orders"] = _count_rows("orders", tenant_id, [("eq", "status", "processing")])
            quality["partial_or_full_return_items"] = _count_rows(
                "order_items", tenant_id, [("gt", "returned_qty", 0)]
            )
            quality["null_customer_regions"] = _count_rows(
                "customers", tenant_id, [("is", "region", "null")]
            )
            quality["null_order_channels"] = _count_rows(
                "orders", tenant_id, [("is", "channel", "null")]
            )
            quality["null_item_discounts"] = _count_rows(
                "order_items", tenant_id, [("is", "discount_amount", "null")]
            )

            min_res = (
                supabase_admin.table("orders")
                .select("order_date")
                .eq("tenant_id", tenant_id)
                .order("order_date", desc=False)
                .limit(1)
                .execute()
            )
            max_res = (
                supabase_admin.table("orders")
                .select("order_date")
                .eq("tenant_id", tenant_id)
                .order("order_date", desc=True)
                .limit(1)
                .execute()
            )
            if min_res.data:
                quality["min_order_date"] = min_res.data[0]["order_date"]
            if max_res.data:
                quality["max_order_date"] = max_res.data[0]["order_date"]
        except Exception as exc:
            setup_error = f"Không thể tính chỉ số chất lượng dữ liệu: {exc}"

    return {
        "tables_ready": tables_ready,
        "setup_error": setup_error,
        "queried_at": datetime.now(timezone.utc).isoformat(),
        "table_counts": table_counts,
        "data_quality": quality,
        "kpis": get_kpis_for_role(role),
        "data_dictionary": get_data_dictionary_for_role(role),
    }
