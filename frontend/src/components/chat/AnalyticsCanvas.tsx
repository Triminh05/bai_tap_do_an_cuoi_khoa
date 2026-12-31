"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  Bookmark,
  Check,
  Clock,
  Code2,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  PanelLeftClose,
  Pin,
  Sparkles,
  Table as TableIcon,
  X,
} from "lucide-react";

import { apiDownload, apiFetch } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { SavedQueryItem } from "@/components/dashboard/types";
import { DynamicChart, formatMetricValue } from "./DynamicChart";
import type { NormalizedMessage } from "./types";

type CanvasTab = "table" | "sql" | "plan" | "rag";

function isNumericColumn(
  col: string,
  rows: Array<Record<string, unknown>>
): boolean {
  const sample = rows.find((r) => r[col] !== null && r[col] !== undefined)?.[col];
  return typeof sample === "number";
}

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "number") {
    return val.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
  }
  return String(val);
}

const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];

function sanitizeFormulaCell(raw: string): string {
  if (raw.length > 0 && FORMULA_PREFIXES.some((p) => raw.startsWith(p))) {
    return `'${raw}`;
  }
  return raw;
}

function exportRowsToCsvFallback(
  columns: string[],
  rows: Array<Record<string, unknown>>,
  filenameBase: string
) {
  const escapeCsv = (val: unknown) => {
    const rawStr = val === null || val === undefined ? "" : String(val);
    const str = sanitizeFormulaCell(rawStr);
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headerLine = columns.map(escapeCsv).join(",");
  const bodyLines = rows.map((row) =>
    columns.map((c) => escapeCsv(row[c])).join(",")
  );
  // UTF-8 BOM để Excel hiển thị chuẩn dấu tiếng Việt
  const csvContent = "\uFEFF" + [headerLine, ...bodyLines].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${filenameBase}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function AnalyticsCanvas({
  message,
  onClose,
  onSaved,
}: {
  message: NormalizedMessage | null;
  onClose?: () => void;
  onSaved?: (item: SavedQueryItem) => void;
}) {
  const [copiedSql, setCopiedSql] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [saveDrawerOpen, setSaveDrawerOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState("");
  const [pinOnDashboard, setPinOnDashboard] = useState(true);
  const [savingQuery, setSavingQuery] = useState(false);

  const hasRows = (message?.rows_preview?.length ?? 0) > 0;
  const hasSql = Boolean(message?.sql);
  const hasPlan = Boolean(message?.plan);
  const hasPdf = (message?.pdf_citations?.length ?? 0) > 0;

  const defaultTab: CanvasTab = hasRows
    ? "table"
    : hasSql
      ? "sql"
      : hasPdf
        ? "rag"
        : "plan";

  const [selectedTab, setSelectedTab] = useState<CanvasTab | null>(null);
  const activeTab: CanvasTab = useMemo(() => {
    if (
      selectedTab &&
      ((selectedTab === "table" && hasRows) ||
        (selectedTab === "sql" && hasSql) ||
        (selectedTab === "plan" && hasPlan) ||
        (selectedTab === "rag" && hasPdf))
    ) {
      return selectedTab;
    }
    return defaultTab;
  }, [selectedTab, hasRows, hasSql, hasPlan, hasPdf, defaultTab]);

  const columns = useMemo(() => {
    if (!message) return [];
    if (message.columns && message.columns.length > 0) return message.columns;
    if (message.rows_preview && message.rows_preview.length > 0) {
      return Object.keys(message.rows_preview[0]);
    }
    return [];
  }, [message]);

  // Tính 2 KPI tóm tắt chuẩn toán học BI (không lấy trung bình cộng sai lệch cho tỷ lệ/AOV,
  // phân biệt rõ tổng toàn tập dữ liệu với tổng trên tập dòng preview)
  const computedKpis = useMemo(() => {
    if (!message?.rows_preview || message.rows_preview.length === 0) return [];
    const rows = message.rows_preview;
    const totalRowCount = message.row_count ?? rows.length;
    const isPartialPreview =
      Boolean(message.truncated) || totalRowCount > rows.length;
    const numericCols = columns.filter((c) => isNumericColumn(c, rows));

    const sumCol = (colName: string): number | null => {
      if (!columns.includes(colName)) return null;
      const nums = rows
        .map((r) => Number(r[colName]))
        .filter((n) => !Number.isNaN(n));
      if (nums.length === 0) return null;
      return nums.reduce((a, b) => a + b, 0);
    };

    return numericCols.slice(0, 2).map((col) => {
      const vals = rows
        .map((r) => Number(r[col]))
        .filter((n) => !Number.isNaN(n));
      const lower = col.toLowerCase();
      const isRatioOrAvg =
        lower.includes("rate") ||
        lower.includes("margin") ||
        lower.includes("pct") ||
        lower.includes("percent") ||
        lower.includes("ty_le") ||
        lower.includes("bien") ||
        lower.includes("avg") ||
        lower.includes("aov");

      if (vals.length === 1 && !isPartialPreview) {
        return {
          label: col.replace(/_/g, " "),
          mode: "Giá trị",
          formatted: formatMetricValue(vals[0], col),
        };
      }

      if (isRatioOrAvg) {
        // Ưu tiên tính tỷ trọng gộp / trung bình gia quyền chuẩn nếu có đủ tử số & mẫu số trên tập đầy đủ
        if (!isPartialPreview && lower.includes("margin")) {
          const gp = sumCol("gross_profit");
          const nr = sumCol("net_revenue");
          if (gp !== null && nr !== null && nr > 0) {
            return {
              label: col.replace(/_/g, " "),
              mode: "Tỷ trọng gộp",
              formatted: formatMetricValue((gp / nr) * 100, col),
            };
          }
        }
        if (!isPartialPreview && lower.includes("aov")) {
          const nr = sumCol("net_revenue");
          const oc = sumCol("order_count") ?? sumCol("valid_orders");
          if (nr !== null && oc !== null && oc > 0) {
            return {
              label: col.replace(/_/g, " "),
              mode: "TB gia quyền",
              formatted: formatMetricValue(nr / oc, col),
            };
          }
        }

        // Với cột tỷ lệ/phần trăm không có mẫu số, hiển thị biên độ Min – Max thay vì trung bình cộng không trọng số
        const minVal = Math.min(...vals);
        const maxVal = Math.max(...vals);
        return {
          label: col.replace(/_/g, " "),
          mode: isPartialPreview ? `Biên độ (${rows.length} dòng)` : "Biên độ Min–Max",
          formatted:
            minVal === maxVal
              ? formatMetricValue(minVal, col)
              : `${formatMetricValue(minVal, col)} – ${formatMetricValue(maxVal, col)}`,
        };
      }

      const sumVal = vals.reduce((a, b) => a + b, 0);
      return {
        label: col.replace(/_/g, " "),
        mode: isPartialPreview
          ? `Tổng (${rows.length}/${totalRowCount} dòng)`
          : "Tổng cộng",
        formatted: formatMetricValue(sumVal, col),
      };
    });
  }, [message, columns]);

  const handleCopySql = async () => {
    if (!message?.sql) return;
    try {
      await navigator.clipboard.writeText(message.sql);
      setCopiedSql(true);
      toast.success("Đã copy câu lệnh SQL.");
      window.setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      toast.error("Không thể copy SQL.");
    }
  };

  const handleExportCsv = async () => {
    if (!message?.rows_preview || columns.length === 0) return;
    setExportingCsv(true);
    try {
      const title =
        message.chart_config?.title ||
        message.retry_question ||
        "Bao cao phan tich Blitz AI";
      const filename = await apiDownload(
        "/api/reports/query/export",
        {
          method: "POST",
          body: JSON.stringify({
            title,
            question: message.retry_question || title,
            columns,
            rows: message.rows_preview,
            sql: message.sql || null,
            filters_applied: message.filters_applied || [],
            format: "csv",
            rerun_full: Boolean(message.sql),
          }),
        },
        "blitz_ai_query.csv"
      );
      toast.success(
        message.sql
          ? `Đã xuất toàn bộ kết quả CSV (chống Formula Injection): ${filename}`
          : `Đã xuất dữ liệu CSV an toàn: ${filename}`
      );
    } catch {
      const slug = (message.chart_config?.title || "blitz_ai_export")
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, "_")
        .slice(0, 36);
      exportRowsToCsvFallback(
        columns,
        message.rows_preview,
        slug || "blitz_ai_export"
      );
      toast.warning(
        `Đã xuất CSV dự phòng (${message.rows_preview.length} dòng hiển thị, đã khử Formula Injection).`
      );
    } finally {
      setExportingCsv(false);
    }
  };

  const handleExportXlsx = async () => {
    if (!message?.rows_preview || columns.length === 0) return;
    setExportingXlsx(true);
    try {
      const title =
        message.chart_config?.title ||
        message.retry_question ||
        "Bao cao phan tich Blitz AI";
      const filename = await apiDownload(
        "/api/reports/query/export",
        {
          method: "POST",
          body: JSON.stringify({
            title,
            question: message.retry_question || title,
            columns,
            rows: message.rows_preview,
            sql: message.sql || null,
            filters_applied: message.filters_applied || [],
            format: "xlsx",
            rerun_full: Boolean(message.sql),
          }),
        },
        "blitz_ai_query.xlsx"
      );
      toast.success(`Đã xuất báo cáo Excel đầy đủ kèm Kiểm chứng SQL: ${filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Xuất Excel thất bại.");
    } finally {
      setExportingXlsx(false);
    }
  };

  const openSaveDrawer = () => {
    const suggestedTitle =
      message?.chart_config?.title ||
      message?.retry_question?.slice(0, 80) ||
      "Truy vấn phân tích BI";
    setSaveTitle(suggestedTitle);
    setPinOnDashboard(true);
    setSaveDrawerOpen(true);
  };

  const handleSaveQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message || !saveTitle.trim()) return;
    setSavingQuery(true);
    try {
      const tags = [
        ...(message.plan?.metrics || []).slice(0, 2),
        ...(message.chart_config ? [message.chart_config.type] : []),
      ];
      const res = await apiFetch<{ item: SavedQueryItem }>(
        "/api/saved-queries",
        {
          method: "POST",
          body: JSON.stringify({
            title: saveTitle.trim(),
            question: message.retry_question || saveTitle.trim(),
            sql_query: message.sql || null,
            filters_applied: message.filters_applied || [],
            chart_config: message.chart_config || null,
            columns,
            rows_preview: message.rows_preview || [],
            row_count: message.row_count ?? message.rows_preview?.length ?? null,
            tags,
            is_pinned: pinOnDashboard,
          }),
        }
      );
      setSaveDrawerOpen(false);
      onSaved?.(res.item);
      toast.success(
        pinOnDashboard
          ? `Đã lưu & ghim "${res.item.title}" lên Dashboard Tổng quan!`
          : `Đã lưu "${res.item.title}" vào danh sách yêu thích.`
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Không thể lưu truy vấn này."
      );
    } finally {
      setSavingQuery(false);
    }
  };

  if (!message) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[#F8FAFC] p-8 text-center">
        <div className="max-w-sm space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EFF6FF] text-[#1E40AF] ring-1 ring-blue-200/70">
            <BarChart3 className="h-6 w-6" />
          </div>
          <h3 className="text-base font-semibold text-[#0F172A]">
            Canvas Dữ liệu & Biểu đồ
          </h3>
          <p className="text-xs leading-relaxed text-slate-500">
            Mọi biểu đồ động, bảng số liệu chi tiết và câu lệnh SQL kiểm chứng
            từ cuộc hội thoại với Trợ lý AI sẽ hiển thị trực quan tại đây.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#F8FAFC]">
      {/* Canvas Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Badge className="bg-[#EFF6FF] text-[#1E40AF] hover:bg-[#EFF6FF] font-mono text-[10px] uppercase">
              Live Canvas
            </Badge>
            {message.plan?.intent && (
              <span className="truncate font-mono text-[11px] text-slate-500">
                {message.plan.intent}
              </span>
            )}
          </div>
          <h2 className="mt-0.5 truncate text-sm font-semibold text-[#0F172A]">
            {message.chart_config?.title ||
              message.retry_question ||
              "Kết quả phân tích dữ liệu"}
          </h2>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {(hasSql || hasRows || message.chart_config) && (
            <Button
              size="sm"
              variant="outline"
              onClick={openSaveDrawer}
              className="h-8 border-indigo-200 bg-[#EEF2FF]/70 text-xs text-[#4338CA] hover:bg-[#EEF2FF]"
            >
              <Bookmark className="mr-1.5 h-3.5 w-3.5" />
              Lưu & Ghim
            </Button>
          )}
          {hasRows && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={exportingXlsx}
                onClick={() => void handleExportXlsx()}
                className="h-8 border-emerald-200 bg-emerald-50/70 text-xs text-[#15803D] hover:bg-emerald-100"
              >
                {exportingXlsx ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />
                )}
                Excel
              </Button>
              <Button
                size="sm"
                variant="amber"
                disabled={exportingCsv}
                onClick={() => void handleExportCsv()}
                className="h-8 text-xs"
              >
                {exportingCsv ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                )}
                CSV
              </Button>
            </>
          )}
          {onClose && (
            <Button
              size="icon-sm"
              variant="ghost"
              title="Thu gọn Canvas"
              onClick={onClose}
              className="hidden lg:inline-flex text-slate-500 hover:bg-slate-100"
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Inline Save & Pin Form */}
      {saveDrawerOpen && (
        <form
          onSubmit={handleSaveQuery}
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-indigo-200 bg-[#EEF2FF]/60 px-5 py-2.5 text-xs"
        >
          <Pin className="h-3.5 w-3.5 shrink-0 text-[#4338CA]" />
          <Input
            value={saveTitle}
            onChange={(e) => setSaveTitle(e.target.value)}
            placeholder="Đặt tên truy vấn / biểu đồ yêu thích..."
            maxLength={120}
            className="h-8 min-w-[200px] flex-1 bg-white text-xs"
            required
          />
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700 select-none">
            <input
              type="checkbox"
              checked={pinOnDashboard}
              onChange={(e) => setPinOnDashboard(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#1E40AF]"
            />
            Ghim lên Dashboard
          </label>
          <Button
            type="submit"
            size="xs"
            variant="ai"
            disabled={savingQuery || !saveTitle.trim()}
          >
            {savingQuery ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Check className="mr-1 h-3 w-3" />
            )}
            Lưu ngay
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            onClick={() => setSaveDrawerOpen(false)}
            className="h-7 w-7 text-slate-500"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </form>
      )}

      {/* Scrollable Canvas Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* KPI Summary Strip */}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {computedKpis.map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs"
            >
              <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-500">
                <span className="truncate capitalize">{kpi.label}</span>
                <span className="shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-[#1E40AF]">
                  {kpi.mode}
                </span>
              </div>
              <div className="mt-1.5 truncate tabular-nums-data text-lg font-semibold text-[#1E3A8A]">
                {kpi.formatted}
              </div>
            </div>
          ))}

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>Bản ghi trả về</span>
              <Layers className="h-3.5 w-3.5 text-[#3B82F6]" />
            </div>
            <div className="mt-1.5 tabular-nums-data text-lg font-semibold text-[#0F172A]">
              {(message.row_count ?? message.rows_preview?.length ?? 0).toLocaleString(
                "vi-VN"
              )}
              {message.truncated && (
                <span className="ml-1.5 font-sans text-[10px] font-medium text-[#D97706]">
                  (tối đa 500)
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>Hiệu năng truy vấn</span>
              <Clock className="h-3.5 w-3.5 text-[#6366F1]" />
            </div>
            <div className="mt-1.5 tabular-nums-data text-lg font-semibold text-[#0F172A]">
              {message.latency_ms
                ? `${(message.latency_ms / 1000).toFixed(2)}s`
                : "—"}
            </div>
          </div>
        </div>

        {/* Interactive Chart Card */}
        {message.chart_config && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  {message.chart_config.title}
                </h3>
                {message.plan?.date_range && (
                  <p className="text-xs text-slate-500">
                    Kỳ dữ liệu: {message.plan.date_range}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {message.sql_tables && message.sql_tables.length > 0 && (
                  <Badge
                    variant="outline"
                    className="gap-1 border-slate-200 bg-slate-50 font-mono text-[10px] text-slate-600"
                  >
                    <Database className="h-3 w-3 text-[#1E40AF]" />
                    {message.sql_tables.join(", ")}
                  </Badge>
                )}
                <Badge
                  variant="outline"
                  className="border-blue-200 bg-[#EFF6FF] font-mono text-[10px] uppercase text-[#1E40AF]"
                >
                  {message.chart_config.type}
                </Badge>
              </div>
            </div>
            <DynamicChart
              config={message.chart_config}
              height={310}
              frameless
            />
          </div>
        )}

        {/* Evidence Panel: Data Table / SQL / Plan / RAG */}
        {(hasRows || hasSql || hasPlan || hasPdf) && (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
            {/* Tab Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-[#F8FAFC] px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {hasRows && (
                  <button
                    type="button"
                    onClick={() => setSelectedTab("table")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      activeTab === "table"
                        ? "bg-[#1E40AF] text-white shadow-2xs"
                        : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    }`}
                  >
                    <TableIcon className="h-3.5 w-3.5" />
                    Bảng dữ liệu ({message.rows_preview?.length})
                  </button>
                )}
                {hasSql && (
                  <button
                    type="button"
                    onClick={() => setSelectedTab("sql")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      activeTab === "sql"
                        ? "bg-[#1E40AF] text-white shadow-2xs"
                        : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    SQL kiểm chứng
                  </button>
                )}
                {hasPlan && (
                  <button
                    type="button"
                    onClick={() => setSelectedTab("plan")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      activeTab === "plan"
                        ? "bg-[#1E40AF] text-white shadow-2xs"
                        : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    }`}
                  >
                    <ListChecks className="h-3.5 w-3.5" />
                    Kế hoạch & Bộ lọc
                  </button>
                )}
                {hasPdf && (
                  <button
                    type="button"
                    onClick={() => setSelectedTab("rag")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      activeTab === "rag"
                        ? "bg-[#1E40AF] text-white shadow-2xs"
                        : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Trích dẫn RAG ({message.pdf_citations?.length})
                  </button>
                )}
              </div>

              {activeTab === "sql" && hasSql && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={handleCopySql}
                  className="bg-white"
                >
                  {copiedSql ? (
                    <>
                      <Check className="mr-1 h-3 w-3 text-[#22C55E]" /> Đã copy
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1 h-3 w-3" /> Copy SQL
                    </>
                  )}
                </Button>
              )}
            </div>

            {/* Panel Content */}
            <div className="p-4">
              {activeTab === "table" && hasRows && (
                <div className="max-h-[340px] overflow-auto rounded-lg border border-slate-200">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 bg-[#F8FAFC] shadow-[0_1px_0_0_#E2E8F0]">
                      <TableRow className="hover:bg-transparent">
                        {columns.map((col) => {
                          const numeric = isNumericColumn(
                            col,
                            message.rows_preview!
                          );
                          return (
                            <TableHead
                              key={col}
                              className={`font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-600 ${
                                numeric ? "text-right" : "text-left"
                              }`}
                            >
                              {col}
                            </TableHead>
                          );
                        })}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {message.rows_preview!.map((row, idx) => (
                        <TableRow
                          key={idx}
                          className="even:bg-slate-50/50 hover:bg-blue-50/40"
                        >
                          {columns.map((col) => {
                            const val = row[col];
                            const numeric = typeof val === "number";
                            return (
                              <TableCell
                                key={col}
                                className={`py-2 text-xs ${
                                  numeric
                                    ? "tabular-nums-data text-right font-medium text-[#0F172A]"
                                    : "text-slate-700"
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

              {activeTab === "sql" && hasSql && (
                <div className="rounded-xl bg-[#0F172A] p-4 text-xs text-slate-100">
                  <div className="mb-2.5 flex items-center justify-between border-b border-slate-800 pb-2 text-[11px] text-slate-400">
                    <span className="flex items-center gap-1.5">
                      <Database className="h-3.5 w-3.5 text-[#3B82F6]" />
                      PostgreSQL Read-Only (`bi_readonly` + RLS `tenant_id`)
                    </span>
                    {message.audit_id && (
                      <span className="font-mono text-slate-500">
                        Audit #{message.audit_id.slice(0, 8)}
                      </span>
                    )}
                  </div>
                  <pre className="overflow-x-auto whitespace-pre-wrap font-mono leading-relaxed text-blue-100">
                    {message.sql}
                  </pre>
                </div>
              )}

              {activeTab === "plan" && message.plan && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-[#F8FAFC] p-4 text-xs">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500">
                        Chỉ tiêu (KPI Metrics)
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {message.plan.metrics.length > 0 ? (
                          message.plan.metrics.map((m) => (
                            <Badge
                              key={m}
                              className="bg-[#EFF6FF] text-[#1E40AF] hover:bg-[#EFF6FF] font-mono text-[11px]"
                            >
                              {m}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-slate-400">Không áp dụng</span>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium text-slate-500">
                        Chiều phân tích (Dimensions)
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {message.plan.dimensions.length > 0 ? (
                          message.plan.dimensions.map((d) => (
                            <Badge
                              key={d}
                              variant="outline"
                              className="bg-white font-mono text-[11px] text-slate-700"
                            >
                              {d}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-slate-400">Không áp dụng</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {(message.filters_applied?.length ||
                    message.plan.filters.length) > 0 && (
                    <div className="border-t border-slate-200 pt-2.5">
                      <span className="font-semibold text-slate-700">
                        Bộ lọc áp dụng:{" "}
                      </span>
                      <span className="text-slate-600">
                        {(message.filters_applied?.length
                          ? message.filters_applied
                          : message.plan.filters
                        ).join(" · ")}
                      </span>
                    </div>
                  )}

                  {message.plan.self_corrected && (
                    <div className="border-t border-slate-200 pt-2.5 text-emerald-700">
                      <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-50 font-mono text-[10px]">
                        SQL Self-Corrected ({message.plan.sql_attempts ?? 2} lượt sinh)
                      </Badge>
                      <span className="ml-2 text-xs text-slate-600">
                        Hệ thống đã tự động phát hiện và sửa lỗi câu lệnh SQL trước khi trả kết quả.
                      </span>
                    </div>
                  )}

                  {message.plan.reasoning && (
                    <div className="border-t border-slate-200 pt-2.5 text-slate-600 leading-relaxed">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#4338CA]">
                        <Sparkles className="h-3 w-3" /> Lập luận AI:
                      </span>{" "}
                      {message.plan.reasoning}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "rag" && hasPdf && (
                <div className="space-y-2.5">
                  {message.pdf_citations!.map((cit, idx) => (
                    <div
                      key={`${cit.file_name}-${idx}`}
                      className="rounded-xl border border-slate-200 border-l-4 border-l-[#6366F1] bg-[#F8FAFC] p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#1E3A8A]">
                        <span className="flex items-center gap-1.5">
                          <FileText className="h-3.5 w-3.5 text-[#6366F1]" />
                          {cit.file_name}
                          {cit.page ? ` — Trang ${cit.page}` : ""}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {cit.retrieval_method && (
                            <Badge
                              variant="outline"
                              className="border-blue-200 bg-white font-mono text-[10px] uppercase text-[#1E40AF]"
                            >
                              {cit.retrieval_method === "hybrid"
                                ? "HYBRID (Vector+BM25)"
                                : cit.retrieval_method.toUpperCase()}
                            </Badge>
                          )}
                          {cit.similarity !== undefined && (
                            <Badge className="bg-[#EEF2FF] text-[#4338CA] hover:bg-[#EEF2FF] font-mono text-[10px]">
                              score: {cit.similarity.toFixed(2)}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap leading-relaxed text-slate-700">
                        {cit.snippet}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
