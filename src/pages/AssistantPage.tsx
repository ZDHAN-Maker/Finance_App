import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Layout } from "../components/Layout";
import { AiPlanCard } from "../components/AiPlanCard";
import { MlBudgetPlannerTab } from "../components/MlBudgetPlannerTab";
import {
  IconAlert,
  IconCheck,
  IconCpu,
  IconSend,
  IconSparkle,
  IconTrash,
} from "../components/Icons";
import { ApiError, api } from "../services/api";
import {
  getHermesStatus,
  sendHermesMessage,
  type HermesChatTurn,
  type HermesStatus,
} from "../services/hermesApi";
import type { MlBudgetRecommendation } from "../services/smartBudgetEngine";
import { useTransactions } from "../hooks/useTransactions";
import { useSavingsGoals } from "../hooks/useSavingsGoals";
import {
  parseAiPlanFromText,
  stripPlanBlockFromText,
  type AiBudgetPlan,
} from "../utils/aiPlanManager";
import { formatRupiah } from "../utils/formatCurrency";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  elapsedMs?: number;
  plan?: AiBudgetPlan | null;
}

const CHAT_STORAGE_KEY = "kas-hermes-chat-v1";
const SESSION_STORAGE_KEY = "kas-hermes-session-id-v1";

const QUICK_PROMPTS = [
  "Analisis pengeluaranku bulan ini, kategori apa yang paling boros?",
  "Apakah sisa batas belanja harianku masih aman untuk minggu ini?",
  "Buatkan rencana tabungan beli HP Rp 6 juta dalam 6 bulan beserta blok JSON anggarannya.",
  "Review progress semua target tabungan aktif saya sekarang.",
];

function getOrCreateSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing) return existing;
    const next = `web-${Date.now().toString(36)}`;
    sessionStorage.setItem(SESSION_STORAGE_KEY, next);
    return next;
  } catch {
    return `web-${Date.now().toString(36)}`;
  }
}

function loadSavedMessages(): ChatMessage[] {
  try {
    const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ChatMessage[]) : [];
  } catch {
    return [];
  }
}

export function AssistantPage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<"chat" | "calculator">("chat");
  const [status, setStatus] = useState<HermesStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);

  const [sessionId, setSessionId] = useState<string>(() => getOrCreateSessionId());
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadSavedMessages());
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    showFallbackCta: boolean;
  } | null>(null);
  const [appliedToast, setAppliedToast] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);

  // Data untuk tab fallback Kalkulator Cepat (ML lokal)
  const currentMonth = new Date().toISOString().slice(0, 7);
  const { transactions } = useTransactions({ month: currentMonth });
  const { goals, addGoal } = useSavingsGoals();

  const monthlyIncome = transactions
    .filter((tx) => tx.type === "income")
    .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);

  async function refreshStatus() {
    setCheckingStatus(true);
    try {
      const next = await getHermesStatus();
      setStatus(next);
    } catch {
      setStatus({
        configured: false,
        online: false,
        model: "finance",
        latencyMs: null,
        reason: "Gagal memeriksa status API server.",
      });
    } finally {
      setCheckingStatus(false);
    }
  }

  useEffect(() => {
    void refreshStatus();
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // Abaikan jika storage penuh
    }
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  function handleResetChat() {
    const nextSession = `web-${Date.now().toString(36)}`;
    setSessionId(nextSession);
    setMessages([]);
    setErrorBanner(null);
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, nextSession);
      sessionStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // Abaikan
    }
  }

  async function handleSend(promptOverride?: string) {
    const text = (promptOverride ?? input).trim();
    if (!text || sending) return;

    setErrorBanner(null);
    setInput("");

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };

    const historyForApi: HermesChatTurn[] = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await sendHermesMessage({
        message: text,
        history: historyForApi,
        sessionId,
      });

      const parsedPlan = parseAiPlanFromText(res.reply);
      const cleanText = parsedPlan ? stripPlanBlockFromText(res.reply) : res.reply;

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: cleanText || "Berikut rancangan keuangan yang saya rekomendasikan:",
        createdAt: new Date().toISOString(),
        elapsedMs: res.elapsedMs,
        plan: parsedPlan,
      };

      setMessages((prev) => [...prev, assistantMsg]);
      setStatus((prev) =>
        prev
          ? { ...prev, online: true, latencyMs: res.elapsedMs }
          : { configured: true, online: true, model: res.model, latencyMs: res.elapsedMs }
      );
    } catch (err) {
      if (err instanceof ApiError) {
        const isOfflineOrTimeout =
          err.fallbackRecommended ||
          err.code === "AGENT_OFFLINE" ||
          err.code === "AGENT_TIMEOUT" ||
          err.status === 503 ||
          err.status === 504;

        if (isOfflineOrTimeout) {
          setStatus((prev) =>
            prev
              ? { ...prev, online: false, reason: err.message }
              : { configured: true, online: false, model: "finance", latencyMs: null, reason: err.message }
          );
        }

        setErrorBanner({
          message: err.message,
          showFallbackCta: isOfflineOrTimeout,
        });
      } else {
        setErrorBanner({
          message: "Gagal mengirim pesan ke Hermes Agent. Periksa koneksi internet kamu.",
          showFallbackCta: true,
        });
      }
    } finally {
      setSending(false);
    }
  }

  async function handleApplyMlPlan(result: MlBudgetRecommendation) {
    await addGoal({
      name: result.breakdown.itemName,
      targetAmount: result.breakdown.targetPrice,
      currentAmount: 0,
      deadline: result.breakdown.deadlineDate,
      reminderDays: 7,
      recurringAmount: result.breakdown.targetSavingsMonthly,
      recurringDay: 25,
    });

    if (typeof window !== "undefined") {
      localStorage.setItem("kas-budget-limit", String(result.monthlyBudgetLimit));
      localStorage.setItem("kas-jajan-budget", String(result.breakdown.jajanMonthly));
    }

    void api
      .put("/auth/me", {
        monthly_budget_limit: result.monthlyBudgetLimit,
        monthly_jajan_budget: result.breakdown.jajanMonthly,
      })
      .catch(() => {});

    setAppliedToast(
      `Rencana "${result.breakdown.itemName}" diterapkan! Batas harian ${formatRupiah(result.dailyTotalLimit)}/hari aktif di Dashboard.`
    );
  }

  return (
    <Layout>
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-2xl font-semibold text-ink">Asisten Keuangan</h1>
            <span className="rounded-full bg-ledger-50 px-2.5 py-0.5 text-[11px] font-semibold text-ledger-700 border border-ledger-200">
              Hermes AI
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-faint">
            Analisis data keuangan real-time & susun rencana tabungan langsung ke Dashboard.
          </p>
        </div>

        {/* Status badge + Reset */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshStatus()}
            disabled={checkingStatus}
            title={status?.reason || "Klik untuk cek ulang koneksi Hermes"}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              checkingStatus
                ? "border-paper-line bg-paper-card text-ink-faint"
                : status?.online
                  ? "border-ledger-200 bg-ledger-50 text-ledger-700 hover:bg-ledger-100"
                  : "border-rust-200 bg-rust-50 text-rust-700 hover:bg-rust-100"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                checkingStatus
                  ? "bg-ink-faint animate-pulse"
                  : status?.online
                    ? "bg-ledger-500"
                    : "bg-rust-500"
              }`}
            />
            <span>
              {checkingStatus
                ? "Mengecek..."
                : status?.online
                  ? `Hermes Online${status.latencyMs ? ` (${status.latencyMs}ms)` : ""}`
                  : "Hermes Offline"}
            </span>
          </button>

          {activeTab === "chat" && messages.length > 0 && (
            <button
              type="button"
              onClick={handleResetChat}
              title="Mulai percakapan baru"
              className="inline-flex items-center gap-1 rounded-full border border-paper-line bg-paper-card px-2.5 py-1 text-[11px] font-medium text-ink-soft hover:bg-paper-line/50"
            >
              <IconTrash width={12} height={12} />
              <span>Baru</span>
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="mb-4 grid grid-cols-2 gap-1.5 rounded-xl border border-paper-line bg-paper-card p-1">
        <button
          type="button"
          onClick={() => setActiveTab("chat")}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
            activeTab === "chat"
              ? "bg-ledger-600 text-white shadow-2xs"
              : "text-ink-soft hover:text-ink"
          }`}
        >
          <IconSparkle width={14} height={14} />
          <span>Chat Hermes AI</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("calculator")}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
            activeTab === "calculator"
              ? "bg-ledger-600 text-white shadow-2xs"
              : "text-ink-soft hover:text-ink"
          }`}
        >
          <IconCpu width={14} height={14} />
          <span>Kalkulator Cepat (Offline)</span>
        </button>
      </div>

      {appliedToast && (
        <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-ledger-200 bg-ledger-50 px-3.5 py-2.5 text-xs text-ledger-800">
          <div className="flex items-center gap-2">
            <IconCheck width={15} height={15} className="shrink-0 text-ledger-600" />
            <span>{appliedToast}</span>
          </div>
          <button
            type="button"
            onClick={() => navigate("/dashboard")}
            className="shrink-0 font-semibold text-ledger-700 underline hover:text-ledger-900"
          >
            Dashboard →
          </button>
        </div>
      )}

      {activeTab === "calculator" ? (
        <div className="rounded-2xl border border-paper-line bg-paper-card p-4 shadow-2xs">
          <MlBudgetPlannerTab
            transactions={transactions}
            goals={goals}
            defaultMonthlyIncome={monthlyIncome}
            onApply={handleApplyMlPlan}
          />
        </div>
      ) : (
        <div className="flex flex-col rounded-2xl border border-paper-line bg-paper-card shadow-2xs">
          {/* Offline notice bar */}
          {!checkingStatus && status && !status.online && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rust-200/70 bg-rust-50/70 px-4 py-2.5 text-xs text-rust-800 rounded-t-2xl">
              <div className="flex items-center gap-2">
                <IconAlert width={15} height={15} className="shrink-0 text-rust-600" />
                <span>
                  {status.reason ||
                    "Hermes Agent di PC sedang offline. Kamu bisa pakai Kalkulator Cepat tanpa menunggu PC nyala."}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("calculator")}
                className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-rust-700 border border-rust-200 hover:bg-rust-100"
              >
                Buka Kalkulator Cepat
              </button>
            </div>
          )}

          {/* Chat messages container */}
          <div className="flex min-h-[360px] max-h-[58vh] flex-col gap-3 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <div className="my-auto flex flex-col items-center text-center py-4">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-ledger-50 text-ledger-600 border border-ledger-200">
                  <IconSparkle width={22} height={22} />
                </div>
                <h2 className="text-sm font-semibold text-ink">
                  Tanya apa saja soal keuanganmu
                </h2>
                <p className="mt-1 max-w-sm text-xs text-ink-faint">
                  Hermes membaca ringkasan saldo, pengeluaran bulan ini, batas belanja, dan target
                  tabunganmu secara real-time (mode read-only aman).
                </p>

                <div className="mt-4 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSend(prompt)}
                      className="rounded-xl border border-paper-line bg-paper/70 px-3 py-2.5 text-left text-xs text-ink-soft transition-colors hover:border-ledger-300 hover:bg-ledger-50/60 hover:text-ink disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                      msg.role === "user"
                        ? "bg-ledger-600 text-white rounded-br-md"
                        : "border border-paper-line bg-paper/60 text-ink rounded-bl-md"
                    }`}
                  >
                    {msg.content}

                    {msg.role === "assistant" && msg.plan && (
                      <AiPlanCard
                        plan={msg.plan}
                        onApplied={() =>
                          setAppliedToast(
                            `Target "${msg.plan?.goalName}" & batas belanja bulanan berhasil diterapkan!`
                          )
                        }
                      />
                    )}
                  </div>

                  {msg.role === "assistant" && msg.elapsedMs && (
                    <span className="mt-1 px-1 text-[10px] text-ink-faint">
                      Hermes Finance • {(msg.elapsedMs / 1000).toFixed(1)} dtk
                    </span>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div className="flex items-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md border border-paper-line bg-paper/60 px-3.5 py-2.5 text-xs text-ink-soft">
                  <span className="h-2 w-2 rounded-full bg-ledger-500 animate-ping" />
                  <span>Hermes sedang menganalisis data keuanganmu...</span>
                </div>
              </div>
            )}

            {errorBanner && (
              <div className="rounded-xl border border-rust-200 bg-rust-50 px-3.5 py-2.5 text-xs text-rust-800">
                <p className="font-medium">{errorBanner.message}</p>
                {errorBanner.showFallbackCta && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("calculator")}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-rust-700 border border-rust-200 hover:bg-rust-100"
                  >
                    <IconCpu width={12} height={12} />
                    <span>Gunakan Kalkulator Cepat (Offline)</span>
                  </button>
                )}
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          {/* Input composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex items-end gap-2 border-t border-paper-line bg-paper/40 p-3 rounded-b-2xl"
          >
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Tanya saldo, analisis pengeluaran, atau minta buatkan target tabungan..."
              disabled={sending}
              className="max-h-28 min-h-[42px] flex-1 resize-none rounded-xl border border-paper-line bg-white px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-ledger-500 focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Kirim pesan"
              className="inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl bg-ledger-600 text-white transition-colors hover:bg-ledger-700 disabled:opacity-40"
            >
              <IconSend width={17} height={17} />
            </button>
          </form>
        </div>
      )}
    </Layout>
  );
}
