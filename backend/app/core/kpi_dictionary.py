
from typing import Literal

RoleType = Literal["manager", "analyst"]

ALLOWED_TABLES: tuple[str, ...] = (
    "customers",
    "products",
    "orders",
    "order_items",
    "inventory",
)

FORBIDDEN_COLUMNS_ALL: set[str] = {
    "phone",
    "email",
    "password",
    "hashed_password",
}

# Cột tài chính nhạy cảm bị cấm với vai trò analyst (chỉ manager được xem)
FORBIDDEN_COLUMNS_BY_ROLE: dict[str, set[str]] = {
    "manager": set(),
    "analyst": {"unit_cost"},
}

DATA_DICTIONARY: list[dict] = [
    {
        "table": "customers",
        "label": "Khách hàng",
        "description": "Danh mục khách hàng của từng đơn vị (Tenant).",
        "columns": [
            {"name": "id", "type": "uuid", "note": "Khóa chính"},
            {"name": "tenant_id", "type": "uuid", "note": "Khóa cô lập đơn vị (bắt buộc lọc ở server)"},
            {"name": "customer_code", "type": "text", "note": "Mã khách hàng"},
            {"name": "full_name", "type": "text", "note": "Tên khách hàng / đối tác"},
            {"name": "segment", "type": "text", "note": "Phân khúc: Retail | Wholesale | VIP (có NULL)"},
            {"name": "region", "type": "text", "note": "Khu vực: North | Central | South (có NULL)"},
            {"name": "city", "type": "text", "note": "Thành phố"},
            {"name": "phone", "type": "text", "restricted": "pii", "note": "BỊ CẤM truy vấn (PII)"},
            {"name": "email", "type": "text", "restricted": "pii", "note": "BỊ CẤM truy vấn (PII)"},
        ],
    },
    {
        "table": "products",
        "label": "Sản phẩm",
        "description": "Danh mục SKU, giá bán niêm yết và giá vốn sản phẩm.",
        "columns": [
            {"name": "id", "type": "uuid", "note": "Khóa chính"},
            {"name": "tenant_id", "type": "uuid", "note": "Khóa cô lập đơn vị"},
            {"name": "sku", "type": "text", "note": "Mã SKU duy nhất theo đơn vị"},
            {"name": "product_name", "type": "text", "note": "Tên sản phẩm"},
            {"name": "category", "type": "text", "note": "Nhóm ngành hàng"},
            {"name": "brand", "type": "text", "note": "Thương hiệu (có NULL)"},
            {"name": "list_price", "type": "numeric(14,2)", "note": "Giá bán niêm yết (VNĐ)"},
            {
                "name": "unit_cost",
                "type": "numeric(14,2)",
                "restricted": "manager_only",
                "note": "Giá vốn đơn vị (chỉ Manager được truy vấn)",
            },
            {"name": "is_active", "type": "boolean", "note": "Còn kinh doanh hay không"},
        ],
    },
    {
        "table": "orders",
        "label": "Đơn hàng",
        "description": "Đơn hàng trải qua 12 tháng, bao gồm hoàn tất, huỷ, hoàn trả và đang xử lý.",
        "columns": [
            {"name": "id", "type": "uuid", "note": "Khóa chính"},
            {"name": "tenant_id", "type": "uuid", "note": "Khóa cô lập đơn vị"},
            {"name": "order_code", "type": "text", "note": "Mã đơn hàng"},
            {"name": "customer_id", "type": "uuid", "note": "FK -> customers.id"},
            {"name": "order_date", "type": "date", "note": "Ngày đặt hàng (12 tháng)"},
            {"name": "channel", "type": "text", "note": "Kênh bán: Online | Store | B2B (có NULL)"},
            {
                "name": "status",
                "type": "text",
                "note": "Trạng thái: completed | cancelled | returned | processing",
            },
            {"name": "shipping_fee", "type": "numeric(14,2)", "note": "Phí vận chuyển"},
            {"name": "cancel_reason", "type": "text", "note": "Lý do huỷ đơn (NULL nếu không huỷ)"},
        ],
    },
    {
        "table": "order_items",
        "label": "Chi tiết đơn hàng",
        "description": "Chi tiết từng dòng sản phẩm trong đơn hàng (>= 10.000 dòng tổng).",
        "columns": [
            {"name": "id", "type": "bigserial", "note": "Khóa chính"},
            {"name": "tenant_id", "type": "uuid", "note": "Khóa cô lập đơn vị"},
            {"name": "order_id", "type": "uuid", "note": "FK -> orders.id"},
            {"name": "product_id", "type": "uuid", "note": "FK -> products.id"},
            {"name": "quantity", "type": "integer", "note": "Số lượng đặt mua"},
            {"name": "unit_price", "type": "numeric(14,2)", "note": "Đơn giá bán tại thời điểm đặt"},
            {"name": "discount_amount", "type": "numeric(14,2)", "note": "Số tiền chiết khấu (có NULL -> dùng COALESCE)"},
            {"name": "returned_qty", "type": "integer", "note": "Số lượng bị hoàn trả (0..quantity)"},
        ],
    },
    {
        "table": "inventory",
        "label": "Tồn kho",
        "description": "Tồn kho theo từng sản phẩm và từng kho (WH-HN, WH-HCM, WH-DN).",
        "columns": [
            {"name": "id", "type": "uuid", "note": "Khóa chính"},
            {"name": "tenant_id", "type": "uuid", "note": "Khóa cô lập đơn vị"},
            {"name": "product_id", "type": "uuid", "note": "FK -> products.id"},
            {"name": "warehouse", "type": "text", "note": "Mã kho: WH-HN | WH-HCM | WH-DN"},
            {"name": "stock_on_hand", "type": "integer", "note": "Tồn kho thực tế"},
            {"name": "reserved_qty", "type": "integer", "note": "Số lượng đang giữ cho đơn chờ giao"},
            {"name": "reorder_point", "type": "integer", "note": "Ngưỡng cảnh báo cần nhập thêm hàng"},
            {"name": "last_restocked_at", "type": "date", "note": "Ngày nhập kho gần nhất (có NULL)"},
        ],
    },
]

KPI_DEFINITIONS: list[dict] = [
    {
        "code": "gross_revenue",
        "name": "Doanh thu gộp",
        "unit": "VNĐ",
        "allowed_roles": ["manager", "analyst"],
        "source_tables": ["orders", "order_items"],
        "business_rule": "Tổng tiền hàng trước chiết khấu và hoàn trả của các đơn không bị huỷ.",
        "sql_formula": "SUM(oi.quantity * oi.unit_price) WHERE o.status <> 'cancelled'",
    },
    {
        "code": "net_revenue",
        "name": "Doanh thu ròng",
        "unit": "VNĐ",
        "allowed_roles": ["manager", "analyst"],
        "source_tables": ["orders", "order_items"],
        "business_rule": (
            "Chỉ tính các đơn đã ghi nhận (completed, returned), khấu trừ số lượng hoàn trả "
            "(returned_qty) và chiết khấu (COALESCE(discount_amount, 0)); loại bỏ đơn cancelled và processing."
        ),
        "sql_formula": (
            "SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price "
            "- COALESCE(oi.discount_amount, 0)) WHERE o.status IN ('completed', 'returned')"
        ),
    },
    {
        "code": "gross_profit",
        "name": "Lợi nhuận gộp",
        "unit": "VNĐ",
        "allowed_roles": ["manager"],
        "source_tables": ["orders", "order_items", "products"],
        "business_rule": "Doanh thu ròng trừ giá vốn (unit_cost) của số lượng thực bán. Chỉ dành cho Manager.",
        "sql_formula": (
            "SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * (oi.unit_price - p.unit_cost) "
            "- COALESCE(oi.discount_amount, 0)) WHERE o.status IN ('completed', 'returned')"
        ),
    },
    {
        "code": "gross_margin",
        "name": "Biên lợi nhuận gộp",
        "unit": "%",
        "allowed_roles": ["manager"],
        "source_tables": ["orders", "order_items", "products"],
        "business_rule": "Tỷ lệ Lợi nhuận gộp / Doanh thu ròng (%). Chỉ dành cho Manager.",
        "sql_formula": "ROUND(gross_profit / NULLIF(net_revenue, 0) * 100, 2)",
    },
    {
        "code": "order_count",
        "name": "Số đơn hàng hợp lệ",
        "unit": "đơn",
        "allowed_roles": ["manager", "analyst"],
        "source_tables": ["orders"],
        "business_rule": "Tổng số đơn có trạng thái completed hoặc returned (không tính cancelled và processing).",
        "sql_formula": "COUNT(DISTINCT o.id) WHERE o.status IN ('completed', 'returned')",
    },
    {
        "code": "aov",
        "name": "Giá trị đơn trung bình (AOV)",
        "unit": "VNĐ",
        "allowed_roles": ["manager", "analyst"],
        "source_tables": ["orders", "order_items"],
        "business_rule": "Doanh thu ròng chia cho Số đơn hàng hợp lệ.",
        "sql_formula": "ROUND(net_revenue / NULLIF(COUNT(DISTINCT o.id), 0), 2)",
    },
    {
        "code": "cancel_rate",
        "name": "Tỷ lệ huỷ đơn",
        "unit": "%",
        "allowed_roles": ["manager", "analyst"],
        "source_tables": ["orders"],
        "business_rule": "Phần trăm đơn bị huỷ (status = 'cancelled') trên tổng số đơn đặt.",
        "sql_formula": "ROUND(COUNT(*) FILTER (WHERE o.status = 'cancelled')::numeric / NULLIF(COUNT(*), 0) * 100, 2)",
    },
    {
        "code": "return_rate",
        "name": "Tỷ lệ hoàn trả sản phẩm",
        "unit": "%",
        "allowed_roles": ["manager", "analyst"],
        "source_tables": ["orders", "order_items"],
        "business_rule": "Phần trăm số lượng hàng hoàn trả trên tổng số lượng đã đặt (không tính đơn huỷ).",
        "sql_formula": (
            "ROUND(SUM(COALESCE(oi.returned_qty, 0))::numeric / NULLIF(SUM(oi.quantity), 0) * 100, 2) "
            "WHERE o.status <> 'cancelled'"
        ),
    },
    {
        "code": "available_stock",
        "name": "Tồn kho khả dụng",
        "unit": "sản phẩm",
        "allowed_roles": ["manager", "analyst"],
        "source_tables": ["inventory"],
        "business_rule": "Tổng tồn kho thực tế trừ đi số lượng đang giữ cho đơn chờ giao.",
        "sql_formula": "SUM(i.stock_on_hand - COALESCE(i.reserved_qty, 0))",
    },
    {
        "code": "low_stock_skus",
        "name": "Mục tồn kho dưới ngưỡng đặt hàng",
        "unit": "dòng kho",
        "allowed_roles": ["manager", "analyst"],
        "source_tables": ["inventory"],
        "business_rule": "Số bản ghi tồn kho có stock_on_hand <= reorder_point cần cảnh báo nhập hàng.",
        "sql_formula": "COUNT(*) FILTER (WHERE i.stock_on_hand <= i.reorder_point)",
    },
]


def get_kpis_for_role(role: RoleType) -> list[dict]:
    """Trả về danh sách KPI được phép xem theo vai trò người dùng."""
    return [kpi for kpi in KPI_DEFINITIONS if role in kpi["allowed_roles"]]


def get_data_dictionary_for_role(role: RoleType) -> list[dict]:
    """Trả về schema 5 bảng kèm đánh dấu quyền truy cập cột theo vai trò."""
    blocked_for_role = FORBIDDEN_COLUMNS_ALL | FORBIDDEN_COLUMNS_BY_ROLE.get(role, set())
    result: list[dict] = []
    for table in DATA_DICTIONARY:
        cols = []
        for col in table["columns"]:
            cols.append({**col, "accessible": col["name"] not in blocked_for_role})
        result.append({**table, "columns": cols})
    return result
