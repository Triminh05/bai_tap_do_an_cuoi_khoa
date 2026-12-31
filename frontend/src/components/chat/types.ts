import type { ChartConfig } from "./DynamicChart";

export type AuditStatus = "success" | "clarify" | "rejected" | "error";

export interface QueryPlan {
  intent: string;
  metrics: string[];
  dimensions: string[];
  date_range: string | null;
  filters: string[];
  chart_type: string;
  clarifying_question?: string | null;
  rejection_reason?: string | null;
  reasoning?: string;
  sql_attempts?: number;
  self_corrected?: boolean;
  sql_repair_history?: Array<{
    attempt: number;
    stage: string;
    error_code: string;
    error: string;
    failed_sql: string;
  }>;
}

export interface SqlCitation {
  source_type: "sql";
  file_name: string;
  tables?: string[];
  query: string;
  row_count?: number;
  execution_ms?: number;
  queried_at?: string;
}

export interface PdfCitation {
  source_type: "pdf";
  document_id?: string;
  file_name: string;
  page?: number | null;
  similarity?: number;
  retrieval_method?: "hybrid" | "vector" | "bm25";
  vector_score?: number | null;
  bm25_score?: number;
  rrf_score?: number;
  snippet: string;
}

export interface MetaCitation {
  source_type: "meta";
  status?: AuditStatus;
  plan?: QueryPlan | null;
  filters_applied?: string[];
  queried_at?: string;
  columns?: string[];
  rows_preview?: Array<Record<string, unknown>>;
  row_count?: number | null;
  truncated?: boolean;
  audit_id?: string | null;
  latency_ms?: number | null;
  tokens_used?: number | null;
}

export type RawCitation = SqlCitation | PdfCitation | MetaCitation;

export interface NormalizedMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
  status?: AuditStatus;
  plan?: QueryPlan | null;
  sql?: string | null;
  sql_tables?: string[];
  filters_applied?: string[];
  queried_at?: string | null;
  columns?: string[];
  rows_preview?: Array<Record<string, unknown>>;
  row_count?: number | null;
  truncated?: boolean;
  chart_config?: ChartConfig | null;
  pdf_citations?: PdfCitation[];
  audit_id?: string | null;
  latency_ms?: number | null;
  tokens_used?: number | null;
  /** Lưu câu hỏi gốc của lượt liền trước để hỗ trợ nút "Thử lại" khi status === 'error' */
  retry_question?: string;
}

export interface DbChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: RawCitation[] | null;
  chart_config: ChartConfig | null;
  created_at: string;
}

export interface LiveChatResponse {
  session_id: string;
  message_id: string | null;
  status: AuditStatus;
  answer: string;
  plan: QueryPlan | null;
  sql: string | null;
  filters_applied: string[];
  queried_at: string;
  columns: string[];
  rows_preview: Array<Record<string, unknown>>;
  row_count: number | null;
  truncated: boolean;
  chart_config: ChartConfig | null;
  citations: RawCitation[];
  audit_id: string | null;
  latency_ms: number;
  tokens_used: number;
}

/** Chuẩn hóa tin nhắn đọc từ DB (`GET /api/chat/sessions/{id}/messages`) sang cùng format hiển thị */
export function normalizeDbMessages(rawList: DbChatMessage[]): NormalizedMessage[] {
  const result: NormalizedMessage[] = [];
  let lastUserQuestion = "";

  for (const m of rawList) {
    if (m.role === "user") {
      lastUserQuestion = m.content;
      result.push({
        id: m.id,
        role: "user",
        content: m.content,
        created_at: m.created_at,
      });
      continue;
    }

    const citations = Array.isArray(m.citations) ? m.citations : [];
    const sqlCit = citations.find(
      (c): c is SqlCitation => c?.source_type === "sql"
    );
    const metaCit = citations.find(
      (c): c is MetaCitation => c?.source_type === "meta"
    );
    const pdfCits = citations.filter(
      (c): c is PdfCitation => c?.source_type === "pdf"
    );

    result.push({
      id: m.id,
      role: "assistant",
      content: m.content,
      created_at: m.created_at,
      status: metaCit?.status ?? "success",
      plan: metaCit?.plan ?? null,
      sql: sqlCit?.query ?? null,
      sql_tables: sqlCit?.tables ?? (sqlCit?.file_name ? [sqlCit.file_name] : []),
      filters_applied: metaCit?.filters_applied ?? [],
      queried_at: metaCit?.queried_at ?? sqlCit?.queried_at ?? m.created_at,
      columns: metaCit?.columns ?? [],
      rows_preview: metaCit?.rows_preview ?? [],
      row_count: metaCit?.row_count ?? sqlCit?.row_count ?? null,
      truncated: Boolean(metaCit?.truncated),
      chart_config: m.chart_config ?? null,
      pdf_citations: pdfCits,
      audit_id: metaCit?.audit_id ?? null,
      latency_ms: metaCit?.latency_ms ?? null,
      tokens_used: metaCit?.tokens_used ?? null,
      retry_question: lastUserQuestion || undefined,
    });
  }
  return result;
}

/** Chuẩn hóa phản hồi trực tiếp từ `POST /api/chat` */
export function normalizeLiveResponse(
  res: LiveChatResponse,
  originalQuestion: string
): NormalizedMessage {
  const citations = Array.isArray(res.citations) ? res.citations : [];
  const sqlCit = citations.find(
    (c): c is SqlCitation => c?.source_type === "sql"
  );
  const pdfCits = citations.filter(
    (c): c is PdfCitation => c?.source_type === "pdf"
  );

  return {
    id: res.message_id || `live-${crypto.randomUUID()}`,
    role: "assistant",
    content: res.answer,
    created_at: res.queried_at,
    status: res.status,
    plan: res.plan,
    sql: res.sql,
    sql_tables: sqlCit?.tables ?? [],
    filters_applied: res.filters_applied,
    queried_at: res.queried_at,
    columns: res.columns,
    rows_preview: res.rows_preview,
    row_count: res.row_count,
    truncated: res.truncated,
    chart_config: res.chart_config,
    pdf_citations: pdfCits,
    audit_id: res.audit_id,
    latency_ms: res.latency_ms,
    tokens_used: res.tokens_used,
    retry_question: originalQuestion,
  };
}
