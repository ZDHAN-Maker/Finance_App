import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireUser } from "../_lib/auth.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const ctx = await requireUser(req, res);
  if (!ctx) return;
  const { supabase, appUser } = ctx;

  if (req.method === "GET") {
    let monthlyBudgetLimit: number | null = null;
    let monthlyJajanBudget: number | null = null;
    let startingBalance = 0;

    // Query kolom opsional secara aman (tetap jalan walau migrasi 0003 belum dijalankan)
    const { data: extra } = await supabase
      .from("users")
      .select("monthly_budget_limit, monthly_jajan_budget, starting_balance")
      .eq("id", appUser.id)
      .maybeSingle();

    if (extra) {
      monthlyBudgetLimit =
        extra.monthly_budget_limit !== null && extra.monthly_budget_limit !== undefined
          ? Number(extra.monthly_budget_limit)
          : null;
      monthlyJajanBudget =
        extra.monthly_jajan_budget !== null && extra.monthly_jajan_budget !== undefined
          ? Number(extra.monthly_jajan_budget)
          : null;
      startingBalance = Number(extra.starting_balance ?? 0);
    }

    res.status(200).json({
      data: {
        id: appUser.id,
        name: appUser.name,
        telegram_connected: appUser.telegram_id !== null,
        monthly_budget_limit: monthlyBudgetLimit,
        monthly_jajan_budget: monthlyJajanBudget,
        starting_balance: startingBalance,
      },
    });
    return;
  }

  if (req.method === "PUT") {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updates: Record<string, number | null> = {};

    if (body.monthly_budget_limit !== undefined) {
      const val = Number(body.monthly_budget_limit);
      updates.monthly_budget_limit = Number.isFinite(val) && val >= 0 ? val : null;
    }
    if (body.monthly_jajan_budget !== undefined) {
      const val = Number(body.monthly_jajan_budget);
      updates.monthly_jajan_budget = Number.isFinite(val) && val >= 0 ? val : null;
    }
    if (body.starting_balance !== undefined) {
      const val = Number(body.starting_balance);
      updates.starting_balance = Number.isFinite(val) ? val : 0;
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: "BadRequest", message: "Tidak ada data yang diperbarui." });
      return;
    }

    const { error } = await supabase.from("users").update(updates).eq("id", appUser.id);
    if (error) {
      // Jika kolom migrasi 0003 belum ada, kembalikan status tersimpan lokal agar tidak memblokir UI
      if (error.message.includes("column") || error.code === "42703") {
        res.status(200).json({
          data: { ...updates, synced_to_db: false },
          message: "Disimpan lokal (jalankan migrasi 0003 di Supabase untuk sinkronisasi cloud).",
        });
        return;
      }
      res.status(500).json({ error: "DatabaseError", message: error.message });
      return;
    }

    res.status(200).json({ data: { ...updates, synced_to_db: true } });
    return;
  }

  res.setHeader("Allow", "GET, PUT");
  res.status(405).json({ error: "MethodNotAllowed" });
}
