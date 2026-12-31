"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  BookOpen,
  Boxes,
  CheckCircle2,
  Database,
  Download,
  FileText,
  Layers,
  Loader2,
  Lock,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShoppingCart,
  Sparkles,
  Trash2,
  UploadCloud,
  Users,
} from "lucide-react";

import { apiFetch } from "@/lib/api";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface DocumentRecord {
  id: string;
  tenant_id: string;
  uploaded_by: string | null;
  file_name: string;
  file_type: string;
  status: "processing" | "ready" | "failed";
  access_level: "all" | "manager_only";
  metadata: {
    file_size?: number;
    page_count?: number;
    chunk_count?: number;
    embedding_model?: string;
    status_message?: string;
  } | null;
  created_at: string;
}

interface KpiItem {
  code: string;
  name: string;
  unit: string;
  allowed_roles: string[];
  source_tables: string[];
  business_rule: string;
  sql_formula: string;
}

interface SchemaColumn {
  name: string;
  type: string;
  note: string;
  restricted?: "pii" | "manager_only";
  accessible: boolean;
}

interface TableSchema {
  table: string;
  label: string;
  description: string;
  columns: SchemaColumn[];
}

interface DataOverviewResponse {
  tables_ready: boolean;
  setup_error: string | null;
  queried_at: string;
  table_counts: Record<string, number>;
  data_quality: {
    completed_orders: number;
    cancelled_orders: number;
    returned_orders: number;
    processing_orders: number;
    partial_or_full_return_items: number;
    null_customer_regions: number;
    null_order_channels: number;
    null_item_discounts: number;
    min_order_date: string | null;
    max_order_date: string | null;
  };
  kpis: KpiItem[];
  data_dictionary: TableSchema[];
}

const TABLE_META: Record<
  string,
  { label: string; icon: typeof Database; accent: string }
> = {
  customers: {
    label: "Khách hàng",
    icon: Users,
    accent: "bg-[#EFF6FF] text-[#1E40AF]",
  },
  products: {
    label: "Sản phẩm",
    icon: Package,
    accent: "bg-[#EEF2FF] text-[#4338CA]",
  },
  orders: {
    label: "Đơn hàng",
    icon: ShoppingCart,
    accent: "bg-[#EFF6FF] text-[#2563EB]",
  },
  order_items: {
    label: "Chi tiết đơn hàng",
    icon: Layers,
    accent: "bg-amber-50 text-[#D97706]",
  },
  inventory: {
    label: "Tồn kho",
    icon: Boxes,
    accent: "bg-emerald-50 text-[#16A34A]",
  },
};

function formatBytes(bytes?: number) {
  if (!bytes) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function StatusBadge({ status }: { status: DocumentRecord["status"] }) {
  if (status === "ready") {
    return (
      <Badge className="gap-1 bg-emerald-50 text-[#16A34A] border border-emerald-200 hover:bg-emerald-50">
        <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
        Sẵn sàng
      </Badge>
    );
  }
  if (status === "processing") {
    return (
      <Badge className="gap-1 bg-[#EFF6FF] text-[#1E40AF] border border-blue-200 hover:bg-[#EFF6FF]">
        <Loader2 className="h-3 w-3 animate-spin" />
        Đang xử lý...
      </Badge>
    );
  }
  return (
    <Badge className="gap-1 bg-red-50 text-[#EF4444] border border-red-200 hover:bg-red-50">
      Xử lý lỗi
    </Badge>
  );
}

export default function DocumentsPage() {
  const router = useRouter();
  const [user, setUser] = useState<ShellUser | null>(null);
  const [overview, setOverview] = useState<DataOverviewResponse | null>(null);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // RAG PDF upload state
  const [search, setSearch] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [accessLevel, setAccessLevel] = useState<"all" | "manager_only">("all");
  const [uploading, setUploading] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [meRes, overviewRes, docsRes] = await Promise.all([
        apiFetch<{ user: ShellUser }>("/api/me"),
        apiFetch<DataOverviewResponse>("/api/data/overview"),
        apiFetch<{ items: DocumentRecord[] }>("/api/documents"),
      ]);
      setUser(meRes.user);
      setOverview(overviewRes);
      setDocs(docsRes.items);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Lỗi tải dữ liệu";
      if (msg.includes("đăng nhập")) {
        router.push("/login");
        return;
      }
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [router]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadData();
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [meRes, overviewRes, docsRes] = await Promise.all([
          apiFetch<{ user: ShellUser }>("/api/me"),
          apiFetch<DataOverviewResponse>("/api/data/overview"),
          apiFetch<{ items: DocumentRecord[] }>("/api/documents"),
        ]);
        if (!active) return;
        setUser(meRes.user);
        setOverview(overviewRes);
        setDocs(docsRes.items);
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : "Lỗi tải dữ liệu";
        if (msg.includes("đăng nhập")) {
          router.push("/login");
          return;
        }
        toast.error(msg);
      } finally {
        if (active) setLoading(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [router]);

  // Auto-polling mỗi 3 giây khi có tài liệu PDF đang xử lý nền
  useEffect(() => {
    const hasProcessing = docs.some((d) => d.status === "processing");
    if (!hasProcessing) return;

    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetch<{ items: DocumentRecord[] }>(
          "/api/documents"
        );
        setDocs(res.items);
      } catch {
        // Bỏ qua lỗi mạng tạm thời khi polling
      }
    }, 3000);

    return () => window.clearInterval(timer);
  }, [docs]);

  const handleUploadPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      toast.error("Vui lòng chọn file PDF có lớp text.");
      return;
    }

    const formData = new FormData();
    formData.append("file", selectedFile);
    formData.append(
      "access_level",
      user?.role === "manager" ? accessLevel : "all"
    );

    setUploading(true);
    try {
      await apiFetch("/api/documents/upload", {
        method: "POST",
        body: formData,
      });
      toast.success("Đã tải lên! Hệ thống đang chunking & embedding nền.");
      setSelectedFile(null);
      setAccessLevel("all");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload thất bại.");
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (doc: DocumentRecord) => {
    try {
      const res = await apiFetch<{ url: string }>(
        `/api/documents/${doc.id}/download`
      );
      window.open(res.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Không thể tải file.");
    }
  };

  const handleReprocess = async (doc: DocumentRecord) => {
    try {
      await apiFetch(`/api/documents/${doc.id}/reprocess`, { method: "POST" });
      toast.info(`Đang xử lý lại "${doc.file_name}"...`);
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Không thể xử lý lại tài liệu."
      );
    }
  };

  const handleDelete = async (doc: DocumentRecord) => {
    if (
      !window.confirm(
        `Xóa tài liệu "${doc.file_name}" và toàn bộ vector chunks trong pgvector?`
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/documents/${doc.id}`, { method: "DELETE" });
      toast.success("Đã xóa tài liệu.");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Xóa thất bại.");
    }
  };

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2.5 bg-[#F8FAFC] text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-[#1E40AF]" />
        Đang tải nguồn dữ liệu doanh nghiệp & Từ điển KPI...
      </div>
    );
  }

  const isManager = user.role === "manager";
  const filteredDocs = docs.filter((d) =>
    d.file_name.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <AppShell
      user={user}
      title="Nguồn dữ liệu & Từ điển KPI"
      subtitle={`${user.tenant_name} · CSDL quan hệ 5 bảng (PostgreSQL RLS) + Kho ngữ cảnh RAG (pgvector)`}
      headerActions={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={refreshing}
          >
            <RefreshCw
              className={`mr-1.5 h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            <span className="hidden sm:inline">Làm mới</span>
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
        <Tabs defaultValue="database" className="space-y-6">
          <TabsList className="h-10 rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
            <TabsTrigger
              value="database"
              className="gap-2 rounded-lg px-4 text-xs font-semibold data-active:bg-[#1E40AF] data-active:text-white"
            >
              <Database className="h-3.5 w-3.5" />
              CSDL 5 bảng & Từ điển KPI
            </TabsTrigger>
            <TabsTrigger
              value="rag"
              className="gap-2 rounded-lg px-4 text-xs font-semibold data-active:bg-[#6366F1] data-active:text-white"
            >
              <FileText className="h-3.5 w-3.5" />
              Kho tài liệu RAG ({docs.length})
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: CSDL QUAN HỆ 5 BẢNG + TỪ ĐIỂN KPI */}
          <TabsContent value="database" className="space-y-6">
            {overview?.setup_error && (
              <Card className="border border-amber-300 bg-amber-50/90 ring-0 py-4">
                <CardContent className="flex items-start gap-3 px-4 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#D97706]" />
                  <div>
                    <p className="font-semibold">
                      Cần hoàn tất khởi tạo 5 bảng trên Supabase
                    </p>
                    <p className="mt-1 text-xs">{overview.setup_error}</p>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* 5 Connected Relational Table Cards */}
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {Object.entries(TABLE_META).map(([tableKey, meta]) => {
                const Icon = meta.icon;
                const count = overview?.table_counts[tableKey] ?? 0;
                return (
                  <Card
                    key={tableKey}
                    className="border border-slate-200 bg-white shadow-2xs ring-0 py-4 transition-colors hover:border-blue-300"
                  >
                    <CardContent className="px-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className={`flex h-8 w-8 items-center justify-center rounded-lg ${meta.accent}`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-[#16A34A]">
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          Synced
                        </span>
                      </div>
                      <div>
                        <div className="text-xs font-medium text-slate-500">
                          {meta.label}
                        </div>
                        <div className="mt-0.5 tabular-nums-data text-2xl font-semibold text-[#1E3A8A]">
                          {count.toLocaleString("vi-VN")}
                        </div>
                      </div>
                      <div className="border-t border-slate-100 pt-2 font-mono text-[11px] text-slate-500">
                        public.{tableKey}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </section>

            {/* Kiểm soát chất lượng & Phạm vi dữ liệu */}
            {overview && (
              <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
                <CardHeader className="px-5 pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base font-semibold text-[#0F172A]">
                        Kiểm soát chất lượng & Phạm vi dữ liệu ({user.tenant_name})
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Khoảng thời gian:{" "}
                        <span className="font-mono font-semibold text-[#1E3A8A]">
                          {overview.data_quality.min_order_date || "Chưa có"} →{" "}
                          {overview.data_quality.max_order_date || "Chưa có"}
                        </span>{" "}
                        · Truy vấn lúc:{" "}
                        {new Date(overview.queried_at).toLocaleString("vi-VN")}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-3 px-5 pt-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-3.5">
                    <div className="text-xs text-slate-500">
                      Đơn hoàn tất / Đang xử lý
                    </div>
                    <div className="mt-1 tabular-nums-data text-base font-semibold text-[#16A34A]">
                      {overview.data_quality.completed_orders.toLocaleString(
                        "vi-VN"
                      )}{" "}
                      <span className="text-slate-400">/</span>{" "}
                      <span className="text-[#1E40AF]">
                        {overview.data_quality.processing_orders.toLocaleString(
                          "vi-VN"
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-3.5">
                    <div className="text-xs text-slate-500">
                      Đơn huỷ (cancelled)
                    </div>
                    <div className="mt-1 tabular-nums-data text-base font-semibold text-[#EF4444]">
                      {overview.data_quality.cancelled_orders.toLocaleString(
                        "vi-VN"
                      )}{" "}
                      <span className="font-sans text-xs font-normal text-slate-500">
                        đơn
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-3.5">
                    <div className="text-xs text-slate-500">
                      Hoàn trả / Dòng hoàn hàng
                    </div>
                    <div className="mt-1 tabular-nums-data text-base font-semibold text-[#D97706]">
                      {overview.data_quality.returned_orders.toLocaleString(
                        "vi-VN"
                      )}{" "}
                      <span className="font-sans text-xs font-normal text-slate-500">
                        đơn ·
                      </span>{" "}
                      {overview.data_quality.partial_or_full_return_items.toLocaleString(
                        "vi-VN"
                      )}{" "}
                      <span className="font-sans text-xs font-normal text-slate-500">
                        dòng
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-3.5">
                    <div className="text-xs text-slate-500">
                      Giá trị thiếu (NULL)
                    </div>
                    <div className="mt-1.5 font-mono text-[11px] font-medium text-slate-700 leading-relaxed">
                      region: {overview.data_quality.null_customer_regions} ·
                      channel: {overview.data_quality.null_order_channels} ·
                      discount: {overview.data_quality.null_item_discounts}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Từ điển KPI theo vai trò */}
            <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="px-5 pb-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-base font-semibold text-[#0F172A]">
                  <BookOpen className="h-4 w-4 text-[#1E40AF]" />
                  Từ điển Công thức KPI
                  <Badge
                    className={
                      isManager
                        ? "bg-[#1E40AF] text-white hover:bg-[#1E40AF] text-[10px]"
                        : "bg-[#EEF2FF] text-[#4338CA] hover:bg-[#EEF2FF] text-[10px]"
                    }
                  >
                    {user.role.toUpperCase()}
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  {isManager
                    ? "Vai trò Manager được xem đầy đủ 10 KPI bao gồm Giá vốn, Lợi nhuận gộp và Biên lợi nhuận gộp."
                    : "Vai trò Analyst được xem 8 KPI vận hành & doanh thu (ẩn Giá vốn / Lợi nhuận gộp theo quy tắc phân quyền chỉ tiêu)."}
                </CardDescription>
              </CardHeader>
              <CardContent className="px-5 pt-2">
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <Table>
                    <TableHeader className="bg-[#F8FAFC]">
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="text-xs font-semibold text-slate-600">
                          Chỉ tiêu
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-slate-600">
                          Bảng nguồn
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-slate-600">
                          Quy tắc nghiệp vụ & Công thức SQL chuẩn
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(overview?.kpis ?? []).map((kpi) => (
                        <TableRow
                          key={kpi.code}
                          className="even:bg-slate-50/40 hover:bg-blue-50/30"
                        >
                          <TableCell className="align-top py-3">
                            <div className="font-semibold text-sm text-[#0F172A]">
                              {kpi.name}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className="border-blue-200 bg-[#EFF6FF] font-mono text-[10px] text-[#1E40AF]"
                              >
                                {kpi.code}
                              </Badge>
                              <span className="text-xs text-slate-500">
                                ({kpi.unit})
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="align-top py-3 font-mono text-xs text-slate-600">
                            {kpi.source_tables.join(", ")}
                          </TableCell>
                          <TableCell className="align-top py-3 space-y-2">
                            <p className="text-xs leading-relaxed text-slate-700">
                              {kpi.business_rule}
                            </p>
                            <code className="block rounded-lg border border-slate-200 bg-[#0F172A] px-3 py-2 font-mono text-[11px] leading-relaxed text-blue-100 whitespace-pre-wrap">
                              {kpi.sql_formula}
                            </code>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>

            {/* Lược đồ 5 bảng & Ma trận cột bị cấm */}
            <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="px-5 pb-2">
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                  <ShieldAlert className="h-4 w-4 text-[#6366F1]" />
                  Lược đồ 5 bảng & Kiểm soát cột truy vấn
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Cột PII (
                  <code className="font-mono text-slate-700">phone</code>,{" "}
                  <code className="font-mono text-slate-700">email</code>) bị
                  chặn ở cả tầng PostgreSQL (
                  <code className="font-mono text-slate-700">bi_readonly</code>)
                  và tầng SQL AST parser.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 px-5 pt-2 md:grid-cols-2">
                {(overview?.data_dictionary ?? []).map((tbl) => (
                  <div
                    key={tbl.table}
                    className="space-y-2.5 rounded-xl border border-slate-200 bg-[#F8FAFC] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#0F172A]">
                        {tbl.label}
                      </span>
                      <Badge
                        variant="outline"
                        className="border-slate-300 bg-white font-mono text-xs text-[#1E3A8A]"
                      >
                        {tbl.table}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500">{tbl.description}</p>
                    <div className="divide-y divide-slate-200/80 rounded-lg border border-slate-200 bg-white px-3 text-xs">
                      {tbl.columns.map((col) => (
                        <div
                          key={col.name}
                          className="flex items-center justify-between gap-2 py-2"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-slate-800">
                              {col.name}
                            </span>{" "}
                            <span className="font-mono text-[11px] text-slate-400">
                              ({col.type})
                            </span>
                            <div className="text-[11px] text-slate-500">
                              {col.note}
                            </div>
                          </div>
                          {!col.accessible ? (
                            <Badge
                              variant="outline"
                              className="shrink-0 border-red-200 bg-red-50 text-[10px] font-semibold text-[#EF4444]"
                            >
                              Bị chặn
                            </Badge>
                          ) : col.restricted === "manager_only" ? (
                            <Badge
                              variant="outline"
                              className="shrink-0 border-amber-200 bg-amber-50 text-[10px] font-semibold text-[#D97706]"
                            >
                              Manager
                            </Badge>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 2: KHO TÀI LIỆU NGỮ CẢNH RAG */}
          <TabsContent value="rag" className="space-y-6">
            <Card className="border border-slate-200 border-l-4 border-l-[#6366F1] bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="px-5 pb-2">
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
                  <UploadCloud className="h-4 w-4 text-[#6366F1]" />
                  Tải tài liệu PDF lên Kho ngữ cảnh RAG
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-slate-500">
                  Nạp Từ điển KPI, quy chế chiết khấu hoặc báo cáo phân tích
                  quý. Pipeline:{" "}
                  <code className="font-mono text-slate-700">pypdf</code> →{" "}
                  <code className="font-mono text-slate-700">
                    RecursiveCharacterTextSplitter
                  </code>{" "}
                  → OpenAI{" "}
                  <code className="font-mono text-slate-700">
                    text-embedding-3-small
                  </code>{" "}
                  (1536-dim) →{" "}
                  <code className="font-mono text-slate-700">
                    document_chunks
                  </code>
                  .
                </CardDescription>
              </CardHeader>
              <CardContent className="px-5 pt-2">
                <form
                  onSubmit={handleUploadPdf}
                  className="grid gap-4 rounded-xl border border-dashed border-slate-300 bg-[#F8FAFC] p-4 md:grid-cols-12"
                >
                  <div className="space-y-1.5 md:col-span-5">
                    <Label
                      htmlFor="pdf-file"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Chọn file PDF (có lớp text, tối đa 25 MB)
                    </Label>
                    <Input
                      id="pdf-file"
                      type="file"
                      accept=".pdf"
                      className="h-9 cursor-pointer bg-white text-xs file:mr-2 file:rounded-md file:border-0 file:bg-[#EFF6FF] file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-[#1E40AF]"
                      onChange={(e) =>
                        setSelectedFile(e.target.files?.[0] || null)
                      }
                    />
                  </div>

                  <div className="space-y-1.5 md:col-span-4">
                    <Label
                      htmlFor="access-level"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Mức độ truy cập (RBAC)
                    </Label>
                    <select
                      id="access-level"
                      value={isManager ? accessLevel : "all"}
                      disabled={!isManager}
                      onChange={(e) =>
                        setAccessLevel(
                          e.target.value as "all" | "manager_only"
                        )
                      }
                      className="flex h-9 w-full rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-800 shadow-2xs focus:border-[#3B82F6] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/20 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <option value="all">Toàn doanh nghiệp (all)</option>
                      {isManager && (
                        <option value="manager_only">
                          Mật — Chỉ Manager (manager_only)
                        </option>
                      )}
                    </select>
                    {!isManager && (
                      <p className="text-[11px] text-slate-500">
                        Vai trò Analyst chỉ được tải lên mức{" "}
                        <code className="font-mono">all</code>.
                      </p>
                    )}
                  </div>

                  <div className="flex items-end md:col-span-3">
                    <Button
                      type="submit"
                      variant="ai"
                      className="h-9 w-full text-xs font-semibold"
                      disabled={uploading || !selectedFile}
                    >
                      {uploading ? (
                        <>
                          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                          Đang tải lên...
                        </>
                      ) : (
                        <>
                          <UploadCloud className="mr-1.5 h-4 w-4" />
                          Tải lên & Lập chỉ mục
                        </>
                      )}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>

            <Card className="border border-slate-200 bg-white shadow-2xs ring-0 py-5">
              <CardHeader className="flex flex-col gap-3 px-5 pb-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-base font-semibold text-[#0F172A]">
                    Tài liệu RAG đã lập chỉ mục ({filteredDocs.length})
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    {isManager
                      ? "Manager thấy và quản lý toàn bộ tài liệu (all & manager_only) của đơn vị."
                      : "Analyst chỉ thấy tài liệu mức 'all' và chỉ xóa được file do chính mình tải lên."}
                  </CardDescription>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <Input
                    placeholder="Tìm theo tên file..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-9 bg-[#F8FAFC] pl-8 text-xs focus-visible:bg-white"
                  />
                </div>
              </CardHeader>

              <CardContent className="px-5 pt-2">
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <Table>
                    <TableHeader className="bg-[#F8FAFC]">
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="text-xs font-semibold text-slate-600">
                          Tài liệu
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-slate-600">
                          Quyền xem
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-slate-600">
                          Trang / Chunks
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-slate-600">
                          Trạng thái
                        </TableHead>
                        <TableHead className="text-right text-xs font-semibold text-slate-600">
                          Thao tác
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredDocs.length === 0 ? (
                        <TableRow>
                          <TableCell
                            colSpan={5}
                            className="py-10 text-center text-xs text-slate-500"
                          >
                            Chưa có tài liệu PDF nào cho {user.tenant_name}.
                          </TableCell>
                        </TableRow>
                      ) : (
                        filteredDocs.map((doc) => {
                          const canManage =
                            isManager || doc.uploaded_by === user.id;
                          const meta = doc.metadata || {};
                          return (
                            <TableRow
                              key={doc.id}
                              className="even:bg-slate-50/40 hover:bg-blue-50/30"
                            >
                              <TableCell className="py-3">
                                <div className="flex items-center gap-2 font-semibold text-slate-900 text-xs sm:text-sm">
                                  <FileText className="h-4 w-4 shrink-0 text-[#EF4444]" />
                                  <span>{doc.file_name}</span>
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                                  {formatBytes(meta.file_size)} ·{" "}
                                  {new Date(doc.created_at).toLocaleString(
                                    "vi-VN"
                                  )}
                                </div>
                                {doc.status === "failed" &&
                                  meta.status_message && (
                                    <div className="mt-1 text-xs text-[#EF4444]">
                                      {meta.status_message}
                                    </div>
                                  )}
                              </TableCell>

                              <TableCell>
                                {doc.access_level === "manager_only" ? (
                                  <Badge
                                    variant="outline"
                                    className="gap-1 border-amber-300 bg-amber-50 text-[11px] text-[#D97706]"
                                  >
                                    <Lock className="h-3 w-3" /> Manager only
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="gap-1 border-slate-200 bg-[#F8FAFC] text-[11px] text-slate-600"
                                  >
                                    <Users className="h-3 w-3" /> Toàn công ty
                                  </Badge>
                                )}
                              </TableCell>

                              <TableCell className="tabular-nums-data text-xs text-slate-600">
                                {meta.page_count ?? "-"} tr ·{" "}
                                {meta.chunk_count ?? 0} chunks
                              </TableCell>

                              <TableCell>
                                <StatusBadge status={doc.status} />
                              </TableCell>

                              <TableCell className="space-x-1 text-right">
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  title="Tải file gốc"
                                  onClick={() => handleDownload(doc)}
                                  className="text-slate-600 hover:bg-blue-50 hover:text-[#1E40AF]"
                                >
                                  <Download className="h-4 w-4" />
                                </Button>
                                {canManage && (
                                  <>
                                    <Button
                                      variant="ghost"
                                      size="icon-sm"
                                      title="Xử lý lại (Reprocess)"
                                      onClick={() => handleReprocess(doc)}
                                      className="text-slate-600 hover:bg-indigo-50 hover:text-[#6366F1]"
                                    >
                                      <RotateCcw className="h-4 w-4" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="icon-sm"
                                      title="Xóa tài liệu"
                                      className="text-[#EF4444] hover:bg-red-50 hover:text-red-700"
                                      onClick={() => handleDelete(doc)}
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </Button>
                                  </>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </AppShell>
  );
}
