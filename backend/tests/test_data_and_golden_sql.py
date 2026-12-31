"""
Kiểm thử tính nhất quán cho Tiêu chí 1 (Bài toán & Dữ liệu - Đề 02):
1. Dữ liệu sinh từ seed_business_data.py đạt đủ quy mô (>= 10.000 order_items, 2 đơn vị, 12 tháng,
   có huỷ/hoàn trả/NULL/PII).
2. Bộ 20 câu SQL chuẩn trong docs/golden_sql_reference.json nhất quán 100% với:
   - Danh mục 5 bảng allowlist và 10 KPI chuẩn trong kpi_dictionary.py.
   - Luật kiểm duyệt AST + phân quyền RBAC trong sql_guard.py (manager-only SQL bị chặn với analyst).
"""

import json
from pathlib import Path
import random
import unittest

from app.core.kpi_dictionary import ALLOWED_TABLES, KPI_DEFINITIONS
from app.services.sql_guard import SqlValidationError, validate_and_rewrite_sql
from scripts.seed_business_data import RANDOM_SEED, generate_tenant_dataset

REPO_ROOT = Path(__file__).resolve().parents[2]
GOLDEN_SQL_PATH = REPO_ROOT / "docs" / "golden_sql_reference.json"


class TestCriterion1DataAndGoldenSql(unittest.TestCase):
    def test_deterministic_seed_meets_scale_and_quality_requirements(self):
        rng = random.Random(RANDOM_SEED)
        datasets = [
            generate_tenant_dataset("00000000-0000-0000-0000-000000000001", 0, rng),
            generate_tenant_dataset("00000000-0000-0000-0000-000000000002", 1, rng),
        ]

        total_order_items = sum(len(ds["order_items"]) for ds in datasets)
        self.assertGreaterEqual(total_order_items, 10_000)

        for ds in datasets:
            self.assertEqual(set(ds.keys()), set(ALLOWED_TABLES))
            months = {o["order_date"][:7] for o in ds["orders"]}
            self.assertEqual(len(months), 12)
            self.assertEqual(min(months), "2025-12")
            self.assertEqual(max(months), "2026-11")

            statuses = {o["status"] for o in ds["orders"]}
            self.assertTrue({"completed", "cancelled", "returned", "processing"}.issubset(statuses))
            self.assertTrue(any(c["region"] is None for c in ds["customers"]))
            self.assertTrue(any(c["segment"] is None for c in ds["customers"]))
            self.assertTrue(any(p["brand"] is None for p in ds["products"]))
            self.assertTrue(any(o["channel"] is None for o in ds["orders"]))
            self.assertTrue(any(i["discount_amount"] is None for i in ds["order_items"]))
            self.assertTrue(any(i["returned_qty"] > 0 for i in ds["order_items"]))

    def test_golden_sql_reference_consistency_and_rbac(self):
        self.assertTrue(GOLDEN_SQL_PATH.exists(), f"Missing {GOLDEN_SQL_PATH}")
        payload = json.loads(GOLDEN_SQL_PATH.read_text(encoding="utf-8"))
        cases = payload["cases"]

        self.assertEqual(len(cases), 20)
        ids = [c["id"] for c in cases]
        self.assertEqual(len(set(ids)), 20)

        tuning_count = sum(1 for c in cases if c["split"] == "tuning")
        test_count = sum(1 for c in cases if c["split"] == "test")
        self.assertEqual(tuning_count, 5)
        self.assertEqual(test_count, 15)

        all_kpi_codes = {k["code"] for k in KPI_DEFINITIONS}
        covered_kpis: set[str] = set()
        covered_tables: set[str] = set()
        has_empty_case = False

        for case in cases:
            role = case["role"]
            self.assertIn(role, ("manager", "analyst"))
            for code in case["kpi_codes"]:
                self.assertIn(code, all_kpi_codes, f"Unknown KPI code {code} in {case['id']}")
                covered_kpis.add(code)

            validated = validate_and_rewrite_sql(case["golden_sql"], role=role)
            self.assertEqual(
                sorted(validated.referenced_tables),
                sorted(case["tables"]),
                f"Declared tables mismatch for {case['id']}",
            )
            covered_tables.update(validated.referenced_tables)

            if case.get("expected_empty"):
                has_empty_case = True

            # Mọi câu manager-only (dùng unit_cost) phải bị sql_guard chặn khi chạy bằng role analyst
            if role == "manager":
                with self.assertRaises(
                    SqlValidationError,
                    msg=f"Manager-only query {case['id']} was not blocked for analyst",
                ):
                    validate_and_rewrite_sql(case["golden_sql"], role="analyst")

        self.assertEqual(covered_tables, set(ALLOWED_TABLES), "Golden SQL must cover all 5 tables")
        self.assertEqual(covered_kpis, all_kpi_codes, "Golden SQL must cover all 10 KPIs")
        self.assertTrue(has_empty_case, "Golden SQL must include at least one empty-result case")


if __name__ == "__main__":
    unittest.main()
