import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AiPlanCard } from "./AiPlanCard";
import { IconBot, IconSend, IconTrash, IconX } from "./Icons";
import { ApiError } from "../services/api";
import {
  getHermesStatus,
  sendHermesMessage,
  type HermesChatTurn,
  type HermesStatus,
} from "../services/hermesApi";
import {
  parseAiPlanFromText,
  stripPlanBlockFromText,
  type AiBudgetPlan,
} from "../utils/aiPlanManager";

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
  "Analisis pengeluaranku bulan ini",
  "Sisa jatah belanja harianku aman?",
  "Buatkan rencana tabungan HP 6 juta 6 bulan + JSON",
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

export function FloatingBotChat() {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<HermesStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [sessionId, setSessionId] = useState<string>(() => getOrCreateSessionId());
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadSavedMessages());
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Halaman /dashboard dan /transactions punya tombol floating (+) di kanan bawah
  const hasPlusFab = pathname === "/dashboard" || pathname === "/transactions";

  // Sembunyikan floating bot saat sudah berada di halaman penuh /assistant
  const hidden = pathname === "/assistant";

  useEffect(() => {
    if (!open || hidden) return;
    setMessages(loadSavedMessages());
    setCheckingStatus(true);
    void getHermesStatus()
      .then((res) => setStatus(res))
      .catch(() =>
        setStatus({
          configured: false,
          online: false,
          model: "finance",
          latencyMs: null,
          reason: "Tidak dapat mengecek status Hermes.",
        })
      )
      .finally(() => setCheckingStatus(false));

    const timer = setTimeout(() => inputRef.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, [open, hidden]);

  useEffect(() => {
    if (!open) return;
    try {
      sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // Abaikan jika storage penuh
    }
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending, open]);

  if (hidden) return null;

  function handleReset() {
    const nextSession = `web-${Date.now().toString(36)}`;
    setSessionId(nextSession);
    setMessages([]);
    setErrorMsg(null);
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

    setErrorMsg(null);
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
        setErrorMsg(err.message);
        if (err.fallbackRecommended || err.status === 503 || err.status === 504) {
          setStatus((prev) =>
            prev
              ? { ...prev, online: false, reason: err.message }
              : { configured: true, online: false, model: "finance", latencyMs: null, reason: err.message }
          );
        }
      } else {
        setErrorMsg("Gagal terhubung ke Hermes AI. Pastikan koneksi internet aktif.");
      }
    } finally {
      setSending(false);
    }
  }

  const fabPositionClass = hasPlusFab
    ? "bottom-[calc(9.25rem+env(safe-area-inset-bottom))] right-4 md:bottom-[6.25rem] md:right-8"
    : "bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 md:bottom-8 md:right-8";

  return (
    <>
      {/* Floating Bot Button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Tutup chat Hermes AI" : "Chat dengan Hermes AI"}
        title="Chat dengan Hermes AI"
        className={`fixed ${fabPositionClass} z-20 flex h-14 w-14 items-center justify-center rounded-full border-2 border-ledger-500 bg-paper-card text-ledger-600 shadow-card transition-all hover:scale-105 hover:bg-ledger-50 active:scale-95`}
      >
        {open ? <IconX width={22} height={22} /> : <IconBot width={24} height={24} />}
        {!open && (
          <span
            aria-hidden="true"
            className={`absolute right-1 top-1 h-3 w-3 rounded-full border-2 border-paper-card ${
              status?.online === false ? "bg-rust-500" : "bg-emerald-500"
            }`}
          />
        )}
      </button>

      {/* Floating AI Chat Popup */}
      {open && (
        <div
          role="dialog"
          aria-label="Chat Hermes AI"
          className="fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-40 flex h-[min(540px,74dvh)] flex-col overflow-hidden rounded-2xl border border-paper-line bg-paper-card shadow-2xl md:inset-x-auto md:bottom-8 md:right-24 md:w-[400px]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 bg-ledger-600 px-4 py-3 text-white">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/20">
                <IconBot width={18} height={18} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold leading-tight">Hermes Finance AI</p>
                <p className="flex items-center gap-1.5 text-[11px] text-white/85">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      checkingStatus
                        ? "bg-white/60 animate-pulse"
                        : status?.online
                          ? "bg-emerald-300"
                          : "bg-amber-300"
                    }`}
                  />
                  <span>
                    {checkingStatus
                      ? "Mengecek koneksi..."
                      : status?.online
                        ? `Online${status.latencyMs ? ` (${status.latencyMs}ms)` : ""}`
                        : "Offline — PC sedang mati"}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleReset}
                  title="Mulai chat baru"
                  className="rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white"
                >
                  <IconTrash width={15} height={15} />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate("/assistant");
                }}
                className="rounded-lg bg-white/15 px-2 py-1 text-[11px] font-medium text-white hover:bg-white/25"
              >
                Layar Penuh
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Tutup chat"
                className="rounded-lg p-1.5 text-white/85 hover:bg-white/15 hover:text-white"
              >
                <IconX width={17} height={17} />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto bg-paper/40 p-3.5">
            {messages.length === 0 ? (
              <div className="my-auto flex flex-col items-center text-center px-2">
                <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl border border-ledger-200 bg-ledger-50 text-ledger-600">
                  <IconBot width={21} height={21} />
                </div>
                <p className="text-sm font-semibold text-ink">Mulai ngobrol dengan Hermes</p>
                <p className="mt-1 text-xs text-ink-faint">
                  Tanya saldo, analisis pengeluaran bulan ini, atau minta susunkan target tabungan.
                </p>
                <div className="mt-3.5 flex w-full flex-col gap-1.5">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSend(q)}
                      className="rounded-xl border border-paper-line bg-white px-3 py-2 text-left text-xs text-ink-soft transition-colors hover:border-ledger-300 hover:bg-ledger-50/60 hover:text-ink disabled:opacity-50"
                    >
                      {q}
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
                    className={`max-w-[88%] rounded-2xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                      msg.role === "user"
                        ? "bg-ledger-600 text-white rounded-br-sm"
                        : "border border-paper-line bg-white text-ink rounded-bl-sm shadow-2xs"
                    }`}
                  >
                    {msg.content}
                    {msg.role === "assistant" && msg.plan && (
                      <AiPlanCard plan={msg.plan} onApplied={() => setOpen(false)} />
                    )}
                  </div>
                  {msg.role === "assistant" && msg.elapsedMs && (
                    <span className="mt-0.5 px-1 text-[10px] text-ink-faint">
                      {(msg.elapsedMs / 1000).toFixed(1)} dtk
                    </span>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div className="flex items-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm border border-paper-line bg-white px-3 py-2 text-xs text-ink-soft">
                  <span className="h-2 w-2 rounded-full bg-ledger-500 animate-ping" />
                  <span>Hermes sedang mengetik...</span>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl border border-rust-200 bg-rust-50 px-3 py-2 text-xs text-rust-800">
                <p>{errorMsg}</p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    navigate("/assistant");
                  }}
                  className="mt-1.5 font-semibold text-rust-700 underline"
                >
                  Buka halaman Asisten (Kalkulator Offline) →
                </button>
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex items-end gap-2 border-t border-paper-line bg-white p-2.5"
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Ketik pesan ke Hermes AI..."
              disabled={sending}
              className="max-h-24 min-h-[38px] flex-1 resize-none rounded-xl border border-paper-line bg-paper/50 px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-ledger-500 focus:bg-white focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Kirim pesan"
              className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl bg-ledger-600 text-white transition-colors hover:bg-ledger-700 disabled:opacity-40"
            >
              <IconSend width={16} height={16} />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
