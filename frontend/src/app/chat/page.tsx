"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  BarChart3,
  Bookmark,
  Bot,
  Loader2,
  MessageSquare,
  PanelLeftOpen,
  Pin,
  PinOff,
  Plus,
  SendHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";

import { apiFetch } from "@/lib/api";
import { AppShell, type ShellUser } from "@/components/layout/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AnalyticsCanvas } from "@/components/chat/AnalyticsCanvas";
import { MessageCard } from "@/components/chat/MessageCard";
import type { SavedQueryItem } from "@/components/dashboard/types";
import {
  normalizeDbMessages,
  normalizeLiveResponse,
  type DbChatMessage,
  type LiveChatResponse,
  type NormalizedMessage,
} from "@/components/chat/types";

interface ChatSessionItem {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

function hasAnalyticalPayload(msg: NormalizedMessage): boolean {
  return (
    msg.role === "assistant" &&
    Boolean(
      msg.chart_config ||
        (msg.rows_preview && msg.rows_preview.length > 0) ||
        msg.sql ||
        msg.plan ||
        (msg.pdf_citations && msg.pdf_citations.length > 0)
    )
  );
}

function getPromptSuggestions(role: "manager" | "analyst") {
  const common = [
    {
      label: "Doanh thu ròng theo tháng",
      tag: "Trend",
      prompt: "Doanh thu ròng theo tháng và nhóm sản phẩm trong năm 2026?",
    },
    {
      label: "Cảnh báo tồn kho thấp",
      tag: "Inventory",
      prompt: "Top 10 sản phẩm có tồn kho dưới ngưỡng đặt hàng theo từng kho?",
    },
    {
      label: "Huỷ đơn & hoàn trả",
      tag: "Comparison",
      prompt:
        "Thống kê tỷ lệ huỷ đơn và tỷ lệ hoàn trả sản phẩm theo từng kênh bán trong 12 tháng?",
    },
  ];

  if (role === "manager") {
    return [
      ...common,
      {
        label: "Lợi nhuận gộp (Manager)",
        tag: "Finance",
        prompt:
          "So sánh doanh thu ròng, lợi nhuận gộp và biên lợi nhuận gộp theo từng khu vực?",
      },
    ];
  }

  return [
    ...common,
    {
      label: "Định nghĩa KPI (RAG)",
      tag: "KPI Docs",
      prompt: "Doanh thu ròng được định nghĩa như thế nào theo từ điển KPI?",
    },
  ];
}

export default function ChatPage() {
  const router = useRouter();
  const [user, setUser] = useState<ShellUser | null>(null);
  const [sessions, setSessions] = useState<ChatSessionItem[]>([]);
  const [savedQueries, setSavedQueries] = useState<SavedQueryItem[]>([]);
  const [sidebarTab, setSidebarTab] = useState<"sessions" | "saved">("sessions");
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<NormalizedMessage[]>([]);
  const [pinnedMessageId, setPinnedMessageId] = useState<string | null>(null);
  const [canvasVisible, setCanvasVisible] = useState(true);
  const [mobilePane, setMobilePane] = useState<"chat" | "canvas">("chat");

  const [input, setInput] = useState("");
  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingSession, setLoadingSession] = useState(false);
  const [sending, setSending] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const initialQueryConsumedRef = useRef(false);

  const loadSessions = useCallback(async () => {
    const res = await apiFetch<{ items: ChatSessionItem[] }>(
      "/api/chat/sessions"
    );
    setSessions(res.items);
  }, []);

  useEffect(() => {
    const init = async () => {
      try {
        const [meRes, sessRes, savedRes] = await Promise.all([
          apiFetch<{ user: ShellUser }>("/api/me"),
          apiFetch<{ items: ChatSessionItem[] }>("/api/chat/sessions"),
          apiFetch<{ items: SavedQueryItem[] }>("/api/saved-queries").catch(
            () => ({ items: [] as SavedQueryItem[] })
          ),
        ]);
        setUser(meRes.user);
        setSessions(sessRes.items);
        setSavedQueries(savedRes.items || []);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Lỗi xác thực phiên.";
        if (msg.includes("đăng nhập")) {
          router.push("/login");
          return;
        }
        toast.error(msg);
      } finally {
        setLoadingInit(false);
      }
    };
    init();
  }, [router]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  // Xác định message đang hiển thị trên Main Data Canvas (ưu tiên pinned, mặc định lấy kết quả phân tích mới nhất)
  const activeCanvasMessage = useMemo(() => {
    if (pinnedMessageId) {
      const found = messages.find((m) => m.id === pinnedMessageId);
      if (found && hasAnalyticalPayload(found)) return found;
    }
    for (let i = messages.length - 1; i >= 0; i--) {
      if (hasAnalyticalPayload(messages[i])) {
        return messages[i];
      }
    }
    return null;
  }, [messages, pinnedMessageId]);

  const showSplitCanvas = canvasVisible && Boolean(activeCanvasMessage);

  const handleSelectSession = async (sessionId: string) => {
    if (sending) return;
    setActiveSessionId(sessionId);
    setPinnedMessageId(null);
    setLoadingSession(true);
    try {
      const res = await apiFetch<{ messages: DbChatMessage[] }>(
        `/api/chat/sessions/${sessionId}/messages`
      );
      setMessages(normalizeDbMessages(res.messages));
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Không tải được lịch sử trò chuyện."
      );
    } finally {
      setLoadingSession(false);
    }
  };

  const handleNewChat = () => {
    if (sending) return;
    setActiveSessionId(null);
    setPinnedMessageId(null);
    setMessages([]);
    setInput("");
    setMobilePane("chat");
  };

  const handleDeleteSession = async (
    e: React.MouseEvent,
    session: ChatSessionItem
  ) => {
    e.stopPropagation();
    if (!window.confirm(`Xóa cuộc trò chuyện "${session.title}"?`)) return;
    try {
      await apiFetch(`/api/chat/sessions/${session.id}`, { method: "DELETE" });
      setSessions((prev) => prev.filter((s) => s.id !== session.id));
      if (activeSessionId === session.id) {
        setActiveSessionId(null);
        setPinnedMessageId(null);
        setMessages([]);
      }
      toast.success("Đã xóa phiên trò chuyện.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Không xóa được phiên."
      );
    }
  };

  const sendMessage = useCallback(
    async (textToSend: string) => {
      const trimmed = textToSend.trim();
      if (!trimmed || sending) return;

      const optimisticUserMsg: NormalizedMessage = {
        id: `user-${crypto.randomUUID()}`,
        role: "user",
        content: trimmed,
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, optimisticUserMsg]);
      setInput("");
      setSending(true);

      try {
        const res = await apiFetch<LiveChatResponse>("/api/chat", {
          method: "POST",
          body: JSON.stringify({
            session_id: activeSessionId,
            message: trimmed,
          }),
        });

        const assistantMsg = normalizeLiveResponse(res, trimmed);
        setMessages((prev) => [...prev, assistantMsg]);

        if (hasAnalyticalPayload(assistantMsg)) {
          setPinnedMessageId(assistantMsg.id);
          setCanvasVisible(true);
        }

        if (!activeSessionId || activeSessionId !== res.session_id) {
          setActiveSessionId(res.session_id);
        }
        await loadSessions();
      } catch (err) {
        const errText =
          err instanceof Error ? err.message : "Không thể kết nối Trợ lý AI.";
        toast.error(errText);
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${crypto.randomUUID()}`,
            role: "assistant",
            status: "error",
            content: `**Không thể xử lý yêu cầu:** ${errText}`,
            retry_question: trimmed,
            created_at: new Date().toISOString(),
          },
        ]);
      } finally {
        setSending(false);
      }
    },
    [activeSessionId, loadSessions, sending]
  );

  // Hỗ trợ deep-link `/chat?q=...` từ Dashboard KPI hoặc Truy vấn đã lưu
  useEffect(() => {
    if (loadingInit || !user || initialQueryConsumedRef.current) return;
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const initialQ = params.get("q")?.trim();
    if (!initialQ) return;

    const timer = window.setTimeout(() => {
      if (initialQueryConsumedRef.current) return;
      initialQueryConsumedRef.current = true;
      window.history.replaceState({}, "", "/chat");
      void sendMessage(initialQ);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadingInit, user, sendMessage]);

  const handleToggleSavedPin = async (
    e: React.MouseEvent,
    item: SavedQueryItem
  ) => {
    e.stopPropagation();
    try {
      const res = await apiFetch<{ item: SavedQueryItem }>(
        `/api/saved-queries/${item.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ is_pinned: !item.is_pinned }),
        }
      );
      setSavedQueries((prev) =>
        prev.map((q) => (q.id === item.id ? res.item : q))
      );
      toast.success(
        res.item.is_pinned ? "Đã ghim lên Dashboard." : "Đã bỏ ghim."
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Lỗi cập nhật ghim.");
    }
  };

  const handleDeleteSavedQuery = async (
    e: React.MouseEvent,
    item: SavedQueryItem
  ) => {
    e.stopPropagation();
    if (!window.confirm(`Xóa truy vấn đã lưu "${item.title}"?`)) return;
    try {
      await apiFetch(`/api/saved-queries/${item.id}`, { method: "DELETE" });
      setSavedQueries((prev) => prev.filter((q) => q.id !== item.id));
      toast.success("Đã xóa truy vấn đã lưu.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Xóa thất bại.");
    }
  };

  const handlePinToCanvas = (msg: NormalizedMessage) => {
    setPinnedMessageId(msg.id);
    setCanvasVisible(true);
    setMobilePane("canvas");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  };

  if (loadingInit || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2.5 bg-[#F8FAFC] text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-[#1E40AF]" />
        Đang khởi tạo Trợ lý Phân tích Kinh doanh...
      </div>
    );
  }

  const suggestions = getPromptSuggestions(user.role);
  const activeSession = sessions.find((s) => s.id === activeSessionId);

  const sidebarHistorySlot = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 p-2.5">
        <Button
          variant="ai"
          size="sm"
          className="h-9 w-full justify-center text-xs font-semibold"
          onClick={handleNewChat}
          disabled={sending}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Phiên phân tích mới
        </Button>

        {/* Switcher: Lịch sử phiên vs Truy vấn đã lưu */}
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-[#F8FAFC] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSidebarTab("sessions")}
            className={`rounded-md py-1 font-semibold transition-colors ${
              sidebarTab === "sessions"
                ? "bg-[#1E40AF] text-white"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Lịch sử ({sessions.length})
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab("saved")}
            className={`inline-flex items-center justify-center gap-1 rounded-md py-1 font-semibold transition-colors ${
              sidebarTab === "saved"
                ? "bg-[#6366F1] text-white"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Bookmark className="h-3 w-3" />
            Đã lưu ({savedQueries.length})
          </button>
        </div>
      </div>

      {sidebarTab === "sessions" ? (
        <div className="flex-1 space-y-1 overflow-y-auto px-2.5 pb-2">
          {sessions.length === 0 ? (
            <p className="px-2 py-3 text-xs text-slate-400">
              Chưa có phiên nào. Hãy đặt câu hỏi kinh doanh đầu tiên.
            </p>
          ) : (
            sessions.map((s) => {
              const isActive = s.id === activeSessionId;
              return (
                <div
                  key={s.id}
                  onClick={() => handleSelectSession(s.id)}
                  className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                    isActive
                      ? "bg-[#1E40AF] text-white shadow-2xs"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <MessageSquare
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isActive ? "text-blue-200" : "text-slate-400"
                      }`}
                    />
                    <span className="truncate font-medium">{s.title}</span>
                  </div>
                  <button
                    type="button"
                    title="Xóa phiên"
                    onClick={(e) => handleDeleteSession(e, s)}
                    className={`rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 ${
                      isActive
                        ? "text-blue-200 hover:bg-blue-900 hover:text-white"
                        : "text-slate-400 hover:bg-slate-200 hover:text-[#EF4444]"
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="flex-1 space-y-1.5 overflow-y-auto px-2.5 pb-2">
          {savedQueries.length === 0 ? (
            <p className="px-2 py-3 text-xs leading-relaxed text-slate-400">
              Chưa có truy vấn yêu thích nào. Hãy bấm <strong>Lưu & Ghim</strong>{" "}
              trên Canvas dữ liệu để lưu lại.
            </p>
          ) : (
            savedQueries.map((sq) => (
              <div
                key={sq.id}
                onClick={() => void sendMessage(sq.question)}
                title={`Chạy lại: ${sq.question}`}
                className="group cursor-pointer rounded-lg border border-slate-200/80 bg-[#F8FAFC] px-2.5 py-2 text-xs transition-colors hover:border-indigo-300 hover:bg-[#EEF2FF]/40"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Pin
                      className={`h-3 w-3 shrink-0 ${
                        sq.is_pinned ? "text-[#4338CA]" : "text-slate-300"
                      }`}
                    />
                    <span className="truncate font-semibold text-slate-800">
                      {sq.title}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      title={sq.is_pinned ? "Bỏ ghim Dashboard" : "Ghim lên Dashboard"}
                      onClick={(e) => void handleToggleSavedPin(e, sq)}
                      className="rounded p-0.5 text-slate-400 hover:bg-indigo-100 hover:text-[#4338CA]"
                    >
                      {sq.is_pinned ? (
                        <PinOff className="h-3 w-3" />
                      ) : (
                        <Pin className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      title="Xóa truy vấn đã lưu"
                      onClick={(e) => void handleDeleteSavedQuery(e, sq)}
                      className="rounded p-0.5 text-slate-400 hover:bg-red-100 hover:text-[#EF4444]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">
                  {sq.question}
                </p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );

  return (
    <AppShell
      user={user}
      fullHeight
      title={
        activeSession
          ? activeSession.title
          : "Trợ lý Phân tích Kinh doanh (BI Copilot)"
      }
      subtitle="Dữ liệu 12 tháng · Biểu đồ động, bảng số liệu & câu lệnh SQL kiểm chứng"
      sidebarExtra={sidebarHistorySlot}
      headerActions={
        <div className="flex items-center gap-2">
          {activeCanvasMessage && !canvasVisible && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCanvasVisible(true)}
              className="hidden lg:inline-flex"
            >
              <PanelLeftOpen className="mr-1.5 h-3.5 w-3.5 text-[#1E40AF]" />
              Mở Canvas dữ liệu
            </Button>
          )}
          <Badge
            variant="outline"
            className="hidden sm:inline-flex gap-1.5 border-indigo-200 bg-[#EEF2FF] text-xs font-medium text-[#4338CA]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#6366F1]" />
            Chat SQL + RAG KPI
          </Badge>
        </div>
      }
    >
      {/* Mobile / Tablet Pane Switcher (when Canvas has data) */}
      {activeCanvasMessage && (
        <div className="flex shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-4 py-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobilePane("chat")}
            className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
              mobilePane === "chat"
                ? "bg-[#6366F1] text-white"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            Hội thoại AI
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("canvas")}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
              mobilePane === "canvas"
                ? "bg-[#1E40AF] text-white"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Canvas Dữ liệu
          </button>
        </div>
      )}

      {/* SPLIT-WORKSPACE BODY: Main Data Canvas (Left ~58%) + AI Assistant (Right ~42%) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT PANE: LIVE DATA CANVAS */}
        {showSplitCanvas && (
          <section
            className={`${
              mobilePane === "canvas" ? "flex w-full" : "hidden"
            } lg:flex lg:w-[58%] xl:w-[60%] min-w-0 flex-col border-r border-slate-200`}
          >
            <AnalyticsCanvas
              message={activeCanvasMessage}
              onClose={() => setCanvasVisible(false)}
              onSaved={(item) =>
                setSavedQueries((prev) => [
                  item,
                  ...prev.filter((q) => q.id !== item.id),
                ])
              }
            />
          </section>
        )}

        {/* RIGHT PANE: AI ASSISTANT CHAT */}
        <section
          className={`${
            showSplitCanvas && mobilePane === "canvas" ? "hidden lg:flex" : "flex"
          } min-w-0 flex-1 flex-col bg-[#F8FAFC]`}
        >
          {/* Messages Scroll Area */}
          <div className="flex-1 overflow-y-auto px-4 py-5 md:px-6">
            <div
              className={`mx-auto space-y-4 ${
                showSplitCanvas ? "max-w-2xl" : "max-w-4xl"
              }`}
            >
              {loadingSession ? (
                <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-[#1E40AF]" />
                  Đang tải lịch sử hội thoại...
                </div>
              ) : messages.length === 0 ? (
                <div className="space-y-6 py-10 text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#1E40AF] to-[#6366F1] text-white shadow-sm">
                    <Bot className="h-7 w-7" />
                  </div>
                  <div className="space-y-2">
                    <Badge className="bg-[#EEF2FF] text-[#4338CA] hover:bg-[#EEF2FF] font-mono text-[11px]">
                      Blitz AI · {user.tenant_name}
                    </Badge>
                    <h2 className="text-xl font-bold text-[#0F172A] sm:text-2xl">
                      Hỏi bất kỳ chỉ tiêu kinh doanh nào
                    </h2>
                    <p className="mx-auto max-w-lg text-sm leading-relaxed text-slate-500">
                      Đặt câu hỏi bằng tiếng Việt để nhận bảng số liệu thật,
                      biểu đồ tương tác trên Live Canvas và câu lệnh SQL đối
                      chiếu minh bạch.
                    </p>
                  </div>

                  {/* 4 Prompt Suggestions */}
                  <div className="mx-auto grid max-w-3xl gap-3 text-left sm:grid-cols-2">
                    {suggestions.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        disabled={sending}
                        onClick={() => void sendMessage(item.prompt)}
                        className="group rounded-xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition-colors duration-200 hover:border-[#6366F1] hover:bg-[#EEF2FF]/30"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#1E40AF] group-hover:text-[#4338CA]">
                            {item.label}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 group-hover:bg-[#EEF2FF] group-hover:text-[#4338CA]">
                            {item.tag}
                          </span>
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
                          {item.prompt}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <MessageCard
                    key={msg.id}
                    message={msg}
                    disabled={sending}
                    compactInSplit={showSplitCanvas}
                    isPinnedOnCanvas={activeCanvasMessage?.id === msg.id}
                    onPinToCanvas={handlePinToCanvas}
                    onRetry={(q) => void sendMessage(q)}
                  />
                ))
              )}

              {/* AI-Native 3-dot Pulse Typing Indicator */}
              {sending && (
                <div className="flex items-start gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#1E40AF] to-[#6366F1] text-white">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div className="flex items-center gap-3 rounded-2xl rounded-tl-sm border border-slate-200 border-l-4 border-l-[#6366F1] bg-white px-4 py-3 text-xs text-slate-600 shadow-2xs">
                    <div className="flex items-center gap-1" aria-hidden="true">
                      <span
                        className="animate-typing-dot h-2 w-2 rounded-full bg-[#6366F1]"
                        style={{ animationDelay: "0ms" }}
                      />
                      <span
                        className="animate-typing-dot h-2 w-2 rounded-full bg-[#6366F1]"
                        style={{ animationDelay: "180ms" }}
                      />
                      <span
                        className="animate-typing-dot h-2 w-2 rounded-full bg-[#6366F1]"
                        style={{ animationDelay: "360ms" }}
                      />
                    </div>
                    <span>
                      Đang lập kế hoạch truy vấn, kiểm soát SQL & dựng biểu đồ...
                    </span>
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          </div>

          {/* Sticky Bottom Prompt Input */}
          <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 md:px-6">
            <form
              onSubmit={handleSubmit}
              className={`mx-auto flex items-end gap-2 ${
                showSplitCanvas ? "max-w-2xl" : "max-w-4xl"
              }`}
            >
              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={sending}
                placeholder="Hỏi bất kỳ chỉ tiêu kinh doanh nào (Enter để gửi, Shift+Enter xuống dòng)..."
                className="min-h-12 flex-1 resize-none rounded-xl border border-slate-300 bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-slate-400 transition-colors focus:border-[#6366F1] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#6366F1]/20 disabled:opacity-60"
              />
              <Button
                type="submit"
                variant="ai"
                size="lg"
                disabled={sending || !input.trim()}
                className="h-12 rounded-xl px-4 text-sm font-semibold"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <span className="hidden sm:inline">Gửi</span>
                    <SendHorizontal className="h-4 w-4 sm:ml-1.5" />
                  </>
                )}
              </Button>
            </form>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
