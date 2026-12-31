import io
from pathlib import Path
import tempfile
import unittest

from openpyxl import load_workbook

from app.core.auth import CurrentUser
from app.services.dashboard_analytics import (
    build_dashboard_sql_map,
    normalize_channel,
    normalize_months,
)
from app.services.report_export import (
    build_dashboard_xlsx_bytes,
    build_query_csv_bytes,
    build_query_xlsx_bytes,
    sanitize_cell_value,
)
from app.services.saved_queries import (
    create_saved_query,
    delete_saved_query,
    list_saved_queries,
    update_saved_query,
)
from app.services.sql_guard import SqlValidationError


def _make_user(
    *,
    user_id: str,
    tenant_id: str,
    role: str = "manager",
) -> CurrentUser:
    return CurrentUser(
        id=user_id,
        email=f"{user_id}@demo.vn",
        full_name=f"User {user_id}",
        tenant_id=tenant_id,
        tenant_name=f"Tenant {tenant_id}",
        role=role,  # type: ignore[arg-type]
    )


class TestDashboardAnalytics(unittest.TestCase):
    def test_manager_queries_include_profit_and_pass_guard(self):
        sql_map = build_dashboard_sql_map(role="manager", months=12, channel="all")
        self.assertEqual(len(sql_map), 9)
        self.assertIn("unit_cost", sql_map["summary_items"].sql.lower())
        self.assertIn("gross_profit", sql_map["monthly_trend"].sql.lower())
        for validated in sql_map.values():
            self.assertNotIn("phone", validated.sql.lower())
            self.assertNotIn("email", validated.sql.lower())

    def test_analyst_queries_never_touch_unit_cost_or_pii(self):
        sql_map = build_dashboard_sql_map(role="analyst", months=6, channel="Online")
        self.assertEqual(len(sql_map), 9)
        for name, validated in sql_map.items():
            lowered = validated.sql.lower()
            self.assertNotIn("unit_cost", lowered, f"Query {name} leaked unit_cost to analyst")
            self.assertNotIn("gross_profit", lowered, f"Query {name} leaked gross_profit to analyst")
            self.assertNotIn("phone", lowered)
            self.assertNotIn("email", lowered)
        self.assertIn("o.channel = 'Online'", sql_map["monthly_trend"].sql)

    def test_channel_and_months_sanitization(self):
        self.assertEqual(normalize_months(3), 3)
        self.assertEqual(normalize_months(6), 6)
        self.assertEqual(normalize_months(12), 12)
        self.assertEqual(normalize_months(99), 12)

        self.assertEqual(normalize_channel("Online"), "Online")
        self.assertEqual(normalize_channel("unknown"), "unknown")
        # Chặn mọi chuỗi injection không nằm trong allowlist
        self.assertEqual(normalize_channel("Online' OR 1=1 --"), "all")


class TestReportExport(unittest.TestCase):
    def test_formula_injection_sanitization(self):
        self.assertEqual(sanitize_cell_value("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0")
        self.assertEqual(sanitize_cell_value("+1+1"), "'+1+1")
        self.assertEqual(sanitize_cell_value("-2+3"), "'-2+3")
        self.assertEqual(sanitize_cell_value("@SUM(A1:A2)"), "'@SUM(A1:A2)")
        self.assertEqual(sanitize_cell_value("Doanh thu Q1"), "Doanh thu Q1")
        self.assertEqual(sanitize_cell_value(12345.67), 12345.67)

    def test_query_xlsx_workbook_structure_and_sanitization(self):
        xlsx_bytes = build_query_xlsx_bytes(
            title="Doanh thu theo thang",
            tenant_name="Nova Retail Vietnam",
            user_email="manager@nova.vn",
            user_role="manager",
            columns=["month", "net_revenue", "note"],
            rows=[
                {"month": "2026-01", "net_revenue": 150000000, "note": "=HYPERLINK(\"bad\")"},
                {"month": "2026-02", "net_revenue": 180000000, "note": "Bình thường"},
            ],
            sql="SELECT month, net_revenue FROM orders",
            filters_applied=["status IN ('completed','returned')"],
            question="Doanh thu theo tháng?",
        )
        wb = load_workbook(io.BytesIO(xlsx_bytes))
        self.assertEqual(wb.sheetnames, ["Du_Lieu_Truy_Van", "Kiem_Chung_SQL"])

        ws_data = wb["Du_Lieu_Truy_Van"]
        self.assertEqual(ws_data["A5"].value, "2026-01")
        self.assertEqual(ws_data["B5"].value, 150000000)
        self.assertEqual(ws_data["C5"].value, "'=HYPERLINK(\"bad\")")

        ws_meta = wb["Kiem_Chung_SQL"]
        meta_values = [ws_meta.cell(row=r, column=2).value for r in range(3, 11)]
        self.assertIn("SELECT month, net_revenue FROM orders", meta_values)

    def test_query_csv_has_utf8_bom_and_sanitizes_formula(self):
        csv_bytes = build_query_csv_bytes(
            columns=["category", "net_revenue"],
            rows=[{"category": "=EVIL()", "net_revenue": 500000}],
        )
        self.assertTrue(csv_bytes.startswith(b"\xef\xbb\xbf"))
        decoded = csv_bytes.decode("utf-8-sig")
        self.assertIn("'=EVIL()", decoded)

    def test_dashboard_xlsx_rbac_sheets(self):
        base_data = {
            "tenant_name": "Nova Retail Vietnam",
            "filters": {"months": 12, "channel": "all", "start_date": "2025-12-01", "end_date": "2026-11-30"},
            "summary": {
                "gross_revenue": 500000000,
                "net_revenue": 450000000,
                "gross_profit": 150000000,
                "gross_margin": 33.33,
                "order_count": 1200,
                "total_orders": 1350,
                "aov": 375000,
                "cancel_rate": 5.2,
                "return_rate": 3.1,
                "available_stock": 8500,
                "low_stock_skus": 12,
            },
            "monthly_trend": [{"month": "2026-11", "net_revenue": 45000000, "gross_profit": 15000000, "order_count": 120}],
            "by_category": [{"category": "Electronics", "net_revenue": 200000000, "gross_profit": 60000000, "units_sold": 300}],
            "by_channel": [{"channel": "Online", "net_revenue": 300000000, "order_count": 800}],
            "by_region": [{"region": "North", "net_revenue": 250000000, "order_count": 650, "active_customers": 200}],
            "top_products": [{"sku": "SKU-01", "product_name": "Item A", "category": "Electronics", "net_revenue": 50000000, "units_sold": 50}],
            "low_stock_items": [{"sku": "SKU-02", "product_name": "Item B", "warehouse": "WH-HN", "stock_on_hand": 4, "reserved_qty": 1, "available_stock": 3, "reorder_point": 10}],
        }

        mgr_wb = load_workbook(
            io.BytesIO(build_dashboard_xlsx_bytes(dashboard_data={**base_data, "role": "manager"}, user_email="m@nova.vn"))
        )
        self.assertEqual(len(mgr_wb.sheetnames), 5)
        mgr_kpis = [mgr_wb["Tong_Quan_KPI"].cell(row=r, column=1).value for r in range(5, 18)]
        self.assertTrue(any(v and "Lợi nhuận gộp" in v for v in mgr_kpis))

        analyst_wb = load_workbook(
            io.BytesIO(build_dashboard_xlsx_bytes(dashboard_data={**base_data, "role": "analyst"}, user_email="a@nova.vn"))
        )
        analyst_kpis = [analyst_wb["Tong_Quan_KPI"].cell(row=r, column=1).value for r in range(5, 18)]
        self.assertFalse(any(v and "Lợi nhuận gộp" in v for v in analyst_kpis))


class TestSavedQueries(unittest.TestCase):
    def test_crud_and_tenant_isolation(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            store_path = Path(tmpdir) / "saved_queries.json"
            user_a = _make_user(user_id="user-a", tenant_id="tenant-1", role="manager")
            user_b = _make_user(user_id="user-b", tenant_id="tenant-2", role="manager")

            created, mode = create_saved_query(
                user_a,
                title="Doanh thu tháng 2026",
                question="Doanh thu ròng theo tháng?",
                sql_query="SELECT status, COUNT(*) AS cnt FROM orders GROUP BY status",
                is_pinned=True,
                local_store_path=store_path,
                force_local=True,
            )
            self.assertEqual(mode, "local_fallback")
            self.assertTrue(created["is_pinned"])

            # User A thấy bản ghi của mình
            items_a, _ = list_saved_queries(user_a, pinned_only=True, local_store_path=store_path, force_local=True)
            self.assertEqual(len(items_a), 1)

            # User B (tenant khác) không thấy và không sửa/xóa được
            items_b, _ = list_saved_queries(user_b, local_store_path=store_path, force_local=True)
            self.assertEqual(len(items_b), 0)
            updated_b, _ = update_saved_query(
                user_b, created["id"], title="Hacked", local_store_path=store_path, force_local=True
            )
            self.assertIsNone(updated_b)
            deleted_b, _ = delete_saved_query(user_b, created["id"], local_store_path=store_path, force_local=True)
            self.assertFalse(deleted_b)

            # User A bỏ ghim -> pinned_only trả rỗng, all trả 1
            updated_a, _ = update_saved_query(
                user_a, created["id"], is_pinned=False, local_store_path=store_path, force_local=True
            )
            self.assertIsNotNone(updated_a)
            self.assertFalse(updated_a["is_pinned"])
            pinned_a, _ = list_saved_queries(user_a, pinned_only=True, local_store_path=store_path, force_local=True)
            self.assertEqual(len(pinned_a), 0)

            # User A xóa thành công
            deleted_a, _ = delete_saved_query(user_a, created["id"], local_store_path=store_path, force_local=True)
            self.assertTrue(deleted_a)

    def test_save_blocks_forbidden_sql_for_analyst(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            store_path = Path(tmpdir) / "saved_queries.json"
            analyst = _make_user(user_id="analyst-1", tenant_id="tenant-1", role="analyst")

            with self.assertRaises(SqlValidationError):
                create_saved_query(
                    analyst,
                    title="Lợi nhuận gộp",
                    question="Lợi nhuận gộp theo nhóm hàng",
                    sql_query="SELECT category, SUM(unit_cost) FROM products GROUP BY category",
                    local_store_path=store_path,
                    force_local=True,
                )

            with self.assertRaises(SqlValidationError):
                create_saved_query(
                    analyst,
                    title="PII leak",
                    question="Lấy SĐT khách",
                    sql_query="SELECT full_name, phone FROM customers",
                    local_store_path=store_path,
                    force_local=True,
                )


if __name__ == "__main__":
    unittest.main()
