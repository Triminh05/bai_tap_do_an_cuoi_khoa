"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  FileSearch,
  HelpCircle,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";

import { apiDownload, apiFetch } from "@/lib/api";
import { AppShell, type ShellUser } from "@/components/layout/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type AuditStatus = "success" | "clarify" | "rejected" | "error";

interface SqlRepairAttempt {
  attempt: number;
  stage: string;
  error_code: string;
  error: string;
  failed_sql: string;
}

interface AuditPlanJson {
  intent?: string;
  metrics?: string[];
  dimensions?: string[];
  date_range?: string | null;
  filters?: string[];
  reasoning?: string;
  sql_attempts?: number;
  self_corrected?: boolean;
  sql_repair_history?: SqlRepairAttempt[];
  rag_warning?: string;
}

interface AuditLogRecord {
  id: string;
  tenant_id: string;
  user_id: string;
  user_email?: string | null;
  user_full_name?: string | null;
  user_role: "manager" | "analyst";
  question: string;
  plan_json?: AuditPlanJson | null;
  generated_sql?: string | null;
  validation_passed: boolean;
  rejection_reason?: string | null;
  row_count?: number | null;
  latency_ms?: number | null;
  tokens_used?: number | null;
  status: AuditStatus;
  created_at: string;
}

interface AuditSummary {
  total_queries: number;
  success_count: number;
  rejected_count: number;
  clarify_count: number;
  error_count: number;
  self_corrected_count: number;
  block_rate_pct: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
  total_tokens: number;
}

interface AuditLogsResponse {
  items: AuditLogRecord[];
  total: number;
  summary: AuditSummary;
}

const STATUS_TABS: Array<{ value: "all" | AuditStatus; label: string }> = [
  { value: "all", label: "Tất cả" },
  { value: "success", label: "Thành công" },
  { value: "rejected", label: "Bị chặn (Policy/SQL)" },
  { value: "clarify", label: "Hỏi lại làm rõ" },
  { value: "error", label: "Lỗi thực thi" },
];

const ROLE_OPTIONS: Array<{ value: "all" | "manager" | "analyst"; label: string }> = [
  { value: "all", label: "Mọi vai trò" },
  { value: "manager", label: "Manager" },
  { value: "analyst", label: "Analyst" },
];

function StatusBadge({ status }: { status: AuditStatus }) {
  switch (status) {
    case "success":
      return (
        <Badge className="gap-1 border border-emerald-200 bg-emerald-50 text-[#16A34A] hover:bg-emerald-50 text-[11px]">
          <CheckCircle2 className="h-3 w-3" /> Thành công
        </Badge>
      );
    case "rejected":
      return (
        <Badge className="gap-1 border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-50 text-[11px]">
          <ShieldAlert className="h-3 w-3" /> Bị chặn
        </Badge>
      );
    case "clarify":
      return (
        <Badge className="gap-1 border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-50 text-[11px]">
          <HelpCircle className="h-3 w-3" /> Làm rõ
        </Badge>
      );
    default:
      return (
        <Badge className="gap-1 border border-red-200 bg-red-50 text-red-700 hover:bg-red-50 text-[11px]">
          <AlertTriangle className="h-3 w-3" /> Lỗi
        </Badge>
      );
  }
}

export default function AuditLogsPage() {
  const router = useRouter();
  const [user, setUser] = useState<ShellUser | null>(null);
  const [items, setItems] = useState<AuditLogRecord[]>([]);
  const [summary, setSummary] = useState<AuditSummary | null>(null);

  const [statusFilter, setStatusFilter] = useState<"all" | AuditStatus>("all");
  const [roleFilter, setRoleFilter] = useState<"all" | "manager" | "analyst">("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [selectedLog, setSelectedLog] = useState<AuditLogRecord | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  const buildQueryString = useCallback(
    (
      targetStatus: "all" | AuditStatus,
      targetRole: "all" | "manager" | "analyst",
      targetSearch: string,
      limit = 100
    ) => {
      const params = new URLSearchParams();
      params.set("limit", String(limit));
      if (targetStatus !== "all") params.set("status", targetStatus);
      if (targetRole !== "all") params.set("role", targetRole);
      if (targetSearch.trim()) params.set("search", targetSearch.trim());
      return params.toString();
    },
    []
  );

  const fetchAuditLogs = useCallback(
    async (
      targetStatus: "all" | AuditStatus,
      targetRole: "all" | "manager" | "analyst",
      targetSearch: string
    ) => {
      setLoadingLogs(true);
      try {
        const qs = buildQueryString(targetStatus, targetRole, targetSearch, 100);
        const res = await apiFetch<AuditLogsResponse>(`/api/audit-logs?${qs}`);
        setItems(res.items || []);
        setSummary(res.summary || null);
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : "Không thể tải nhật ký kiểm toán."
        );
      } finally {
        setLoadingLogs(false);
      }
    },
    [buildQueryString]
  );

  useEffect(() => {
    const init = async () => {
      try {
        const meRes = await apiFetch<{ user: ShellUser }>("/api/me");
        setUser(meRes.user);
        if (meRes.user.role === "manager") {
          await fetchAuditLogs("all", "all", "");
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Lỗi xác thực.";
        if (msg.includes("đăng nhập")) {
          router.push("/login");
          return;
        }
        toast.error(msg);
      } finally {
        setLoadingInit(false);
      }
    };
    void init();
  }, [router, fetchAuditLogs]);

  const handleFilterChange = (
    nextStatus: "all" | AuditStatus,
    nextRole: "all" | "manager" | "analyst",
    nextSearch: string
  ) => {
    setStatusFilter(nextStatus);
    setRoleFilter(nextRole);
    setAppliedSearch(nextSearch);
    if (user?.role === "manager") {
      void fetchAuditLogs(nextStatus, nextRole, nextSearch);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleFilterChange(statusFilter, roleFilter, searchInput);
  };

  const handleExportCsv = async () => {
    if (user?.role !== "manager") return;
    setExportingCsv(true);
    try {
      const qs = buildQueryString(statusFilter, roleFilter, appliedSearch, 200);
      const filename = await apiDownload(
        `/api/audit-logs/export?${qs}`,
        { method: "GET" },
        "blitz_ai_audit_logs.csv"
      );
      toast.success(`Đã xuất nhật ký kiểm toán ra CSV: ${filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Xuất CSV thất bại.");
    } finally {
      setExportingCsv(false);
    }
  };

  const handleCopySql = async (sql: string) => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopiedSql(true);
      toast.success("Đã sao chép câu lệnh SQL.");
      window.setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      toast.error("Không thể sao chép SQL.");
    }
  };

  if (loadingInit) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]">
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-[#1E40AF]" />
          Đang xác thực quyền truy cập Nhật ký kiểm toán...
        </div>
      </div>
    );
  }

  if (!user) return null;

  if (user.role !== "manager") {
    return (
      <AppShell
        user={user}
        title="Nhật ký kiểm toán AI"
        subtitle="Giám sát truy vấn, phân quyền RBAC và kiểm duyệt an toàn SQL"
      >
        <div className="mx-auto max-w-xl p-6 lg:p-10">
          <Card className="border border-amber-200 bg-white py-6 shadow-2xs ring-0">
            <CardHeader className="px-6 pb-2">
              <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                <Lock className="h-5 w-5" />
              </div>
              <CardTitle className="text-base font-bold text-[#0F172A]">
                Chức năng giới hạn cho vai trò Manager
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-slate-600">
                Theo chính sách bảo mật RBAC của đơn vị <strong>{user.tenant_name}</strong>,
                chỉ tài khoản <strong>Manager</strong> mới được phép tra cứu nhật ký kiểm toán
                toàn đơn vị (`query_audit_logs`).
              </CardDescription>
            </CardHeader>
            <CardContent className="px-6 pt-3">
              <Link
                href="/"
                className={buttonVariants({ variant: "default", size: "sm" })}
              >
                Quay về Tổng quan Dashboard
              </Link>
            </CardContent>
          </Card>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      user={user}
      title="Nhật ký kiểm toán & Quan sát AI"
      subtitle={`Giám sát an toàn Text-to-SQL, RBAC, Self-Correction & hiệu năng — ${user.tenant_name}`}
      headerActions={
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={exportingCsv || items.length === 0}
            onClick={() => void handleExportCsv()}
            className="bg-white text-xs"
          >
            {exportingCsv ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="mr-1.5 h-3.5 w-3.5 text-[#16A34A]" />
            )}
            Xuất CSV
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={loadingLogs}
            onClick={() =>
              void fetchAuditLogs(statusFilter, roleFilter, appliedSearch)
            }
            className="bg-[#1E40AF] text-xs text-white hover:bg-[#1E3A8A]"
          >
            <RefreshCw
              className={`mr-1.5 h-3.5 w-3.5 ${
                loadingLogs ? "animate-spin" : ""
              }`}
            />
            Làm mới
          </Button>
        </div>
      }
    >
      <div className="mx-auto max-w-7xl space-y-6 p-4 lg:p-6">
        {/* Observability Summary Cards */}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card className="border border-slate-200 bg-white py-4 shadow-2xs ring-0">
            <CardContent className="px-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Tổng lượt truy vấn</span>
                <FileSearch className="h-4 w-4 text-[#1E40AF]" />
              </div>
              <div className="mt-2 tabular-nums-data text-2xl font-bold text-[#0F172A]">
                {(summary?.total_queries ?? items.length).toLocaleString("vi-VN")}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                <span className="font-medium text-[#16A34A]">
                  {summary?.success_count ?? 0} thành công
                </span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 font-medium text-[#4338CA]">
                  <Wrench className="h-3 w-3" />
                  {summary?.self_corrected_count ?? 0} tự sửa SQL
                </span>
              </div>
            </CardContent>
          </Card>

          <Card className="border border-slate-200 bg-white py-4 shadow-2xs ring-0">
            <CardContent className="px-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Chặn vi phạm (RBAC / PII / SQL)</span>
                <ShieldAlert className="h-4 w-4 text-rose-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="tabular-nums-data text-2xl font-bold text-rose-700">
                  {(summary?.rejected_count ?? 0).toLocaleString("vi-VN")}
                </span>
                <Badge className="border border-rose-200 bg-rose-50 font-mono text-[10px] text-rose-700 hover:bg-rose-50">
                  {summary?.block_rate_pct ?? 0}% tỷ lệ chặn
                </Badge>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                Gồm cột PII, vượt quyền Analyst, DML & Rate Limit
              </p>
            </CardContent>
          </Card>

          <Card className="border border-slate-200 bg-white py-4 shadow-2xs ring-0">
            <CardContent className="px-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Hỏi làm rõ & Lỗi thực thi</span>
                <HelpCircle className="h-4 w-4 text-amber-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2 tabular-nums-data text-2xl font-bold text-[#0F172A]">
                <span>{summary?.clarify_count ?? 0}</span>
                <span className="text-sm font-normal text-slate-400">/</span>
                <span className="text-red-600">{summary?.error_count ?? 0}</span>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                Câu hỏi mơ hồ (Clarify) / Lỗi kết nối hoặc Timeout
              </p>
            </CardContent>
          </Card>

          <Card className="border border-slate-200 bg-white py-4 shadow-2xs ring-0">
            <CardContent className="px-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Độ trễ & Tiêu thụ Token</span>
                <Activity className="h-4 w-4 text-[#6366F1]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="tabular-nums-data text-2xl font-bold text-[#1E3A8A]">
                  {summary?.avg_latency_ms
                    ? `${(summary.avg_latency_ms / 1000).toFixed(2)}s`
                    : "0.00s"}
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  P95:{" "}
                  {summary?.p95_latency_ms
                    ? `${(summary.p95_latency_ms / 1000).toFixed(2)}s`
                    : "0.00s"}
                </span>
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                Tổng token:{" "}
                {(summary?.total_tokens ?? 0).toLocaleString("vi-VN")}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Filter & Search Toolbar */}
        <Card className="border border-slate-200 bg-white py-4 shadow-2xs ring-0">
          <CardContent className="space-y-3 px-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Status Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                {STATUS_TABS.map((tab) => {
                  const active = statusFilter === tab.value;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() =>
                        handleFilterChange(tab.value, roleFilter, appliedSearch)
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "bg-[#1E40AF] text-white shadow-2xs"
                          : "bg-[#F8FAFC] text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Role Filter */}
              <div className="inline-flex rounded-lg border border-slate-200 bg-[#F8FAFC] p-0.5 text-xs">
                {ROLE_OPTIONS.map((opt) => {
                  const active = roleFilter === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        handleFilterChange(
                          statusFilter,
                          opt.value,
                          appliedSearch
                        )
                      }
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                        active
                          ? "bg-white text-[#1E40AF] shadow-2xs ring-1 ring-slate-200"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <form onSubmit={handleSearchSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Tìm kiếm theo câu hỏi, lý do chặn, câu lệnh SQL hoặc email người dùng..."
                  className="h-9 bg-[#F8FAFC] pl-9 text-xs"
                />
              </div>
              <Button type="submit" size="sm" variant="outline" className="h-9 px-3 text-xs">
                Lọc kết quả
              </Button>
              {(statusFilter !== "all" ||
                roleFilter !== "all" ||
                appliedSearch) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearchInput("");
                    handleFilterChange("all", "all", "");
                  }}
                  className="h-9 text-xs text-slate-500"
                >
                  Xóa lọc
                </Button>
              )}
            </form>
          </CardContent>
        </Card>

        {/* Audit Logs Table */}
        <Card className="overflow-hidden border border-slate-200 bg-white py-0 shadow-2xs ring-0">
          <CardHeader className="border-b border-slate-200 bg-[#F8FAFC] px-5 py-3.5">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-sm font-semibold text-[#0F172A]">
                  Danh sách bản ghi kiểm toán ({items.length})
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Nhấn vào từng dòng để xem chi tiết Kế hoạch AI, lịch sử SQL Self-Correction và câu lệnh SQL sinh ra
                </CardDescription>
              </div>
              <Badge
                variant="outline"
                className="gap-1 border-emerald-200 bg-emerald-50 text-[11px] text-[#16A34A]"
              >
                <ShieldCheck className="h-3 w-3" /> Cô lập Tenant RLS
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {loadingLogs ? (
              <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-[#1E40AF]" />
                Đang tải dữ liệu kiểm toán...
              </div>
            ) : items.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <FileSearch className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm font-semibold text-slate-700">
                  Chưa có bản ghi kiểm toán nào khớp bộ lọc
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Mọi lượt tương tác tại Trợ lý AI hoặc chạy lại Truy vấn đã lưu đều sẽ tự động ghi nhận tại đây.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-[#F8FAFC]">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-[145px] text-[11px] font-semibold uppercase text-slate-500">
                        Thời gian
                      </TableHead>
                      <TableHead className="w-[180px] text-[11px] font-semibold uppercase text-slate-500">
                        Người hỏi & Vai trò
                      </TableHead>
                      <TableHead className="min-w-[280px] text-[11px] font-semibold uppercase text-slate-500">
                        Câu hỏi & Kết quả kiểm soát
                      </TableHead>
                      <TableHead className="w-[125px] text-[11px] font-semibold uppercase text-slate-500">
                        Trạng thái
                      </TableHead>
                      <TableHead className="w-[100px] text-center text-[11px] font-semibold uppercase text-slate-500">
                        SQL Guard
                      </TableHead>
                      <TableHead className="w-[120px] text-right text-[11px] font-semibold uppercase text-slate-500">
                        Độ trễ / Token
                      </TableHead>
                      <TableHead className="w-[70px] text-right text-[11px] font-semibold uppercase text-slate-500">
                        Chi tiết
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((log) => {
                      const selfCorrected = Boolean(
                        log.plan_json?.self_corrected
                      );
                      return (
                        <TableRow
                          key={log.id}
                          onClick={() => setSelectedLog(log)}
                          className="cursor-pointer hover:bg-blue-50/40"
                        >
                          <TableCell className="align-top font-mono text-[11px] text-slate-600">
                            {new Date(log.created_at).toLocaleString("vi-VN")}
                          </TableCell>

                          <TableCell className="align-top">
                            <div className="max-w-[170px] truncate text-xs font-medium text-[#0F172A]">
                              {log.user_full_name ||
                                log.user_email ||
                                `${log.user_id.slice(0, 8)}…`}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5">
                              <Badge
                                className={`px-1.5 py-0 text-[9px] uppercase ${
                                  log.user_role === "manager"
                                    ? "bg-[#1E40AF] text-white hover:bg-[#1E40AF]"
                                    : "bg-[#EEF2FF] text-[#4338CA] hover:bg-[#EEF2FF]"
                                }`}
                              >
                                {log.user_role}
                              </Badge>
                              {log.user_email && log.user_full_name && (
                                <span className="max-w-[110px] truncate text-[10px] text-slate-400">
                                  {log.user_email}
                                </span>
                              )}
                            </div>
                          </TableCell>

                          <TableCell className="align-top">
                            <p className="line-clamp-2 text-xs font-medium text-[#0F172A]">
                              {log.question}
                            </p>
                            {log.rejection_reason && (
                              <p className="mt-1 line-clamp-1 text-[11px] text-rose-600">
                                Lý do: {log.rejection_reason}
                              </p>
                            )}
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              {log.plan_json?.intent && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                  intent: {log.plan_json.intent}
                                </span>
                              )}
                              {selfCorrected && (
                                <Badge className="border border-emerald-200 bg-emerald-50 px-1.5 py-0 font-mono text-[10px] text-emerald-700 hover:bg-emerald-50">
                                  Self-Corrected ({log.plan_json?.sql_attempts ?? 2}x)
                                </Badge>
                              )}
                              {log.row_count !== null &&
                                log.row_count !== undefined && (
                                  <span className="font-mono text-[10px] text-slate-500">
                                    {log.row_count} dòng
                                  </span>
                                )}
                            </div>
                          </TableCell>

                          <TableCell className="align-top">
                            <StatusBadge status={log.status} />
                          </TableCell>

                          <TableCell className="align-top text-center">
                            {log.validation_passed ? (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#16A34A]">
                                PASS
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-700">
                                BLOCKED
                              </span>
                            )}
                          </TableCell>

                          <TableCell className="align-top text-right font-mono text-[11px] text-slate-600">
                            <div>
                              {log.latency_ms !== null &&
                              log.latency_ms !== undefined
                                ? `${log.latency_ms.toLocaleString("vi-VN")} ms`
                                : "—"}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {log.tokens_used
                                ? `${log.tokens_used.toLocaleString("vi-VN")} tok`
                                : "0 tok"}
                            </div>
                          </TableCell>

                          <TableCell className="align-top text-right">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="Xem chi tiết kiểm toán"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedLog(log);
                              }}
                              className="h-7 w-7 text-slate-500 hover:text-[#1E40AF]"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Audit Detail Modal */}
      <Dialog
        open={Boolean(selectedLog)}
        onOpenChange={(open) => {
          if (!open) setSelectedLog(null);
        }}
      >
        <DialogContent className="max-h-[88vh] overflow-y-auto bg-white sm:max-w-2xl p-6">
          {selectedLog && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={selectedLog.status} />
                  <Badge
                    className={`text-[10px] uppercase ${
                      selectedLog.user_role === "manager"
                        ? "bg-[#1E40AF] text-white"
                        : "bg-[#EEF2FF] text-[#4338CA]"
                    }`}
                  >
                    {selectedLog.user_role}
                  </Badge>
                  <span className="font-mono text-[11px] text-slate-400">
                    #{selectedLog.id.slice(0, 8)}
                  </span>
                </div>
                <DialogTitle className="mt-1 text-base font-bold text-[#0F172A]">
                  Chi tiết bản ghi kiểm toán AI
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  Người thực hiện:{" "}
                  <strong>
                    {selectedLog.user_full_name ||
                      selectedLog.user_email ||
                      selectedLog.user_id}
                  </strong>{" "}
                  · Thời điểm:{" "}
                  {new Date(selectedLog.created_at).toLocaleString("vi-VN")}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 text-xs">
                {/* Question */}
                <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">
                    Câu hỏi người dùng
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm font-medium text-[#0F172A]">
                    {selectedLog.question}
                  </p>
                </div>

                {/* Metrics Row */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-lg border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">Kiểm duyệt AST</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900">
                      {selectedLog.validation_passed ? "PASSED" : "BLOCKED"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">Số dòng trả về</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900">
                      {selectedLog.row_count ?? "—"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">Độ trễ (Latency)</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900">
                      {selectedLog.latency_ms !== null &&
                      selectedLog.latency_ms !== undefined
                        ? `${selectedLog.latency_ms} ms`
                        : "—"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5">
                    <div className="text-[10px] text-slate-500">Token sử dụng</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900">
                      {(selectedLog.tokens_used ?? 0).toLocaleString("vi-VN")}
                    </div>
                  </div>
                </div>

                {/* Rejection / Error Reason */}
                {selectedLog.rejection_reason && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3.5 text-rose-800">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="h-4 w-4 text-rose-600" />
                      Lý do chặn / Chi tiết lỗi
                    </div>
                    <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                      {selectedLog.rejection_reason}
                    </p>
                  </div>
                )}

                {/* Self-Correction History */}
                {selectedLog.plan_json?.sql_repair_history &&
                  selectedLog.plan_json.sql_repair_history.length > 0 && (
                    <div className="space-y-2 rounded-xl border border-indigo-200 bg-[#EEF2FF]/50 p-3.5">
                      <div className="flex items-center gap-1.5 font-semibold text-[#4338CA]">
                        <Sparkles className="h-3.5 w-3.5" />
                        Nhật ký tự sửa lỗi SQL (Self-Correction:{" "}
                        {selectedLog.plan_json.sql_repair_history.length} vòng)
                      </div>
                      {selectedLog.plan_json.sql_repair_history.map((rep) => (
                        <div
                          key={rep.attempt}
                          className="rounded-lg border border-indigo-100 bg-white p-2.5 text-[11px]"
                        >
                          <div className="font-mono font-semibold text-slate-700">
                            Lượt #{rep.attempt} ({rep.stage} · {rep.error_code})
                          </div>
                          <p className="mt-0.5 text-rose-600">{rep.error}</p>
                          <pre className="mt-1.5 overflow-x-auto rounded bg-slate-900 p-2 font-mono text-[10px] text-slate-200">
                            {rep.failed_sql}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}

                {/* Generated SQL */}
                {selectedLog.generated_sql && (
                  <div className="rounded-xl bg-[#0F172A] p-4 text-slate-100">
                    <div className="mb-2 flex items-center justify-between border-b border-slate-800 pb-2 text-[11px] text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Code2 className="h-3.5 w-3.5 text-[#3B82F6]" />
                        Câu lệnh SQL cuối cùng
                      </span>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          void handleCopySql(selectedLog.generated_sql!)
                        }
                        className="border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
                      >
                        {copiedSql ? (
                          <>
                            <Check className="mr-1 h-3 w-3 text-[#22C55E]" /> Đã chép
                          </>
                        ) : (
                          <>
                            <Copy className="mr-1 h-3 w-3" /> Copy SQL
                          </>
                        )}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-blue-100">
                      {selectedLog.generated_sql}
                    </pre>
                  </div>
                )}

                {/* QueryPlan JSON */}
                {selectedLog.plan_json && (
                  <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-3.5">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase text-slate-500">
                      <Database className="h-3.5 w-3.5 text-[#1E40AF]" />
                      Kế hoạch truy vấn có cấu trúc (QueryPlan JSON)
                    </div>
                    <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-700">
                      {JSON.stringify(selectedLog.plan_json, null, 2)}
                    </pre>
                  </div>
                )}
              </div>

              <DialogFooter showCloseButton />
            </>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
