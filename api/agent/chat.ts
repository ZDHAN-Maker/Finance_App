import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireUser } from "../_lib/auth.js";
import {
  buildUserFinanceContext,
  chatWithHermes,
  checkHermesHealth,
  HermesError,
  type ChatTurn,
} from "../_lib/hermes.js";

function parseHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: ChatTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if ((rec.role === "user" || rec.role === "assistant") && typeof rec.content === "string") {
      const content = rec.content.trim();
      if (content) turns.push({ role: rec.role, content });
    }
  }
  return turns;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    res.status(405).json({ error: "MethodNotAllowed" });
    return;
  }

  const ctx = await requireUser(req, res);
  if (!ctx) return;
  const { supabase, appUser } = ctx;

  // GET /api/agent/chat -> cek status online/offline Hermes Gateway
  if (req.method === "GET") {
    const health = await checkHermesHealth();
    res.status(200).json({ data: health });
    return;
  }

  // POST /api/agent/chat -> kirim pesan ke Hermes Agent dengan konteks keuangan user
  const body = (req.body ?? {}) as Record<string, unknown>;
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!message) {
    res.status(400).json({
      error: "BadRequest",
      message: "Pesan tidak boleh kosong.",
    });
    return;
  }

  if (message.length > 2000) {
    res.status(400).json({
      error: "BadRequest",
      message: "Pesan terlalu panjang (maksimal 2.000 karakter).",
    });
    return;
  }

  const history = parseHistory(body.history);
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : undefined;

  try {
    const financeContext = await buildUserFinanceContext(supabase, appUser.id, appUser.name);

    const result = await chatWithHermes({
      userId: appUser.id,
      message,
      history,
      contextText: financeContext.promptText,
      sessionId,
    });

    res.status(200).json({
      data: {
        reply: result.reply,
        model: result.model,
        elapsedMs: result.elapsedMs,
        contextMeta: {
          monthKey: financeContext.monthKey,
          balance: financeContext.balance,
          monthIncome: financeContext.monthIncome,
          monthExpense: financeContext.monthExpense,
          goalsCount: financeContext.goalsCount,
        },
      },
    });
  } catch (err) {
    if (err instanceof HermesError) {
      res.status(err.status).json({
        error: err.code,
        message: err.message,
        fallbackRecommended: err.code === "AGENT_OFFLINE" || err.code === "AGENT_TIMEOUT",
      });
      return;
    }

    res.status(500).json({
      error: "InternalError",
      message: "Terjadi kesalahan saat memproses permintaan ke Hermes Agent.",
    });
  }
}
