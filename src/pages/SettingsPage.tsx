import { useEffect, useState } from "react";
import { Layout } from "../components/Layout";
import { useAuth } from "../hooks/useAuth";
import { useCategories } from "../hooks/useCategories";
import { api } from "../services/api";
import type { AppUserProfile, TransactionType } from "../types";
import { IconBell, IconLogout, IconPlus, IconSend, IconTrash } from "../components/Icons";
import { sendDeviceNotification } from "../utils/notificationService";
import {
  getAutoTelegramAlertEnabled,
  setAutoTelegramAlertEnabled,
} from "../utils/notificationLog";
import {
  addRecurringRule,
  deleteRecurringRule,
  getRecurringRules,
  toggleRecurringRule,
  type RecurringRule,
} from "../utils/recurringTransactions";
import { formatRupiah } from "../utils/formatCurrency";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface LinkCodeResult {
  code: string;
  expires_at: string;
  bot_username: string | null;
  instructions: string;
}

export function SettingsPage() {
  const { session, signOut } = useAuth();
  const [profile, setProfile] = useState<AppUserProfile | null>(null);
  const [linkResult, setLinkResult] = useState<LinkCodeResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | "unsupported">("unsupported");
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installReady, setInstallReady] = useState(false);
  const [autoTelegramAlert, setAutoTelegramAlert] = useState(() => getAutoTelegramAlertEnabled());
  const { categories } = useCategories();
  const [startingBalanceInput, setStartingBalanceInput] = useState("");
  const [savingBalance, setSavingBalance] = useState(false);
  const [balanceSavedMsg, setBalanceSavedMsg] = useState<string | null>(null);

  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>(() => getRecurringRules());
  const [recType, setRecType] = useState<TransactionType>("expense");
  const [recAmount, setRecAmount] = useState("");
  const [recDesc, setRecDesc] = useState("");
  const [recCategoryId, setRecCategoryId] = useState("");
  const [recDay, setRecDay] = useState("1");

  async function loadProfile() {
    setLoading(true);
    try {
      const res = await api.get<{ data: AppUserProfile }>("/auth/me");
      setProfile(res.data);
      if (res.data.starting_balance !== undefined && res.data.starting_balance !== null) {
        setStartingBalanceInput(String(res.data.starting_balance));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveStartingBalance(e: React.FormEvent) {
    e.preventDefault();
    const val = Number(startingBalanceInput || 0);
    if (!Number.isFinite(val)) return;
    setSavingBalance(true);
    setBalanceSavedMsg(null);
    try {
      const res = await api.put<{ message?: string }>("/auth/me", { starting_balance: val });
      setBalanceSavedMsg(res.message ?? "Saldo awal berhasil disimpan.");
      setTimeout(() => setBalanceSavedMsg(null), 3500);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingBalance(false);
    }
  }

  function handleAddRecurringRule(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(recAmount);
    const day = Number(recDay);
    if (!Number.isFinite(amt) || amt <= 0 || !recDesc.trim()) return;
    const updated = addRecurringRule({
      type: recType,
      amount: amt,
      description: recDesc.trim(),
      category_id: recCategoryId || null,
      dayOfMonth: Number.isFinite(day) ? day : 1,
    });
    setRecurringRules(updated);
    setRecAmount("");
    setRecDesc("");
    setRecCategoryId("");
  }

  useEffect(() => {
    loadProfile();

    if ("Notification" in window) {
      setNotificationPermission(Notification.permission);
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPromptEvent(event as BeforeInstallPromptEvent);
      setInstallReady(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    };
  }, []);

  async function handleGenerateCode() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ data: LinkCodeResult }>("/auth/telegram-link");
      setLinkResult(res.data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlink() {
    setBusy(true);
    setError(null);
    try {
      await api.delete("/auth/telegram-link");
      setLinkResult(null);
      await loadProfile();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleEnableNotifications() {
    if (!("Notification" in window)) {
      setNotificationPermission("unsupported");
      return;
    }

    const permission = await Notification.requestPermission();
    setNotificationPermission(permission);
    setError(permission === "granted" ? null : "Notifikasi dibatalkan. Anda tetap bisa pakai reminder di browser.");
  }

  async function handleInstallApp() {
    if (!installPromptEvent) return;

    await installPromptEvent.prompt();
    setInstallReady(false);
    setInstallPromptEvent(null);
  }

  return (
    <Layout>
      <h1 className="mb-5 font-display text-2xl font-semibold text-ink">Pengaturan</h1>

      <section className="mb-4 rounded-card border border-paper-line bg-paper-card p-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">Akun</p>
        <p className="mt-2 font-medium text-ink">{profile?.name ?? "—"}</p>
        <p className="text-sm text-ink-faint">{session?.user.email}</p>
      </section>

      <section className="mb-4 rounded-card border border-paper-line bg-paper-card p-5">
        <div className="mb-3 flex items-center gap-2">
          <IconSend width={18} height={18} className="text-ledger-500" />
          <p className="font-display text-base font-semibold text-ink">Telegram</p>
        </div>

        {loading ? (
          <p className="text-sm text-ink-faint">Memuat status...</p>
        ) : profile?.telegram_connected ? (
          <div>
            <p className="mb-3 text-sm text-ledger-600">✅ Akun Telegram sudah terhubung.</p>
            <button
              onClick={handleUnlink}
              disabled={busy}
              className="rounded-lg border border-paper-line px-3 py-2 text-sm font-medium text-rust-500 hover:bg-rust-50 disabled:opacity-60"
            >
              Putuskan koneksi
            </button>
          </div>
        ) : linkResult ? (
          <div className="space-y-2">
            <p className="text-sm text-ink-soft">
              Buka chat dengan bot Telegram{linkResult.bot_username ? ` @${linkResult.bot_username}` : ""} lalu kirim:
            </p>
            <p className="rounded-lg bg-paper px-3 py-2 font-mono text-base font-semibold tracking-widest text-ledger-600">
              /link {linkResult.code}
            </p>
            <p className="text-xs text-ink-faint">
              Kode berlaku sampai {new Date(linkResult.expires_at).toLocaleTimeString("id-ID")}.
            </p>
          </div>
        ) : (
          <div>
            <p className="mb-3 text-sm text-ink-faint">
              Hubungkan akun Telegram supaya transaksi yang kamu kirim lewat bot masuk ke dashboard yang sama.
            </p>
            <button
              onClick={handleGenerateCode}
              disabled={busy}
              className="rounded-lg bg-ledger-500 px-3 py-2 text-sm font-semibold text-white hover:bg-ledger-600 disabled:opacity-60"
            >
              {busy ? "Membuat kode..." : "Hubungkan Telegram"}
            </button>
          </div>
        )}

        {error && <p className="mt-3 text-sm text-rust-500">{error}</p>}
      </section>

      <section className="mb-4 rounded-card border border-paper-line bg-paper-card p-5">
        <p className="font-display text-base font-semibold text-ink">Notifikasi & install</p>

        <div className="mt-3 space-y-3">
          <button
            type="button"
            onClick={handleEnableNotifications}
            className="w-full rounded-lg bg-ledger-500 px-3 py-2.5 text-sm font-semibold text-white hover:bg-ledger-600"
          >
            {notificationPermission === "granted"
              ? "Notifikasi aktif"
              : notificationPermission === "denied"
                ? "Notifikasi diblokir"
                : "Izinkan notifikasi"}
          </button>

          <button
            type="button"
            onClick={async () => {
              if (notificationPermission !== "granted") {
                const res = await Notification.requestPermission();
                setNotificationPermission(res);
                if (res !== "granted") return;
              }
              await sendDeviceNotification("D'Cash - Batasan Hari Ini", {
                body: "Notifikasi HP aktif! Kamu akan menerima pengingat batas belanja & jatah jajan harian.",
              });
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-paper-line bg-paper px-3 py-2 text-xs font-semibold text-ink hover:bg-paper-line"
          >
            <IconBell width={14} height={14} className="text-ledger-600" />
            <span>Tes Notifikasi Batasan ke HP</span>
          </button>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-paper-line bg-paper px-3 py-2.5">
            <div>
              <p className="text-xs font-semibold text-ink">Alert Otomatis ke Telegram Saat Over-Budget</p>
              <p className="text-[11px] text-ink-faint">
                Kirim peringatan ke Telegram otomatis bila pengeluaran melebihi batas harian/bulanan.
              </p>
            </div>
            <input
              type="checkbox"
              checked={autoTelegramAlert}
              onChange={(e) => {
                const next = e.target.checked;
                setAutoTelegramAlert(next);
                setAutoTelegramAlertEnabled(next);
              }}
              className="h-4 w-4 accent-ledger-600"
            />
          </label>

          {installReady && installPromptEvent && (
            <button
              type="button"
              onClick={handleInstallApp}
              className="w-full rounded-lg border border-paper-line bg-paper px-3 py-2.5 text-sm font-semibold text-ink hover:bg-paper-line"
            >
              Install ke HP
            </button>
          )}
        </div>
      </section>

      {/* Saldo Awal */}
      <section className="mb-4 rounded-card border border-paper-line bg-paper-card p-5">
        <p className="font-display text-base font-semibold text-ink">Saldo Awal Kas</p>
        <p className="mt-1 text-xs text-ink-faint">
          Atur saldo awal rekening/dompet kamu agar total saldo di Dashboard sesuai dengan kondisi nyata.
        </p>
        <form onSubmit={handleSaveStartingBalance} className="mt-3 flex gap-2">
          <input
            type="number"
            inputMode="numeric"
            value={startingBalanceInput}
            onChange={(e) => setStartingBalanceInput(e.target.value)}
            placeholder="Contoh: 2500000"
            className="w-full rounded-lg border border-paper-line bg-white px-3 py-2 text-sm tabular-nums focus:border-ledger-500"
          />
          <button
            type="submit"
            disabled={savingBalance}
            className="rounded-lg bg-ledger-600 px-4 py-2 text-xs font-semibold text-white hover:bg-ledger-700 disabled:opacity-50"
          >
            {savingBalance ? "Menyimpan..." : "Simpan"}
          </button>
        </form>
        {balanceSavedMsg && (
          <p className="mt-2 text-xs font-medium text-emerald-700">{balanceSavedMsg}</p>
        )}
      </section>

      {/* Jadwal Tagihan & Gaji Rutin */}
      <section className="mb-4 rounded-card border border-paper-line bg-paper-card p-5">
        <p className="font-display text-base font-semibold text-ink">Tagihan Rutin & Gaji Otomatis</p>
        <p className="mt-1 text-xs text-ink-faint">
          Transaksi rutin (gaji, kos, WiFi, listrik) akan otomatis dicatat setiap bulan pada tanggal yang ditentukan.
        </p>

        <form onSubmit={handleAddRecurringRule} className="mt-3 space-y-2.5 rounded-xl border border-paper-line bg-paper p-3">
          <div className="grid grid-cols-2 gap-2">
            {(["expense", "income"] as TransactionType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setRecType(t);
                  setRecCategoryId("");
                }}
                className={`rounded-lg border py-1.5 text-xs font-semibold ${
                  recType === t
                    ? "border-ledger-500 bg-ledger-50 text-ledger-700"
                    : "border-paper-line bg-white text-ink-soft"
                }`}
              >
                {t === "expense" ? "Tagihan / Rutin Keluar" : "Gaji / Rutin Masuk"}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              required
              value={recDesc}
              onChange={(e) => setRecDesc(e.target.value)}
              placeholder="Nama (misal: Kos / Gaji)"
              className="rounded-lg border border-paper-line bg-white px-2.5 py-1.5 text-xs focus:border-ledger-500"
            />
            <input
              type="number"
              inputMode="numeric"
              min={1}
              required
              value={recAmount}
              onChange={(e) => setRecAmount(e.target.value)}
              placeholder="Nominal (Rp)"
              className="rounded-lg border border-paper-line bg-white px-2.5 py-1.5 text-xs tabular-nums focus:border-ledger-500"
            />
            <div className="flex gap-1.5">
              <input
                type="number"
                min={1}
                max={31}
                required
                value={recDay}
                onChange={(e) => setRecDay(e.target.value)}
                title="Tanggal setiap bulan (1-31)"
                className="w-16 rounded-lg border border-paper-line bg-white px-2 py-1.5 text-xs tabular-nums focus:border-ledger-500"
              />
              <select
                value={recCategoryId}
                onChange={(e) => setRecCategoryId(e.target.value)}
                className="flex-1 rounded-lg border border-paper-line bg-white px-2 py-1.5 text-xs focus:border-ledger-500"
              >
                <option value="">Kategori</option>
                {categories
                  .filter((c) => c.type === recType)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-ledger-600 py-2 text-xs font-semibold text-white hover:bg-ledger-700"
          >
            <IconPlus width={13} height={13} />
            <span>Tambah Jadwal Rutin</span>
          </button>
        </form>

        {recurringRules.length > 0 && (
          <div className="mt-3 space-y-2">
            {recurringRules.map((rule) => (
              <div
                key={rule.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-paper-line bg-white px-3 py-2 text-xs"
              >
                <div>
                  <p className="font-semibold text-ink">
                    {rule.description}{" "}
                    <span className="font-normal text-ink-faint">(Tgl {rule.dayOfMonth})</span>
                  </p>
                  <p className={`font-mono font-medium ${rule.type === "income" ? "text-emerald-700" : "text-rust-600"}`}>
                    {rule.type === "income" ? "+" : "-"}
                    {formatRupiah(rule.amount)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRecurringRules(toggleRecurringRule(rule.id))}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      rule.active ? "bg-emerald-100 text-emerald-800" : "bg-paper text-ink-faint"
                    }`}
                  >
                    {rule.active ? "Aktif" : "Jeda"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecurringRules(deleteRecurringRule(rule.id))}
                    aria-label={`Hapus ${rule.description}`}
                    className="text-ink-faint hover:text-rust-600"
                  >
                    <IconTrash width={14} height={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <button
        onClick={signOut}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-paper-line bg-paper-card py-2.5 text-sm font-medium text-ink-soft hover:bg-paper-line/40"
      >
        <IconLogout width={16} height={16} />
        Keluar
      </button>
    </Layout>
  );
}
