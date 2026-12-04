import { useState } from "react";
import { Layout } from "../components/Layout";
import { MonthPicker } from "../components/MonthPicker";
import { TransactionRow } from "../components/TransactionRow";
import { TransactionFormModal } from "../components/TransactionFormModal";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import { Skeleton } from "../components/Skeleton";
import { IconDownload, IconPlus, IconSearch } from "../components/Icons";
import { useTransactions } from "../hooks/useTransactions";
import { useCategories } from "../hooks/useCategories";
import { useSummary } from "../hooks/useSummary";
import { useSavingsGoals } from "../hooks/useSavingsGoals";
import { currentMonthKey } from "../utils/formatDate";
import { formatRupiah } from "../utils/formatCurrency";
import { calculateJajanBudgetGuide } from "../utils/budgetInsight";
import {
  evaluateAndTriggerBudgetAlerts,
  sendTransactionActivityNotification,
} from "../utils/notificationService";
import { exportMonthlyRecapExcel } from "../utils/excelExport";
import { categoryNameOf, type Transaction } from "../types";
import type { MlBudgetRecommendation } from "../services/smartBudgetEngine";
import { api } from "../services/api";

export function TransactionsPage() {
  const [monthKey, setMonthKey] = useState(currentMonthKey());
  const [categoryId, setCategoryId] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [deleting, setDeleting] = useState<Transaction | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: "info" | "warning" | "over"; text: string } | null>(null);

  const { categories } = useCategories();
  const { goals, addGoal } = useSavingsGoals();
  const { monthly, categoryBreakdown, refetch: refetchSummary } = useSummary(monthKey);
  const { transactions, loading, createTransaction, updateTransaction, deleteTransaction } = useTransactions({
    month: monthKey,
    categoryId: categoryId || undefined,
    search: search || undefined,
  });

  function buildGuideWithExtra(extra?: Parameters<typeof createTransaction>[0]) {
    const savedLimit =
      typeof window !== "undefined" ? Number(localStorage.getItem("kas-budget-limit") ?? "0") : 0;
    const baseIncome = monthly?.total_income ?? 0;
    const baseExpense = monthly?.total_expense ?? 0;
    const extraExpense = extra && extra.type === "expense" ? Number(extra.amount) : 0;
    const extraIncome = extra && extra.type === "income" ? Number(extra.amount) : 0;

    const txList = transactions.map((t) => ({
      type: t.type,
      amount: Number(t.amount),
      transaction_date: t.transaction_date,
      category_name: categoryNameOf(t) ?? categories.find((c) => c.id === t.category_id)?.name ?? null,
    }));

    if (extra) {
      txList.push({
        type: extra.type,
        amount: Number(extra.amount),
        transaction_date: extra.transaction_date,
        category_name: categories.find((c) => c.id === extra.category_id)?.name ?? null,
      });
    }

    return calculateJajanBudgetGuide({
      monthlyIncome: baseIncome + extraIncome,
      monthlyExpense: baseExpense + extraExpense,
      budgetLimit: savedLimit > 0 ? savedLimit : Math.max((baseIncome + extraIncome) * 0.7, 0),
      transactions: txList,
    });
  }

  async function handleCreateWithAlert(input: Parameters<typeof createTransaction>[0]) {
    await createTransaction(input);
    void refetchSummary();

    if (input.type === "expense") {
      const projectedGuide = buildGuideWithExtra(input);
      const result = await evaluateAndTriggerBudgetAlerts({
        guide: projectedGuide,
        monthKey,
        dateStr: input.transaction_date,
        triggerSource: "pwa",
      });
      if (result.summaryBanner) {
        setStatusBanner({
          type: result.highestLevel === "over-budget" ? "over" : "warning",
          text: result.summaryBanner,
        });
      } else {
        void sendTransactionActivityNotification({
          type: "expense",
          amount: Number(input.amount),
          description: input.description,
          guide: projectedGuide,
        });
      }
    } else {
      void sendTransactionActivityNotification({
        type: "income",
        amount: Number(input.amount),
        description: input.description,
      });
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

    setStatusBanner({
      type: "info",
      text: `✓ Budgeting ML diterapkan! Target "${result.breakdown.itemName}" & batas harian (${formatRupiah(result.dailyTotalLimit)}/hari, jajan ${formatRupiah(result.breakdown.jajanDaily)}/hari) aktif.`,
    });
  }

  async function handleExportExcel() {
    setExporting(true);
    try {
      const guide = buildGuideWithExtra();
      const fileName = await exportMonthlyRecapExcel({
        monthKey,
        transactions,
        monthlyIncome: monthly?.total_income ?? 0,
        monthlyExpense: monthly?.total_expense ?? 0,
        categoryBreakdown: categoryBreakdown?.breakdown ?? [],
        guide,
      });
      setStatusBanner({
        type: "info",
        text: `✓ Rekap Excel bulanan (${fileName}) berhasil diunduh!`,
      });
    } catch (err) {
      setStatusBanner({
        type: "over",
        text: `Gagal mengekspor Excel: ${(err as Error).message}`,
      });
    } finally {
      setExporting(false);
    }
  }

  async function handleDelete() {
    if (!deleting) return;
    await deleteTransaction(deleting.id);
    setDeleting(null);
  }

  return (
    <Layout>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-ink">Riwayat</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting || loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ledger-300 bg-ledger-50 px-3 py-1.5 text-xs font-semibold text-ledger-700 hover:bg-ledger-100 disabled:opacity-50"
          >
            <IconDownload width={14} height={14} />
            <span>{exporting ? "Menyiapkan..." : "Export Excel"}</span>
          </button>
          <MonthPicker monthKey={monthKey} onChange={setMonthKey} />
        </div>
      </div>

      {statusBanner && (
        <div
          className={`mb-4 flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            statusBanner.type === "over"
              ? "border-rose-300 bg-rose-50 text-rose-800"
              : statusBanner.type === "warning"
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-emerald-300 bg-emerald-50 text-emerald-800"
          }`}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="font-semibold opacity-70 hover:opacity-100"
          >
            Tutup
          </button>
        </div>
      )}

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <IconSearch width={16} height={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari deskripsi..."
            className="w-full rounded-lg border border-paper-line bg-paper-card py-2 pl-9 pr-3 text-sm focus:border-ledger-500"
          />
        </div>
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="w-full rounded-lg border border-paper-line bg-paper-card px-3 py-2 text-sm focus:border-ledger-500 sm:w-auto"
        >
          <option value="">Semua kategori</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.type === "income" ? "masuk" : "keluar"})
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-card border border-paper-line bg-paper-card px-4">
        {loading ? (
          <div className="space-y-3 py-4">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-4">
            <EmptyState
              title="Tidak ada transaksi"
              description="Coba ubah filter, atau tambah transaksi baru lewat tombol di bawah."
            />
          </div>
        ) : (
          transactions.map((t) => (
            <TransactionRow
              key={t.id}
              transaction={t}
              showDate
              onEdit={setEditing}
              onDelete={setDeleting}
            />
          ))
        )}
      </div>

      <button
        onClick={() => setShowAddForm(true)}
        aria-label="Tambah transaksi"
        className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-ledger-500 text-white shadow-card hover:bg-ledger-600 md:bottom-8 md:right-8"
      >
        <IconPlus width={22} height={22} />
      </button>

      {showAddForm && (
        <TransactionFormModal
          categories={categories}
          onSubmit={handleCreateWithAlert}
          onClose={() => setShowAddForm(false)}
          transactions={transactions}
          goals={goals}
          defaultMonthlyIncome={monthly?.total_income ?? 0}
          onApplyMlPlan={handleApplyMlPlan}
        />
      )}

      {editing && (
        <TransactionFormModal
          categories={categories}
          initial={editing}
          onSubmit={(input) => updateTransaction(editing.id, input)}
          onClose={() => setEditing(null)}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Hapus transaksi?"
          description={`Transaksi "${deleting.description || "tanpa keterangan"}" akan dihapus permanen.`}
          onConfirm={handleDelete}
          onCancel={() => setDeleting(null)}
        />
      )}
    </Layout>
  );
}
