import type { TransactionType } from "../types";

export interface RecurringRule {
  id: string;
  type: TransactionType;
  amount: number;
  description: string;
  category_id: string | null;
  dayOfMonth: number; // 1..31
  active: boolean;
  lastAppliedMonth?: string; // YYYY-MM
}

const RECURRING_STORAGE_KEY = "kas-recurring-rules-v1";

export function getRecurringRules(): RecurringRule[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(RECURRING_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecurringRule[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistRules(rules: RecurringRule[]): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(RECURRING_STORAGE_KEY, JSON.stringify(rules));
}

export function addRecurringRule(
  input: Omit<RecurringRule, "id" | "active" | "lastAppliedMonth">
): RecurringRule[] {
  const rules = getRecurringRules();
  const next: RecurringRule[] = [
    ...rules,
    {
      ...input,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      dayOfMonth: Math.min(Math.max(Math.round(input.dayOfMonth), 1), 31),
      active: true,
    },
  ];
  persistRules(next);
  return next;
}

export function toggleRecurringRule(id: string): RecurringRule[] {
  const next = getRecurringRules().map((r) =>
    r.id === id ? { ...r, active: !r.active } : r
  );
  persistRules(next);
  return next;
}

export function deleteRecurringRule(id: string): RecurringRule[] {
  const next = getRecurringRules().filter((r) => r.id !== id);
  persistRules(next);
  return next;
}

export function getDueRecurringRules(now: Date = new Date()): RecurringRule[] {
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const currentDay = now.getDate();

  return getRecurringRules().filter(
    (r) =>
      r.active &&
      r.amount > 0 &&
      r.dayOfMonth <= currentDay &&
      r.lastAppliedMonth !== monthKey
  );
}

export function markRecurringApplied(ids: string[], monthKey: string): void {
  if (ids.length === 0) return;
  const idSet = new Set(ids);
  const next = getRecurringRules().map((r) =>
    idSet.has(r.id) ? { ...r, lastAppliedMonth: monthKey } : r
  );
  persistRules(next);
}
