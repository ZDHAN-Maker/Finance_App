import type { JajanBudgetGuide } from "./budgetInsight";
import { formatRupiah } from "./formatCurrency";
import { api } from "../services/api";
import {
  appendNotificationLog,
  getAutoTelegramAlertEnabled,
  type BudgetAlertLogItem,
} from "./notificationLog";

const NOTIF_DATE_KEY = "kas-last-notif-date";

export async function requestNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return await Notification.requestPermission();
}

export function isNotificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

/**
 * Mengirim notifikasi lokal ke HP (via Service Worker PWA atau Notification API).
 */
export async function sendDeviceNotification(title: string, options: NotificationOptions = {}): Promise<boolean> {
  if (!isNotificationSupported()) {
    return false;
  }

  // Jika izin belum diberikan, coba minta izin terlebih dahulu
  if (Notification.permission === "default") {
    const perm = await requestNotificationPermission();
    if (perm !== "granted") return false;
  } else if (Notification.permission !== "granted") {
    return false;
  }

  const defaultOptions: NotificationOptions = {
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    ...options,
  };

  try {
    // Utamakan Service Worker registration (didukung di PWA Android/Mobile)
    if ("serviceWorker" in navigator) {
      try {
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
        ]);
        if (reg && "showNotification" in reg) {
          await reg.showNotification(title, defaultOptions);
          return true;
        }
      } catch (swErr) {
        console.warn("SW showNotification gagal, beralih ke window.Notification:", swErr);
      }
    }
    // Fallback standard window.Notification
    if (typeof Notification !== "undefined") {
      new Notification(title, defaultOptions);
      return true;
    }
    return false;
  } catch (err) {
    console.warn("Gagal menampilkan notifikasi perangkat:", err);
    return false;
  }
}

/**
 * Mengirim notifikasi batasan keuangan & jajan ke HP.
 */
export async function sendBudgetLimitNotification(guide: JajanBudgetGuide): Promise<boolean> {
  const statusLabel =
    guide.jajanStatus === "over-budget"
      ? "Over Budget"
      : guide.jajanStatus === "waspada"
      ? "Waspada Jajan"
      : "Anggaran Aman";

  const title = `D'Cash - Batasan Keuangan & Jajan (${statusLabel})`;
  const sisaJajanStr =
    guide.todayJajanRemaining >= 0
      ? formatRupiah(guide.todayJajanRemaining)
      : `-${formatRupiah(Math.abs(guide.todayJajanRemaining))}`;

  const body =
    `Batas belanja hari ini: ${formatRupiah(guide.dailyTotalLimit)} (Sisa: ${formatRupiah(guide.todayTotalRemaining)}).\n` +
    `Jatah jajan: ${formatRupiah(guide.dailyJajanLimit)}/hari (Sisa jajan hari ini: ${sisaJajanStr}).\n` +
    `Sisa hari: ${guide.daysLeft} hari lagi bulan ini.`;

  return sendDeviceNotification(title, {
    body,
    tag: `budget-daily-${new Date().toISOString().slice(0, 10)}`,
    data: { url: "/dashboard" },
  });
}

/**
 * Cek dan kirim briefing otomatis satu kali sehari saat user membuka aplikasi di HP.
 */
export async function checkAndSendDailyBriefing(guide: JajanBudgetGuide): Promise<void> {
  if (typeof window === "undefined") return;
  const todayStr = new Date().toISOString().slice(0, 10);
  const lastSent = localStorage.getItem(NOTIF_DATE_KEY);

  if (lastSent !== todayStr && Notification.permission === "granted") {
    const success = await sendBudgetLimitNotification(guide);
    if (success) {
      localStorage.setItem(NOTIF_DATE_KEY, todayStr);
    }
  }
}

/**
 * Mengirim ringkasan lengkap ke Telegram bot HP user,
 * SEKALIGUS memicu notifikasi pop-up di layar HP.
 */
export async function sendTelegramBudgetAlert(
  guide: JajanBudgetGuide,
  options: { triggerDeviceNotif?: boolean } = { triggerDeviceNotif: true }
): Promise<{ success: boolean; deviceNotifSent: boolean; message: string }> {
  // 1. Munculkan notifikasi ke layar HP secara bersamaan jika diaktifkan
  let deviceNotifSent = false;
  if (options.triggerDeviceNotif !== false && isNotificationSupported()) {
    try {
      deviceNotifSent = await sendBudgetLimitNotification(guide);
    } catch (e) {
      console.warn("Gagal menampilkan notifikasi perangkat saat trigger Telegram:", e);
    }
  }

  // 2. Kirim pesan ke bot Telegram
  try {
    const res = await api.put<{ success: boolean; message: string }>("/auth/telegram-link", {
      monthlyBudget: guide.monthlyBudget,
      monthlyExpense: guide.monthlyExpense,
      remainingMonthlyBudget: guide.remainingMonthlyBudget,
      dailyTotalLimit: guide.dailyTotalLimit,
      todayTotalRemaining: guide.todayTotalRemaining,
      dailyJajanLimit: guide.dailyJajanLimit,
      todayJajanRemaining: guide.todayJajanRemaining,
      todayJajanSpent: guide.todayJajanSpent,
      daysLeft: guide.daysLeft,
      headline: guide.headline,
    });
    return {
      success: res?.success ?? true,
      deviceNotifSent,
      message: res?.message ?? "Ringkasan berhasil dikirim ke Telegram kamu!",
    };
  } catch (err) {
    const errorMsg = (err as Error).message || "Gagal mengirim ke Telegram.";
    return { success: false, deviceNotifSent, message: errorMsg };
  }
}

export interface ThresholdEvaluationResult {
  alerts: BudgetAlertLogItem[];
  highestLevel: "over-budget" | "warning" | null;
  summaryBanner: string | null;
  telegramSent: boolean;
}

/**
 * Mengevaluasi batas anggaran (harian, jajan, bulanan) setelah ada pengeluaran baru.
 * Jika >= 80% (waspada) atau > 100% (over-budget), catat ke log pemberitahuan,
 * tampilkan notifikasi HP, dan (jika aktif) kirim alert otomatis ke Telegram.
 */
export async function evaluateAndTriggerBudgetAlerts(params: {
  guide: JajanBudgetGuide;
  monthKey: string;
  dateStr?: string;
  triggerSource?: "pwa" | "manual";
}): Promise<ThresholdEvaluationResult> {
  const {
    guide,
    monthKey,
    dateStr = new Date().toISOString().slice(0, 10),
    triggerSource = "pwa",
  } = params;

  const candidateAlerts: Array<Omit<BudgetAlertLogItem, "id" | "timestamp">> = [];

  // 1. Cek Jatah Jajan Harian
  if (guide.jajanStatus === "over-budget") {
    const excess = Math.abs(guide.todayJajanRemaining);
    candidateAlerts.push({
      date: dateStr,
      monthKey,
      scope: "jajan",
      level: "over-budget",
      title: "Jajan Harian Melebihi Batas!",
      message: `Jajan hari ini ${formatRupiah(guide.todayJajanSpent)} (batas ${formatRupiah(guide.dailyJajanLimit)}). Kelebihan ${formatRupiah(excess)}.`,
      spentAmount: guide.todayJajanSpent,
      limitAmount: guide.dailyJajanLimit,
      excessAmount: excess,
      triggerSource,
    });
  } else if (guide.jajanStatus === "waspada" && guide.todayJajanSpent > 0) {
    candidateAlerts.push({
      date: dateStr,
      monthKey,
      scope: "jajan",
      level: "warning",
      title: "Jatah Jajan Hampir Habis",
      message: `Jajan hari ini ${formatRupiah(guide.todayJajanSpent)} dari kuota ${formatRupiah(guide.dailyJajanLimit)} (sisa ${formatRupiah(Math.max(guide.todayJajanRemaining, 0))}).`,
      spentAmount: guide.todayJajanSpent,
      limitAmount: guide.dailyJajanLimit,
      excessAmount: 0,
      triggerSource,
    });
  }

  // 2. Cek Batas Belanja Harian Total
  if (guide.dailyStatus === "over-budget" && guide.dailyTotalLimit > 0) {
    const excess = Math.max(guide.todayTotalSpent - guide.dailyTotalLimit, 0);
    candidateAlerts.push({
      date: dateStr,
      monthKey,
      scope: "daily",
      level: "over-budget",
      title: "Belanja Harian Melebihi Batas!",
      message: `Total belanja hari ini ${formatRupiah(guide.todayTotalSpent)} melampaui batas aman ${formatRupiah(guide.dailyTotalLimit)} (+${formatRupiah(excess)}).`,
      spentAmount: guide.todayTotalSpent,
      limitAmount: guide.dailyTotalLimit,
      excessAmount: excess,
      triggerSource,
    });
  } else if (guide.dailyStatus === "hati-hati" && guide.todayTotalSpent > 0 && guide.dailyTotalLimit > 0) {
    candidateAlerts.push({
      date: dateStr,
      monthKey,
      scope: "daily",
      level: "warning",
      title: "Belanja Harian Mendekati Batas",
      message: `Belanja hari ini ${formatRupiah(guide.todayTotalSpent)} dari batas ${formatRupiah(guide.dailyTotalLimit)} (sisa ${formatRupiah(guide.todayTotalRemaining)}).`,
      spentAmount: guide.todayTotalSpent,
      limitAmount: guide.dailyTotalLimit,
      excessAmount: 0,
      triggerSource,
    });
  }

  // 3. Cek Anggaran Bulanan
  if (guide.monthlyStatus === "over-budget" && guide.monthlyBudget > 0) {
    const excess = Math.max(guide.monthlyExpense - guide.monthlyBudget, 0);
    candidateAlerts.push({
      date: dateStr,
      monthKey,
      scope: "monthly",
      level: "over-budget",
      title: "Anggaran Bulanan Terlampaui!",
      message: `Total pengeluaran bulan ini ${formatRupiah(guide.monthlyExpense)} melebihi anggaran ${formatRupiah(guide.monthlyBudget)} (+${formatRupiah(excess)}).`,
      spentAmount: guide.monthlyExpense,
      limitAmount: guide.monthlyBudget,
      excessAmount: excess,
      triggerSource,
    });
  } else if (guide.monthlyStatus === "hati-hati" && guide.monthlyExpense > 0 && guide.monthlyBudget > 0) {
    candidateAlerts.push({
      date: dateStr,
      monthKey,
      scope: "monthly",
      level: "warning",
      title: "Anggaran Bulanan ≥85% Terpakai",
      message: `Pengeluaran bulan ini ${formatRupiah(guide.monthlyExpense)} dari anggaran ${formatRupiah(guide.monthlyBudget)} (sisa ${formatRupiah(guide.remainingMonthlyBudget)}).`,
      spentAmount: guide.monthlyExpense,
      limitAmount: guide.monthlyBudget,
      excessAmount: 0,
      triggerSource,
    });
  }

  if (candidateAlerts.length === 0) {
    return { alerts: [], highestLevel: null, summaryBanner: null, telegramSent: false };
  }

  const savedAlerts = candidateAlerts.map((item) => appendNotificationLog(item));
  const hasOverBudget = savedAlerts.some((a) => a.level === "over-budget");
  const highestLevel: "over-budget" | "warning" = hasOverBudget ? "over-budget" : "warning";

  const primary = savedAlerts.find((a) => a.level === "over-budget") ?? savedAlerts[0];
  const notifTitle = hasOverBudget
    ? "D'Cash - Peringatan Batas Belanja Terlampaui"
    : "D'Cash - Pengingat Batas Belanja";
  const notifBody = savedAlerts.map((a) => `- ${a.message}`).join("\n");

  await sendDeviceNotification(notifTitle, {
    body: notifBody,
    tag: `budget-threshold-${dateStr}-${highestLevel}`,
    data: { url: "/dashboard" },
  });

  let telegramSent = false;
  if (hasOverBudget && getAutoTelegramAlertEnabled()) {
    try {
      const res = await sendTelegramBudgetAlert(guide, { triggerDeviceNotif: false });
      telegramSent = res.success;
    } catch {
      telegramSent = false;
    }
  }

  const summaryBanner = hasOverBudget
    ? `${primary.title} ${primary.message}${telegramSent ? " (Alert terkirim ke Telegram)" : ""}`
    : `${primary.title} ${primary.message}`;

  return {
    alerts: savedAlerts,
    highestLevel,
    summaryBanner,
    telegramSent,
  };
}

/**
 * Mengirim notifikasi HP setiap kali ada transaksi pemasukan atau pengeluaran baru.
 */
export async function sendTransactionActivityNotification(params: {
  type: "income" | "expense";
  amount: number;
  description?: string;
  guide?: JajanBudgetGuide;
}): Promise<boolean> {
  const { type, amount, description, guide } = params;
  const note = description?.trim() ? ` (${description.trim()})` : "";

  if (type === "income") {
    return sendDeviceNotification("D'Cash - Pemasukan Dicatat", {
      body: `+${formatRupiah(amount)}${note} telah ditambahkan ke kas bulan ini.`,
      tag: `tx-income-${Date.now()}`,
      data: { url: "/dashboard" },
    });
  }

  const sisaInfo = guide
    ? ` Sisa belanja aman hari ini: ${formatRupiah(guide.todayTotalRemaining)} | Sisa jajan: ${formatRupiah(Math.max(guide.todayJajanRemaining, 0))}.`
    : "";

  return sendDeviceNotification("D'Cash - Pengeluaran Dicatat", {
    body: `-${formatRupiah(amount)}${note}.${sisaInfo}`,
    tag: `tx-expense-${Date.now()}`,
    data: { url: "/dashboard" },
  });
}

