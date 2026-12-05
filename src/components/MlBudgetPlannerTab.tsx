import { useMemo, useRef, useState } from "react";
import {
  generateMlBudgetRecommendation,
  type MlBudgetRecommendation,
} from "../services/smartBudgetEngine";
import { formatRupiah } from "../utils/formatCurrency";
import type { Transaction } from "../types";
import type { SavingsGoal } from "../utils/savingsGoals";
import { IconCheck, IconCpu, IconEdit, IconPlus, IconTrash } from "./Icons";

type FixedCostPeriod = "weekly" | "monthly";

interface FixedCostItem {
  id: string;
  name: string;
  amount: string;
  period: FixedCostPeriod;
}

/** Rata-rata minggu per bulan (52 minggu / 12 bulan) */
const WEEKS_PER_MONTH = 52 / 12;

function toMonthlyAmount(item: FixedCostItem): number {
  const amt = Number(item.amount);
  if (!Number.isFinite(amt) || amt <= 0) return 0;
  return item.period === "weekly" ? Math.round(amt * WEEKS_PER_MONTH) : amt;
}

function createFixedCostItem(): FixedCostItem {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: "",
    amount: "",
    period: "monthly",
  };
}

interface Props {
  transactions?: Transaction[];
  goals?: SavingsGoal[];
  defaultMonthlyIncome?: number;
  onApply: (result: MlBudgetRecommendation) => Promise<void> | void;
}

const GOAL_PRESETS = [
  { name: "Dana Darurat", target: "10000000" },
  { name: "Beli HP Baru", target: "6000000" },
  { name: "Laptop / Kerja", target: "12000000" },
  { name: "Motor / Kendaraan", target: "20000000" },
];

export function MlBudgetPlannerTab({
  transactions = [],
  goals = [],
  defaultMonthlyIncome = 0,
  onApply,
}: Props) {
  const [monthlyIncome, setMonthlyIncome] = useState(
    defaultMonthlyIncome > 0 ? String(defaultMonthlyIncome) : ""
  );
  const [goalName, setGoalName] = useState("");
  const [targetAmount, setTargetAmount] = useState("");
  const [fixedCosts, setFixedCosts] = useState<FixedCostItem[]>(() => [createFixedCostItem()]);
  const [targetMonths, setTargetMonths] = useState("");
  const [lifestyleMode, setLifestyleMode] = useState<"aggressive" | "balanced" | "relaxed">("balanced");
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const goalNameInputRef = useRef<HTMLInputElement>(null);

  const numericIncome = Number(monthlyIncome);
  const numericTarget = Number(targetAmount);
  const numericFixed = useMemo(
    () => fixedCosts.reduce((sum, item) => sum + toMonthlyAmount(item), 0),
    [fixedCosts]
  );

  function updateFixedCost(id: string, patch: Partial<FixedCostItem>) {
    setFixedCosts((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function removeFixedCost(id: string) {
    setFixedCosts((prev) => {
      const next = prev.filter((item) => item.id !== id);
      return next.length > 0 ? next : [createFixedCostItem()];
    });
  }
  const numericMonths = Number(targetMonths) || 0;

  const recommendation = useMemo(() => {
    if (
      !Number.isFinite(numericIncome) ||
      numericIncome <= 0 ||
      !goalName.trim() ||
      !Number.isFinite(numericTarget) ||
      numericTarget <= 0
    ) {
      return null;
    }

    return generateMlBudgetRecommendation({
      monthlyIncome: numericIncome,
      goalName: goalName.trim(),
      targetAmount: numericTarget,
      fixedCostMonthly: numericFixed > 0 ? numericFixed : 0,
      targetMonths: numericMonths > 0 ? numericMonths : undefined,
      lifestyleMode,
      transactions,
      goals,
    });
  }, [numericIncome, goalName, numericTarget, numericFixed, numericMonths, lifestyleMode, transactions, goals]);

  async function handleApply() {
    if (!recommendation) return;
    setError(null);
    setApplying(true);
    try {
      await onApply(recommendation);
    } catch (err) {
      setError((err as Error).message || "Gagal menerapkan budgeting ML.");
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-lg border border-ledger-200 bg-ledger-50/70 px-3 py-2 text-[11px] text-ledger-800">
        <IconCpu width={15} height={15} className="mt-0.5 shrink-0 text-ledger-600" />
        <div>
          <span className="font-semibold">Machine Learning Budgeter:</span> Masukkan gaji & goals kamu. Sistem otomatis membaca pola transaksi kamu untuk membagi jatah tabungan, belanja pokok, dan uang jajan harian.
        </div>
      </div>

      {/* Input Wajib 1: Gaji Bulanan */}
      <div>
        <label className="mb-1 block text-xs font-medium text-ink-soft">
          Gaji / Pemasukan Bulanan (Rp) <span className="text-rust-500">*</span>
        </label>
        <input
          type="number"
          inputMode="numeric"
          min={100000}
          value={monthlyIncome}
          onChange={(e) => setMonthlyIncome(e.target.value)}
          placeholder="Contoh: 5000000"
          className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm tabular-nums focus:border-ledger-500"
        />
      </div>

      {/* Input Wajib 2: Goals (Bebas Ketik Manual + Contoh Cepat) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="block text-xs font-medium text-ink-soft">
            Goals / Target Keuangan <span className="text-rust-500">*</span>
          </label>
          <span className="text-[11px] text-ink-faint">Bebas ketik tujuan apa saja</span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input
            ref={goalNameInputRef}
            type="text"
            value={goalName}
            onChange={(e) => setGoalName(e.target.value)}
            maxLength={80}
            placeholder="Ketik bebas (misal: Modal Usaha)"
            className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm focus:border-ledger-500"
          />
          <input
            type="number"
            inputMode="numeric"
            min={50000}
            value={targetAmount}
            onChange={(e) => setTargetAmount(e.target.value)}
            placeholder="Nominal target (Rp)"
            className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm tabular-nums focus:border-ledger-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-medium text-ink-faint">Contoh cepat:</span>
          <button
            type="button"
            onClick={() => {
              setGoalName("");
              setTargetAmount("");
              goalNameInputRef.current?.focus();
            }}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
              !GOAL_PRESETS.some((p) => p.name === goalName)
                ? "border-ledger-500 bg-ledger-50 text-ledger-700"
                : "border-paper-line bg-paper text-ink-soft hover:border-ledger-400"
            }`}
          >
            <IconEdit width={11} height={11} />
            <span>Ketik Bebas</span>
          </button>
          {GOAL_PRESETS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() => {
                setGoalName(preset.name);
                setTargetAmount(preset.target);
              }}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                goalName === preset.name
                  ? "border-ledger-500 bg-ledger-50 text-ledger-700"
                  : "border-paper-line bg-paper text-ink-soft hover:border-ledger-400 hover:text-ledger-600"
              }`}
            >
              {preset.name}
            </button>
          ))}
        </div>
      </div>

      {/* Input Opsional: Daftar Biaya Tetap (Mingguan / Bulanan) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="block text-xs font-medium text-ink-soft">
            Biaya Tetap <span className="text-ink-faint">(Opsional)</span>
          </label>
          <span className="text-[11px] text-ink-faint">Auto dari histori jika kosong</span>
        </div>

        <div className="space-y-2">
          {fixedCosts.map((item) => (
            <div key={item.id} className="grid grid-cols-[1fr_auto] gap-1.5 sm:grid-cols-[1.3fr_1fr_auto_auto]">
              <input
                type="text"
                value={item.name}
                onChange={(e) => updateFixedCost(item.id, { name: e.target.value })}
                maxLength={40}
                placeholder="Nama (misal: Kos, Cicilan)"
                className="col-span-2 w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-xs focus:border-ledger-500 sm:col-span-1"
              />
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={item.amount}
                onChange={(e) => updateFixedCost(item.id, { amount: e.target.value })}
                placeholder="Nominal (Rp)"
                className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-xs tabular-nums focus:border-ledger-500"
              />
              <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-paper-line bg-white text-[11px] font-semibold">
                {([
                  { id: "weekly", label: "Minggu" },
                  { id: "monthly", label: "Bulan" },
                ] as const).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => updateFixedCost(item.id, { period: p.id })}
                    className={`px-2.5 py-2 transition-colors ${
                      item.period === p.id ? "bg-ledger-600 text-white" : "text-ink-soft hover:bg-paper"
                    }`}
                  >
                    /{p.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => removeFixedCost(item.id)}
                aria-label="Hapus biaya tetap"
                className="flex items-center justify-center rounded-lg border border-paper-line bg-white px-2.5 text-ink-faint hover:border-rust-300 hover:text-rust-600"
              >
                <IconTrash width={14} height={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setFixedCosts((prev) => [...prev, createFixedCostItem()])}
            className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-ledger-300 bg-ledger-50/50 px-3 py-1.5 text-[11px] font-semibold text-ledger-700 hover:bg-ledger-50"
          >
            <IconPlus width={12} height={12} />
            <span>Tambah Biaya Tetap</span>
          </button>
          {numericFixed > 0 && (
            <p className="text-[11px] text-ink-soft">
              Total setara: <span className="font-mono font-semibold text-ink">{formatRupiah(numericFixed)}</span>/bulan
            </p>
          )}
        </div>
      </div>

      {/* Input Opsional: Target Waktu */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-ink-soft">
            Target Waktu (Bulan) <span className="text-ink-faint">(Opsional)</span>
          </label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={120}
            value={targetMonths}
            onChange={(e) => setTargetMonths(e.target.value)}
            placeholder="Otomatis jika kosong"
            className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-xs tabular-nums focus:border-ledger-500"
          />
        </div>
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-ink-soft">
          Mode Kecepatan Goals
        </label>
        <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: "aggressive", label: "Cepat" },
                { id: "balanced", label: "Ideal" },
                { id: "relaxed", label: "Santai" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setLifestyleMode(m.id)}
                className={`rounded-lg border py-2 text-[11px] font-semibold transition-colors ${
                  lifestyleMode === m.id
                    ? "border-ledger-500 bg-ledger-50 text-ledger-700"
                    : "border-paper-line bg-white text-ink-soft"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
      </div>

      {/* Output Rekomendasi Machine Learning */}
      {recommendation && (
        <div className="space-y-3 rounded-xl border border-ledger-200 bg-paper p-3.5">
          <div className="flex items-center justify-between">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
              <IconCpu width={14} height={14} className="text-ledger-600" />
              <span>Hasil Budgeting Machine Learning</span>
            </p>
            <span className="rounded-full bg-ledger-100 px-2 py-0.5 text-[10px] font-semibold text-ledger-700">
              {recommendation.breakdown.monthsToReach} Bulan ({recommendation.breakdown.deadlineDate})
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg border border-paper-line bg-white p-2.5">
              <p className="text-[10px] text-ink-faint">Tabungan Goals / Bulan</p>
              <p className="mt-0.5 font-mono font-bold text-emerald-700">
                {formatRupiah(recommendation.breakdown.targetSavingsMonthly)}
              </p>
              <p className="text-[10px] text-ink-faint">
                ~{formatRupiah(recommendation.breakdown.targetSavingsDaily)}/hari
              </p>
            </div>

            <div className="rounded-lg border border-paper-line bg-white p-2.5">
              <p className="text-[10px] text-ink-faint">Jatah Jajan / Hari</p>
              <p className="mt-0.5 font-mono font-bold text-ledger-700">
                {formatRupiah(recommendation.breakdown.jajanDaily)}
              </p>
              <p className="text-[10px] text-ink-faint">
                {formatRupiah(recommendation.breakdown.jajanWeekly)}/minggu
              </p>
            </div>

            <div className="rounded-lg border border-paper-line bg-white p-2.5">
              <p className="text-[10px] text-ink-faint">Belanja Pokok / Bulan</p>
              <p className="mt-0.5 font-mono font-bold text-ink">
                {formatRupiah(recommendation.breakdown.livingNeeds)}
              </p>
              <p className="text-[10px] text-ink-faint">
                ~{formatRupiah(recommendation.livingNeedsWeekly)}/minggu
              </p>
            </div>

            <div className="rounded-lg border border-paper-line bg-white p-2.5">
              <p className="text-[10px] text-ink-faint">Batas Belanja Total / Hari</p>
              <p className="mt-0.5 font-mono font-bold text-ink">
                {formatRupiah(recommendation.dailyTotalLimit)}
              </p>
              <p className="text-[10px] text-ink-faint">
                Cadangan: {formatRupiah(recommendation.breakdown.emergencyBuffer)}/bln
              </p>
            </div>
          </div>

          <div className="space-y-1 rounded-lg bg-white/80 p-2.5 text-[11px] text-ink-soft">
            {recommendation.recommendedNotes.map((note, idx) => (
              <p key={idx}>• {note}</p>
            ))}
          </div>

          {error && <p className="text-xs text-rust-600">{error}</p>}

          <button
            type="button"
            onClick={handleApply}
            disabled={applying}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-ledger-600 py-2.5 text-xs font-semibold text-white hover:bg-ledger-700 disabled:opacity-50"
          >
            <IconCheck width={14} height={14} />
            <span>{applying ? "Menerapkan..." : "Terapkan Goals & Budgeting ML ke Sistem"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
