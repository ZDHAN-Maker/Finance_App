export interface BudgetAlertLogItem {
  id: string;
  timestamp: string;
  date: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  scope: "daily" | "jajan" | "monthly";
  level: "warning" | "over-budget";
  title: string;
  message: string;
  spentAmount: number;
  limitAmount: number;
  excessAmount: number;
  triggerSource: "pwa" | "telegram" | "manual";
}

const LOG_STORAGE_KEY = "kas-budget-alert-logs";
const AUTO_TELEGRAM_KEY = "kas-auto-telegram-overbudget";
const MAX_LOG_ITEMS = 300;

export function getAutoTelegramAlertEnabled(): boolean {
  if (typeof window === "undefined") return true;
  const raw = localStorage.getItem(AUTO_TELEGRAM_KEY);
  return raw === null ? true : raw === "true";
}

export function setAutoTelegramAlertEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(AUTO_TELEGRAM_KEY, String(enabled));
}

export function getNotificationLogs(monthKey?: string): BudgetAlertLogItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as BudgetAlertLogItem[];
    if (!Array.isArray(parsed)) return [];
    const filtered = monthKey
      ? parsed.filter((item) => item.monthKey === monthKey)
      : parsed;
    return filtered.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  } catch {
    return [];
  }
}

export function appendNotificationLog(
  input: Omit<BudgetAlertLogItem, "id" | "timestamp">
): BudgetAlertLogItem {
  const newItem: BudgetAlertLogItem = {
    ...input,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
  };

  if (typeof window === "undefined") return newItem;

  const existing = getNotificationLogs();
  const updated = [newItem, ...existing].slice(0, MAX_LOG_ITEMS);
  try {
    localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn("Gagal menyimpan log pemberitahuan:", err);
  }
  return newItem;
}

export function clearNotificationLogs(monthKey?: string): void {
  if (typeof window === "undefined") return;
  if (!monthKey) {
    localStorage.removeItem(LOG_STORAGE_KEY);
    return;
  }
  const remaining = getNotificationLogs().filter((item) => item.monthKey !== monthKey);
  localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(remaining));
}
