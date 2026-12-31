"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Bookmark,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Pin,
  PinOff,
  Play,
  Sparkles,
  Trash2,
} from "lucide-react";

import { apiDownload, apiFetch } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DynamicChart } from "@/components/chat/DynamicChart";
import type { SavedQueryItem } from "./types";

interface PinnedQueriesSectionProps {
  items: SavedQueryItem[];
  loading: boolean;
  onItemsChange: (updater: (prev: SavedQueryItem[]) => SavedQueryItem[]) => void;
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "number") {
    return val.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
  }
  return String(val);
}

export function PinnedQueriesSection({
  items,
  loading,
  onItemsChange,
}: PinnedQueriesSectionProps) {
  const [filterMode, setFilterMode] = useState<"pinned" | "all">("pinned");
  const [runningId, setRunningId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);

  const pinnedCount = items.filter((i) => i.is_pinned).length;
  const visibleItems =
    filterMode === "pinned" ? items.filter((i) => i.is_pinned) : items;

  const handleTogglePin = async (item: SavedQueryItem) => {
    try {
      const res = await apiFetch<{ item: SavedQueryItem }>(
        `/api/saved-queries/${item.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ is_pinned: !item.is_pinned }),
        }
      );
      onItemsChange((prev) =>
        prev.map((q) => (q.id === item.id ? res.item : q))
      );
      toast.success(
        res.item.is_pinned
          ? `Đã ghim "${res.item.title}" lên Dashboard.`
          : `Đã bỏ ghim "${res.item.title}".`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Không cập nhật được trạng thái ghim.");
    }
  };

  const handleRerun = async (item: SavedQueryItem) => {
    if (!item.sql_query) {
      toast.info("Truy vấn này không có SQL để chạy trực tiếp — hãy mở trong Trợ lý AI.");
      return;
    }
    setRunningId(item.id);
    try {
      const res = await apiFetch<{ item: SavedQueryItem; execution_ms: number }>(
        `/api/saved-queries/${item.id}/run`,
        { method: "POST" }
      );
      onItemsChange((prev) =>
        prev.map((q) => (q.id === item.id ? res.item : q))
      );
      toast.success(
        `Đã làm mới dữ liệu thật (${res.item.row_count ?? 0} dòng · ${res.execution_ms}ms).`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Chạy lại truy vấn thất bại.");
    } finally {
      setRunningId(null);
    }
  };

  const handleExportExcel = async (item: SavedQueryItem) => {
    const cols =
      item.columns && item.columns.length > 0
        ? item.columns
        : item.rows_preview?.[0]
          ? Object.keys(item.rows_preview[0])
          : [];
    if (cols.length === 0 || !item.rows_preview || item.rows_preview.length === 0) {
      toast.info("Chưa có dữ liệu dòng để xuất Excel — hãy bấm Chạy lại trước.");
      return;
    }
    setExportingId(item.id);
    try {
      const filename = await apiDownload(
        "/api/reports/query/export",
        {
          method: "POST",
          body: JSON.stringify({
            title: item.title,
            question: item.question,
            columns: cols,
            rows: item.rows_preview,
            sql: item.sql_query,
            filters_applied: item.filters_applied,
            format: "xlsx",
          }),
        },
        `${item.title.slice(0, 32)}.xlsx`
      );
      toast.success(`Đã xuất báo cáo Excel: ${filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Xuất Excel thất bại.");
    } finally {
      setExportingId(null);
    }
  };

  const handleDelete = async (item: SavedQueryItem) => {
    if (!window.confirm(`Xóa truy vấn đã lưu "${item.title}"?`)) return;
    try {
      await apiFetch(`/api/saved-queries/${item.id}`, { method: "DELETE" });
      onItemsChange((prev) => prev.filter((q) => q.id !== item.id));
      toast.success("Đã xóa truy vấn đã lưu.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Xóa thất bại.");
    }
  };

  return (
    <Card className="border border-slate-200 border-l-4 border-l-[#6366F1] bg-white shadow-2xs ring-0 py-5">
      <CardHeader className="px-5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
              <Bookmark className="h-4 w-4 text-[#6366F1]" />
              Truy vấn & Biểu đồ yêu thích đã ghim
              <Badge className="bg-[#EEF2FF] text-[#4338CA] hover:bg-[#EEF2FF] font-mono text-[11px]">
                {pinnedCount} ghim / {items.length} lưu
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs text-slate-500">
              Lưu & ghim trực tiếp từ Trợ lý AI — hỗ trợ chạy lại live trên PostgreSQL (`bi_readonly` + RLS) và xuất Excel (.xlsx)
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-[#F8FAFC] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setFilterMode("pinned")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  filterMode === "pinned"
                    ? "bg-[#1E40AF] text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Đã ghim ({pinnedCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("all")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  filterMode === "all"
                    ? "bg-[#1E40AF] text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Tất cả ({items.length})
              </button>
            </div>
            <Link
              href="/chat"
              className={buttonVariants({ variant: "ai", size: "sm" })}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              Tạo từ Trợ lý AI
            </Link>
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-5 pt-1">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#6366F1]" />
            Đang tải danh sách truy vấn đã lưu...
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-[#F8FAFC] px-6 py-8 text-center">
            <Pin className="mx-auto h-7 w-7 text-slate-400" />
            <p className="mt-2 text-sm font-semibold text-slate-700">
              {items.length === 0
                ? "Chưa có truy vấn yêu thích nào được lưu"
                : "Chưa có truy vấn nào được ghim lên Dashboard"}
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
              Hãy đặt câu hỏi tại <strong>Trợ lý AI</strong>, sau đó bấm nút{" "}
              <strong>Lưu & Ghim</strong> trên Canvas dữ liệu để theo dõi định kỳ ngay tại đây.
            </p>
            {items.length > 0 && filterMode === "pinned" ? (
              <Button
                size="sm"
                variant="outline"
                className="mt-3"
                onClick={() => setFilterMode("all")}
              >
                Xem tất cả {items.length} truy vấn đã lưu
              </Button>
            ) : (
              <Link
                href="/chat"
                className={`${buttonVariants({ variant: "ai", size: "sm" })} mt-3`}
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                Mở Trợ lý AI ngay
              </Link>
            )}
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {visibleItems.map((item) => {
              const isRunning = runningId === item.id;
              const isExporting = exportingId === item.id;
              const previewCols =
                item.columns && item.columns.length > 0
                  ? item.columns.slice(0, 4)
                  : item.rows_preview?.[0]
                    ? Object.keys(item.rows_preview[0]).slice(0, 4)
                    : [];

              return (
                <div
                  key={item.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-[#F8FAFC] p-4 transition-colors hover:border-indigo-300"
                >
                  <div className="space-y-3">
                    {/* Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.is_pinned && (
                            <Badge className="bg-[#EEF2FF] text-[#4338CA] hover:bg-[#EEF2FF] px-1.5 py-0 text-[10px]">
                              <Pin className="mr-0.5 h-2.5 w-2.5" /> Ghim
                            </Badge>
                          )}
                          {item.tags.slice(0, 3).map((tag) => (
                            <Badge
                              key={tag}
                              variant="outline"
                              className="bg-white font-mono text-[10px] text-slate-600"
                            >
                              {tag}
                            </Badge>
                          ))}
                        </div>
                        <h4 className="mt-1 truncate text-sm font-semibold text-[#0F172A]">
                          {item.title}
                        </h4>
                        <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                          {item.question}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          title={item.is_pinned ? "Bỏ ghim khỏi Dashboard" : "Ghim lên Dashboard"}
                          onClick={() => void handleTogglePin(item)}
                          className="h-7 w-7 text-slate-500 hover:bg-indigo-50 hover:text-[#4338CA]"
                        >
                          {item.is_pinned ? (
                            <PinOff className="h-3.5 w-3.5" />
                          ) : (
                            <Pin className="h-3.5 w-3.5" />
                          )}
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          title="Xóa truy vấn đã lưu"
                          onClick={() => void handleDelete(item)}
                          className="h-7 w-7 text-slate-400 hover:bg-red-50 hover:text-[#EF4444]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    {/* Visual Preview: Chart or Compact Table */}
                    {item.chart_config && item.chart_config.data?.length > 0 ? (
                      <div className="rounded-lg border border-slate-200 bg-white p-3">
                        <DynamicChart
                          config={item.chart_config}
                          height={200}
                          frameless
                        />
                      </div>
                    ) : previewCols.length > 0 && item.rows_preview?.length > 0 ? (
                      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left text-[11px]">
                          <thead className="border-b border-slate-200 bg-slate-50 font-mono text-slate-500">
                            <tr>
                              {previewCols.map((c) => (
                                <th key={c} className="px-2.5 py-1.5 font-semibold">
                                  {c}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {item.rows_preview.slice(0, 4).map((row, idx) => (
                              <tr key={idx}>
                                {previewCols.map((c) => (
                                  <td
                                    key={c}
                                    className={`px-2.5 py-1.5 ${
                                      typeof row[c] === "number"
                                        ? "tabular-nums-data text-slate-900 font-medium"
                                        : "text-slate-700"
                                    }`}
                                  >
                                    {formatCell(row[c])}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>

                  {/* Footer Actions */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-3">
                    <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500">
                      {item.row_count !== null && item.row_count !== undefined && (
                        <span>{item.row_count} dòng</span>
                      )}
                      {item.last_run_at && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {new Date(item.last_run_at).toLocaleString("vi-VN")}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.sql_query && (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={isRunning}
                          onClick={() => void handleRerun(item)}
                          className="bg-white"
                        >
                          {isRunning ? (
                            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="mr-1 h-3 w-3 text-[#1E40AF]" />
                          )}
                          Chạy lại
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={isExporting}
                        onClick={() => void handleExportExcel(item)}
                        className="bg-white"
                      >
                        {isExporting ? (
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                        ) : (
                          <FileSpreadsheet className="mr-1 h-3 w-3 text-[#16A34A]" />
                        )}
                        Excel
                      </Button>
                      <Link
                        href={`/chat?q=${encodeURIComponent(item.question)}`}
                        className={buttonVariants({ variant: "outline", size: "xs" })}
                      >
                        <ExternalLink className="mr-1 h-3 w-3 text-[#6366F1]" />
                        Hỏi AI
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
