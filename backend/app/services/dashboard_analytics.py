"""
Dịch vụ phân tích KPI trực quan từ cơ sở dữ liệu cho Dashboard Tổng quan.
- Mọi câu SQL đều tuân thủ 100% công thức trong Từ điển KPI (kpi_dictionary.py).
- Mọi câu SQL đều đi qua `sql_guard.validate_and_rewrite_sql(sql, role=role)` trước khi chạy.
- Thực thi qua tài khoản chỉ đọc `bi_readonly` + PostgreSQL RLS `app.current_tenant_id`.
- Phân quyền chặt chẽ:
  + Manager: nhận đầy đủ Doanh thu ròng, Lợi nhuận gộp, Biên lợi nhuận gộp.
  + Analyst: tuyệt đối không truy vấn `products.unit_cost` (trả None cho các chỉ tiêu lợi nhuận).
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from app.core.kpi_dictionary import ALLOWED_TABLES, RoleType, get_kpis_for_role
from app.services.sql_executor import SqlExecutorError, execute_readonly_batch
from app.services.sql_guard import ValidatedSQL, validate_and_rewrite_sql

ChannelFilter = Literal["all", "Online", "Store", "B2B", "unknown"]

_CHANNEL_SQL_CLAUSE: dict[ChannelFilter, str] = {
    "all": "",
    "Online": "AND o.channel = 'Online'",
    "Store": "AND o.channel = 'Store'",
    "B2B": "AND o.channel = 'B2B'",
    "unknown": "AND o.channel IS NULL",
}


def normalize_months(months: int) -> int:
    if months in (3, 6, 12):
        return months
    return 12


def normalize_channel(channel: str | None) -> ChannelFilter:
    if not channel or channel == "all":
        return "all"
    if channel in ("Online", "Store", "B2B", "unknown"):
        return channel  # type: ignore[return-value]
    return "all"


def build_dashboard_sql_map(
    role: RoleType,
    months: int = 12,
    channel: ChannelFilter = "all",
) -> dict[str, ValidatedSQL]:
    """
    Sinh và validate toàn bộ 7 truy vấn KPI chuẩn cho Dashboard Tổng quan.
    Đảm bảo analyst không bao giờ sinh câu SQL có chứa `unit_cost`.
    """
    safe_months = normalize_months(months)
    offset_months = safe_months - 1
    channel_clause = _CHANNEL_SQL_CLAUSE[normalize_channel(channel)]
    is_manager = role == "manager"

    bounds_cte = f"""
    WITH bounds AS (
        SELECT
            (DATE_TRUNC('month', MAX(order_date)) - INTERVAL '{offset_months} months')::date AS start_date,
            MAX(order_date) AS end_date
        FROM orders
    )
    """

    profit_select = (
        ", ROUND(COALESCE(SUM(CASE WHEN o.status IN ('completed', 'returned') "
        "THEN (oi.quantity - COALESCE(oi.returned_qty, 0)) * (oi.unit_price - p.unit_cost) "
        "- COALESCE(oi.discount_amount, 0) ELSE 0 END), 0)::numeric, 2) AS gross_profit"
        if is_manager
        else ""
    )
    products_join = "JOIN products p ON p.id = oi.product_id" if is_manager else ""

    # 1. Tổng hợp đơn hàng + doanh thu + tỷ lệ huỷ/hoàn trong kỳ lọc
    summary_orders_sql = f"""
    {bounds_cte}
    SELECT
        b.start_date,
        b.end_date,
        COUNT(o.id) AS total_orders,
        COUNT(o.id) FILTER (WHERE o.status IN ('completed', 'returned')) AS valid_orders,
        COUNT(o.id) FILTER (WHERE o.status = 'completed') AS completed_orders,
        COUNT(o.id) FILTER (WHERE o.status = 'processing') AS processing_orders,
        COUNT(o.id) FILTER (WHERE o.status = 'cancelled') AS cancelled_orders,
        COUNT(o.id) FILTER (WHERE o.status = 'returned') AS returned_orders,
        ROUND(
            COUNT(o.id) FILTER (WHERE o.status = 'cancelled')::numeric
            / NULLIF(COUNT(o.id), 0) * 100,
            2
        ) AS cancel_rate
    FROM orders o
    CROSS JOIN bounds b
    WHERE o.order_date >= b.start_date
      {channel_clause}
    GROUP BY b.start_date, b.end_date
    """

    summary_items_sql = f"""
    {bounds_cte}
    SELECT
        ROUND(COALESCE(SUM(CASE WHEN o.status <> 'cancelled' THEN oi.quantity * oi.unit_price ELSE 0 END), 0)::numeric, 2) AS gross_revenue,
        ROUND(COALESCE(SUM(CASE WHEN o.status IN ('completed', 'returned')
            THEN (oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price - COALESCE(oi.discount_amount, 0)
            ELSE 0 END), 0)::numeric, 2) AS net_revenue,
        COUNT(DISTINCT o.id) FILTER (WHERE o.status IN ('completed', 'returned')) AS order_count,
        ROUND(
            COALESCE(SUM(CASE WHEN o.status <> 'cancelled' THEN COALESCE(oi.returned_qty, 0) ELSE 0 END), 0)::numeric
            / NULLIF(SUM(CASE WHEN o.status <> 'cancelled' THEN oi.quantity ELSE 0 END), 0) * 100,
            2
        ) AS return_rate
        {profit_select}
    FROM orders o
    CROSS JOIN bounds b
    JOIN order_items oi ON oi.order_id = o.id
    {products_join}
    WHERE o.order_date >= b.start_date
      {channel_clause}
    """

    # 2. Xu hướng theo tháng (Line/Area Chart)
    monthly_profit_col = (
        ", ROUND(COALESCE(SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * (oi.unit_price - p.unit_cost) "
        "- COALESCE(oi.discount_amount, 0)), 0)::numeric, 2) AS gross_profit"
        if is_manager
        else ""
    )
    monthly_trend_sql = f"""
    {bounds_cte}
    SELECT
        TO_CHAR(DATE_TRUNC('month', o.order_date), 'YYYY-MM') AS month,
        ROUND(COALESCE(SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price
            - COALESCE(oi.discount_amount, 0)), 0)::numeric, 2) AS net_revenue
        {monthly_profit_col},
        COUNT(DISTINCT o.id) AS order_count
    FROM orders o
    CROSS JOIN bounds b
    JOIN order_items oi ON oi.order_id = o.id
    {products_join}
    WHERE o.order_date >= b.start_date
      AND o.status IN ('completed', 'returned')
      {channel_clause}
    GROUP BY 1
    ORDER BY 1 ASC
    """

    # 3. Doanh thu theo nhóm sản phẩm (Bar Chart)
    cat_profit_col = (
        ", ROUND(COALESCE(SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * (oi.unit_price - p.unit_cost) "
        "- COALESCE(oi.discount_amount, 0)), 0)::numeric, 2) AS gross_profit"
        if is_manager
        else ""
    )
    by_category_sql = f"""
    {bounds_cte}
    SELECT
        COALESCE(p.category, 'Chưa phân loại') AS category,
        ROUND(COALESCE(SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price
            - COALESCE(oi.discount_amount, 0)), 0)::numeric, 2) AS net_revenue
        {cat_profit_col},
        SUM(oi.quantity - COALESCE(oi.returned_qty, 0)) AS units_sold
    FROM orders o
    CROSS JOIN bounds b
    JOIN order_items oi ON oi.order_id = o.id
    JOIN products p ON p.id = oi.product_id
    WHERE o.order_date >= b.start_date
      AND o.status IN ('completed', 'returned')
      {channel_clause}
    GROUP BY 1
    ORDER BY net_revenue DESC
    LIMIT 10
    """

    # 4. Cơ cấu theo kênh bán (Pie/Donut Chart)
    by_channel_sql = f"""
    {bounds_cte}
    SELECT
        COALESCE(o.channel, 'Chưa xác định') AS channel,
        ROUND(COALESCE(SUM(CASE WHEN o.status IN ('completed', 'returned')
            THEN (oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price - COALESCE(oi.discount_amount, 0)
            ELSE 0 END), 0)::numeric, 2) AS net_revenue,
        COUNT(DISTINCT o.id) FILTER (WHERE o.status IN ('completed', 'returned')) AS order_count
    FROM orders o
    CROSS JOIN bounds b
    LEFT JOIN order_items oi ON oi.order_id = o.id
    WHERE o.order_date >= b.start_date
      {channel_clause}
    GROUP BY 1
    ORDER BY net_revenue DESC
    """

    # 5. Doanh thu theo khu vực khách hàng (không chọn cột PII phone/email)
    by_region_sql = f"""
    {bounds_cte}
    SELECT
        COALESCE(c.region, 'Chưa xác định') AS region,
        ROUND(COALESCE(SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price
            - COALESCE(oi.discount_amount, 0)), 0)::numeric, 2) AS net_revenue,
        COUNT(DISTINCT o.id) AS order_count,
        COUNT(DISTINCT c.id) AS active_customers
    FROM orders o
    CROSS JOIN bounds b
    JOIN order_items oi ON oi.order_id = o.id
    JOIN customers c ON c.id = o.customer_id
    WHERE o.order_date >= b.start_date
      AND o.status IN ('completed', 'returned')
      {channel_clause}
    GROUP BY 1
    ORDER BY net_revenue DESC
    """

    # 6. Top 5 sản phẩm doanh thu ròng cao nhất
    top_products_sql = f"""
    {bounds_cte}
    SELECT
        p.sku,
        p.product_name,
        COALESCE(p.category, 'Chưa phân loại') AS category,
        ROUND(COALESCE(SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price
            - COALESCE(oi.discount_amount, 0)), 0)::numeric, 2) AS net_revenue,
        SUM(oi.quantity - COALESCE(oi.returned_qty, 0)) AS units_sold
    FROM orders o
    CROSS JOIN bounds b
    JOIN order_items oi ON oi.order_id = o.id
    JOIN products p ON p.id = oi.product_id
    WHERE o.order_date >= b.start_date
      AND o.status IN ('completed', 'returned')
      {channel_clause}
    GROUP BY p.sku, p.product_name, p.category
    ORDER BY net_revenue DESC
    LIMIT 5
    """

    # 7. Tổng hợp tồn kho & Top 6 cảnh báo tồn kho thấp
    inventory_summary_sql = """
    SELECT
        COALESCE(SUM(i.stock_on_hand - COALESCE(i.reserved_qty, 0)), 0) AS available_stock,
        COUNT(*) FILTER (WHERE i.stock_on_hand <= i.reorder_point) AS low_stock_skus,
        COUNT(*) AS total_inventory_rows
    FROM inventory i
    """

    low_stock_items_sql = """
    SELECT
        p.sku,
        p.product_name,
        p.category,
        i.warehouse,
        i.stock_on_hand,
        COALESCE(i.reserved_qty, 0) AS reserved_qty,
        (i.stock_on_hand - COALESCE(i.reserved_qty, 0)) AS available_stock,
        i.reorder_point
    FROM inventory i
    JOIN products p ON p.id = i.product_id
    WHERE i.stock_on_hand <= i.reorder_point
    ORDER BY (i.stock_on_hand - i.reorder_point) ASC, i.stock_on_hand ASC
    LIMIT 6
    """

    raw_queries = {
        "summary_orders": summary_orders_sql,
        "summary_items": summary_items_sql,
        "monthly_trend": monthly_trend_sql,
        "by_category": by_category_sql,
        "by_channel": by_channel_sql,
        "by_region": by_region_sql,
        "top_products": top_products_sql,
        "inventory_summary": inventory_summary_sql,
        "low_stock_items": low_stock_items_sql,
    }

    return {
        name: validate_and_rewrite_sql(sql, role=role, max_rows=500)
        for name, sql in raw_queries.items()
    }


def _calc_mom_delta(current: float, previous: float) -> float | None:
    if previous <= 0:
        return None
    return round(((current - previous) / previous) * 100.0, 2)


def get_dashboard_kpis(
    tenant_id: str,
    tenant_name: str,
    role: RoleType,
    months: int = 12,
    channel: str | None = "all",
) -> dict[str, Any]:
    """
    Truy vấn dữ liệu KPI thật từ PostgreSQL (qua `bi_readonly` + RLS) và dựng sẵn
    các biểu đồ Recharts + bảng xếp hạng cho Dashboard Tổng quan.
    """
    safe_months = normalize_months(months)
    safe_channel = normalize_channel(channel)
    queried_at = datetime.now(timezone.utc).isoformat()
    is_manager = role == "manager"

    validated_queries = build_dashboard_sql_map(
        role=role,
        months=safe_months,
        channel=safe_channel,
    )

    role_kpis = get_kpis_for_role(role)
    source_tables = list(ALLOWED_TABLES)

    try:
        batch = execute_readonly_batch(validated_queries, tenant_id=tenant_id)
    except SqlExecutorError as exc:
        return {
            "ready": False,
            "error": str(exc),
            "error_type": exc.error_type,
            "queried_at": queried_at,
            "tenant_name": tenant_name,
            "role": role,
            "source_tables": source_tables,
            "kpi_definitions": role_kpis,
            "filters": {"months": safe_months, "channel": safe_channel},
            "summary": None,
            "charts": None,
            "top_products": [],
            "low_stock_items": [],
            "by_region": [],
            "by_channel": [],
            "by_category": [],
            "monthly_trend": [],
        }

    ord_row = batch["summary_orders"].rows[0] if batch["summary_orders"].rows else {}
    item_row = batch["summary_items"].rows[0] if batch["summary_items"].rows else {}
    inv_row = batch["inventory_summary"].rows[0] if batch["inventory_summary"].rows else {}

    net_revenue = float(item_row.get("net_revenue") or 0)
    gross_revenue = float(item_row.get("gross_revenue") or 0)
    order_count = int(item_row.get("order_count") or 0)
    aov = round(net_revenue / order_count, 2) if order_count > 0 else 0.0
    cancel_rate = float(ord_row.get("cancel_rate") or 0)
    return_rate = float(item_row.get("return_rate") or 0)

    gross_profit: float | None = None
    gross_margin: float | None = None
    if is_manager:
        gross_profit = float(item_row.get("gross_profit") or 0)
        gross_margin = round((gross_profit / net_revenue) * 100.0, 2) if net_revenue > 0 else 0.0

    monthly_rows = batch["monthly_trend"].rows
    net_revenue_mom_pct: float | None = None
    order_count_mom_pct: float | None = None
    latest_month: str | None = None
    prev_month: str | None = None
    if len(monthly_rows) >= 2:
        prev_m = monthly_rows[-2]
        curr_m = monthly_rows[-1]
        latest_month = str(curr_m.get("month") or "")
        prev_month = str(prev_m.get("month") or "")
        net_revenue_mom_pct = _calc_mom_delta(
            float(curr_m.get("net_revenue") or 0),
            float(prev_m.get("net_revenue") or 0),
        )
        order_count_mom_pct = _calc_mom_delta(
            float(curr_m.get("order_count") or 0),
            float(prev_m.get("order_count") or 0),
        )

    category_rows = batch["by_category"].rows
    channel_rows = batch["by_channel"].rows
    region_rows = batch["by_region"].rows
    top_products = batch["top_products"].rows
    low_stock_items = batch["low_stock_items"].rows

    total_exec_ms = sum(r.execution_ms for r in batch.values())

    monthly_chart = {
        "type": "line",
        "title": (
            f"Xu hướng Doanh thu ròng & Lợi nhuận gộp ({safe_months} tháng)"
            if is_manager
            else f"Xu hướng Doanh thu ròng ({safe_months} tháng)"
        ),
        "xKey": "month",
        "yKeys": ["net_revenue", "gross_profit"] if is_manager else ["net_revenue"],
        "data": monthly_rows,
    }

    category_chart = {
        "type": "bar",
        "title": (
            "Doanh thu ròng & Lợi nhuận gộp theo nhóm sản phẩm"
            if is_manager
            else "Doanh thu ròng theo nhóm sản phẩm"
        ),
        "xKey": "category",
        "yKeys": ["net_revenue", "gross_profit"] if is_manager else ["net_revenue"],
        "data": category_rows,
    }

    channel_chart = {
        "type": "pie",
        "title": "Cơ cấu Doanh thu ròng theo kênh bán",
        "xKey": "channel",
        "yKeys": ["net_revenue"],
        "data": [r for r in channel_rows if float(r.get("net_revenue") or 0) > 0],
    }

    region_chart = {
        "type": "bar",
        "title": "Doanh thu ròng theo khu vực khách hàng",
        "xKey": "region",
        "yKeys": ["net_revenue"],
        "data": region_rows,
    }

    return {
        "ready": True,
        "error": None,
        "error_type": None,
        "queried_at": queried_at,
        "execution_ms": total_exec_ms,
        "tenant_name": tenant_name,
        "role": role,
        "source_tables": source_tables,
        "kpi_definitions": role_kpis,
        "filters": {
            "months": safe_months,
            "channel": safe_channel,
            "start_date": ord_row.get("start_date"),
            "end_date": ord_row.get("end_date"),
        },
        "summary": {
            "gross_revenue": gross_revenue,
            "net_revenue": net_revenue,
            "gross_profit": gross_profit,
            "gross_margin": gross_margin,
            "order_count": order_count,
            "total_orders": int(ord_row.get("total_orders") or 0),
            "completed_orders": int(ord_row.get("completed_orders") or 0),
            "processing_orders": int(ord_row.get("processing_orders") or 0),
            "cancelled_orders": int(ord_row.get("cancelled_orders") or 0),
            "returned_orders": int(ord_row.get("returned_orders") or 0),
            "aov": aov,
            "cancel_rate": cancel_rate,
            "return_rate": return_rate,
            "available_stock": int(inv_row.get("available_stock") or 0),
            "low_stock_skus": int(inv_row.get("low_stock_skus") or 0),
            "total_inventory_rows": int(inv_row.get("total_inventory_rows") or 0),
            "net_revenue_mom_pct": net_revenue_mom_pct,
            "order_count_mom_pct": order_count_mom_pct,
            "latest_month": latest_month,
            "prev_month": prev_month,
        },
        "charts": {
            "monthly_trend": monthly_chart,
            "by_category": category_chart,
            "by_channel": channel_chart,
            "by_region": region_chart,
        },
        "monthly_trend": monthly_rows,
        "by_category": category_rows,
        "by_channel": channel_rows,
        "by_region": region_rows,
        "top_products": top_products,
        "low_stock_items": low_stock_items,
    }
