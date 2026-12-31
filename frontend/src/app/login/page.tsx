"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  Lock,
  Loader2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      setError("Sai email hoặc mật khẩu. Vui lòng thử lại.");
      setLoading(false);
      return;
    }

    router.push("/");
    router.refresh();
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-12 bg-[#F8FAFC]">
      {/* Left Brand Showcase Panel */}
      <section className="relative hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between overflow-hidden bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#1E40AF] p-10 xl:p-14 text-white">
        {/* Subtle technical grid pattern */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)",
            backgroundSize: "36px 36px",
          }}
        />
        <div className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#6366F1]/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-[#3B82F6]/25 blur-3xl" />

        {/* Logo */}
        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25 backdrop-blur-xs">
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5 text-white"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold tracking-tight">Blitz AI</span>
              <span className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-100">
                Enterprise BI
              </span>
            </div>
            <p className="text-xs text-blue-200">
              Trợ lý Phân tích Dữ liệu Kinh doanh
            </p>
          </div>
        </div>

        {/* Hero Copy + Feature Highlights */}
        <div className="relative z-10 max-w-xl space-y-8">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-blue-100">
              <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" />
              Chat SQL · Biểu đồ động · Từ điển KPI RAG
            </div>
            <h1 className="text-3xl font-bold leading-tight tracking-tight xl:text-4xl">
              Ra quyết định kinh doanh nhanh hơn với số liệu được kiểm chứng.
            </h1>
            <p className="text-sm leading-relaxed text-blue-100/90">
              Đặt câu hỏi bằng tiếng Việt tự nhiên để nhận báo cáo KPI, biểu đồ
              tương tác và câu lệnh SQL đối chiếu minh bạch — bảo vệ tuyệt đối
              theo phân quyền từng đơn vị (Multi-tenant RLS).
            </p>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-3">
            <div className="rounded-xl border border-white/15 bg-white/10 p-4 backdrop-blur-xs">
              <BarChart3 className="h-5 w-5 text-[#93C5FD]" />
              <div className="mt-2.5 text-sm font-semibold">Split-Workspace</div>
              <p className="mt-1 text-xs leading-relaxed text-blue-100/80">
                Kết hợp hội thoại AI và Canvas biểu đồ, bảng số liệu trực quan.
              </p>
            </div>
            <div className="rounded-xl border border-white/15 bg-white/10 p-4 backdrop-blur-xs">
              <ShieldCheck className="h-5 w-5 text-[#4ADE80]" />
              <div className="mt-2.5 text-sm font-semibold">Bảo mật 2 lớp</div>
              <p className="mt-1 text-xs leading-relaxed text-blue-100/80">
                Kiểm duyệt truy vấn tự động và cô lập dữ liệu theo từng đơn vị,
                vai trò.
              </p>
            </div>
            <div className="rounded-xl border border-white/15 bg-white/10 p-4 backdrop-blur-xs">
              <BookOpen className="h-5 w-5 text-[#FCD34D]" />
              <div className="mt-2.5 text-sm font-semibold">Chuẩn hóa KPI</div>
              <p className="mt-1 text-xs leading-relaxed text-blue-100/80">
                Trích dẫn trực tiếp công thức KPI và tài liệu quy chế PDF.
              </p>
            </div>
          </div>
        </div>

        {/* Footer note */}
        <div className="relative z-10 flex items-center justify-between border-t border-white/15 pt-5 text-xs text-blue-200/80">
          <span>Kiến trúc Multi-tenant cô lập dữ liệu</span>
          <span className="font-mono">v2.0 · WCAG AA</span>
        </div>
      </section>

      {/* Right Login Form Panel */}
      <section className="flex flex-col items-center justify-center p-6 sm:p-10 lg:col-span-6 xl:col-span-5">
        <div className="w-full max-w-md space-y-6">
          {/* Mobile Brand Header */}
          <div className="flex items-center justify-center gap-2.5 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#1E40AF] to-[#6366F1] text-white shadow-xs">
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
              </svg>
            </div>
            <div>
              <div className="text-lg font-bold text-[#1E3A8A]">Blitz AI</div>
              <p className="text-xs text-slate-500">
                Trợ lý Phân tích Kinh doanh
              </p>
            </div>
          </div>

          <Card className="border border-slate-200/90 bg-white shadow-sm ring-0 py-6">
            <CardHeader className="px-6 pb-2 space-y-1.5">
              <CardTitle className="text-xl font-bold text-[#0F172A]">
                Đăng nhập không gian làm việc
              </CardTitle>
              <CardDescription className="text-sm text-slate-500">
                Sử dụng tài khoản doanh nghiệp được cấp để truy cập dữ liệu
                phân tích.
              </CardDescription>
            </CardHeader>

            <CardContent className="px-6 pt-3">
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="email" className="text-xs font-medium text-slate-700">
                    Email công việc
                  </Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="manager@novaretail.vn"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="h-10 rounded-lg border-slate-300 bg-white text-sm focus-visible:border-[#3B82F6] focus-visible:ring-[#3B82F6]/20"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="password" className="text-xs font-medium text-slate-700">
                    Mật khẩu
                  </Label>
                  <Input
                    id="password"
                    type="password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="h-10 rounded-lg border-slate-300 bg-white text-sm focus-visible:border-[#3B82F6] focus-visible:ring-[#3B82F6]/20"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-[#EF4444]"
                  >
                    {error}
                  </div>
                )}

                <Button
                  type="submit"
                  size="lg"
                  className="h-10 w-full rounded-lg bg-[#1E40AF] text-sm font-semibold text-white hover:bg-[#1E3A8A]"
                  disabled={loading}
                >
                  {loading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Đang xác thực...
                    </>
                  ) : (
                    <>
                      <Lock className="mr-2 h-4 w-4" />
                      Đăng nhập
                    </>
                  )}
                </Button>
              </form>

              <div className="mt-5 flex items-center justify-center gap-1.5 border-t border-slate-100 pt-4 text-[11px] text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5 text-[#22C55E]" />
                <span>Xác thực bảo mật qua Supabase Auth & Tenant RBAC</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
