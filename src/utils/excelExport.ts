import ExcelJS from "exceljs";
import { categoryNameOf, type CategoryBreakdownItem, type Transaction } from "../types";
import { isJajanCategory, type JajanBudgetGuide } from "./budgetInsight";
import { getNotificationLogs, type BudgetAlertLogItem } from "./notificationLog";

const MAROON_HEADER = "FF881337";
const MAROON_DARK = "FF4C0519";
const ROSE_SOFT = "FFFFF1F2";
const BORDER_COLOR = "FFE5D5D8";
const CURRENCY_FMT = '"Rp" #,##0;-"Rp" #,##0;"Rp" 0';

const DAY_NAMES_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const MONTH_NAMES_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return monthKey;
  return `${MONTH_NAMES_ID[m - 1]} ${y}`;
}

function getDayName(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "-";
  return DAY_NAMES_ID[d.getDay()];
}

function applyCellBorder(cell: ExcelJS.Cell) {
  cell.border = {
    top: { style: "thin", color: { argb: BORDER_COLOR } },
    left: { style: "thin", color: { argb: BORDER_COLOR } },
    bottom: { style: "thin", color: { argb: BORDER_COLOR } },
    right: { style: "thin", color: { argb: BORDER_COLOR } },
  };
}

function styleHeaderRow(row: ExcelJS.Row, colCount: number) {
  row.height = 24;
  for (let i = 1; i <= colCount; i++) {
    const cell = row.getCell(i);
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: MAROON_HEADER },
    };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10, name: "Calibri" };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    applyCellBorder(cell);
  }
}

function styleBanner(ws: ExcelJS.Worksheet, title: string, subtitle: string, lastColLetter: string) {
  ws.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = ws.getCell("A1");
  titleCell.value = title;
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: MAROON_DARK } };
  titleCell.font = { bold: true, size: 13, color: { argb: "FFFFFFFF" }, name: "Calibri" };
  titleCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells(`A2:${lastColLetter}2`);
  const subCell = ws.getCell("A2");
  subCell.value = subtitle;
  subCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ROSE_SOFT } };
  subCell.font = { italic: true, size: 9.5, color: { argb: "FF4C0519" }, name: "Calibri" };
  subCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(2).height = 20;
}

function applyStatusStyle(cell: ExcelJS.Cell, status: "aman" | "waspada" | "over") {
  const palette = {
    aman: { bg: "FFDCFCE7", fg: "FF166534" },
    waspada: { bg: "FFFEF3C7", fg: "FF92400E" },
    over: { bg: "FFFEE2E2", fg: "FF991B1B" },
  }[status];
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: palette.bg } };
  cell.font = { bold: true, size: 10, color: { argb: palette.fg }, name: "Calibri" };
  cell.alignment = { vertical: "middle", horizontal: "center" };
}

export interface ExportMonthlyExcelParams {
  monthKey: string;
  transactions: Transaction[];
  monthlyIncome: number;
  monthlyExpense: number;
  categoryBreakdown: CategoryBreakdownItem[];
  guide: JajanBudgetGuide;
}

export async function exportMonthlyRecapExcel(params: ExportMonthlyExcelParams): Promise<string> {
  const {
    monthKey,
    transactions,
    monthlyIncome,
    monthlyExpense,
    categoryBreakdown,
    guide,
  } = params;

  const monthLabel = formatMonthLabel(monthKey);
  const generatedAt = new Date().toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "D'Cash Personal Finance";
  workbook.created = new Date();

  const logs: BudgetAlertLogItem[] = getNotificationLogs(monthKey);

  // =========================================================================
  // SHEET 1: Ringkasan Bulanan
  // =========================================================================
  const wsSummary = workbook.addWorksheet("Ringkasan Bulanan", {
    views: [{ state: "frozen", ySplit: 3 }],
  });
  styleBanner(
    wsSummary,
    `LAPORAN KEUANGAN & REKAP ANGGARAN — ${monthLabel.toUpperCase()}`,
    `D'Cash Personal Finance  |  Diekspor pada: ${generatedAt}`,
    "E"
  );

  wsSummary.getRow(4).values = ["Metrik Keuangan Bulanan", "Nilai", "Keterangan", "Status", ""];
  styleHeaderRow(wsSummary.getRow(4), 4);

  const expenses = transactions.filter((t) => t.type === "expense");
  const totalJajanSpent = expenses
    .filter((t) => isJajanCategory(categoryNameOf(t)))
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const totalPokokSpent = Math.max(monthlyExpense - totalJajanSpent, 0);
  const usagePct = guide.monthlyBudget > 0 ? (monthlyExpense / guide.monthlyBudget) * 100 : 0;

  const kpiRows: Array<{ label: string; value: number | string; note: string; status: string; isCurrency?: boolean; isPct?: boolean; badge?: "aman" | "waspada" | "over" }> = [
    { label: "Total Pemasukan", value: monthlyIncome, note: "Seluruh dana masuk bulan ini", status: "Masuk", isCurrency: true },
    { label: "Total Pengeluaran", value: monthlyExpense, note: `${expenses.length} transaksi pengeluaran`, status: "Keluar", isCurrency: true },
    { label: "Selisih / Net Cashflow", value: monthlyIncome - monthlyExpense, note: monthlyIncome >= monthlyExpense ? "Surplus kas" : "Defisit kas", status: monthlyIncome >= monthlyExpense ? "Surplus" : "Defisit", isCurrency: true, badge: monthlyIncome >= monthlyExpense ? "aman" : "over" },
    { label: "Batas Anggaran Bulanan", value: guide.monthlyBudget, note: "Plafon belanja bulan ini", status: "Target", isCurrency: true },
    { label: "Sisa Anggaran Bulanan", value: guide.remainingMonthlyBudget, note: `${usagePct.toFixed(1)}% dari batas terpakai`, status: guide.monthlyStatus === "over-budget" ? "Melebihi Batas" : guide.monthlyStatus === "hati-hati" ? "Waspada" : "Aman", isCurrency: true, badge: guide.monthlyStatus === "over-budget" ? "over" : guide.monthlyStatus === "hati-hati" ? "waspada" : "aman" },
    { label: "Pengeluaran Pokok (Needs)", value: totalPokokSpent, note: "Kebutuhan rutin & tagihan", status: "Pokok", isCurrency: true },
    { label: "Pengeluaran Jajan (Wants)", value: totalJajanSpent, note: `Kuota jajan bulanan: Rp ${guide.monthlyJajanBudget.toLocaleString("id-ID")}`, status: totalJajanSpent > guide.monthlyJajanBudget ? "Melebihi Kuota" : "Terkendali", isCurrency: true, badge: totalJajanSpent > guide.monthlyJajanBudget ? "over" : "aman" },
    { label: "Alokasi Batas Belanja Harian", value: guide.dailyTotalLimit, note: `Sisa ${guide.daysLeft} hari di siklus bulan ini`, status: "Panduan", isCurrency: true },
    { label: "Jatah Uang Jajan Harian", value: guide.dailyJajanLimit, note: "Rekomendasi maksimal jajan/hari", status: "Panduan", isCurrency: true },
  ];

  kpiRows.forEach((item, idx) => {
    const r = wsSummary.getRow(5 + idx);
    r.height = 20;
    r.getCell(1).value = item.label;
    r.getCell(1).font = { bold: true, size: 10, name: "Calibri" };
    r.getCell(2).value = item.value;
    if (item.isCurrency) {
      r.getCell(2).numFmt = CURRENCY_FMT;
      r.getCell(2).alignment = { vertical: "middle", horizontal: "right" };
    }
    r.getCell(3).value = item.note;
    r.getCell(4).value = item.status;
    if (item.badge) {
      applyStatusStyle(r.getCell(4), item.badge);
    } else {
      r.getCell(4).alignment = { vertical: "middle", horizontal: "center" };
    }
    for (let c = 1; c <= 4; c++) {
      if (idx % 2 === 1 && !(c === 4 && item.badge)) {
        r.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: ROSE_SOFT } };
      }
      applyCellBorder(r.getCell(c));
    }
  });

  // Breakdown kategori mulai baris 16
  const catStartRow = 16;
  wsSummary.getRow(catStartRow).values = ["No", "Kategori Pengeluaran", "Kelompok", "Total Nominal (Rp)", "Porsi (%)"];
  styleHeaderRow(wsSummary.getRow(catStartRow), 5);

  categoryBreakdown.forEach((cat, idx) => {
    const r = wsSummary.getRow(catStartRow + 1 + idx);
    r.height = 20;
    const isJajan = isJajanCategory(cat.name);
    r.getCell(1).value = idx + 1;
    r.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
    r.getCell(2).value = cat.name;
    r.getCell(3).value = isJajan ? "Jajan / Gaya Hidup" : "Kebutuhan Pokok";
    r.getCell(4).value = cat.amount;
    r.getCell(4).numFmt = CURRENCY_FMT;
    r.getCell(4).alignment = { vertical: "middle", horizontal: "right" };
    r.getCell(5).value = cat.percentage;
    r.getCell(5).numFmt = '0.0"%"';
    r.getCell(5).alignment = { vertical: "middle", horizontal: "right" };

    for (let c = 1; c <= 5; c++) {
      if (idx % 2 === 1) {
        r.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: ROSE_SOFT } };
      }
      applyCellBorder(r.getCell(c));
    }
  });

  const catTotalRowIdx = catStartRow + 1 + categoryBreakdown.length;
  const catTotalRow = wsSummary.getRow(catTotalRowIdx);
  catTotalRow.height = 22;
  catTotalRow.getCell(2).value = "TOTAL PENGELUARAN PER KATEGORI";
  catTotalRow.getCell(4).value =
    categoryBreakdown.length > 0
      ? { formula: `SUM(D${catStartRow + 1}:D${catTotalRowIdx - 1})` }
      : 0;
  catTotalRow.getCell(4).numFmt = CURRENCY_FMT;
  catTotalRow.getCell(5).value =
    categoryBreakdown.length > 0
      ? { formula: `SUM(E${catStartRow + 1}:E${catTotalRowIdx - 1})` }
      : 0;
  catTotalRow.getCell(5).numFmt = '0.0"%"';
  for (let c = 1; c <= 5; c++) {
    catTotalRow.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDE8EC" } };
    catTotalRow.getCell(c).font = { bold: true, size: 10, color: { argb: MAROON_DARK }, name: "Calibri" };
    applyCellBorder(catTotalRow.getCell(c));
  }

  wsSummary.columns = [
    { width: 32 },
    { width: 24 },
    { width: 34 },
    { width: 22 },
    { width: 14 },
  ];

  // =========================================================================
  // SHEET 2: Rincian Transaksi
  // =========================================================================
  const wsTx = workbook.addWorksheet("Rincian Transaksi", {
    views: [{ state: "frozen", ySplit: 4 }],
  });
  styleBanner(
    wsTx,
    `RINCIAN TRANSAKSI — ${monthLabel.toUpperCase()}`,
    `Total ${transactions.length} transaksi tercatat pada periode ${monthLabel}`,
    "I"
  );

  wsTx.getRow(4).values = [
    "No",
    "Tanggal",
    "Hari",
    "Jenis",
    "Kategori",
    "Kelompok",
    "Keterangan",
    "Sumber",
    "Nominal (Rp)",
  ];
  styleHeaderRow(wsTx.getRow(4), 9);
  wsTx.autoFilter = "A4:I4";

  const sortedTx = [...transactions].sort((a, b) =>
    a.transaction_date.localeCompare(b.transaction_date)
  );

  sortedTx.forEach((tx, idx) => {
    const rowIdx = 5 + idx;
    const r = wsTx.getRow(rowIdx);
    r.height = 20;
    const catName = categoryNameOf(tx) ?? "Tanpa kategori";
    const groupLabel =
      tx.type === "income"
        ? "Pemasukan"
        : isJajanCategory(catName)
          ? "Jajan / Wants"
          : "Pokok / Needs";

    r.getCell(1).value = idx + 1;
    r.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
    r.getCell(2).value = tx.transaction_date;
    r.getCell(2).alignment = { vertical: "middle", horizontal: "center" };
    r.getCell(3).value = getDayName(tx.transaction_date);
    r.getCell(4).value = tx.type === "income" ? "Pemasukan" : "Pengeluaran";
    r.getCell(4).alignment = { vertical: "middle", horizontal: "center" };
    r.getCell(5).value = catName;
    r.getCell(6).value = groupLabel;
    r.getCell(7).value = tx.description || "-";
    r.getCell(8).value = tx.source === "telegram" ? "Telegram" : "PWA Web";
    r.getCell(8).alignment = { vertical: "middle", horizontal: "center" };
    r.getCell(9).value = tx.type === "income" ? Number(tx.amount) : -Number(tx.amount);
    r.getCell(9).numFmt = CURRENCY_FMT;
    r.getCell(9).alignment = { vertical: "middle", horizontal: "right" };
    r.getCell(9).font = {
      bold: true,
      color: { argb: tx.type === "income" ? "FF166534" : "FF991B1B" },
      name: "Calibri",
      size: 10,
    };

    for (let c = 1; c <= 9; c++) {
      if (idx % 2 === 1) {
        r.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: ROSE_SOFT } };
      }
      applyCellBorder(r.getCell(c));
    }
  });

  const txTotalRowIdx = 5 + sortedTx.length;
  const txTotalRow = wsTx.getRow(txTotalRowIdx);
  txTotalRow.height = 22;
  txTotalRow.getCell(2).value = "NET ARUS KAS BULAN INI";
  txTotalRow.getCell(9).value =
    sortedTx.length > 0 ? { formula: `SUM(I5:I${txTotalRowIdx - 1})` } : 0;
  txTotalRow.getCell(9).numFmt = CURRENCY_FMT;
  for (let c = 1; c <= 9; c++) {
    txTotalRow.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDE8EC" } };
    txTotalRow.getCell(c).font = { bold: true, size: 10, color: { argb: MAROON_DARK }, name: "Calibri" };
    applyCellBorder(txTotalRow.getCell(c));
  }

  wsTx.columns = [
    { width: 6 },
    { width: 13 },
    { width: 11 },
    { width: 13 },
    { width: 18 },
    { width: 16 },
    { width: 32 },
    { width: 12 },
    { width: 18 },
  ];

  // =========================================================================
  // SHEET 3: Rekap Batas & Pemberitahuan
  // =========================================================================
  const wsAlert = workbook.addWorksheet("Rekap Batas & Pemberitahuan", {
    views: [{ state: "frozen", ySplit: 4 }],
  });
  styleBanner(
    wsAlert,
    `REKAP PEMBERITAHUAN BELANJA & BATAS HARIAN — ${monthLabel.toUpperCase()}`,
    `Evaluasi batas belanja harian, jatah jajan, & log peringatan selama 1 bulan penuh`,
    "H"
  );

  wsAlert.getRow(4).values = [
    "Tanggal",
    "Hari",
    "Belanja Total (Rp)",
    "Belanja Jajan (Rp)",
    "Batas Harian (Rp)",
    "Selisih Harian (Rp)",
    "Status Batas",
    "Catatan Pemberitahuan",
  ];
  styleHeaderRow(wsAlert.getRow(4), 8);

  const [yStr, mStr] = monthKey.split("-").map(Number);
  const daysInMonth = yStr && mStr ? new Date(yStr, mStr, 0).getDate() : 30;
  const referenceDailyLimit =
    guide.monthlyBudget > 0 ? Math.round(guide.monthlyBudget / daysInMonth) : guide.dailyTotalLimit;

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${monthKey}-${String(day).padStart(2, "0")}`;
    const dayExpenses = expenses.filter((t) => t.transaction_date === dateStr);
    const daySpent = dayExpenses.reduce((s, t) => s + Number(t.amount || 0), 0);
    const dayJajan = dayExpenses
      .filter((t) => isJajanCategory(categoryNameOf(t)))
      .reduce((s, t) => s + Number(t.amount || 0), 0);

    const diff = referenceDailyLimit - daySpent;
    const dayLogs = logs.filter((l) => l.date === dateStr);

    let statusText = "Aman";
    let badge: "aman" | "waspada" | "over" = "aman";
    if (daySpent > referenceDailyLimit && referenceDailyLimit > 0) {
      statusText = "Melebihi Batas";
      badge = "over";
    } else if (daySpent >= referenceDailyLimit * 0.8 && referenceDailyLimit > 0) {
      statusText = "Waspada (≥80%)";
      badge = "waspada";
    }

    const noteText =
      dayLogs.length > 0
        ? dayLogs.map((l) => l.title).join("; ")
        : daySpent > referenceDailyLimit && referenceDailyLimit > 0
          ? `Pengeluaran melebihi batas harian sebesar Rp ${(daySpent - referenceDailyLimit).toLocaleString("id-ID")}`
          : daySpent === 0
            ? "Tidak ada pengeluaran"
            : "Pengeluaran masih dalam batas aman";

    const r = wsAlert.getRow(4 + day);
    r.height = 20;
    r.getCell(1).value = dateStr;
    r.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
    r.getCell(2).value = getDayName(dateStr);
    r.getCell(3).value = daySpent;
    r.getCell(3).numFmt = CURRENCY_FMT;
    r.getCell(4).value = dayJajan;
    r.getCell(4).numFmt = CURRENCY_FMT;
    r.getCell(5).value = referenceDailyLimit;
    r.getCell(5).numFmt = CURRENCY_FMT;
    r.getCell(6).value = diff;
    r.getCell(6).numFmt = CURRENCY_FMT;
    r.getCell(7).value = statusText;
    applyStatusStyle(r.getCell(7), badge);
    r.getCell(8).value = noteText;

    for (let c = 1; c <= 8; c++) {
      if (day % 2 === 0 && c !== 7) {
        r.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: ROSE_SOFT } };
      }
      applyCellBorder(r.getCell(c));
    }
  }

  // Tabel Log Peringatan di bawah rekap harian
  const logHeaderRowIdx = 4 + daysInMonth + 2;
  wsAlert.getRow(logHeaderRowIdx).values = [
    "Waktu Peringatan",
    "Tanggal",
    "Cakupan",
    "Level",
    "Judul Pemberitahuan",
    "Detail Pesan Pemberitahuan",
    "Sumber",
    "Kelebihan (Rp)",
  ];
  styleHeaderRow(wsAlert.getRow(logHeaderRowIdx), 8);

  if (logs.length === 0) {
    const emptyRow = wsAlert.getRow(logHeaderRowIdx + 1);
    emptyRow.height = 20;
    wsAlert.mergeCells(`A${logHeaderRowIdx + 1}:H${logHeaderRowIdx + 1}`);
    emptyRow.getCell(1).value = "Belum ada log peringatan over-budget yang terekam di browser pada bulan ini.";
    emptyRow.getCell(1).font = { italic: true, color: { argb: "FF6B7280" }, size: 10 };
    applyCellBorder(emptyRow.getCell(1));
  } else {
    logs.forEach((log, idx) => {
      const r = wsAlert.getRow(logHeaderRowIdx + 1 + idx);
      r.height = 22;
      r.getCell(1).value = new Date(log.timestamp).toLocaleString("id-ID");
      r.getCell(2).value = log.date;
      r.getCell(3).value = log.scope.toUpperCase();
      r.getCell(4).value = log.level === "over-budget" ? "OVER BUDGET" : "WASPADA";
      applyStatusStyle(r.getCell(4), log.level === "over-budget" ? "over" : "waspada");
      r.getCell(5).value = log.title;
      r.getCell(6).value = log.message;
      r.getCell(7).value = log.triggerSource.toUpperCase();
      r.getCell(8).value = log.excessAmount;
      r.getCell(8).numFmt = CURRENCY_FMT;

      for (let c = 1; c <= 8; c++) {
        applyCellBorder(r.getCell(c));
      }
    });
  }

  wsAlert.columns = [
    { width: 18 },
    { width: 12 },
    { width: 18 },
    { width: 18 },
    { width: 22 },
    { width: 32 },
    { width: 16 },
    { width: 42 },
  ];

  // Generate & trigger download di browser
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const fileName = `Rekap-Keuangan-DCash-${monthKey}.xlsx`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);

  return fileName;
}
