"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Check,
  Code2,
  Copy,
  Database,
  FileText,
  HelpCircle,
  ListChecks,
  Pin,
  RotateCcw,
  ShieldAlert,
  Table as TableIcon,
  User,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DynamicChart } from "./DynamicChart";
import type { AuditStatus, NormalizedMessage } from "./types";

type EvidenceTab = "none" | "plan" | "sql" | "table" | "rag";

function StatusPill({ status }: { status?: AuditStatus }) {
  if (!status || status === "success") return null;
  if (status === "clarify") {
    return (
      <Badge className="gap-1 bg-amber-100 text-amber-800 hover:bg-amber-100 text-[11px]">
        <HelpCircle className="h-3 w-3" /> Cần làm rõ câu hỏi
      </Badge>
    );
  }
  if (status === "rejected") {
    return (
      <Badge className="gap-1 bg-rose-100 text-rose-700 hover:bg-rose-100 text-[11px]">
        <ShieldAlert className="h-3 w-3" /> Bị chặn theo chính sách an toàn
      </Badge>
    );
  }
  return (
    <Badge className="gap-1 bg-red-100 text-red-700 hover:bg-red-100 text-[11px]">
      <AlertTriangle className="h-3 w-3" /> Lỗi thực thi
    </Badge>
  );
}

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "number") {
    return val.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
  }
  return String(val);
}

export function MessageCard({
  message,
  onRetry,
  onPinToCanvas,
  isPinnedOnCanvas = false,
  compactInSplit = false,
  disabled,
}: {
  message: NormalizedMessage;
  onRetry?: (question: string) => void;
  onPinToCanvas?: (message: NormalizedMessage) => void;
  isPinnedOnCanvas?: boolean;
  compactInSplit?: boolean;
  disabled?: boolean;
}) {
  const [openTab, setOpenTab] = useState<EvidenceTab>("none");
  const [copiedSql, setCopiedSql] = useState(false);

  if (message.role === "user") {
    return (
      <div className="flex justify-end gap-2.5">
        <div className="max-w-[85%] rounded-2xl rounded-tr-sm border border-indigo-200/80 bg-[#E0E7FF] px-4 py-2.5 text-sm text-[#1E1B4B] shadow-2xs">
          <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
        </div>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1E40AF] text-white">
          <User className="h-4 w-4" />
        </div>
      </div>
    );
  }

  const toggleTab = (tab: EvidenceTab) => {
    setOpenTab((prev) => (prev === tab ? "none" : tab));
  };

  const handleCopySql = async () => {
    if (!message.sql) return;
    try {
      await navigator.clipboard.writeText(message.sql);
      setCopiedSql(true);
      toast.success("Đã copy câu lệnh SQL để đối chiếu.");
      window.setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      toast.error("Không thể copy SQL.");
    }
  };

  const hasPlan = Boolean(message.plan);
  const hasSql = Boolean(message.sql);
  const hasRows = (message.rows_preview?.length ?? 0) > 0;
  const hasPdf = (message.pdf_citations?.length ?? 0) > 0;
  const hasCanvasData = Boolean(
    message.chart_config || hasRows || hasSql || hasPlan || hasPdf
  );

  return (
    <div className="flex items-start gap-2.5">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#1E40AF] to-[#6366F1] text-white shadow-2xs">
        <Bot className="h-4 w-4" />
      </div>

      <div className="min-w-0 flex-1 space-y-3 rounded-2xl rounded-tl-sm border border-slate-200 bg-white p-4 shadow-2xs">
        {/* Status badge & source pills */}
        {(message.status !== "success" || hasSql || hasPdf || message.truncated) && (
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusPill status={message.status} />
            {hasSql && (
              <Badge
                variant="outline"
                className="gap-1 border-slate-200 bg-[#F8FAFC] font-mono text-[11px] text-slate-600"
              >
                <Database className="h-3 w-3 text-[#1E40AF]" />
                {message.sql_tables?.length ? message.sql_tables.join(", ") : "SQL"}
                {message.row_count !== null && message.row_count !== undefined
                  ? ` · ${message.row_count} dòng`
                  : ""}
              </Badge>
            )}
            {hasPdf &&
              message.pdf_citations!.map((cit, i) => (
                <Badge
                  key={`${cit.file_name}-${i}`}
                  variant="outline"
                  className="gap-1 border-indigo-200 bg-[#EEF2FF]/70 text-[11px] text-[#4338CA]"
                >
                  <FileText className="h-3 w-3" />
                  {cit.file_name}
                  {cit.page ? `, tr.${cit.page}` : ""}
                </Badge>
              ))}
            {message.truncated && (
              <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 text-[11px]">
                Cắt tối đa 500 dòng
              </Badge>
            )}
          </div>
        )}

        {/* Markdown answer */}
        <div className="space-y-2 text-sm leading-relaxed text-[#0F172A]">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              h1: ({ children }) => (
                <h3 className="mt-2 text-base font-bold text-[#1E3A8A]">
                  {children}
                </h3>
              ),
              h2: ({ children }) => (
                <h4 className="mt-2 text-sm font-bold text-[#1E3A8A]">
                  {children}
                </h4>
              ),
              h3: ({ children }) => (
                <h5 className="mt-1.5 text-sm font-semibold text-slate-900">
                  {children}
                </h5>
              ),
              p: ({ children }) => <p className="leading-relaxed">{children}</p>,
              ul: ({ children }) => (
                <ul className="list-disc space-y-1 pl-5">{children}</ul>
              ),
              ol: ({ children }) => (
                <ol className="list-decimal space-y-1 pl-5">{children}</ol>
              ),
              li: ({ children }) => <li className="leading-relaxed">{children}</li>,
              code: ({ children }) => (
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-[#1E3A8A]">
                  {children}
                </code>
              ),
              table: ({ children }) => (
                <div className="my-2 overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full border-collapse text-xs">
                    {children}
                  </table>
                </div>
              ),
              thead: ({ children }) => (
                <thead className="bg-[#F8FAFC]">{children}</thead>
              ),
              th: ({ children }) => (
                <th className="border-b border-slate-200 px-3 py-1.5 text-left font-semibold text-slate-700">
                  {children}
                </th>
              ),
              td: ({ children }) => (
                <td className="border-b border-slate-100 px-3 py-1.5 text-slate-700">
                  {children}
                </td>
              ),
            }}
          >
            {message.content}
          </ReactMarkdown>
        </div>

        {/* AI Context Card — Signature left-indigo border linking chat to Main Data Canvas */}
        {hasCanvasData && onPinToCanvas && (
          <div
            className={`rounded-xl border border-slate-200 border-l-4 p-3 transition-colors ${
              isPinnedOnCanvas
                ? "border-l-[#1E40AF] bg-[#EFF6FF]/60"
                : "border-l-[#6366F1] bg-[#F8FAFC]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <BarChart3
                  className={`h-4 w-4 shrink-0 ${
                    isPinnedOnCanvas ? "text-[#1E40AF]" : "text-[#6366F1]"
                  }`}
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[#0F172A]">
                    {message.chart_config?.title || "Dữ liệu & Bằng chứng phân tích"}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">
                    {[
                      message.chart_config ? `Biểu đồ ${message.chart_config.type}` : null,
                      hasRows ? `${message.rows_preview?.length} dòng dữ liệu` : null,
                      hasSql ? "SQL kiểm chứng" : null,
                      hasPdf ? `${message.pdf_citations?.length} trích dẫn PDF` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>

              <Button
                size="xs"
                variant={isPinnedOnCanvas ? "default" : "ai"}
                onClick={() => onPinToCanvas(message)}
                className="shrink-0"
              >
                <Pin className="mr-1 h-3 w-3" />
                {isPinnedOnCanvas ? "Đang mở trên Canvas" : "Xem trên Canvas"}
              </Button>
            </div>
          </div>
        )}

        {/* Inline Chart when Canvas is NOT open in split mode */}
        {message.chart_config && !compactInSplit && (
          <DynamicChart config={message.chart_config} height={270} />
        )}

        {/* Controlled Retry button on error */}
        {message.status === "error" && message.retry_question && onRetry && (
          <div className="pt-1">
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => onRetry(message.retry_question!)}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              Thử lại truy vấn này
            </Button>
          </div>
        )}

        {/* Inline Evidence / Verification Controls */}
        {(hasPlan || hasSql || hasRows || hasPdf) && (
          <div className="space-y-2.5 border-t border-slate-100 pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {hasPlan && (
                <Button
                  size="xs"
                  variant={openTab === "plan" ? "default" : "outline"}
                  onClick={() => toggleTab("plan")}
                >
                  <ListChecks className="h-3 w-3" /> Kế hoạch
                </Button>
              )}
              {hasSql && (
                <Button
                  size="xs"
                  variant={openTab === "sql" ? "default" : "outline"}
                  onClick={() => toggleTab("sql")}
                >
                  <Code2 className="h-3 w-3" /> SQL
                </Button>
              )}
              {hasRows && (
                <Button
                  size="xs"
                  variant={openTab === "table" ? "default" : "outline"}
                  onClick={() => toggleTab("table")}
                >
                  <TableIcon className="h-3 w-3" /> Bảng ({message.rows_preview?.length})
                </Button>
              )}
              {hasPdf && (
                <Button
                  size="xs"
                  variant={openTab === "rag" ? "default" : "outline"}
                  onClick={() => toggleTab("rag")}
                >
                  <FileText className="h-3 w-3" /> RAG ({message.pdf_citations?.length})
                </Button>
              )}
            </div>

            {openTab === "plan" && message.plan && (
              <div className="space-y-1.5 rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 text-xs">
                <div className="flex flex-wrap gap-2">
                  <span>
                    <strong>Intent:</strong>{" "}
                    <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[#1E40AF]">
                      {message.plan.intent}
                    </code>
                  </span>
                  {message.plan.metrics.length > 0 && (
                    <span>
                      <strong>KPI:</strong> {message.plan.metrics.join(", ")}
                    </span>
                  )}
                  {message.plan.dimensions.length > 0 && (
                    <span>
                      <strong>Chiều:</strong> {message.plan.dimensions.join(", ")}
                    </span>
                  )}
                </div>
                {message.plan.date_range && (
                  <div>
                    <strong>Thời gian:</strong> {message.plan.date_range}
                  </div>
                )}
                {(message.filters_applied?.length || message.plan.filters.length) >
                  0 && (
                  <div>
                    <strong>Bộ lọc:</strong>{" "}
                    {(message.filters_applied?.length
                      ? message.filters_applied
                      : message.plan.filters
                    ).join(" · ")}
                  </div>
                )}
                {message.plan.reasoning && (
                  <div className="text-slate-600">
                    <strong>Lý do:</strong> {message.plan.reasoning}
                  </div>
                )}
              </div>
            )}

            {openTab === "sql" && message.sql && (
              <div className="rounded-lg bg-[#0F172A] p-3 text-xs text-slate-100">
                <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>PostgreSQL Read-Only (bi_readonly + RLS)</span>
                  <button
                    type="button"
                    onClick={handleCopySql}
                    className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700"
                  >
                    {copiedSql ? (
                      <>
                        <Check className="h-3 w-3 text-[#22C55E]" /> Đã copy
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy SQL
                      </>
                    )}
                  </button>
                </div>
                <pre className="overflow-x-auto whitespace-pre-wrap font-mono leading-relaxed text-blue-100">
                  {message.sql}
                </pre>
              </div>
            )}

            {openTab === "table" && hasRows && (
              <div className="max-h-64 overflow-auto rounded-lg border border-slate-200">
                <Table>
                  <TableHeader className="sticky top-0 bg-[#F8FAFC]">
                    <TableRow>
                      {(message.columns?.length
                        ? message.columns
                        : Object.keys(message.rows_preview![0] || {})
                      ).map((col) => (
                        <TableHead
                          key={col}
                          className="font-mono text-[11px] text-slate-600"
                        >
                          {col}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {message.rows_preview!.map((row, idx) => (
                      <TableRow key={idx}>
                        {(message.columns?.length
                          ? message.columns
                          : Object.keys(row)
                        ).map((col) => {
                          const val = row[col];
                          const isNum = typeof val === "number";
                          return (
                            <TableCell
                              key={col}
                              className={`text-xs ${
                                isNum ? "tabular-nums-data text-right" : ""
                              }`}
                            >
                              {formatCellValue(val)}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {openTab === "rag" && hasPdf && (
              <div className="space-y-2">
                {message.pdf_citations!.map((cit, idx) => (
                  <div
                    key={`${cit.file_name}-${idx}`}
                    className="rounded-lg border border-indigo-200/70 bg-[#EEF2FF]/40 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between font-medium text-[#1E3A8A]">
                      <span>
                        {cit.file_name}
                        {cit.page ? ` — Trang ${cit.page}` : ""}
                      </span>
                      {cit.similarity !== undefined && (
                        <span className="font-mono text-[11px] text-[#4338CA]">
                          sim: {cit.similarity.toFixed(2)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-slate-700">
                      {cit.snippet}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Observability Footer */}
        {(message.queried_at || message.latency_ms || message.tokens_used) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 font-mono text-[10px] text-slate-400">
            {message.queried_at && (
              <span>
                {new Date(message.queried_at).toLocaleString("vi-VN")}
              </span>
            )}
            {message.latency_ms !== null && message.latency_ms !== undefined && (
              <span>{(message.latency_ms / 1000).toFixed(2)}s</span>
            )}
            {message.tokens_used !== null &&
              message.tokens_used !== undefined &&
              message.tokens_used > 0 && <span>{message.tokens_used} tok</span>}
            {message.audit_id && <span>#{message.audit_id.slice(0, 8)}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
