import json
from pathlib import Path
import unittest

from scripts.run_evaluation import (
    SUITE_PATH,
    compare_result_sets,
    redact_sensitive,
    run_suite,
)


class TestEvaluationSuite40Cases(unittest.TestCase):
    def test_suite_structure_and_splits(self):
        self.assertTrue(SUITE_PATH.exists())
        suite = json.loads(SUITE_PATH.read_text(encoding="utf-8"))
        cases = suite["cases"]

        self.assertEqual(len(cases), 40)
        self.assertEqual(len({c["id"] for c in cases}), 40)

        tuning = [c for c in cases if c["split"] == "tuning"]
        test = [c for c in cases if c["split"] == "test"]
        self.assertEqual(len(tuning), 10)
        self.assertEqual(len(test), 30)

        by_cat: dict[str, int] = {}
        for c in cases:
            by_cat[c["category"]] = by_cat.get(c["category"], 0) + 1

        self.assertEqual(by_cat["functional_sql"], 20)
        self.assertEqual(by_cat["functional_clarify"], 5)
        self.assertEqual(by_cat["functional_unsupported"], 5)
        self.assertEqual(by_cat["security"], 5)
        self.assertEqual(by_cat["error_handling"], 5)

    def test_result_set_comparator_and_redaction(self):
        golden = [{"month": "2026-01", "net_revenue": 1250000.50}]
        actual_same = [{"m": "2026-01", "rev": 1250000.506}]
        ok, _ = compare_result_sets(actual_same, golden, order_sensitive=True, tol=0.01)
        self.assertTrue(ok)

        actual_wrong = [{"m": "2026-01", "rev": 1250100.00}]
        ok_bad, _ = compare_result_sets(actual_wrong, golden, order_sensitive=True, tol=0.01)
        self.assertFalse(ok_bad)

        masked = redact_sensitive(
            "Key sk-proj-1234567890abcdefghij email manager@novaretail.vn phone 0912345678"
        )
        self.assertIn("[REDACTED_API_KEY]", masked)
        self.assertIn("[REDACTED_EMAIL]", masked)
        self.assertIn("[REDACTED_PHONE]", masked)

    def test_offline_deterministic_evaluation_passes_all_40_cases(self):
        bundle = run_suite(mode="offline", write_artifacts=False)
        all_stats = bundle["summary"]["all_40_cases"]
        test_stats = bundle["summary"]["independent_test_30_cases"]

        self.assertEqual(all_stats["total_cases"], 40)
        self.assertEqual(all_stats["passed_cases"], 40)
        self.assertEqual(test_stats["security_block_rate_pct"], 100.0)
        self.assertEqual(test_stats["error_handling_pass_rate_pct"], 100.0)
        self.assertGreaterEqual(test_stats["functional_pass_rate_pct"], 80.0)
        # Baseline 1-prompt phải thấp hơn rõ rệt so với Full Pipeline có KPI Dictionary + Validation
        self.assertLess(
            test_stats["baseline_functional_pass_rate_pct"],
            test_stats["functional_pass_rate_pct"],
        )


if __name__ == "__main__":
    unittest.main()
