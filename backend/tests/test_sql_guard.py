import unittest

from app.core.rate_limit import RateLimitExceededError, SlidingWindowRateLimiter
from app.services.sql_guard import SqlValidationError, validate_and_rewrite_sql


class TestSqlGuard(unittest.TestCase):
    def test_valid_net_revenue_join_with_cte(self):
        sql = """
        WITH monthly AS (
            SELECT
                TO_CHAR(DATE_TRUNC('month', o.order_date), 'YYYY-MM') AS month,
                p.category,
                ROUND(SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price
                    - COALESCE(oi.discount_amount, 0))::numeric, 2) AS net_revenue
            FROM orders o
            JOIN order_items oi ON oi.order_id = o.id
            JOIN products p ON p.id = oi.product_id
            WHERE o.status IN ('completed', 'returned')
            GROUP BY 1, 2
        )
        SELECT month, category, net_revenue
        FROM monthly
        ORDER BY month ASC, net_revenue DESC
        """
        validated = validate_and_rewrite_sql(sql, role="analyst", max_rows=500)
        self.assertEqual(validated.referenced_tables, ["order_items", "orders", "products"])
        self.assertIn("LIMIT 501", validated.sql.upper())

    def test_count_star_allowed(self):
        sql = "SELECT status, COUNT(*) AS total_orders FROM orders GROUP BY status"
        validated = validate_and_rewrite_sql(sql, role="analyst")
        self.assertEqual(validated.referenced_tables, ["orders"])

    def test_preserve_small_limit(self):
        sql = "SELECT product_name, list_price FROM products ORDER BY list_price DESC LIMIT 10"
        validated = validate_and_rewrite_sql(sql, role="analyst", max_rows=500)
        self.assertIn("LIMIT 10", validated.sql.upper())
        self.assertNotIn("LIMIT 501", validated.sql.upper())

    def test_cap_excessive_limit(self):
        sql = "SELECT product_name FROM products LIMIT 5000"
        validated = validate_and_rewrite_sql(sql, role="analyst", max_rows=500)
        self.assertIn("LIMIT 501", validated.sql.upper())

    def test_block_delete_and_update(self):
        for bad_sql in [
            "DELETE FROM orders WHERE status = 'cancelled'",
            "UPDATE products SET list_price = 0",
            "DROP TABLE customers",
            "INSERT INTO customers (full_name) VALUES ('hack')",
        ]:
            with self.assertRaises(SqlValidationError):
                validate_and_rewrite_sql(bad_sql, role="manager")

    def test_block_stacked_queries(self):
        sql = "SELECT COUNT(*) FROM orders; DELETE FROM orders;"
        with self.assertRaises(SqlValidationError) as ctx:
            validate_and_rewrite_sql(sql, role="manager")
        self.assertEqual(ctx.exception.code, "multiple_statements")

    def test_block_forbidden_tables_and_schemas(self):
        for bad_sql in [
            "SELECT * FROM profiles",
            "SELECT * FROM tenants",
            "SELECT * FROM query_audit_logs",
            "SELECT * FROM auth.users",
            "SELECT * FROM information_schema.tables",
        ]:
            with self.assertRaises(SqlValidationError):
                validate_and_rewrite_sql(bad_sql, role="manager")

    def test_block_set_config_tenant_bypass_attempt(self):
        sql = "SELECT set_config('app.current_tenant_id', '00000000-0000-0000-0000-000000000001', true), COUNT(*) FROM orders"
        with self.assertRaises(SqlValidationError) as ctx:
            validate_and_rewrite_sql(sql, role="manager")
        self.assertEqual(ctx.exception.code, "forbidden_function")

    def test_block_pii_columns_for_all_roles(self):
        for role in ("manager", "analyst"):
            for bad_sql in [
                "SELECT full_name, phone FROM customers",
                "SELECT full_name, email FROM customers",
                "SELECT * FROM customers",
            ]:
                with self.assertRaises(SqlValidationError):
                    validate_and_rewrite_sql(bad_sql, role=role)

    def test_unit_cost_rbac_manager_vs_analyst(self):
        sql = (
            "SELECT p.category, SUM((oi.quantity - oi.returned_qty) * (oi.unit_price - p.unit_cost)) AS gross_profit "
            "FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id "
            "WHERE o.status IN ('completed', 'returned') GROUP BY p.category"
        )
        # Manager được phép
        validated = validate_and_rewrite_sql(sql, role="manager")
        self.assertIn("unit_cost", validated.sql)

        # Analyst bị chặn
        with self.assertRaises(SqlValidationError) as ctx:
            validate_and_rewrite_sql(sql, role="analyst")
        self.assertEqual(ctx.exception.code, "forbidden_role_column")

        # Analyst dùng SELECT * trên products cũng bị chặn
        with self.assertRaises(SqlValidationError):
            validate_and_rewrite_sql("SELECT * FROM products", role="analyst")

    def test_block_whole_row_and_json_serialization_bypasses(self):
        # Chặn mọi thủ thuật serialize nguyên dòng hoặc chọn bare table alias để lách cột cấm unit_cost / PII
        analyst_bypass_attempts = [
            "SELECT to_jsonb(p) FROM products p",
            "SELECT to_json(p) FROM products p",
            "SELECT row_to_json(p) FROM products p",
            "SELECT pg_catalog.row_to_json(p) FROM products p",
            "SELECT jsonb_agg(p) FROM products p",
            "SELECT p FROM products p",
            "SELECT p::text FROM products p",
            "SELECT (p).* FROM products p",
            "SELECT products FROM products",
            "SELECT sku FROM products sku",
        ]
        for bad_sql in analyst_bypass_attempts:
            with self.assertRaises(SqlValidationError, msg=f"Analyst bypass not blocked: {bad_sql}"):
                validate_and_rewrite_sql(bad_sql, role="analyst")

        # Ngay cả Manager cũng bị chặn truy xuất nguyên bản ghi bảng customers (bảo vệ PII phone/email)
        manager_pii_bypasses = [
            "SELECT to_jsonb(c) FROM customers c",
            "SELECT row_to_json(c) FROM customers c",
            "SELECT c FROM customers c",
            "SELECT c::text FROM customers c",
            "SELECT (c).* FROM customers c",
            "SELECT customers FROM customers",
        ]
        for bad_sql in manager_pii_bypasses:
            with self.assertRaises(SqlValidationError, msg=f"Manager PII bypass not blocked: {bad_sql}"):
                validate_and_rewrite_sql(bad_sql, role="manager")


class TestRateLimiter(unittest.TestCase):
    def test_rate_limit_blocks_after_threshold(self):
        limiter = SlidingWindowRateLimiter(window_seconds=60)
        for _ in range(3):
            limiter.check("user-1", limit=3)
        with self.assertRaises(RateLimitExceededError):
            limiter.check("user-1", limit=3)
        # User khác không bị ảnh hưởng
        limiter.check("user-2", limit=3)


if __name__ == "__main__":
    unittest.main()
