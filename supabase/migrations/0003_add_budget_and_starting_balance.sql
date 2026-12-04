-- =====================================================================
-- MIGRASI 0003: Sinkronisasi batas anggaran ML, jatah jajan, & saldo awal
-- Menambahkan kolom opsional pada public.users agar sinkron antar Web, HP, & Telegram
-- =====================================================================

alter table public.users
  add column if not exists monthly_budget_limit numeric(14, 2),
  add column if not exists monthly_jajan_budget numeric(14, 2),
  add column if not exists starting_balance numeric(14, 2) not null default 0;
