"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Database,
  FileSearch,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface ShellUser {
  id: string;
  email: string;
  full_name: string | null;
  tenant_id: string;
  tenant_name: string;
  role: "manager" | "analyst";
}

interface AppShellProps {
  user: ShellUser;
  title: string;
  subtitle?: string;
  headerActions?: ReactNode;
  sidebarExtra?: ReactNode;
  defaultCollapsed?: boolean;
  fullHeight?: boolean;
  children: ReactNode;
}

const NAV_ITEMS: Array<{
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  matchExact: boolean;
  managerOnly?: boolean;
}> = [
  {
    href: "/",
    label: "Tổng quan",
    icon: LayoutDashboard,
    matchExact: true,
  },
  {
    href: "/chat",
    label: "Trợ lý AI",
    icon: Sparkles,
    matchExact: false,
  },
  {
    href: "/documents",
    label: "Nguồn dữ liệu & KPI",
    icon: Database,
    matchExact: false,
  },
  {
    href: "/audit-logs",
    label: "Nhật ký kiểm toán",
    icon: FileSearch,
    matchExact: false,
    managerOnly: true,
  },
];

export function BlitzLogo({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/"
      className="flex items-center gap-2.5 focus:outline-none group"
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#1E40AF] to-[#6366F1] text-white shadow-xs transition-transform duration-200 group-hover:opacity-95">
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
      {!compact && (
        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-1.5">
            <span className="font-bold tracking-tight text-[#1E3A8A] text-[15px]">
              Blitz AI
            </span>
            <span className="rounded bg-[#EEF2FF] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#6366F1]">
              BI
            </span>
          </div>
          <p className="truncate text-[11px] text-slate-500">
            Business Analytics
          </p>
        </div>
      )}
    </Link>
  );
}

export function AppShell({
  user,
  title,
  subtitle,
  headerActions,
  sidebarExtra,
  defaultCollapsed = false,
  fullHeight = false,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
  };

  const initials = (user.full_name || user.email || "U")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");

  const renderSidebarContent = (isCompact: boolean) => (
    <div className="flex h-full flex-col bg-white">
      {/* Brand Header */}
      <div
        className={`flex h-14 shrink-0 items-center border-b border-slate-200 px-3.5 ${
          isCompact ? "justify-center" : "justify-between"
        }`}
      >
        <BlitzLogo compact={isCompact} />
        {!isCompact && (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title="Thu gọn thanh bên"
            className="hidden lg:inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Expand button when collapsed */}
      {isCompact && (
        <div className="hidden lg:flex justify-center border-b border-slate-100 py-2">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            title="Mở rộng thanh bên"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Primary Navigation */}
      <nav className="shrink-0 space-y-1 p-2.5" aria-label="Điều hướng chính">
        {NAV_ITEMS.filter(
          (item) => !item.managerOnly || user.role === "manager"
        ).map((item) => {
          const Icon = item.icon;
          const active = item.matchExact
            ? pathname === item.href
            : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              title={isCompact ? item.label : undefined}
              className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors duration-150 ${
                isCompact ? "justify-center" : ""
              } ${
                active
                  ? "bg-[#EFF6FF] text-[#1E40AF] ring-1 ring-[#BFDBFE]/70"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  active ? "text-[#1E40AF]" : "text-slate-400"
                }`}
              />
              {!isCompact && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      {/* Optional Sidebar Slot (e.g. Chat Sessions) */}
      {!isCompact && sidebarExtra ? (
        <div className="flex min-h-0 flex-1 flex-col border-t border-slate-100">
          {sidebarExtra}
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* Security + Tenant User Footer */}
      <div className="shrink-0 border-t border-slate-200 p-2.5 space-y-2.5">
        {!isCompact && (
          <div className="rounded-lg border border-slate-200/80 bg-[#F8FAFC] px-2.5 py-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
              <ShieldCheck className="h-3.5 w-3.5 text-[#22C55E]" />
              <span>RLS + SQL Guard Active</span>
            </div>
            <p className="mt-0.5 truncate text-[10px] text-slate-500">
              Tenant: {user.tenant_name}
            </p>
          </div>
        )}

        <div
          className={`flex items-center gap-2.5 rounded-lg p-1.5 ${
            isCompact ? "flex-col justify-center" : "justify-between"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1E40AF] font-mono text-xs font-semibold text-white">
              {initials}
            </div>
            {!isCompact && (
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-xs font-semibold text-slate-900">
                    {user.full_name || user.email.split("@")[0]}
                  </p>
                  <Badge
                    className={`px-1.5 py-0 text-[9px] font-semibold uppercase ${
                      user.role === "manager"
                        ? "bg-[#1E40AF] text-white hover:bg-[#1E40AF]"
                        : "bg-[#EEF2FF] text-[#4338CA] hover:bg-[#EEF2FF]"
                    }`}
                  >
                    {user.role}
                  </Badge>
                </div>
                <p className="truncate text-[11px] text-slate-500">
                  {user.email}
                </p>
              </div>
            )}
          </div>

          <Button
            variant="ghost"
            size="icon-sm"
            title="Đăng xuất"
            onClick={handleLogout}
            className="shrink-0 text-slate-400 hover:bg-red-50 hover:text-[#EF4444]"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div
      className={`flex w-full bg-[#F8FAFC] ${
        fullHeight ? "h-screen overflow-hidden" : "min-h-screen"
      }`}
    >
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex shrink-0 flex-col border-r border-slate-200 bg-white transition-[width] duration-200 ${
          collapsed ? "w-16" : "w-64"
        } ${fullHeight ? "h-screen" : "sticky top-0 h-screen"}`}
      >
        {renderSidebarContent(collapsed)}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Đóng menu"
              className="absolute top-3 right-3 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topbar (h-14) */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Mở menu điều hướng"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-[#0F172A] sm:text-base">
                {title}
              </h1>
              {subtitle && (
                <p className="hidden truncate text-xs text-slate-500 sm:block">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          {headerActions && (
            <div className="flex shrink-0 items-center gap-2">
              {headerActions}
            </div>
          )}
        </header>

        {/* Page Body */}
        <div
          className={
            fullHeight
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : "flex-1"
          }
        >
          {children}
        </div>
      </div>
    </div>
  );
}
