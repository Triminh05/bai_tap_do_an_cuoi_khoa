"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Building2,
  Calendar,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Filter,
  Loader2,
  Lock,
  PieChart as PieChartIcon,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";

import { apiDownload, apiFetch } from "@/lib/api";
import { createClient } from "@/lib/supabase/client";
import { AppShell, type ShellUser } from "@/components/layout/AppShell";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DynamicChart } from "@/components/chat/DynamicChart";
import { PinnedQueriesSection } from "@/components/dashboard/PinnedQueriesSection";
import type {
  DashboardKpisResponse,
  SavedQueryItem,
} from "@/components/dashboard/types";

interface TenantMember {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
}

const PERIOD_OPTIONS = [
  { value: 3, label: "3 tháng" },
  { value: 6, label: "6 tháng" },
  { value: 12, label: "12 tháng" },
];

const CHANNEL_OPTIONS = [
  { value: "all", label: "Tất cả kênh" },
  { value: "Online", label: "Online" },
  { value: "Store", label: "Store" },
  { value: "B2B", label: "B2B" },
];

const QUICK_PROMPTS = [
  {
    title: "Xu hướng doanh thu ròng",
    desc: "Phân tích doanh thu ròng theo tháng và nhóm sản phẩm năm 2026",
    prompt: "Doanh thu ròng theo tháng và nhóm sản phẩm trong năm 2026?",
    badge: "Line Chart",
  },
  {
    title: "Cảnh báo tồn kho thấp",
    desc: "Top 10 sản phẩm dưới ngưỡng đặt hàng tại các kho vận hành",
    prompt: "Top 10 sản phẩm có tồn kho dưới ngưỡng đặt hàng theo từng kho?",
    badge: "Operations",
  },
  {
    title: "Tỷ lệ huỷ & hoàn trả",
    desc: "So sánh tỷ lệ huỷ đơn và hoàn trả theo từng kênh bán hàng",
    prompt:
      "Thống kê tỷ lệ huỷ đơn và tỷ lệ hoàn trả sản phẩm theo từng kênh bán trong 12 tháng?",
    badge: "Comparison",
  },
];

function formatVndCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toLocaleString("vi-VN", {
      maximumFractionDigits: 2,
    })} tỷ đ`;
  }
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString("vi-VN", {
      maximumFractionDigits: 1,
    })} tr đ`;
  }
  return `${value.toLocaleString("vi-VN", { maximumFractionDigits: 0 })} đ`;
}

function formatVndFull(value: number): string {
  return `${Math.round(value).toLocaleString("vi-VN")} đ`;
}

function MomBadge({ value, label }: { value: number | null; label?: string }) {
  if (value === null || value === undefined) return null;
  const positive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
        positive
          ? "bg-emerald-50 text-[#16A34A]"
          : "bg-red-50 text-[#EF4444]"
      }`}
    >
      {positive ? (
        <ArrowUpRight className="h-3 w-3" />
      ) : (
        <ArrowDownRight className="h-3 w-3" />
      )}
      {positive ? "+" : ""}
      {value.toFixed(1)}% {label || "MoM"}
    </span>
  );
}

export default function HomePage() {
  const router = useRouter();
  const supabase = createClient();

  const [user, setUser] = useState<ShellUser | null>(null);
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [kpis, setKpis] = useState<DashboardKpisResponse | null>(null);
  const [savedQueries, setSavedQueries] = useState<SavedQueryItem[]>([]);

  const [months, setMonths] = useState<number>(12);
  const [channel, setChannel] = useState<string>("all");

  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingKpis, setLoadingKpis] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<"xlsx" | "csv" | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  const fetchKpis = useCallback(
    async (targetMonths: number, targetChannel: string) => {
      setLoadingKpis(true);
      try {
        const res = await apiFetch<DashboardKpisResponse>(
          `/api/dashboard/kpis?months=${targetMonths}&channel=${encodeURIComponent(
            targetChannel
          )}`
        );
        setKpis(res);
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : "Không tải được dữ liệu KPI Dashboard."
        );
      } finally {
        setLoadingKpis(false);
      }
    },
    []
  );

  const fetchSaved = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const res = await apiFetch<{ items: SavedQueryItem[] }>(
        "/api/saved-queries"
      );
      setSavedQueries(res.items || []);
    } catch {
      // Không chặn Dashboard nếu danh sách truy vấn lưu gặp lỗi tạm thời
    } finally {
      setLoadingSaved(false);
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      try {
        const meRes = await apiFetch<{
          user: ShellUser;
          tenant_members: TenantMember[];
        }>("/api/me");
        setUser(meRes.user);
        setMembers(meRes.tenant_members || []);

        await Promise.allSettled([
          fetchKpis(12, "all"),
          fetchSaved(),
        ]);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Lỗi xác thực từ Backend.";
        if (msg.includes("đăng nhập")) {
          router.push("/login");
          return;
        }
        setError(msg);
      } finally {
        setLoadingInit(false);
      }
    };

    void init();
  }, [router, fetchKpis, fetchSaved]);

  const handleFilterChange = (nextMonths: number, nextChannel: string) => {
    setMonths(nextMonths);
    setChannel(nextChannel);
    void fetchKpis(nextMonths, nextChannel);
  };

  const handleExportDashboard = async (fmt: "xlsx" | "csv") => {
    setExportingFormat(fmt);
    try {
      const filename = await apiDownload(
        `/api/reports/dashboard/export?format=${fmt}&months=${months}&channel=${encodeURIComponent(
          channel
        )}`,
        { method: "GET" },
        `blitz_ai_kpi_${months}m.${fmt}`
      );
      toast.success(`Đã xuất báo cáo KPI (${fmt.toUpperCase()}): ${filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Xuất báo cáo thất bại.");
    } finally {
      setExportingFormat(null);
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push("/login");
  };

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#F8FAFC] p-6 text-center">
        <div className="max-w-md space-y-4 rounded-xl border border-red-200 bg-white p-6 shadow-xs">
          <p className="text-sm font-medium text-[#EF4444]">{error}</p>
          <Button onClick={handleLogout}>Quay lại trang đăng nhập</Button>
        </div>
      </div>
    );
  }

  if (loadingInit || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2.5 bg-[#F8FAFC] text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-[#1E40AF]" />
        Đang tải Dashboard KPI doanh nghiệp...
      </div>
    );
  }

  const isManager = user.role === "manager";
  const summary = kpis?.summary;
  const totalOrders = summary?.total_orders ?? 0;
  const pct = (part: number) =>
    totalOrders > 0 ? Math.round((part / totalOrders) * 1000) / 10 : 0;

  return (
    <AppShell
      user={user}
      title={`Dashboard KPI · ${user.tenant_name}`}
      subtitle={
        kpis?.filters?.start_date && kpis?.filters?.end_date
          ? `Dữ liệu thực PostgreSQL (bi_readonly + RLS): ${kpis.filters.start_date} → ${kpis.filters.end_date}`
          : "Tổng quan chỉ tiêu kinh doanh & phân tích thời gian thực"
      }
      headerActions={
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={exportingFormat !== null || !kpis?.ready}
            onClick={() => void handleExportDashboard("csv")}
            className="hidden sm:inline-flex"
          >
            {exportingFormat === "csv" ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="mr-1.5 h-3.5 w-3.5 text-slate-600" />
            )}
            CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={exportingFormat !== null || !kpis?.ready}
            onClick={() => void handleExportDashboard("xlsx")}
            className="border-emerald-200 bg-emerald-50/70 text-[#15803D] hover:bg-emerald-100"
          >
            {exportingFormat === "xlsx" ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />
            )}
            Xuất Excel
          </Button>
          <Link
            href="/chat"
            className={buttonVariants({ variant: "amber", size: "sm" })}
          >
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
            Mở Trợ lý AI
          </Link>
        </>
      }
    >
      <main className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
        {/* Interactive Filter & Live Execution Toolbar */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Filter className="h-3.5 w-3.5 text-[#1E40AF]" />
              Bộ lọc trực tiếp:
            </div>

            {/* Period segmented control */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-[#F8FAFC] p-0.5 text-xs">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={loadingKpis}
                  onClick={() => handleFilterChange(opt.value, channel)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    months === opt.value
                      ? "bg-[#1E40AF] text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Channel filter */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-[#F8FAFC] p-0.5 text-xs">
              {CHANNEL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={loadingKpis}
                  onClick={() => handleFilterChange(months, opt.value)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    channel === opt.value
                      ? "bg-[#6366F1] text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {kpis?.queried_at && (
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-600">
                <Calendar className="h-3 w-3 text-[#1E40AF]" />
                Truy vấn lúc:{" "}
                {new Date(kpis.queried_at).toLocaleString("vi-VN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                })}
              </span>
            )}
            {kpis?.ready && kpis.execution_ms !== undefined && (
              <Badge
                variant="outline"
                className="gap-1 border-emerald-200 bg-emerald-50 font-mono text-[10px] text-[#16A34A]"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                DB Live · {kpis.execution_ms}ms
              </Badge>
            )}
            <Button
              size="xs"
              variant="outline"
              disabled={loadingKpis}
              onClick={() => void fetchKpis(months, channel)}
            >
              <RefreshCw
                className={`mr-1 h-3 w-3 ${loadingKpis ? "animate-spin" : ""}`}
              />
              Làm mới
            </Button>
          </div>
        </section>

        {/* Error banner if bi_readonly not configured */}
        {kpis && !kpis.ready && (
          <Card className="border border-amber-300 bg-amber-50/90 ring-0 py-4">
            <CardContent className="flex items-start gap-3 px-4 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#D97706]" />
              <div>
                <p className="font-semibold">
                  Chưa thể truy vấn dữ liệu KPI trực tiếp từ PostgreSQL
                </p>
                <p className="mt-1 text-xs">{kpis.error}</p>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Executive KPI Strip (5 cards) */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {/* 1. Net Revenue */}
          <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-4 transition-colors hover:border-blue-300">
            <CardContent className="space-y-2 px-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Doanh thu ròng
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#1E40AF]">
                  <TrendingUp className="h-4 w-4" />
                </div>
              </div>
              <div
                className="tabular-nums-data text-xl font-bold text-[#1E3A8A]"
                title={summary ? formatVndFull(summary.net_revenue) : undefined}
              >
                {summary ? formatVndCompact(summary.net_revenue) : "—"}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <MomBadge value={summary?.net_revenue_mom_pct ?? null} />
                {summary && (
                  <span>Gộp: {formatVndCompact(summary.gross_revenue)}</span>
                )}
              </div>
            </CardContent>
          </Card>

          {/* 2. Gross Profit & Margin (Manager-only with transparent RBAC indicator for Analyst) */}
          <Card
            className={`border shadow-2xs ring-0 py-4 transition-colors ${
              isManager
                ? "border-slate-200 bg-white hover:border-emerald-300"
                : "border-slate-200 bg-slate-50/70"
            }`}
          >
            <CardContent className="space-y-2 px-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Lợi nhuận gộp
                </span>
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                    isManager
                      ? "bg-emerald-50 text-[#16A34A]"
                      : "bg-slate-200/70 text-slate-500"
                  }`}
                >
                  {isManager ? (
                    <BarChart3 className="h-4 w-4" />
                  ) : (
                    <Lock className="h-4 w-4" />
                  )}
                </div>
              </div>
              {isManager ? (
                <>
                  <div
                    className="tabular-nums-data text-xl font-bold text-[#15803D]"
                    title={
                      summary?.gross_profit != null
                        ? formatVndFull(summary.gross_profit)
                        : undefined
                    }
                  >
                    {summary?.gross_profit != null
                      ? formatVndCompact(summary.gross_profit)
                      : "—"}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <Badge className="bg-emerald-50 text-[#16A34A] hover:bg-emerald-50 font-mono text-[10px]">
                      Biên LN: {summary?.gross_margin?.toFixed(2) ?? "0.00"}%
                    </Badge>
                    <span className="text-slate-400">Manager</span>
                  </div>
                </>
              ) : (
                <div className="pt-1 text-sm font-semibold text-slate-600">
                  Giới hạn quyền Analyst
                </div>
              )}
            </CardContent>
          </Card>

          {/* 3. Order Count & AOV */}
          <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-4 transition-colors hover:border-blue-300">
            <CardContent className="space-y-2 px-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Đơn hợp lệ & AOV
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#3B82F6]">
                  <ShoppingCart className="h-4 w-4" />
                </div>
              </div>
              <div className="tabular-nums-data text-xl font-bold text-[#1E3A8A]">
                {summary ? summary.order_count.toLocaleString("vi-VN") : "—"}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <MomBadge value={summary?.order_count_mom_pct ?? null} />
                {summary && <span>AOV: {formatVndCompact(summary.aov)}</span>}
              </div>
            </CardContent>
          </Card>

          {/* 4. Cancel & Return Rate */}
          <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-4 transition-colors hover:border-amber-300">
            <CardContent className="space-y-2 px-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Tỷ lệ huỷ / hoàn trả
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-[#D97706]">
                  <Activity className="h-4 w-4" />
                </div>
              </div>
              <div className="tabular-nums-data text-xl font-bold text-[#0F172A]">
                {summary ? `${summary.cancel_rate.toFixed(2)}%` : "—"}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono font-semibold text-[#D97706]">
                  Hoàn: {summary ? `${summary.return_rate.toFixed(2)}%` : "—"}
                </span>
                <span>trên đơn hợp lệ</span>
              </div>
            </CardContent>
          </Card>

          {/* 5. Low Stock & Available Stock */}
          <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-4 transition-colors hover:border-red-300">
            <CardContent className="space-y-2 px-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Cảnh báo tồn kho thấp
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-[#EF4444]">
                  <Boxes className="h-4 w-4" />
                </div>
              </div>
              <div className="tabular-nums-data text-xl font-bold text-[#EF4444]">
                {summary ? summary.low_stock_skus.toLocaleString("vi-VN") : "—"}
                <span className="ml-1 font-sans text-xs font-normal text-slate-500">
                  dòng kho
                </span>
              </div>
              <div className="text-[11px] text-slate-500">
                Khả dụng:{" "}
                <span className="font-mono font-semibold text-slate-700">
                  {summary
                    ? summary.available_stock.toLocaleString("vi-VN")
                    : "—"}
                </span>{" "}
                SP
              </div>
            </CardContent>
          </Card>
        </section>

        {/* REAL DB INTERACTIVE CHARTS — ROW 1: Monthly Trend + Channel Split */}
        {kpis?.ready && kpis.charts && (
          <>
            <section className="grid gap-6 lg:grid-cols-12">
              <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5 lg:col-span-7">
                <CardHeader className="px-5 pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                        <TrendingUp className="h-4 w-4 text-[#1E40AF]" />
                        {kpis.charts.monthly_trend.title}
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Tính theo công thức chuẩn Từ điển KPI (đơn completed &
                        returned, trừ hoàn trả & chiết khấu)
                      </CardDescription>
                    </div>
                    <Link
                      href={`/chat?q=${encodeURIComponent(
                        "Phân tích xu hướng doanh thu ròng theo từng tháng và chỉ ra tháng tăng trưởng mạnh nhất?"
                      )}`}
                      className={buttonVariants({ variant: "outline", size: "xs" })}
                    >
                      <Sparkles className="mr-1 h-3 w-3 text-[#6366F1]" />
                      Hỏi AI phân tích
                    </Link>
                  </div>
                </CardHeader>
                <CardContent className="px-5 pt-2">
                  <DynamicChart
                    config={kpis.charts.monthly_trend}
                    height={280}
                    frameless
                  />
                </CardContent>
              </Card>

              <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5 lg:col-span-5">
                <CardHeader className="px-5 pb-2">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                    <PieChartIcon className="h-4 w-4 text-[#6366F1]" />
                    {kpis.charts.by_channel.title}
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Bao gồm nhóm{" "}
                    <code className="font-mono">Chưa xác định</code> khi cột{" "}
                    <code className="font-mono">channel</code> mang giá trị NULL
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 px-5 pt-2">
                  <DynamicChart
                    config={kpis.charts.by_channel}
                    height={230}
                    frameless
                  />
                  <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-xs">
                    {kpis.by_channel.map((ch) => (
                      <div
                        key={ch.channel}
                        className="flex items-center justify-between rounded-lg bg-[#F8FAFC] px-2.5 py-1.5"
                      >
                        <span className="truncate font-medium text-slate-700">
                          {ch.channel}
                        </span>
                        <span className="tabular-nums-data font-semibold text-[#1E3A8A]">
                          {formatVndCompact(ch.net_revenue)}
                        </span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </section>

            {/* REAL DB INTERACTIVE CHARTS — ROW 2: Category + Region */}
            <section className="grid gap-6 lg:grid-cols-12">
              <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5 lg:col-span-7">
                <CardHeader className="px-5 pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                        <BarChart3 className="h-4 w-4 text-[#3B82F6]" />
                        {kpis.charts.by_category.title}
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Xếp hạng nhóm ngành hàng theo doanh thu ròng thực tế
                      </CardDescription>
                    </div>
                    <Link
                      href={`/chat?q=${encodeURIComponent(
                        "So sánh hiệu quả kinh doanh theo từng nhóm sản phẩm (doanh thu ròng, số lượng bán và tỷ lệ hoàn trả)?"
                      )}`}
                      className={buttonVariants({ variant: "outline", size: "xs" })}
                    >
                      <Sparkles className="mr-1 h-3 w-3 text-[#6366F1]" />
                      So sánh bằng AI
                    </Link>
                  </div>
                </CardHeader>
                <CardContent className="px-5 pt-2">
                  <DynamicChart
                    config={kpis.charts.by_category}
                    height={260}
                    frameless
                  />
                </CardContent>
              </Card>

              <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5 lg:col-span-5">
                <CardHeader className="px-5 pb-2">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                    <Building2 className="h-4 w-4 text-[#1E40AF]" />
                    {kpis.charts.by_region.title}
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Tổng hợp theo khu vực địa lý khách hàng (ẩn hoàn toàn PII)
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 px-5 pt-2">
                  <DynamicChart
                    config={kpis.charts.by_region}
                    height={210}
                    frameless
                  />
                  <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-xs">
                    {kpis.by_region.map((reg) => (
                      <div
                        key={reg.region}
                        className="rounded-lg bg-[#F8FAFC] px-2.5 py-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-700">
                            {reg.region}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {reg.active_customers} KH
                          </span>
                        </div>
                        <div className="tabular-nums-data text-xs font-semibold text-[#1E3A8A]">
                          {formatVndCompact(reg.net_revenue)}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </section>

            {/* TOP PRODUCTS & LOW STOCK ALERTS */}
            <section className="grid gap-6 lg:grid-cols-12">
              <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5 lg:col-span-6">
                <CardHeader className="px-5 pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base font-semibold text-[#0F172A]">
                        Top 5 sản phẩm doanh thu cao nhất
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Xếp hạng theo doanh thu ròng trong kỳ đang chọn
                      </CardDescription>
                    </div>
                    <Link
                      href={`/chat?q=${encodeURIComponent(
                        "Top 10 sản phẩm có doanh thu ròng cao nhất trong 12 tháng và xu hướng bán?"
                      )}`}
                      className={buttonVariants({ variant: "outline", size: "xs" })}
                    >
                      Top 10 trên AI
                    </Link>
                  </div>
                </CardHeader>
                <CardContent className="px-5 pt-2">
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <Table>
                      <TableHeader className="bg-[#F8FAFC]">
                        <TableRow>
                          <TableHead className="text-xs">Sản phẩm</TableHead>
                          <TableHead className="text-xs">Nhóm</TableHead>
                          <TableHead className="text-right text-xs">
                            SL bán
                          </TableHead>
                          <TableHead className="text-right text-xs">
                            Doanh thu ròng
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {kpis.top_products.map((p) => (
                          <TableRow key={p.sku}>
                            <TableCell className="py-2 text-xs">
                              <div className="font-medium text-slate-900">
                                {p.product_name}
                              </div>
                              <div className="font-mono text-[10px] text-slate-400">
                                {p.sku}
                              </div>
                            </TableCell>
                            <TableCell className="py-2 text-xs text-slate-600">
                              {p.category}
                            </TableCell>
                            <TableCell className="tabular-nums-data py-2 text-right text-xs text-slate-700">
                              {p.units_sold.toLocaleString("vi-VN")}
                            </TableCell>
                            <TableCell className="tabular-nums-data py-2 text-right text-xs font-semibold text-[#1E3A8A]">
                              {formatVndCompact(p.net_revenue)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>

              <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5 lg:col-span-6">
                <CardHeader className="px-5 pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                        <AlertTriangle className="h-4 w-4 text-[#EF4444]" />
                        Cảnh báo tồn kho dưới ngưỡng đặt hàng
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Ưu tiên nhập bổ sung (stock_on_hand &le; reorder_point)
                      </CardDescription>
                    </div>
                    <Link
                      href={`/chat?q=${encodeURIComponent(
                        "Liệt kê đầy đủ sản phẩm có tồn kho dưới ngưỡng đặt hàng theo từng kho và đề xuất số lượng cần nhập?"
                      )}`}
                      className={buttonVariants({ variant: "outline", size: "xs" })}
                    >
                      Phân tích kho
                    </Link>
                  </div>
                </CardHeader>
                <CardContent className="px-5 pt-2">
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <Table>
                      <TableHeader className="bg-[#F8FAFC]">
                        <TableRow>
                          <TableHead className="text-xs">Sản phẩm</TableHead>
                          <TableHead className="text-xs">Kho</TableHead>
                          <TableHead className="text-right text-xs">
                            Khả dụng
                          </TableHead>
                          <TableHead className="text-right text-xs">
                            Tồn / Ngưỡng
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {kpis.low_stock_items.map((item) => (
                          <TableRow key={`${item.sku}-${item.warehouse}`}>
                            <TableCell className="py-2 text-xs">
                              <div className="font-medium text-slate-900">
                                {item.product_name}
                              </div>
                              <div className="font-mono text-[10px] text-slate-400">
                                {item.sku}
                              </div>
                            </TableCell>
                            <TableCell className="py-2 font-mono text-xs text-slate-600">
                              {item.warehouse}
                            </TableCell>
                            <TableCell className="tabular-nums-data py-2 text-right text-xs text-slate-700">
                              {item.available_stock.toLocaleString("vi-VN")}
                            </TableCell>
                            <TableCell className="tabular-nums-data py-2 text-right text-xs">
                              <span className="font-semibold text-[#EF4444]">
                                {item.stock_on_hand}
                              </span>
                              <span className="text-slate-400">
                                {" "}
                                / {item.reorder_point}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </section>
          </>
        )}

        {/* PINNED & SAVED QUERIES SECTION */}
        <PinnedQueriesSection
          items={savedQueries}
          loading={loadingSaved}
          onItemsChange={setSavedQueries}
        />

        {/* BOTTOM SECTION: Order Status Health + Quick AI Prompts + Workspace RBAC */}
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            {/* Order Health Visualization */}
            <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="px-5 pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                      <Activity className="h-4 w-4 text-[#1E40AF]" />
                      Tình trạng vận hành đơn hàng
                    </CardTitle>
                    <CardDescription className="text-xs text-slate-500">
                      Phân bổ trạng thái thực tế trong kỳ lọc ({months} tháng)
                    </CardDescription>
                  </div>
                  {kpis?.filters?.start_date && kpis?.filters?.end_date && (
                    <Badge
                      variant="outline"
                      className="gap-1.5 border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-600"
                    >
                      <Calendar className="h-3 w-3 text-[#3B82F6]" />
                      {kpis.filters.start_date} → {kpis.filters.end_date}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4 px-5 pt-2">
                {summary ? (
                  <>
                    <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        style={{ width: `${pct(summary.completed_orders)}%` }}
                        className="bg-[#22C55E]"
                        title={`Hoàn tất: ${pct(summary.completed_orders)}%`}
                      />
                      <div
                        style={{ width: `${pct(summary.processing_orders)}%` }}
                        className="bg-[#3B82F6]"
                        title={`Đang xử lý: ${pct(summary.processing_orders)}%`}
                      />
                      <div
                        style={{ width: `${pct(summary.returned_orders)}%` }}
                        className="bg-[#F59E0B]"
                        title={`Hoàn trả: ${pct(summary.returned_orders)}%`}
                      />
                      <div
                        style={{ width: `${pct(summary.cancelled_orders)}%` }}
                        className="bg-[#EF4444]"
                        title={`Đã huỷ: ${pct(summary.cancelled_orders)}%`}
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-lg border border-slate-200/80 bg-[#F8FAFC] p-3">
                        <div className="flex items-center gap-1.5 text-xs text-slate-500">
                          <span className="h-2 w-2 rounded-full bg-[#22C55E]" />
                          Hoàn tất
                        </div>
                        <div className="mt-1 tabular-nums-data text-lg font-semibold text-slate-900">
                          {summary.completed_orders.toLocaleString("vi-VN")}
                        </div>
                        <div className="font-mono text-[11px] text-[#16A34A]">
                          {pct(summary.completed_orders)}%
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200/80 bg-[#F8FAFC] p-3">
                        <div className="flex items-center gap-1.5 text-xs text-slate-500">
                          <span className="h-2 w-2 rounded-full bg-[#3B82F6]" />
                          Đang xử lý
                        </div>
                        <div className="mt-1 tabular-nums-data text-lg font-semibold text-slate-900">
                          {summary.processing_orders.toLocaleString("vi-VN")}
                        </div>
                        <div className="font-mono text-[11px] text-[#1E40AF]">
                          {pct(summary.processing_orders)}%
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200/80 bg-[#F8FAFC] p-3">
                        <div className="flex items-center gap-1.5 text-xs text-slate-500">
                          <span className="h-2 w-2 rounded-full bg-[#F59E0B]" />
                          Hoàn trả
                        </div>
                        <div className="mt-1 tabular-nums-data text-lg font-semibold text-slate-900">
                          {summary.returned_orders.toLocaleString("vi-VN")}
                        </div>
                        <div className="font-mono text-[11px] text-[#D97706]">
                          {pct(summary.returned_orders)}%
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200/80 bg-[#F8FAFC] p-3">
                        <div className="flex items-center gap-1.5 text-xs text-slate-500">
                          <span className="h-2 w-2 rounded-full bg-[#EF4444]" />
                          Đã huỷ
                        </div>
                        <div className="mt-1 tabular-nums-data text-lg font-semibold text-slate-900">
                          {summary.cancelled_orders.toLocaleString("vi-VN")}
                        </div>
                        <div className="font-mono text-[11px] text-[#EF4444]">
                          {pct(summary.cancelled_orders)}%
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="py-4 text-xs text-slate-500">
                    Đang tải thống kê trạng thái đơn hàng...
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Quick AI Launchpad */}
            <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="px-5 pb-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                      <Sparkles className="h-4 w-4 text-[#6366F1]" />
                      Khởi chạy nhanh Trợ lý Phân tích AI
                    </CardTitle>
                    <CardDescription className="text-xs text-slate-500">
                      Bấm vào gợi ý để mở thẳng Split-Workspace và chạy truy vấn
                    </CardDescription>
                  </div>
                  <Link
                    href="/documents"
                    className={buttonVariants({ variant: "outline", size: "xs" })}
                  >
                    <Database className="mr-1 h-3 w-3 text-[#1E40AF]" />
                    Nguồn dữ liệu
                  </Link>
                </div>
              </CardHeader>
              <CardContent className="grid gap-3 px-5 pt-2 sm:grid-cols-3">
                {QUICK_PROMPTS.map((item) => (
                  <Link
                    key={item.title}
                    href={`/chat?q=${encodeURIComponent(item.prompt)}`}
                    className="group rounded-xl border border-slate-200 bg-[#F8FAFC] p-3.5 transition-colors duration-200 hover:border-[#6366F1] hover:bg-[#EEF2FF]/40"
                  >
                    <Badge
                      variant="outline"
                      className="mb-2 border-indigo-200 bg-white font-mono text-[10px] text-[#4338CA]"
                    >
                      {item.badge}
                    </Badge>
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-900 group-hover:text-[#1E40AF]">
                      <span>{item.title}</span>
                      <ArrowRight className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                      {item.desc}
                    </p>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Right 5 cols: Tenant Account, RBAC Check & Team Isolation */}
          <div className="space-y-6 lg:col-span-5">
            <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="px-5 pb-2">
                <CardTitle className="flex items-center justify-between text-base font-semibold text-[#0F172A]">
                  <span className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-[#22C55E]" />
                    Phiên làm việc & Phân quyền
                  </span>
                  <Badge
                    className={
                      isManager
                        ? "bg-[#1E40AF] text-white hover:bg-[#1E40AF]"
                        : "bg-[#EEF2FF] text-[#4338CA] hover:bg-[#EEF2FF]"
                    }
                  >
                    {user.role.toUpperCase()}
                  </Badge>
                </CardTitle>
                <CardDescription className="font-mono text-[11px] text-slate-500">
                  Tenant ID: {user.tenant_id}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 px-5 pt-2 text-xs">
                <div className="space-y-1.5 rounded-lg border border-slate-200/80 bg-[#F8FAFC] p-3">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Họ và tên</span>
                    <span className="font-medium text-slate-900">
                      {user.full_name || "Chưa cập nhật"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Email</span>
                    <span className="font-mono text-slate-800">{user.email}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Đơn vị</span>
                    <span className="font-semibold text-[#1E3A8A]">
                      {user.tenant_name}
                    </span>
                  </div>
                </div>

                {user.role === "manager" && (
                  <div className="border-t border-slate-100 pt-2.5">
                    <Link
                      href="/audit-logs"
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                        className: "w-full justify-between text-xs",
                      })}
                    >
                      <span className="flex items-center gap-1.5 text-[#1E40AF]">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Mở Nhật ký kiểm toán AI (Manager)
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                    </Link>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* KPI Definitions & Data Lineage Reference Card */}
            <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="px-5 pb-2">
                <CardTitle className="flex items-center justify-between text-base font-semibold text-[#0F172A]">
                  <span className="flex items-center gap-2">
                    <Database className="h-4 w-4 text-[#1E40AF]" />
                    Định nghĩa Chỉ tiêu & Nguồn bảng
                  </span>
                  <Badge
                    variant="outline"
                    className="border-blue-200 bg-[#EFF6FF] font-mono text-[10px] text-[#1E40AF]"
                  >
                    {(kpis?.kpi_definitions || []).length} KPI
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Bảng nguồn CSDL:{" "}
                  <span className="font-mono text-[11px] text-slate-700">
                    {(
                      kpis?.source_tables || [
                        "customers",
                        "products",
                        "orders",
                        "order_items",
                        "inventory",
                      ]
                    ).join(", ")}
                  </span>
                </CardDescription>
              </CardHeader>
              <CardContent className="max-h-72 space-y-2 overflow-y-auto px-5 pt-2 text-xs">
                {(kpis?.kpi_definitions || []).map((item) => (
                  <div
                    key={item.code}
                    className="space-y-1 rounded-lg border border-slate-200/80 bg-[#F8FAFC] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {item.name}{" "}
                        <span className="font-mono text-[10px] font-normal text-slate-500">
                          ({item.unit})
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-[#1E40AF]">
                        {item.source_tables.join(" + ")}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-600">
                      {item.business_rule}
                    </p>
                    <div className="truncate rounded bg-slate-900/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-700">
                      {item.sql_formula}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="px-5 pb-2">
                <CardTitle className="flex items-center justify-between text-base font-semibold text-[#0F172A]">
                  <span className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#3B82F6]" />
                    Thành viên cùng Tenant
                  </span>
                  <span className="tabular-nums-data rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    {members.length}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="px-5 pt-2">
                <ul className="space-y-2">
                  {members.map((m) => {
                    const isMe = m.id === user.id;
                    return (
                      <li
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-[#F8FAFC] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium text-slate-900">
                            <span className="truncate">
                              {m.full_name || m.email.split("@")[0]}
                            </span>
                            {isMe && (
                              <CheckCircle2
                                className="h-3.5 w-3.5 shrink-0 text-[#22C55E]"
                                aria-label="Tài khoản hiện tại"
                              />
                            )}
                          </div>
                          <div className="truncate font-mono text-[11px] text-slate-500">
                            {m.email}
                          </div>
                        </div>
                        <Badge
                          variant="outline"
                          className={`shrink-0 text-[10px] uppercase ${
                            m.role === "manager"
                              ? "border-blue-200 bg-[#EFF6FF] text-[#1E40AF]"
                              : "border-indigo-200 bg-[#EEF2FF] text-[#4338CA]"
                          }`}
                        >
                          {m.role}
                        </Badge>
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          </div>
        </section>
      </main>
    </AppShell>
  );
}
