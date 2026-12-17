import type { SupabaseClient } from "@supabase/supabase-js";
import { currentMonthKey, formatRupiah, monthKeyToRange } from "./format.js";

export type HermesErrorCode =
  | "AGENT_NOT_CONFIGURED"
  | "AGENT_OFFLINE"
  | "AGENT_TIMEOUT"
  | "AGENT_AUTH_ERROR"
  | "AGENT_ERROR";

export class HermesError extends Error {
  code: HermesErrorCode;
  status: number;

  constructor(code: HermesErrorCode, message: string, status = 503) {
    super(message);
    this.name = "HermesError";
    this.code = code;
    this.status = status;
  }
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface FinanceContextSnapshot {
  monthKey: string;
  balance: number;
  monthIncome: number;
  monthExpense: number;
  monthlyBudgetLimit: number | null;
  monthlyJajanBudget: number | null;
  goalsCount: number;
  promptText: string;
}

export interface HermesHealthResult {
  configured: boolean;
  online: boolean;
  model: string;
  latencyMs: number | null;
  reason?: string;
}

export interface HermesChatParams {
  userId: string;
  message: string;
  history?: ChatTurn[];
  contextText: string;
  sessionId?: string;
}

export interface HermesChatResult {
  reply: string;
  model: string;
  elapsedMs: number;
}

interface HermesConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

function readHermesConfig(): HermesConfig | null {
  const rawUrl = (process.env.HERMES_API_URL ?? "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.HERMES_API_KEY ?? "").trim();
  if (!rawUrl || !apiKey) return null;

  const model = (process.env.HERMES_MODEL ?? "finance").trim() || "finance";
  const parsedTimeout = Number(process.env.HERMES_TIMEOUT_MS ?? 45000);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout >= 3000 ? parsedTimeout : 45000;

  return { baseUrl: rawUrl, apiKey, model, timeoutMs };
}

function extractCategoryName(raw: unknown): string {
  if (!raw) return "Lainnya";
  if (Array.isArray(raw)) {
    const first = raw[0] as { name?: unknown } | undefined;
    return typeof first?.name === "string" && first.name ? first.name : "Lainnya";
  }
  const obj = raw as { name?: unknown };
  return typeof obj.name === "string" && obj.name ? obj.name : "Lainnya";
}

/**
 * Mengambil ringkasan keuangan real-time milik user dari Supabase (read-only)
 * untuk disisipkan ke konteks sistem Hermes Agent.
 */
export async function buildUserFinanceContext(
  supabase: SupabaseClient,
  userId: string,
  userName?: string | null
): Promise<FinanceContextSnapshot> {
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const monthKey = currentMonthKey(now);
  const { start, end } = monthKeyToRange(monthKey);
  const lastDayOfMonth = Number(end.slice(8, 10)) || 30;
  const remainingDaysInMonth = Math.max(1, lastDayOfMonth - now.getDate() + 1);

  const [userExtraRes, allTxRes, monthTxRes, recentTxRes, goalsRes] = await Promise.all([
    supabase
      .from("users")
      .select("monthly_budget_limit, monthly_jajan_budget, starting_balance")
      .eq("id", userId)
      .maybeSingle(),
    supabase.from("transactions").select("type, amount").eq("user_id", userId),
    supabase
      .from("transactions")
      .select("type, amount, categories(name)")
      .eq("user_id", userId)
      .gte("transaction_date", start)
      .lte("transaction_date", end),
    supabase
      .from("transactions")
      .select("type, amount, description, transaction_date, categories(name)")
      .eq("user_id", userId)
      .order("transaction_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(8),
    supabase
      .from("savings_goals")
      .select("name, target_amount, current_amount, deadline, recurring_amount, recurring_day")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(6),
  ]);

  const userExtra = userExtraRes.error ? null : userExtraRes.data;
  const startingBalance = Number(userExtra?.starting_balance ?? 0) || 0;
  const monthlyBudgetLimit =
    userExtra?.monthly_budget_limit !== null && userExtra?.monthly_budget_limit !== undefined
      ? Number(userExtra.monthly_budget_limit)
      : null;
  const monthlyJajanBudget =
    userExtra?.monthly_jajan_budget !== null && userExtra?.monthly_jajan_budget !== undefined
      ? Number(userExtra.monthly_jajan_budget)
      : null;

  let allIncome = 0;
  let allExpense = 0;
  for (const row of allTxRes.data ?? []) {
    const amt = Number(row.amount) || 0;
    if (row.type === "income") allIncome += amt;
    else allExpense += amt;
  }
  const balance = startingBalance + allIncome - allExpense;

  let monthIncome = 0;
  let monthExpense = 0;
  const categoryTotals = new Map<string, number>();
  for (const row of monthTxRes.data ?? []) {
    const amt = Number(row.amount) || 0;
    if (row.type === "income") {
      monthIncome += amt;
    } else {
      monthExpense += amt;
      const cat = extractCategoryName(row.categories);
      categoryTotals.set(cat, (categoryTotals.get(cat) ?? 0) + amt);
    }
  }

  const topCategories = Array.from(categoryTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, amt]) => `${name}: ${formatRupiah(amt)}`);

  const recentLines = (recentTxRes.data ?? []).map((tx) => {
    const sign = tx.type === "income" ? "+" : "-";
    const cat = extractCategoryName(tx.categories);
    const desc = (tx.description ?? "").trim() || cat;
    return `- ${tx.transaction_date} | ${sign}${formatRupiah(Number(tx.amount) || 0)} | ${cat} (${desc.slice(0, 60)})`;
  });

  const goals = goalsRes.error ? [] : (goalsRes.data ?? []);
  const goalLines = goals.map((g) => {
    const target = Number(g.target_amount ?? 0);
    const current = Number(g.current_amount ?? 0);
    const pct = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 0;
    const recurring = Number(g.recurring_amount ?? 0);
    const recurringNote = recurring > 0 ? `, auto-save ${formatRupiah(recurring)}/bln tgl ${g.recurring_day}` : "";
    return `- ${g.name}: ${formatRupiah(current)} / ${formatRupiah(target)} (${pct}%), deadline ${g.deadline}${recurringNote}`;
  });

  const budgetLines: string[] = [];
  if (monthlyBudgetLimit && monthlyBudgetLimit > 0) {
    const remainingBudget = monthlyBudgetLimit - monthExpense;
    const dailyAllowance = Math.max(0, Math.floor(remainingBudget / remainingDaysInMonth));
    budgetLines.push(
      `Batas pengeluaran bulanan: ${formatRupiah(monthlyBudgetLimit)} (sisa ${formatRupiah(remainingBudget)}, panduan harian tersisa ~${formatRupiah(dailyAllowance)}/hari untuk ${remainingDaysInMonth} hari ke depan)`
    );
  } else {
    budgetLines.push("Batas pengeluaran bulanan: belum diatur");
  }
  if (monthlyJajanBudget && monthlyJajanBudget > 0) {
    budgetLines.push(`Jatah jajan bulanan: ${formatRupiah(monthlyJajanBudget)}`);
  }

  const promptText = [
    `[KONTEKS KEUANGAN PENGGUNA - READ ONLY]`,
    `Tanggal hari ini: ${todayIso} (Bulan aktif: ${monthKey}, sisa ${remainingDaysInMonth} hari di bulan ini)`,
    userName ? `Nama pengguna: ${userName}` : null,
    `Saldo total saat ini: ${formatRupiah(balance)} (saldo awal: ${formatRupiah(startingBalance)})`,
    `Ringkasan bulan ${monthKey}: Pemasukan ${formatRupiah(monthIncome)} | Pengeluaran ${formatRupiah(monthExpense)} | Arus kas bersih ${formatRupiah(monthIncome - monthExpense)}`,
    ...budgetLines,
    `Top kategori pengeluaran bulan ini: ${topCategories.length > 0 ? topCategories.join("; ") : "belum ada pengeluaran"}`,
    `Target tabungan aktif (${goals.length}):\n${goalLines.length > 0 ? goalLines.join("\n") : "- Belum ada target tabungan"}`,
    `Transaksi terakhir:\n${recentLines.length > 0 ? recentLines.join("\n") : "- Belum ada transaksi"}`,
    `Gunakan data nyata di atas untuk menjawab pertanyaan pengguna. Jangan mengarang angka yang tidak ada di data.`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    monthKey,
    balance,
    monthIncome,
    monthExpense,
    monthlyBudgetLimit,
    monthlyJajanBudget,
    goalsCount: goals.length,
    promptText,
  };
}

/**
 * Mengecek apakah Hermes Gateway di PC/tunnel sedang online dan dapat dijangkau.
 */
export async function checkHermesHealth(): Promise<HermesHealthResult> {
  const cfg = readHermesConfig();
  if (!cfg) {
    return {
      configured: false,
      online: false,
      model: "finance",
      latencyMs: null,
      reason: "HERMES_API_URL atau HERMES_API_KEY belum diatur di server.",
    };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`${cfg.baseUrl}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (!res.ok) {
      return {
        configured: true,
        online: false,
        model: cfg.model,
        latencyMs,
        reason: `Gateway merespons HTTP ${res.status}`,
      };
    }

    return {
      configured: true,
      online: true,
      model: cfg.model,
      latencyMs,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      configured: true,
      online: false,
      model: cfg.model,
      latencyMs: null,
      reason: isAbort
        ? "Koneksi ke Hermes Gateway timeout (PC atau tunnel kemungkinan offline)."
        : "Hermes Gateway tidak dapat dijangkau (PC atau tunnel sedang offline).",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mengirim percakapan ke Hermes Gateway (OpenAI-compatible /v1/chat/completions)
 * dengan isolasi sesi per userId.
 */
export async function chatWithHermes(params: HermesChatParams): Promise<HermesChatResult> {
  const cfg = readHermesConfig();
  if (!cfg) {
    throw new HermesError(
      "AGENT_NOT_CONFIGURED",
      "Integrasi Hermes Agent belum dikonfigurasi di server (HERMES_API_URL / HERMES_API_KEY).",
      503
    );
  }

  const sanitizedHistory = (params.history ?? [])
    .filter(
      (item): item is ChatTurn =>
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim().length > 0
    )
    .slice(-6)
    .map((item) => ({
      role: item.role,
      content: item.content.trim().slice(0, 1500),
    }));

  const messages = [
    { role: "system" as const, content: params.contextText },
    ...sanitizedHistory,
    { role: "user" as const, content: params.message.trim().slice(0, 2000) },
  ];

  const safeSessionSuffix = (params.sessionId ?? "default").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "default";
  const scopedSessionId = `fin-${params.userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12)}-${safeSessionSuffix}`;

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const response = await fetch(`${cfg.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
        "X-Hermes-Session-Id": scopedSessionId,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        stream: false,
      }),
      signal: controller.signal,
    });

    if (response.status === 401 || response.status === 403) {
      throw new HermesError(
        "AGENT_AUTH_ERROR",
        "Autentikasi ke Hermes Gateway ditolak. Periksa HERMES_API_KEY.",
        502
      );
    }

    // Tunnel / upstream offline biasanya mengembalikan 502, 503, 522, 524, atau 530
    if ([502, 503, 522, 524, 530].includes(response.status)) {
      throw new HermesError(
        "AGENT_OFFLINE",
        "Hermes Agent atau Ollama di PC sedang offline. Pastikan aplikasi Ollama & Hermes aktif di PC, atau gunakan Kalkulator Cepat.",
        503
      );
    }

    if (!response.ok) {
      throw new HermesError(
        "AGENT_ERROR",
        `Hermes Gateway mengembalikan error (HTTP ${response.status}).`,
        502
      );
    }

    const payload = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };

    const reply = payload?.choices?.[0]?.message?.content?.trim();
    if (!reply) {
      throw new HermesError(
        "AGENT_ERROR",
        "Hermes Agent tidak mengembalikan teks jawaban.",
        502
      );
    }

    return {
      reply,
      model: payload.model || cfg.model,
      elapsedMs: Date.now() - startedAt,
    };
  } catch (err) {
    if (err instanceof HermesError) throw err;

    if (err instanceof Error && err.name === "AbortError") {
      throw new HermesError(
        "AGENT_TIMEOUT",
        "Hermes Agent terlalu lama merespons. Coba tanyakan lebih singkat atau gunakan Kalkulator Anggaran Cepat.",
        504
      );
    }

    throw new HermesError(
      "AGENT_OFFLINE",
      "Tidak dapat terhubung ke Hermes Agent (pastikan PC, Ollama, Hermes, dan Tailscale Funnel aktif).",
      503
    );
  } finally {
    clearTimeout(timer);
  }
}
