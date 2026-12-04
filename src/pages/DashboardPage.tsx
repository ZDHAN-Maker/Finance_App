import { useEffect, useMemo, useState } from "react";
import { Layout } from "../components/Layout";
import { PassbookBalanceCard } from "../components/PassbookBalanceCard";
import { CategoryDonutChart } from "../components/CategoryDonutChart";
import { MonthlyTrendChart } from "../components/MonthlyTrendChart";
import { TransactionRow } from "../components/TransactionRow";
import { EmptyState } from "../components/EmptyState";
import { Skeleton } from "../components/Skeleton";
import { MonthPicker } from "../components/MonthPicker";
import { TransactionFormModal } from "../components/TransactionFormModal";
import { Modal } from "../components/Modal";
import { useSummary } from "../hooks/useSummary";
import { useTransactions } from "../hooks/useTransactions";
import { useCategories } from "../hooks/useCategories";
import { useSavingsGoals } from "../hooks/useSavingsGoals";
import { currentMonthKey } from "../utils/formatDate";
import { formatRupiah } from "../utils/formatCurrency";
import { calculateGoalProgress, summarizeGoalHistory, summarizeGoalPriority, summarizeSavingsPortfolio, summarizeSavingsTrend } from "../utils/savingsGoals";
import { getCashFlowForecast, getBudgetSplit, getDailySpendingGuide, getFinancialHealthSummary, getSpendingInsight, calculateJajanBudgetGuide } from "../utils/budgetInsight";
import { getNextRecurringDepositDate } from "../utils/savingsGoals";
import { IconDownload, IconPlus, IconTrash, IconSparkle } from "../components/Icons";
import { getAiPlanHistory, updateAiPlanStatus, type AiBudgetPlan } from "../utils/aiPlanManager";
import { DailyJajanCard } from "../components/DailyJajanCard";
import {
  checkAndSendDailyBriefing,
  evaluateAndTriggerBudgetAlerts,
  sendDeviceNotification,
  sendTransactionActivityNotification,
} from "../utils/notificationService";
import { exportMonthlyRecapExcel } from "../utils/excelExport";
import { categoryNameOf, type AppUserProfile } from "../types";
import type { MlBudgetRecommendation } from "../services/smartBudgetEngine";
import { api } from "../services/api";
import {
  getDueRecurringRules,
  markRecurringApplied,
} from "../utils/recurringTransactions";
import { evaluateCategoryBudgetStatus } from "../utils/categoryBudgets";

function formatDate(idDate: string) {
  return new Date(`${idDate}T00:00:00`).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function DashboardPage() {
  const [monthKey, setMonthKey] = useState(currentMonthKey());
  const [showAddForm, setShowAddForm] = useState(false);
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [goalName, setGoalName] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalCurrent, setGoalCurrent] = useState("0");
  const [goalDeadline, setGoalDeadline] = useState(() => {
    const next = new Date();
    next.setMonth(next.getMonth() + 6);
    return next.toISOString().slice(0, 10);
  });
  const [goalReminderDays, setGoalReminderDays] = useState(7);
  const [goalRecurringAmount, setGoalRecurringAmount] = useState("");
  const [goalRecurringDay, setGoalRecurringDay] = useState(15);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [depositInputs, setDepositInputs] = useState<Record<string, string>>({});
  const [showAiHistoryModal, setShowAiHistoryModal] = useState(false);
  const [aiPlans, setAiPlans] = useState<AiBudgetPlan[]>(() => getAiPlanHistory());
  const [goalTab, setGoalTab] = useState<"all" | "active" | "completed">("all");

  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [thresholdBanner, setThresholdBanner] = useState<{ type: "info" | "warning" | "over"; text: string } | null>(null);
  const [budgetLimit, setBudgetLimit] = useState<number>(() => {
    if (typeof window === "undefined") return 0;
    const saved = Number(localStorage.getItem("kas-budget-limit") ?? "0");
    return Number.isFinite(saved) ? saved : 0;
  });
  const [budgetInput, setBudgetInput] = useState(() => (budgetLimit > 0 ? String(budgetLimit) : ""));

  // Sinkronisasi otomatis saat AI menerapkan rancangan anggaran baru
  useEffect(() => {
    function handleDataSync() {
      if (typeof window === "undefined") return;
      const saved = Number(localStorage.getItem("kas-budget-limit") ?? "0");
      if (Number.isFinite(saved) && saved > 0) {
        setBudgetLimit(saved);
      }
      setAiPlans(getAiPlanHistory());
    }

    window.addEventListener("kas-data-updated", handleDataSync);
    window.addEventListener("storage", handleDataSync);
    return () => {
      window.removeEventListener("kas-data-updated", handleDataSync);
      window.removeEventListener("storage", handleDataSync);
    };
  }, []);

  // Sinkronisasi batas anggaran dari cloud (/api/auth/me) agar Web, HP, & Telegram sama
  useEffect(() => {
    let cancelled = false;
    api
      .get<{ data: AppUserProfile }>("/auth/me")
      .then((res) => {
        if (cancelled || !res.data) return;
        const cloudLimit = Number(res.data.monthly_budget_limit ?? 0);
        const cloudJajan = Number(res.data.monthly_jajan_budget ?? 0);
        if (cloudLimit > 0) {
          setBudgetLimit(cloudLimit);
          localStorage.setItem("kas-budget-limit", String(cloudLimit));
        }
        if (cloudJajan > 0) {
          localStorage.setItem("kas-jajan-budget", String(cloudJajan));
        }
      })
      .catch(() => {
        // Fallback ke localStorage jika offline
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Jalankan transaksi rutin (gaji/tagihan bulanan) yang sudah jatuh tempo bulan ini
  useEffect(() => {
    const dueRules = getDueRecurringRules();
    if (dueRules.length === 0) return;

    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const todayStr = now.toISOString().slice(0, 10);

    markRecurringApplied(
      dueRules.map((r) => r.id),
      currentMonth
    );

    void (async () => {
      for (const rule of dueRules) {
        try {
          await createTransaction({
            type: rule.type,
            amount: rule.amount,
            description: `${rule.description} (Rutin Otomatis)`,
            category_id: rule.category_id,
            transaction_date: todayStr,
          });
        } catch {
          // Abaikan jika gagal sementara
        }
      }
      await Promise.all([refetchSummary(), refetchTransactions()]);
      void sendDeviceNotification("D'Cash - Jadwal Rutin Dicatat", {
        body: `${dueRules.length} transaksi rutin bulan ini (${dueRules.map((r) => r.description).join(", ")}) otomatis dicatat.`,
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { total, monthly, categoryBreakdown, trend, loading: summaryLoading, refetch: refetchSummary } = useSummary(monthKey);
  const { categories } = useCategories();
  const {
    transactions: recent,
    loading: recentLoading,
    createTransaction,
    refetch: refetchTransactions,
  } = useTransactions({ month: monthKey });
  const { goals, addGoal, addContribution, removeGoal, permission, requestNotificationPermission, triggerManualReminder, getReminderDate } = useSavingsGoals();

  const recentFive = recent.slice(0, 5);

  const baseBudget = useMemo(() => {
    const income = monthly?.total_income ?? 0;
    const split = getBudgetSplit(income);
    return {
      split,
      budgetLimitDefault: Math.max(income * 0.7, 0),
    };
  }, [monthly?.total_income]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (budgetLimit === 0) {
      const defaultLimit = Math.max(baseBudget.budgetLimitDefault, 0);
      if (defaultLimit > 0) {
        setBudgetLimit(defaultLimit);
      }
    }
    localStorage.setItem("kas-budget-limit", String(budgetLimit));
  }, [budgetLimit, baseBudget.budgetLimitDefault]);

  const activeGoal = goals.reduce((best, current) => {
    const currentProgress = calculateGoalProgress(current);
    const bestProgress = best ? calculateGoalProgress(best) : null;
    if (!best || currentProgress.progressPercent > bestProgress!.progressPercent) return current;
    return best;
  }, goals[0]);

  const savingsTrend = useMemo(
    () => summarizeSavingsTrend(goals.flatMap((goal) => goal.history ?? []), 6),
    [goals]
  );
  const savingsPortfolio = useMemo(() => summarizeSavingsPortfolio(goals), [goals]);
  const goalPriorities = useMemo(() => summarizeGoalPriority(goals), [goals]);
  const priorityGoal = goalPriorities[0];
  const maxTrendValue = Math.max(...savingsTrend.map((item) => item.total), 1);

  const filteredGoals = useMemo(() => {
    if (goalTab === "active") {
      return goals.filter((g) => calculateGoalProgress(g).status !== "done");
    }
    if (goalTab === "completed") {
      return goals.filter((g) => calculateGoalProgress(g).status === "done");
    }
    return goals;
  }, [goals, goalTab]);

  const financialHealth = useMemo(
    () =>
      getFinancialHealthSummary(
        monthly?.total_income ?? 0,
        monthly?.total_expense ?? 0,
        savingsPortfolio.totalProgressPercent,
        budgetLimit || baseBudget.budgetLimitDefault
      ),
    [monthly?.total_income, monthly?.total_expense, savingsPortfolio.totalProgressPercent, budgetLimit, baseBudget.budgetLimitDefault]
  );
  const dailyGuide = useMemo(
    () => getDailySpendingGuide(monthly?.total_income ?? 0, monthly?.total_expense ?? 0, budgetLimit || baseBudget.budgetLimitDefault, 30),
    [monthly?.total_income, monthly?.total_expense, budgetLimit, baseBudget.budgetLimitDefault]
  );
  const jajanGuide = useMemo(() => {
    return calculateJajanBudgetGuide({
      monthlyIncome: monthly?.total_income ?? 0,
      monthlyExpense: monthly?.total_expense ?? 0,
      budgetLimit: budgetLimit || baseBudget.budgetLimitDefault,
      transactions: recent.map((t) => {
        const catRow = t.categories;
        const name = Array.isArray(catRow)
          ? catRow[0]?.name
          : catRow?.name ?? categories.find((c) => c.id === t.category_id)?.name;
        return {
          type: t.type,
          amount: Number(t.amount),
          transaction_date: t.transaction_date,
          category_name: name,
        };
      }),
    });
  }, [monthly?.total_income, monthly?.total_expense, budgetLimit, baseBudget.budgetLimitDefault, recent, categories]);

  useEffect(() => {
    if (jajanGuide && !summaryLoading) {
      void checkAndSendDailyBriefing(jajanGuide);
    }
  }, [jajanGuide, summaryLoading]);
  const nextRecurringGoal = useMemo(
    () => goals.filter((goal) => Number(goal.recurringAmount ?? 0) > 0 && Number(goal.recurringDay ?? 0) > 0).sort((a, b) => {
      const aDate = getNextRecurringDepositDate(a).getTime();
      const bDate = getNextRecurringDepositDate(b).getTime();
      return aDate - bDate;
    })[0],
    [goals]
  );
  const nextRecurringDate = nextRecurringGoal ? getNextRecurringDepositDate(nextRecurringGoal) : null;
  const cashFlowForecast = useMemo(
    () => getCashFlowForecast(monthly?.total_income ?? 0, monthly?.total_expense ?? 0, total?.balance ?? 0),
    [monthly?.total_income, monthly?.total_expense, total?.balance]
  );
  const spendingInsight = useMemo(
    () => getSpendingInsight(monthly?.total_income ?? 0, categoryBreakdown?.breakdown ?? []),
    [monthly?.total_income, categoryBreakdown?.breakdown]
  );

  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;

    goals.forEach((goal) => {
      const progress = calculateGoalProgress(goal);
      if (progress.status === "done") return;
      if (progress.daysLeft > goal.reminderDays) return;

      const reminderKey = `kas-goal-reminder-${goal.id}`;
      if (sessionStorage.getItem(reminderKey)) return;

      new Notification("Target tabungan Anda", {
        body: `${goal.name} tinggal ${Math.max(progress.daysLeft, 0)} hari lagi. Sisa ${formatRupiah(progress.remainingAmount)}.`,
        tag: goal.id,
      });

      sessionStorage.setItem(reminderKey, "1");
    });
  }, [goals]);

  async function handleCreate(input: Parameters<typeof createTransaction>[0]) {
    await createTransaction(input);

    if (input.type === "expense") {
      const projectedIncome = (monthly?.total_income ?? 0);
      const projectedExpense = (monthly?.total_expense ?? 0) + Number(input.amount);
      const projectedTx = [
        ...recent.map((t) => ({
          type: t.type,
          amount: Number(t.amount),
          transaction_date: t.transaction_date,
          category_name: categoryNameOf(t) ?? categories.find((c) => c.id === t.category_id)?.name ?? null,
        })),
        {
          type: input.type,
          amount: Number(input.amount),
          transaction_date: input.transaction_date,
          category_name: categories.find((c) => c.id === input.category_id)?.name ?? null,
        },
      ];

      const projectedGuide = calculateJajanBudgetGuide({
        monthlyIncome: projectedIncome,
        monthlyExpense: projectedExpense,
        budgetLimit: budgetLimit || baseBudget.budgetLimitDefault,
        transactions: projectedTx,
      });

      const alertResult = await evaluateAndTriggerBudgetAlerts({
        guide: projectedGuide,
        monthKey,
        dateStr: input.transaction_date,
        triggerSource: "pwa",
      });

      if (alertResult.summaryBanner) {
        setThresholdBanner({
          type: alertResult.highestLevel === "over-budget" ? "over" : "warning",
          text: alertResult.summaryBanner,
        });
      } else {
        // Cek batas per kategori jika diatur user
        const catId = input.category_id;
        const catName = categories.find((c) => c.id === catId)?.name ?? "Kategori";
        const catSpentBefore =
          categoryBreakdown?.breakdown.find((b) => b.category_id === catId || b.name === catName)?.amount ?? 0;
        const catStatus = evaluateCategoryBudgetStatus(catId, catSpentBefore + Number(input.amount));

        if (catStatus.level === "over-budget") {
          const msg = `Kategori "${catName}" melebihi plafon ${formatRupiah(catStatus.limit)} (+${formatRupiah(catStatus.excess)}).`;
          setThresholdBanner({ type: "over", text: msg });
          void sendDeviceNotification(`D'Cash - Plafon ${catName} Terlampaui`, { body: msg });
        } else if (catStatus.level === "warning") {
          const msg = `Kategori "${catName}" sudah mencapai >=80% dari plafon ${formatRupiah(catStatus.limit)}.`;
          setThresholdBanner({ type: "warning", text: msg });
          void sendDeviceNotification(`D'Cash - Pengingat Plafon ${catName}`, { body: msg });
        } else {
          void sendTransactionActivityNotification({
            type: "expense",
            amount: Number(input.amount),
            description: input.description,
            guide: projectedGuide,
          });
        }
      }
    } else {
      void sendTransactionActivityNotification({
        type: "income",
        amount: Number(input.amount),
        description: input.description,
      });
    }

    await Promise.all([refetchSummary(), refetchTransactions()]);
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

    setBudgetLimit(result.monthlyBudgetLimit);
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

    setThresholdBanner({
      type: "info",
      text: `✓ Budgeting ML diterapkan! Target "${result.breakdown.itemName}" & batas harian (${formatRupiah(result.dailyTotalLimit)}/hari, jajan ${formatRupiah(result.breakdown.jajanDaily)}/hari) sudah aktif.`,
    });
  }

  async function handleExportExcel() {
    setExportingExcel(true);
    try {
      const fileName = await exportMonthlyRecapExcel({
        monthKey,
        transactions: recent,
        monthlyIncome: monthly?.total_income ?? 0,
        monthlyExpense: monthly?.total_expense ?? 0,
        categoryBreakdown: categoryBreakdown?.breakdown ?? [],
        guide: jajanGuide,
      });
      setThresholdBanner({
        type: "info",
        text: `✓ Rekap Excel bulanan (${fileName}) berhasil diunduh!`,
      });
    } catch (err) {
      setThresholdBanner({
        type: "over",
        text: `Gagal mengekspor Excel: ${(err as Error).message}`,
      });
    } finally {
      setExportingExcel(false);
    }
  }

  function handleSaveGoal(e: React.FormEvent) {
    e.preventDefault();
    setGoalError(null);

    const target = Number(goalTarget);
    const current = Number(goalCurrent);

    if (!goalName.trim()) {
      setGoalError("Nama target tabungan wajib diisi.");
      return;
    }
    if (!Number.isFinite(target) || target <= 0) {
      setGoalError("Nominal target harus lebih dari 0.");
      return;
    }
    if (!Number.isFinite(current) || current < 0) {
      setGoalError("Setoran awal tidak boleh negatif.");
      return;
    }
    if (!goalDeadline) {
      setGoalError("Tanggal target harus diisi.");
      return;
    }

    addGoal({
      name: goalName.trim(),
      targetAmount: target,
      currentAmount: current,
      deadline: goalDeadline,
      reminderDays: goalReminderDays,
      recurringAmount: goalRecurringAmount ? Number(goalRecurringAmount) : 0,
      recurringDay: goalRecurringAmount ? goalRecurringDay : 0,
    });

    setGoalName("");
    setGoalTarget("");
    setGoalCurrent("0");
    setGoalDeadline(() => {
      const next = new Date();
      next.setMonth(next.getMonth() + 6);
      return next.toISOString().slice(0, 10);
    });
    setGoalReminderDays(7);
    setGoalRecurringAmount("");
    setGoalRecurringDay(15);
    setShowGoalForm(false);
  }

  function handleAddContribution(goalId: string) {
    const raw = depositInputs[goalId] ?? "";
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount <= 0) return;

    addContribution(goalId, amount);
    setDepositInputs((prev) => ({ ...prev, [goalId]: "" }));
  }

  return (
    <Layout>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-ink">Dashboard</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exportingExcel || summaryLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ledger-300 bg-ledger-50 px-3 py-1.5 text-xs font-semibold text-ledger-700 hover:bg-ledger-100 disabled:opacity-50"
          >
            <IconDownload width={14} height={14} />
            <span>{exportingExcel ? "Menyiapkan..." : "Export Excel"}</span>
          </button>
          <MonthPicker monthKey={monthKey} onChange={setMonthKey} />
        </div>
      </div>

      {thresholdBanner && (
        <div
          className={`mb-4 flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            thresholdBanner.type === "over"
              ? "border-rose-300 bg-rose-50 text-rose-800"
              : thresholdBanner.type === "warning"
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-emerald-300 bg-emerald-50 text-emerald-800"
          }`}
        >
          <span>{thresholdBanner.text}</span>
          <button
            type="button"
            onClick={() => setThresholdBanner(null)}
            className="font-semibold opacity-70 hover:opacity-100"
          >
            Tutup
          </button>
        </div>
      )}

      {summaryLoading && !total ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <PassbookBalanceCard
          balance={total?.balance ?? 0}
          totalIncome={monthly?.total_income ?? 0}
          totalExpense={monthly?.total_expense ?? 0}
          transactionCount={total?.transaction_count ?? 0}
        />
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="min-w-0 rounded-card border border-paper-line bg-paper-card p-3 sm:p-4">
          <p className="text-xs font-medium text-ink-faint">Pemasukan bulan ini</p>
          <p className="mt-1 break-words font-mono text-xs font-semibold tabular-nums text-ledger-600 sm:text-lg">
            {formatRupiah(monthly?.total_income ?? 0)}
          </p>
        </div>
        <div className="min-w-0 rounded-card border border-paper-line bg-paper-card p-3 sm:p-4">
          <p className="text-xs font-medium text-ink-faint">Pengeluaran bulan ini</p>
          <p className="mt-1 break-words font-mono text-xs font-semibold tabular-nums text-rust-500 sm:text-lg">
            {formatRupiah(monthly?.total_expense ?? 0)}
          </p>
        </div>
      </div>

      <section className="mt-4 rounded-card border border-paper-line bg-paper-card p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-ink-faint">Kesehatan finansial</p>
            <h2 className="mt-1 font-display text-lg font-semibold text-ink">{financialHealth.label}</h2>
          </div>
          <div className="rounded-full bg-ledger-100 px-2.5 py-1 text-sm font-semibold text-ledger-700">
            {financialHealth.score}/100
          </div>
        </div>

        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-paper">
          <div
            className="h-full rounded-full bg-ledger-500"
            style={{ width: `${financialHealth.score}%` }}
          />
        </div>

        <p className="mt-3 text-sm text-ink-faint">{financialHealth.message}</p>
        <p className="mt-2 text-sm font-medium text-ink">Aksi: {financialHealth.nextAction}</p>
      </section>

      {/* Panduan Batasan Keuangan & Jatah Jajan Hari Ini */}
      <div className="mt-4">
        <DailyJajanCard
          guide={jajanGuide}
          onUpdateBudgetLimit={() => {
            setBudgetInput(budgetLimit > 0 ? String(budgetLimit) : "");
            setShowBudgetModal(true);
          }}
        />
      </div>

      {nextRecurringGoal && nextRecurringDate && (
        <div className="mt-4">
          <div className="rounded-card border border-paper-line bg-paper-card p-4">
            <p className="text-[11px] uppercase tracking-wide text-ink-faint">Setoran otomatis berikutnya</p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-base font-semibold text-ink">{nextRecurringGoal.name}</p>
                <p className="text-xs text-ink-faint">
                  Jatuh tempo: {nextRecurringDate.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })}
                </p>
              </div>
              <p className="font-mono text-base font-bold text-ledger-600">
                {formatRupiah(Number(nextRecurringGoal.recurringAmount ?? 0))}
              </p>
            </div>
          </div>
        </div>
      )}

      <section className="mt-6 rounded-card border border-paper-line bg-paper-card p-5">
        <div className="mb-4 grid gap-3 md:grid-cols-3">
          <div className="rounded-2xl bg-ledger-50 p-3">
            <p className="text-[11px] uppercase tracking-wide text-ledger-700">Total target</p>
            <p className="mt-2 text-lg font-semibold text-ink">{formatRupiah(savingsPortfolio.totalTarget)}</p>
            <p className="text-xs text-ink-faint">{savingsPortfolio.activeGoals} target aktif</p>
          </div>
          <div className="rounded-2xl bg-paper p-3">
            <p className="text-[11px] uppercase tracking-wide text-ink-faint">Total terkumpul</p>
            <p className="mt-2 text-lg font-semibold text-ink">{formatRupiah(savingsPortfolio.totalSaved)}</p>
            <p className="text-xs text-ink-faint">{savingsPortfolio.totalProgressPercent}% dari total target</p>
          </div>
          <div className="rounded-2xl bg-rust-50 p-3">
            <p className="text-[11px] uppercase tracking-wide text-rust-600">Sisa total</p>
            <p className="mt-2 text-lg font-semibold text-ink">{formatRupiah(savingsPortfolio.remainingAmount)}</p>
            <p className="text-xs text-ink-faint">{savingsPortfolio.completedGoals} target selesai</p>
          </div>
        </div>

        {priorityGoal && (
          <div className="mb-5 rounded-2xl border border-ledger-200 bg-ledger-50 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-ledger-700">Prioritas target</p>
                <h3 className="mt-1 text-lg font-semibold text-ink">{priorityGoal.name}</h3>
              </div>
              <span className="rounded-full bg-ledger-100 px-2 py-1 text-[10px] font-semibold text-ledger-700">
                {priorityGoal.urgencyScore}/100
              </span>
            </div>

            <p className="mt-2 text-sm text-ink-faint">{priorityGoal.reason}</p>

            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-ledger-100">
              <div
                className="h-full rounded-full bg-ledger-500"
                style={{ width: `${Math.min(priorityGoal.progressPercent, 100)}%` }}
              />
            </div>

            <div className="mt-3 flex items-center justify-between gap-3 text-xs text-ink-faint">
              <span>{priorityGoal.progressPercent}% tercapai</span>
              <span>{priorityGoal.daysLeft} hari lagi</span>
            </div>

            <p className="mt-3 text-sm font-medium text-ink">
              Saran setoran: {formatRupiah(priorityGoal.requiredMonthly)} / bulan
            </p>
          </div>
        )}

        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-ink">Target tabungan</h2>
            <p className="text-xs text-ink-faint">Kelola target & budgeting ML</p>
          </div>
          <div className="flex items-center gap-2">
            {aiPlans.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAiHistoryModal(true)}
                className="flex items-center gap-1.5 rounded-lg border border-ledger-200 bg-ledger-50 px-2.5 py-1.5 text-xs font-semibold text-ledger-700 hover:bg-ledger-100 transition-colors"
              >
                <IconSparkle width={13} height={13} />
                <span>Riwayat ML ({aiPlans.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowGoalForm(true)}
              className="rounded-lg bg-ledger-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-ledger-600"
            >
              + Target
            </button>
          </div>
        </div>

        {/* Tab Filter Target: Semua / Aktif / Tercapai */}
        <div className="mb-4 flex items-center gap-1 rounded-xl bg-paper p-1 text-xs">
          <button
            type="button"
            onClick={() => setGoalTab("all")}
            className={`flex-1 rounded-lg py-1.5 font-medium transition-all ${
              goalTab === "all" ? "bg-white text-ink shadow-2xs font-semibold" : "text-ink-faint hover:text-ink"
            }`}
          >
            Semua ({goals.length})
          </button>
          <button
            type="button"
            onClick={() => setGoalTab("active")}
            className={`flex-1 rounded-lg py-1.5 font-medium transition-all ${
              goalTab === "active" ? "bg-white text-ink shadow-2xs font-semibold" : "text-ink-faint hover:text-ink"
            }`}
          >
            Aktif ({goals.filter((g) => calculateGoalProgress(g).status !== "done").length})
          </button>
          <button
            type="button"
            onClick={() => setGoalTab("completed")}
            className={`flex-1 rounded-lg py-1.5 font-medium transition-all ${
              goalTab === "completed" ? "bg-white text-ink shadow-2xs font-semibold" : "text-ink-faint hover:text-ink"
            }`}
          >
            Tercapai ({goals.filter((g) => calculateGoalProgress(g).status === "done").length})
          </button>
        </div>

        {permission === "default" && (
          <button
            type="button"
            onClick={requestNotificationPermission}
            className="mb-4 w-full rounded-lg border border-ledger-200 bg-ledger-50 px-3 py-2 text-sm font-medium text-ledger-700"
          >
            Aktifkan notifikasi target
          </button>
        )}

        {filteredGoals.length === 0 ? (
          <EmptyState
            title={
              goalTab === "completed"
                ? "Belum ada target yang tercapai"
                : goalTab === "active"
                  ? "Tidak ada target aktif saat ini"
                  : "Belum ada target tabungan"
            }
            description={
              goalTab === "completed"
                ? "Target yang sudah 100% terkumpul akan muncul di sini sebagai riwayat."
                : "Buat target agar kamu tahu kapan harus menabung dan berapa yang harus disetor."
            }
          />
        ) : (
          <div className="space-y-3">
            {filteredGoals.map((goal) => {
              const progress = calculateGoalProgress(goal);
              const history = summarizeGoalHistory(goal.history ?? []);
              const statusLabel =
                progress.status === "done"
                  ? "Tercapai"
                  : progress.status === "late"
                    ? "Terlambat"
                    : "Dalam proses";

              return (
                <div key={goal.id} className="rounded-2xl border border-paper-line bg-paper p-4">
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-ink">{goal.name}</p>
                      <p className="text-xs text-ink-faint">
                        {progress.daysLeft >= 0 ? `${progress.daysLeft} hari lagi` : `${Math.abs(progress.daysLeft)} hari terlambat`} •
                        Batas {formatDate(goal.deadline)}
                      </p>
                      <p className="mt-1 text-[11px] text-ledger-700">
                        Pengingat aktif: {formatDate(getReminderDate(goal).toISOString().slice(0, 10))}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeGoal(goal.id)}
                      aria-label={`Hapus target ${goal.name}`}
                      className="rounded-full p-1.5 text-ink-faint hover:bg-paper-line hover:text-rust-500"
                    >
                      <IconTrash width={15} height={15} />
                    </button>
                  </div>

                  <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                    <span className="rounded-full bg-ledger-50 px-2 py-1 font-medium text-ledger-700">{statusLabel}</span>
                    <span className="font-medium text-ink">{progress.progressPercent}%</span>
                  </div>

                  <div className="mb-2 h-2.5 overflow-hidden rounded-full bg-paper-line">
                    <div
                      className={`h-full rounded-full ${progress.status === "done" ? "bg-ledger-500" : "bg-ledger-400"}`}
                      style={{ width: `${Math.min(progress.progressPercent, 100)}%` }}
                    />
                  </div>

                  <div className="mb-3 flex items-center justify-between text-sm">
                    <span className="font-mono font-semibold text-ink">{formatRupiah(progress.currentAmount)}</span>
                    <span className="font-mono text-ink-faint">/ {formatRupiah(progress.targetAmount)}</span>
                  </div>

                  <p className="mb-3 text-xs text-ink-faint">{progress.message}</p>

                  {progress.estimatedFinishDate && (
                    <p className="mb-3 text-[11px] text-ledger-700">
                      Estimasi selesai: {formatDate(progress.estimatedFinishDate)}
                    </p>
                  )}

                  {goal.recurringAmount && goal.recurringAmount > 0 && (
                    <p className="mb-3 text-[11px] text-ledger-700">
                      Auto-save: {formatRupiah(goal.recurringAmount)} tiap tanggal {goal.recurringDay}
                    </p>
                  )}

                  <div className="mb-3 grid grid-cols-1 gap-2 text-center text-[11px] text-ink-faint sm:grid-cols-3">
                    <div className="rounded-lg bg-white px-2 py-1.5">
                      <div className="font-semibold text-ink">{formatRupiah(history.total)}</div>
                      <div>Total setor</div>
                    </div>
                    <div className="rounded-lg bg-white px-2 py-1.5">
                      <div className="font-semibold text-ink">{history.count}</div>
                      <div>Setoran</div>
                    </div>
                    <div className="rounded-lg bg-white px-2 py-1.5">
                      <div className="font-semibold text-ink">{formatRupiah(history.latest)}</div>
                      <div>Terakhir</div>
                    </div>
                  </div>

                  {goal.history && goal.history.length > 0 && (
                    <div className="mb-3 space-y-1 rounded-xl bg-white p-2">
                      {goal.history
                        .slice(-3)
                        .reverse()
                        .map((entry, index) => (
                          <div key={`${goal.id}-${entry.date}-${index}`} className="flex items-center justify-between text-[11px] text-ink-soft">
                            <span>{formatDate(entry.date)}</span>
                            <span className="font-semibold text-ledger-700">+{formatRupiah(entry.amount)}</span>
                          </div>
                        ))}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      value={depositInputs[goal.id] ?? ""}
                      onChange={(e) =>
                        setDepositInputs((prev) => ({
                          ...prev,
                          [goal.id]: e.target.value,
                        }))
                      }
                      placeholder="Tambah setor"
                      className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddContribution(goal.id)}
                      className="rounded-lg bg-ledger-500 px-3 py-2 text-sm font-semibold text-white hover:bg-ledger-600"
                    >
                      Setor
                    </button>
                  </div>

                  {permission === "granted" && (
                    <button
                      type="button"
                      onClick={() => triggerManualReminder(goal)}
                      className="mt-3 w-full rounded-lg border border-ledger-200 bg-ledger-50 px-3 py-2 text-xs font-semibold text-ledger-700"
                    >
                      Tes reminder
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-6 rounded-card border border-paper-line bg-paper-card p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-ink">Trend tabungan</h2>
          <span className="text-[11px] uppercase tracking-wide text-ink-faint">6 bulan</span>
        </div>

        <div className="mb-4 flex h-36 items-end gap-2 rounded-2xl bg-paper p-3">
          {savingsTrend.map((item) => (
            <div key={item.month} className="flex flex-1 flex-col items-center justify-end gap-2">
              <div className="flex h-24 w-full items-end justify-center rounded-xl bg-ledger-50 p-1">
                <div
                  className="w-full rounded-lg bg-ledger-400 transition-all"
                  style={{
                    height: `${Math.max((item.total / maxTrendValue) * 100, item.total > 0 ? 12 : 4)}%`,
                  }}
                />
              </div>
              <span className="text-[10px] text-ink-faint">{item.label}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between text-[11px] text-ink-soft">
          <span>Setoran tertinggi</span>
          <span className="font-semibold text-ledger-700">{formatRupiah(Math.max(...savingsTrend.map((item) => item.total), 0))}</span>
        </div>
      </section>

      <section className="mt-6 rounded-card border border-paper-line bg-paper-card p-5">
        <h2 className="mb-4 font-display text-base font-semibold text-ink">Insight & rencana anggaran</h2>

        <div className="mb-4 grid gap-3 md:grid-cols-4">
          <div className="rounded-2xl bg-ledger-50 p-3">
            <p className="text-[11px] uppercase tracking-wide text-ledger-700">Target utama</p>
            <p className="mt-2 text-lg font-semibold text-ink">{activeGoal ? activeGoal.name : "Belum ada"}</p>
            <p className="text-xs text-ink-faint">
              {activeGoal ? `${calculateGoalProgress(activeGoal).progressPercent}% selesai` : "Buat target untuk mulai menabung."}
            </p>
          </div>
          <div className="rounded-2xl bg-paper p-3">
            <p className="text-[11px] uppercase tracking-wide text-ink-faint">Saran 60/20/20</p>
            <div className="mt-2 space-y-1 text-sm text-ink">
              <p>Kebutuhan: {formatRupiah(baseBudget.split.needs)}</p>
              <p>Hiburan: {formatRupiah(baseBudget.split.wants)}</p>
              <p>Tabungan: {formatRupiah(baseBudget.split.saving)}</p>
            </div>
          </div>
          <div className="rounded-2xl bg-ledger-50 p-3">
            <p className="text-[11px] uppercase tracking-wide text-ledger-700">Proyeksi akhir bulan</p>
            <p className="mt-2 text-lg font-semibold text-ink">{formatRupiah(cashFlowForecast.projectedEndBalance)}</p>
            <p className="text-xs text-ink-faint">{cashFlowForecast.message}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-paper-line bg-paper p-4">
          <p className="text-[11px] uppercase tracking-wide text-ink-faint">Insight pengeluaran</p>
          <p className="mt-2 text-lg font-semibold text-ink">{spendingInsight.topCategory}</p>
          <p className="mt-1 text-sm text-ink-faint">{formatRupiah(spendingInsight.topCategoryAmount)} dari total pengeluaran bulan ini.</p>
          <p className="mt-3 text-xs text-ledger-700">{spendingInsight.action}</p>
          <p className="mt-2 text-[11px] text-ink-soft">{spendingInsight.recommendation}</p>
        </div>
      </section>

      <section className="mt-6 rounded-card border border-paper-line bg-paper-card p-5">
        <h2 className="mb-4 font-display text-base font-semibold text-ink">Pengeluaran per kategori</h2>
        {summaryLoading && !categoryBreakdown ? (
          <Skeleton className="h-44 w-full" />
        ) : (
          <CategoryDonutChart breakdown={categoryBreakdown?.breakdown ?? []} />
        )}
      </section>

      <section className="mt-6 rounded-card border border-paper-line bg-paper-card p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-ink">Perbandingan 6 bulan</h2>
            <p className="text-xs text-ink-faint">Pemasukan (hijau) vs Pengeluaran (maroon)</p>
          </div>
        </div>
        {summaryLoading && trend.length === 0 ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <MonthlyTrendChart data={trend} />
        )}
      </section>

      <section className="mt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-ink">Transaksi terbaru</h2>
        </div>

        <div className="rounded-card border border-paper-line bg-paper-card px-4">
          {recentLoading ? (
            <div className="space-y-3 py-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : recentFive.length === 0 ? (
            <div className="py-4">
              <EmptyState
                title="Belum ada transaksi bulan ini"
                description="Catat lewat Telegram atau tombol tambah di bawah."
              />
            </div>
          ) : (
            recentFive.map((t) => <TransactionRow key={t.id} transaction={t} />)
          )}
        </div>
      </section>

      <button
        onClick={() => setShowAddForm(true)}
        aria-label="Tambah transaksi atau atur budgeting ML"
        className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-ledger-500 text-white shadow-card hover:bg-ledger-600 md:bottom-8 md:right-8"
      >
        <IconPlus width={22} height={22} />
      </button>

      {showAddForm && (
        <TransactionFormModal
          categories={categories}
          onSubmit={handleCreate}
          onClose={() => setShowAddForm(false)}
          transactions={recent}
          goals={goals}
          defaultMonthlyIncome={monthly?.total_income ?? 0}
          onApplyMlPlan={handleApplyMlPlan}
        />
      )}

      {showGoalForm && (
        <Modal title="Tambah target tabungan" onClose={() => setShowGoalForm(false)}>
          <form onSubmit={handleSaveGoal} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-soft">Nama target</label>
              <input
                type="text"
                value={goalName}
                onChange={(e) => setGoalName(e.target.value)}
                placeholder="Contoh: Liburan Bali"
                className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-ink-soft">Target (Rp)</label>
              <input
                type="number"
                min={1}
                value={goalTarget}
                onChange={(e) => setGoalTarget(e.target.value)}
                placeholder="5000000"
                className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-ink-soft">Setoran awal (Rp)</label>
              <input
                type="number"
                min={0}
                value={goalCurrent}
                onChange={(e) => setGoalCurrent(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-ink-soft">Tanggal target</label>
              <input
                type="date"
                value={goalDeadline}
                onChange={(e) => setGoalDeadline(e.target.value)}
                className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-soft">Auto-save per bulan</label>
                <input
                  type="number"
                  min={0}
                  value={goalRecurringAmount}
                  onChange={(e) => setGoalRecurringAmount(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-soft">Tanggal auto-save</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={goalRecurringDay}
                  onChange={(e) => setGoalRecurringDay(Number(e.target.value || 1))}
                  className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-ink-soft">Pengingat (hari sebelum deadline)</label>
              <select
                value={goalReminderDays}
                onChange={(e) => setGoalReminderDays(Number(e.target.value))}
                className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
              >
                <option value={1}>1 hari</option>
                <option value={3}>3 hari</option>
                <option value={7}>7 hari</option>
                <option value={14}>14 hari</option>
                <option value={30}>30 hari</option>
              </select>
            </div>

            {goalError && <p className="text-sm text-rust-500">{goalError}</p>}

            <button
              type="submit"
              className="w-full rounded-lg bg-ledger-500 px-3 py-2.5 text-sm font-semibold text-white hover:bg-ledger-600"
            >
              Simpan target
            </button>
          </form>
        </Modal>
      )}

      {showAiHistoryModal && (
        <Modal title="Riwayat Rancangan Anggaran" onClose={() => setShowAiHistoryModal(false)}>
          <div className="space-y-4">
            <p className="text-xs text-ink-faint">
              Daftar seluruh rancangan tabungan dan anggaran yang pernah disetujui & diterapkan.
            </p>

            {aiPlans.length === 0 ? (
              <EmptyState
                title="Belum ada riwayat rancangan"
                description="Gunakan tombol + (Atur Keuangan ML) untuk membuat rancangan tabungan & budgeting otomatis."
              />
            ) : (
              <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
                {aiPlans.map((plan) => {
                  const isCompleted = plan.status === "completed";
                  return (
                    <div
                      key={plan.id}
                      className="rounded-2xl border border-paper-line bg-paper/60 p-3.5 space-y-2.5 transition-all"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-semibold text-ink text-sm">{plan.goalName}</h3>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                isCompleted
                                  ? "bg-ledger-100 text-ledger-700"
                                  : "bg-ledger-50 text-ledger-600 border border-ledger-200"
                              }`}
                            >
                              {isCompleted ? "🎉 Selesai / Tercapai" : "⚡ Aktif"}
                            </span>
                          </div>
                          <p className="text-[11px] text-ink-faint mt-0.5">
                            Diterapkan:{" "}
                            {plan.appliedAt
                              ? new Date(plan.appliedAt).toLocaleDateString("id-ID", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })
                              : "—"}
                          </p>
                        </div>
                        {!isCompleted && (
                          <button
                            type="button"
                            onClick={() => {
                              updateAiPlanStatus(plan.id, "completed");
                              setAiPlans(getAiPlanHistory());
                            }}
                            className="rounded-lg border border-paper-line bg-white px-2 py-1 text-[11px] font-medium text-ink-soft hover:bg-paper hover:text-ledger-700"
                          >
                            Tandai selesai
                          </button>
                        )}
                      </div>

                      {plan.summary && (
                        <p className="rounded-xl bg-white p-2 text-[11px] text-ink-soft border border-paper-line/60">
                          💡 {plan.summary}
                        </p>
                      )}

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="rounded-xl bg-white p-2 border border-paper-line/60">
                          <span className="text-[10px] text-ink-faint block">Target Tabungan</span>
                          <span className="font-mono font-semibold text-ledger-700">
                            {formatRupiah(plan.targetAmount)}
                          </span>
                        </div>
                        <div className="rounded-xl bg-white p-2 border border-paper-line/60">
                          <span className="text-[10px] text-ink-faint block">Batas Belanja Bulanan</span>
                          <span className="font-mono font-semibold text-rust-600">
                            {formatRupiah(plan.monthlyBudgetLimit)}
                          </span>
                        </div>
                        <div className="rounded-xl bg-white p-2 border border-paper-line/60">
                          <span className="text-[10px] text-ink-faint block">Auto-Save Rutin</span>
                          <span className="font-mono font-semibold text-ink">
                            {formatRupiah(plan.recurringAmount)} / bln
                          </span>
                        </div>
                        <div className="rounded-xl bg-white p-2 border border-paper-line/60">
                          <span className="text-[10px] text-ink-faint block">Target Selesai</span>
                          <span className="font-medium text-ink">
                            {plan.deadline
                              ? new Date(`${plan.deadline}T00:00:00`).toLocaleDateString("id-ID", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })
                              : "—"}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowAiHistoryModal(false);
                  setShowAddForm(true);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-ledger-500 py-2.5 text-xs font-semibold text-white hover:bg-ledger-600 transition-colors"
              >
                <IconSparkle width={14} height={14} />
                <span>+ Buat Rancangan Baru (ML Budgeter)</span>
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Atur Batas Anggaran Bulanan */}
      {showBudgetModal && (
        <Modal title="Atur Batas Anggaran Bulanan" onClose={() => setShowBudgetModal(false)}>
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-ink-faint">
              Batas anggaran bulanan digunakan untuk mengkalkulasi batas belanja harian dan jatah uang jajan kamu secara otomatis setiap harinya.
            </p>

            <div>
              <label className="mb-1 block text-xs font-medium text-ink-soft">
                Batas Pengeluaran Bulanan (Rp)
              </label>
              <input
                type="number"
                min={0}
                step={50000}
                value={budgetInput}
                onChange={(e) => setBudgetInput(e.target.value)}
                placeholder="Contoh: 3000000"
                className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 font-mono text-sm text-ink focus:border-ledger-500 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-ink-faint">
                Rekomendasi sistem: {formatRupiah(Math.max(baseBudget.budgetLimitDefault, 1500000))}
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-paper-line">
              <button
                type="button"
                onClick={() => setShowBudgetModal(false)}
                className="rounded-lg border border-paper-line bg-paper px-3 py-1.5 text-xs font-medium text-ink hover:bg-paper-line"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const val = Number(budgetInput);
                  if (Number.isFinite(val) && val >= 0) {
                    setBudgetLimit(val);
                    localStorage.setItem("kas-budget-limit", String(val));
                    void api.put("/auth/me", { monthly_budget_limit: val }).catch(() => {});
                    window.dispatchEvent(new CustomEvent("kas-data-updated"));
                    setShowBudgetModal(false);
                  }
                }}
                className="rounded-lg bg-ledger-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-ledger-600"
              >
                Simpan Batas
              </button>
            </div>
          </div>
        </Modal>
      )}
    </Layout>
  );
}
