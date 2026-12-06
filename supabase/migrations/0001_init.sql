-- ============================================================================
-- MY FINANCE PERSONAL — SUPABASE POSTGRESQL SCHEMA & ROW LEVEL SECURITY (RLS)
-- ============================================================================
-- Nguyên tắc bảo mật & kế toán:
-- 1. Dùng NUMERIC(18, 2) cho mọi cột tiền tệ (tuyệt đối không dùng float).
-- 2. Bật RLS trên 100% bảng dữ liệu cá nhân: chỉ chủ sở hữu (auth.uid() = user_id)
--    mới được đọc/ghi dữ liệu của chính mình.
-- 3. Chống trùng giao dịch ngân hàng bằng UNIQUE(user_id, source_provider, provider_tx_id)
--    khi provider_tx_id NOT NULL — KHÔNG dùng riêng mô tả + số tiền để chống trùng.
-- 4. Bảng chứa token nhạy cảm (bank_connections) lưu token đã mã hóa AES-256-GCM
--    phía server và không bao giờ trả về client.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper function: tự động cập nhật updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. PROFILES
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT 'Chủ tài khoản',
  currency TEXT NOT NULL DEFAULT 'VND',
  alert_settings JSONB NOT NULL DEFAULT '{"budget80":true,"budget100":true,"anomaly":true,"recurringDue":true,"syncError":true}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. BANK CONNECTIONS (Quản lý kết nối Open Banking)
CREATE TABLE IF NOT EXISTS public.bank_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('sepay', 'manual_csv')),
  bank_code TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  grant_id TEXT,
  -- Token được mã hóa AES-256-GCM ở server trước khi lưu
  encrypted_access_token TEXT,
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (
    status IN ('disconnected', 'pending_auth', 'syncing', 'connected', 'reauth_required', 'error', 'revoked')
  ),
  last_synced_at TIMESTAMPTZ,
  last_error_code TEXT,
  last_error_message TEXT,
  consent_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. ACCOUNTS (Ví tiền mặt, tài khoản thủ công, tài khoản tiết kiệm, tài khoản ngân hàng nội bộ)
CREATE TABLE IF NOT EXISTS public.accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('cash', 'bank', 'ewallet', 'savings')),
  source_kind TEXT NOT NULL DEFAULT 'manual' CHECK (source_kind IN ('manual', 'bank_synced')),
  currency TEXT NOT NULL DEFAULT 'VND',
  -- Số dư ban đầu (cho tài khoản thủ công/tiền mặt)
  initial_balance NUMERIC(18, 2) NOT NULL DEFAULT 0,
  -- Số dư ngân hàng trả về (nếu có) & thời điểm cập nhật từ ngân hàng
  provider_balance NUMERIC(18, 2),
  provider_available_balance NUMERIC(18, 2),
  provider_balance_updated_at TIMESTAMPTZ,
  reconciliation_status TEXT NOT NULL DEFAULT 'reconciled' CHECK (
    reconciliation_status IN ('reconciled', 'needs_reconciliation', 'stale', 'error')
  ),
  masked_account_number TEXT,
  bank_connection_id UUID REFERENCES public.bank_connections(id) ON DELETE SET NULL,
  color TEXT NOT NULL DEFAULT '#0f2942',
  icon TEXT NOT NULL DEFAULT 'wallet',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. BANK ACCOUNTS (Ánh xạ tài khoản bên nhà cung cấp Open Banking <-> tài khoản nội bộ)
CREATE TABLE IF NOT EXISTS public.bank_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bank_connection_id UUID NOT NULL REFERENCES public.bank_connections(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  provider_account_id TEXT NOT NULL,
  masked_number TEXT NOT NULL,
  account_holder TEXT,
  bank_bin TEXT,
  posted_balance NUMERIC(18, 2),
  available_balance NUMERIC(18, 2),
  balance_as_of TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, bank_connection_id, provider_account_id)
);

-- 5. TRANSACTION CATEGORIES
CREATE TABLE IF NOT EXISTS public.transaction_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  icon TEXT NOT NULL DEFAULT 'tag',
  color TEXT NOT NULL DEFAULT '#64748b',
  is_default BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, type, name)
);

-- 6. CATEGORIZATION RULES (Quy tắc tự động phân loại do người dùng tạo)
CREATE TABLE IF NOT EXISTS public.categorization_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pattern TEXT NOT NULL,
  match_field TEXT NOT NULL DEFAULT 'any' CHECK (match_field IN ('description', 'counterparty', 'any')),
  category_id UUID NOT NULL REFERENCES public.transaction_categories(id) ON DELETE CASCADE,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('income', 'expense')),
  priority INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. TRANSACTIONS (Mô hình giao dịch chuẩn hóa độc lập với định dạng từng ngân hàng)
CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  to_account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  category_id UUID REFERENCES public.transaction_categories(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('income', 'expense', 'transfer')),
  amount NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'VND',
  occurred_at TIMESTAMPTZ NOT NULL,
  booked_at TIMESTAMPTZ,
  description TEXT NOT NULL DEFAULT '',
  counterparty_name TEXT,
  counterparty_account_masked TEXT,
  user_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'posted' CHECK (
    status IN ('pending', 'posted', 'cancelled', 'refunded', 'adjusted')
  ),
  source_kind TEXT NOT NULL DEFAULT 'manual' CHECK (
    source_kind IN ('manual', 'bank_api', 'csv_import', 'recurring')
  ),
  source_provider TEXT,
  provider_tx_id TEXT,
  provider_account_id TEXT,
  -- Dùng cho đối chiếu khi nhập CSV không có provider_tx_id ổn định
  import_fingerprint TEXT,
  needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  is_suspected_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
  recurring_rule_id UUID,
  recurring_period_key TEXT,
  raw_provider_payload JSONB,
  provider_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Unique constraint chống trùng giao dịch đồng bộ từ cùng nhà cung cấp
CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_provider_unique
  ON public.transactions (user_id, source_provider, provider_tx_id)
  WHERE provider_tx_id IS NOT NULL AND source_provider IS NOT NULL;

-- Unique constraint chống tạo trùng giao dịch định kỳ
CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_recurring_unique
  ON public.transactions (user_id, recurring_rule_id, recurring_period_key)
  WHERE recurring_rule_id IS NOT NULL AND recurring_period_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tx_user_occurred
  ON public.transactions (user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_tx_user_account
  ON public.transactions (user_id, account_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_tx_user_category
  ON public.transactions (user_id, category_id);

-- 8. TRANSACTION LINKS (Liên kết giao dịch nhập tay với giao dịch ngân hàng để tránh tính 2 lần)
CREATE TABLE IF NOT EXISTS public.transaction_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  manual_tx_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  bank_tx_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, manual_tx_id),
  UNIQUE (user_id, bank_tx_id)
);

-- 9. BUDGETS
CREATE TABLE IF NOT EXISTS public.budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.transaction_categories(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  limit_amount NUMERIC(18, 2) NOT NULL CHECK (limit_amount > 0),
  include_pending BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, category_id, month)
);

-- 10. SAVINGS GOALS & GOAL CONTRIBUTIONS
CREATE TABLE IF NOT EXISTS public.savings_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_amount NUMERIC(18, 2) NOT NULL CHECK (target_amount > 0),
  current_amount NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (current_amount >= 0),
  target_date DATE,
  linked_account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  icon TEXT NOT NULL DEFAULT 'target',
  color TEXT NOT NULL DEFAULT '#0284c7',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.goal_contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL REFERENCES public.savings_goals(id) ON DELETE CASCADE,
  amount NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  from_account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  transfer_tx_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  contributed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. SYNC RUNS, CURSORS & WEBHOOK EVENTS
CREATE TABLE IF NOT EXISTS public.sync_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bank_connection_id UUID NOT NULL REFERENCES public.bank_connections(id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN ('initial', 'manual', 'scheduled', 'webhook')),
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'partial', 'failed')),
  fetched_count INTEGER NOT NULL DEFAULT 0,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sync_cursors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bank_connection_id UUID NOT NULL REFERENCES public.bank_connections(id) ON DELETE CASCADE,
  cursor_value TEXT,
  last_tx_timestamp TIMESTAMPTZ,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, bank_connection_id)
);

CREATE TABLE IF NOT EXISTS public.webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  error_message TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  UNIQUE (provider, event_id)
);

-- 12. RECURRING RULES & NOTIFICATIONS & AUDIT LOGS
CREATE TABLE IF NOT EXISTS public.recurring_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
  amount NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  category_id UUID NOT NULL REFERENCES public.transaction_categories(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'weekly', 'yearly')),
  day_of_month INTEGER NOT NULL DEFAULT 1,
  next_due_date DATE NOT NULL,
  last_generated_period TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  dedupe_key TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe
  ON public.notifications (user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Updated_at triggers
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles', 'bank_connections', 'accounts', 'bank_accounts',
    'transaction_categories', 'categorization_rules', 'transactions',
    'budgets', 'savings_goals', 'recurring_rules'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', t, t);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();', t, t);
  END LOOP;
END;
$$;

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categorization_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goal_contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_cursors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Profiles: auth.uid() = id
DROP POLICY IF EXISTS profiles_owner_all ON public.profiles;
CREATE POLICY profiles_owner_all ON public.profiles
  FOR ALL USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- All user-owned tables: auth.uid() = user_id
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'bank_connections', 'accounts', 'bank_accounts', 'transaction_categories',
    'categorization_rules', 'transactions', 'transaction_links', 'budgets',
    'savings_goals', 'goal_contributions', 'sync_runs', 'sync_cursors',
    'recurring_rules', 'notifications', 'audit_logs'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_owner_all ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_owner_all ON public.%I FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);',
      tbl, tbl
    );
  END LOOP;
END;
$$;

-- Webhook events: chủ sở hữu chỉ được xem sự kiện thuộc user_id của mình (insert/update do service_role sau khi xác minh chữ ký)
DROP POLICY IF EXISTS webhook_events_owner_select ON public.webhook_events;
CREATE POLICY webhook_events_owner_select ON public.webhook_events
  FOR SELECT USING (auth.uid() = user_id);
