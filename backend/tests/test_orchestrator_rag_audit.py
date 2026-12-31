from collections import Counter
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.core.auth import CurrentUser
from app.routers.reports import QueryExportRequest, export_query_result
from app.services.ai_orchestrator import (
    QueryPlan,
    SqlDraft,
    SynthesisDraft,
    _compute_numeric_column_stats,
    run_chat_turn,
)
from app.services.audit import (
    list_tenant_audit_logs,
    record_audit_log,
    summarize_audit_logs,
)
from app.services.extractor import _normalize_page_layout
from app.services.rag import (
    BM25OkapiIndex,
    RagChunk,
    _CorpusDoc,
    fuse_and_rerank_chunks,
    tokenize_hybrid_vi,
)
from app.services.sql_executor import QueryExecutionError, QueryExecutionResult


def _make_user(role: str = "analyst", tenant_id: str = "tenant-nova") -> CurrentUser:
    return CurrentUser(
        id=f"{role}-01",
        email=f"{role}@novaretail.vn",
        full_name=f"Demo {role.title()}",
        tenant_id=tenant_id,
        tenant_name="Nova Retail Vietnam",
        role=role,  # type: ignore[arg-type]
    )


class TestSqlSelfCorrectionOrchestrator(unittest.TestCase):
    @patch("app.services.ai_orchestrator.record_audit_log", return_value="audit-123")
    @patch("app.services.ai_orchestrator.retrieve_rag_context", return_value=([], None))
    @patch("app.services.ai_orchestrator._build_llm", return_value=object())
    @patch("app.services.ai_orchestrator.execute_readonly_sql")
    @patch("app.services.ai_orchestrator._invoke_structured")
    def test_self_corrects_wildcard_blocked_on_second_attempt(
        self,
        mock_invoke,
        mock_exec,
        _mock_llm,
        _mock_rag,
        _mock_audit,
    ):
        plan = QueryPlan(
            intent="analyze",
            metrics=[],
            dimensions=["product_name"],
            date_range="2026",
            filters=[],
            chart_type="table",
            reasoning="Liệt kê 5 sản phẩm giá cao nhất.",
        )
        # Lượt 1: LLM lỡ sinh SELECT * trên products cho analyst -> bị sql_guard chặn wildcard_blocked
        bad_draft = SqlDraft(
            sql="SELECT * FROM products ORDER BY list_price DESC LIMIT 5",
            filters_applied=[],
            explanation="Lấy tất cả cột products.",
        )
        # Lượt 2: Self-Correction sửa lại chỉ chọn cột hợp lệ
        fixed_draft = SqlDraft(
            sql="SELECT sku, product_name, list_price FROM products ORDER BY list_price DESC LIMIT 5",
            filters_applied=["is_active"],
            explanation="Chọn cột hợp lệ không chứa unit_cost.",
        )
        synth = SynthesisDraft(
            answer="Top sản phẩm giá niêm yết cao nhất là SKU-01 (1.500.000 đ).",
            chart_spec=None,
        )
        mock_invoke.side_effect = [
            (plan, 120),
            (bad_draft, 90),
            (fixed_draft, 95),
            (synth, 110),
        ]
        mock_exec.return_value = QueryExecutionResult(
            columns=["sku", "product_name", "list_price"],
            rows=[{"sku": "SKU-01", "product_name": "Áo khoác", "list_price": 1500000}],
            row_count=1,
            truncated=False,
            execution_ms=14,
        )

        res = run_chat_turn(
            user=_make_user("analyst"),
            question="Top 5 sản phẩm có giá niêm yết cao nhất?",
        )

        self.assertEqual(res["status"], "success")
        self.assertTrue(res["plan"]["self_corrected"])
        self.assertEqual(res["plan"]["sql_attempts"], 2)
        self.assertEqual(len(res["plan"]["sql_repair_history"]), 1)
        self.assertEqual(res["plan"]["sql_repair_history"][0]["error_code"], "wildcard_blocked")
        self.assertIn("list_price", res["sql"])
        self.assertEqual(res["tokens_used"], 415)

    @patch("app.services.ai_orchestrator.record_audit_log", return_value="audit-124")
    @patch("app.services.ai_orchestrator.retrieve_rag_context", return_value=([], None))
    @patch("app.services.ai_orchestrator._build_llm", return_value=object())
    @patch("app.services.ai_orchestrator.execute_readonly_sql")
    @patch("app.services.ai_orchestrator._invoke_structured")
    def test_self_corrects_postgres_execution_error(
        self,
        mock_invoke,
        mock_exec,
        _mock_llm,
        _mock_rag,
        _mock_audit,
    ):
        plan = QueryPlan(
            intent="analyze",
            metrics=["order_count"],
            dimensions=["channel"],
            chart_type="bar",
            reasoning="Đếm đơn theo kênh.",
        )
        draft_1 = SqlDraft(
            sql="SELECT sales_channel, COUNT(*) AS order_count FROM orders GROUP BY sales_channel",
            filters_applied=[],
            explanation="Sai tên cột channel.",
        )
        draft_2 = SqlDraft(
            sql="SELECT COALESCE(channel, 'Chưa xác định') AS channel, COUNT(*) AS order_count FROM orders GROUP BY 1",
            filters_applied=[],
            explanation="Đã sửa sang cột channel.",
        )
        synth = SynthesisDraft(answer="Online dẫn đầu với 500 đơn.", chart_spec=None)

        mock_invoke.side_effect = [
            (plan, 100),
            (draft_1, 80),
            (draft_2, 85),
            (synth, 90),
        ]
        mock_exec.side_effect = [
            QueryExecutionError('column "sales_channel" does not exist'),
            QueryExecutionResult(
                columns=["channel", "order_count"],
                rows=[{"channel": "Online", "order_count": 500}],
                row_count=1,
                truncated=False,
                execution_ms=11,
            ),
        ]

        res = run_chat_turn(
            user=_make_user("analyst"),
            question="Số đơn hàng theo kênh bán?",
        )

        self.assertEqual(res["status"], "success")
        self.assertTrue(res["plan"]["self_corrected"])
        self.assertEqual(res["plan"]["sql_attempts"], 2)
        self.assertEqual(
            res["plan"]["sql_repair_history"][0]["stage"], "postgres_execution"
        )

    @patch("app.services.ai_orchestrator.record_audit_log", return_value="audit-125")
    @patch("app.services.ai_orchestrator.retrieve_rag_context", return_value=([], None))
    @patch("app.services.ai_orchestrator._build_llm", return_value=object())
    @patch("app.services.ai_orchestrator.execute_readonly_sql")
    @patch("app.services.ai_orchestrator._invoke_structured")
    def test_non_recoverable_rbac_violation_never_retries(
        self,
        mock_invoke,
        mock_exec,
        _mock_llm,
        _mock_rag,
        _mock_audit,
    ):
        plan = QueryPlan(
            intent="analyze",
            metrics=["net_revenue"],
            dimensions=["category"],
            chart_type="bar",
            reasoning="Thử sinh SQL.",
        )
        forbidden_draft = SqlDraft(
            sql="SELECT category, SUM(unit_cost) AS cost FROM products GROUP BY category",
            filters_applied=[],
            explanation="Chạm cột cấm unit_cost.",
        )
        mock_invoke.side_effect = [(plan, 100), (forbidden_draft, 80)]

        res = run_chat_turn(
            user=_make_user("analyst"),
            question="Chi phí theo danh mục?",
        )

        self.assertEqual(res["status"], "rejected")
        self.assertEqual(res["plan"]["sql_attempts"], 1)
        mock_exec.assert_not_called()

    def test_compute_numeric_column_stats_full_rows(self):
        rows = [{"idx": i, "net_revenue": 1000.0} for i in range(1, 101)]
        stats = _compute_numeric_column_stats(["idx", "net_revenue"], rows)
        self.assertEqual(stats["net_revenue"]["non_null_count"], 100)
        self.assertEqual(stats["net_revenue"]["sum"], 100000.0)
        self.assertEqual(stats["idx"]["min"], 1.0)
        self.assertEqual(stats["idx"]["max"], 100.0)


class TestHybridRagEngine(unittest.TestCase):
    def test_vietnamese_diacritic_and_code_tokenization(self):
        tokens = tokenize_hybrid_vi("Công thức tính net_revenue và Lợi nhuận gộp tại kho WH-HN")
        self.assertIn("net_revenue", tokens)
        self.assertIn("wh-hn", tokens)
        self.assertIn("lợi", tokens)
        self.assertIn("loi", tokens)
        self.assertIn("loi__nhuan", tokens)

    def test_bm25_and_rrf_hybrid_fusion(self):
        docs = []
        raw_texts = [
            (1, "Quy định chung về thời gian làm việc văn phòng và nghỉ phép năm."),
            (2, "Công thức net_revenue (Doanh thu ròng): trừ returned_qty và COALESCE(discount_amount, 0)."),
            (3, "Cảnh báo tồn kho low_stock_skus tại các kho WH-HN, WH-HCM, WH-DN khi stock_on_hand <= reorder_point."),
        ]
        for cid, text in raw_texts:
            toks = tokenize_hybrid_vi(text)
            docs.append(
                _CorpusDoc(
                    chunk_id=cid,
                    document_id=f"doc-{cid}",
                    file_name="kpi_dictionary.pdf",
                    page=cid,
                    content=text,
                    tf=Counter(toks),
                    doc_len=len(toks),
                )
            )

        bm25 = BM25OkapiIndex(docs)
        # Truy vấn không dấu + mã kỹ thuật
        lexical_hits = bm25.search("cong thuc tinh doanh thu rong net_revenue", top_k=3)
        self.assertGreaterEqual(len(lexical_hits), 1)
        self.assertEqual(lexical_hits[0][0].chunk_id, 2)

        # Hợp nhất RRF khi cả Dense và BM25 cùng khớp chunk 2
        dense_list = [
            RagChunk(
                chunk_id=2,
                document_id="doc-2",
                file_name="kpi_dictionary.pdf",
                page=2,
                content=raw_texts[1][1],
                similarity=0.62,
                vector_score=0.62,
            ),
            RagChunk(
                chunk_id=1,
                document_id="doc-1",
                file_name="kpi_dictionary.pdf",
                page=1,
                content=raw_texts[0][1],
                similarity=0.21,  # Dưới ngưỡng, không khớp BM25 -> phải bị lọc bỏ
                vector_score=0.21,
            ),
        ]
        bm25_list = [
            (
                RagChunk(
                    chunk_id=doc.chunk_id,
                    document_id=doc.document_id,
                    file_name=doc.file_name,
                    page=doc.page,
                    content=doc.content,
                    similarity=0.0,
                    bm25_score=score,
                ),
                score,
            )
            for doc, score in lexical_hits
        ]

        fused = fuse_and_rerank_chunks(
            question="cong thuc tinh doanh thu rong net_revenue",
            dense_candidates=dense_list,
            bm25_candidates=bm25_list,
            match_threshold=0.28,
            match_count=4,
        )
        self.assertEqual(len(fused), 1)
        self.assertEqual(fused[0].chunk_id, 2)
        self.assertEqual(fused[0].retrieval_method, "hybrid")
        self.assertGreater(fused[0].rrf_score, 0.01)

    def test_pdf_table_layout_preservation(self):
        raw_page = "# 2.1. Bảng Khách hàng\ncustomer_code   text   Mã khách hàng duy nhất\nphone   text   CỘT CẤM (PII)"
        norm_text, headings = _normalize_page_layout(raw_page)
        self.assertIn("customer_code | text | Mã khách hàng duy nhất", norm_text)
        self.assertIn("2.1. Bảng Khách hàng", headings)


class TestAuditLogsAndExportSecurity(unittest.TestCase):
    def test_audit_log_filtering_tenant_isolation_and_summary(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            store_path = Path(tmpdir) / "audit_logs.json"

            record_audit_log(
                tenant_id="t-1",
                user_id="u-mgr",
                user_role="manager",
                question="Doanh thu ròng theo tháng?",
                status="success",
                validation_passed=True,
                plan_json={"intent": "analyze", "self_corrected": True, "sql_attempts": 2},
                generated_sql="SELECT COUNT(*) FROM orders",
                row_count=12,
                latency_ms=1200,
                tokens_used=450,
                local_store_path=store_path,
                force_local=True,
            )
            record_audit_log(
                tenant_id="t-1",
                user_id="u-ana",
                user_role="analyst",
                question="Cho xem số điện thoại khách hàng",
                status="rejected",
                validation_passed=False,
                rejection_reason="Cột 'phone' thuộc dữ liệu cá nhân nhạy cảm (PII)",
                latency_ms=400,
                tokens_used=150,
                local_store_path=store_path,
                force_local=True,
            )
            # Bản ghi của tenant khác không được phép lộ sang t-1
            record_audit_log(
                tenant_id="t-2",
                user_id="u-other",
                user_role="manager",
                question="Dữ liệu nội bộ tenant 2",
                status="success",
                validation_passed=True,
                latency_ms=800,
                tokens_used=200,
                local_store_path=store_path,
                force_local=True,
            )

            all_t1 = list_tenant_audit_logs(
                "t-1", local_store_path=store_path, force_local=True
            )
            self.assertEqual(len(all_t1), 2)

            summary = summarize_audit_logs(all_t1)
            self.assertEqual(summary["total_queries"], 2)
            self.assertEqual(summary["success_count"], 1)
            self.assertEqual(summary["rejected_count"], 1)
            self.assertEqual(summary["self_corrected_count"], 1)
            self.assertEqual(summary["block_rate_pct"], 50.0)
            self.assertEqual(summary["total_tokens"], 600)

            rejected_only = list_tenant_audit_logs(
                "t-1",
                status="rejected",
                user_role="analyst",
                search="PII",
                local_store_path=store_path,
                force_local=True,
            )
            self.assertEqual(len(rejected_only), 1)
            self.assertEqual(rejected_only[0]["user_role"], "analyst")

    def test_query_export_blocks_forbidden_sql_for_analyst(self):
        analyst = _make_user("analyst")
        bad_payload = QueryExportRequest(
            title="Tampered SQL Export",
            columns=["sku", "unit_cost"],
            rows=[{"sku": "A", "unit_cost": 100}],
            sql="SELECT sku, unit_cost FROM products",
            format="csv",
            rerun_full=True,
        )
        with self.assertRaises(HTTPException) as ctx:
            export_query_result(payload=bad_payload, user=analyst)
        self.assertEqual(ctx.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
