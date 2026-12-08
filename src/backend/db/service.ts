import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { SePayProvider } from '@backend/banking/sepay-provider';
import { BankProviderError } from '@backend/banking/provider';
import { buildCsvImportFingerprint, runBankSync } from '@backend/banking/sync-engine';
import { computeAccountBalances, roundMoney } from '@shared/finance/accounting';
import { suggestCategory } from '@shared/finance/categorizer';
import { getCurrentVietnamDate, normalizeVietnamIso, shiftMonthStr } from '@shared/finance/datetime';
import { decryptSecret, encryptSecret, maskAccountNumber } from '@backend/security/crypto';
import { createSupabaseServerClient, createSupabaseServiceClient, isSupabaseConfigured } from '@backend/supabase/server';
import {
  AccountView,
  AlertSettings,
  BankConnectionView,
  Budget,
  CategorizationRule,
  Category,
  FinanceSnapshot,
  NotificationItem,
  RecurringRule,
  SavingsGoal,
  SyncRun,
  Transaction,
  UserProfile,
} from '@shared/types';
import {
  getLocalDb,
  hashPasswordLocal,
  seedDefaultAccountsAndCategoriesLocal,
  verifyPasswordLocal,
} from './local-sqlite';
import { ensureSupabaseUserBootstrap } from './supabase-repo';
import { createLocalSyncPort, createSupabaseSyncPort, mapLocalTxRow, mapSupabaseTxRow } from './sync-ports';

const LOCAL_COOKIE_NAME = 'mfp_session';

function getSessionSecret(): string {
  return process.env.APP_ENCRYPTION_KEY || 'dev-only-local-my-finance-personal-key-32bytes';
}

export function signLocalSessionToken(userId: string): string {
  const payload = Buffer.from(JSON.stringify({ userId, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyLocalSessionToken(token: string | undefined): { userId: string } | null {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed?.userId ? { userId: String(parsed.userId) } : null;
  } catch {
    return null;
  }
}

export function isSignupDisabled(): boolean {
  return process.env.DISABLE_PUBLIC_SIGNUP === 'true';
}

export function checkOwnerRestriction(email: string): boolean {
  const ownerEmail = process.env.OWNER_EMAIL?.trim().toLowerCase();
  if (!ownerEmail) return true;
  return email.trim().toLowerCase() === ownerEmail;
}

export interface AuthenticatedContext {
  userId: string;
  email: string;
  mode: 'supabase' | 'local_sqlite';
}

export async function getAuthenticatedContext(): Promise<AuthenticatedContext | null> {
  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return null;
    if (!checkOwnerRestriction(data.user.email || '')) return null;
    return { userId: data.user.id, email: data.user.email || '', mode: 'supabase' };
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(LOCAL_COOKIE_NAME)?.value;
  const verified = verifyLocalSessionToken(token);
  if (!verified) return null;
  const db = getLocalDb();
  const row = db.prepare(`SELECT id, email FROM profiles WHERE id = ?`).get(verified.userId) as
    | { id: string; email: string }
    | undefined;
  if (!row || !checkOwnerRestriction(row.email)) return null;
  return { userId: row.id, email: row.email, mode: 'local_sqlite' };
}

function translateSupabaseAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('already registered') || lower.includes('already been registered')) {
    return 'Email này đã được đăng ký. Hãy chuyển sang tab Đăng nhập.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Tài khoản chưa xác nhận email. Vui lòng mở hộp thư bấm link xác nhận (hoặc tắt Confirm email trong Supabase Authentication).';
  }
  if (lower.includes('invalid login credentials')) {
    return 'Sai email hoặc mật khẩu (nếu mới tạo tài khoản, hãy kiểm tra xem đã xác nhận email chưa).';
  }
  if (lower.includes('rate limit')) {
    return 'Supabase đang tạm giới hạn gửi email xác nhận. Hãy đợi vài phút hoặc tắt Confirm email trong Supabase Authentication → Sign In / Providers → Email.';
  }
  if (lower.includes('signup is disabled') || lower.includes('signups not allowed')) {
    return 'Supabase đang tắt cho phép đăng ký mới (Allow new users to sign up). Hãy bật lại trong Supabase Authentication.';
  }
  return message;
}

export async function registerUser(email: string, password: string, displayName: string) {
  if (isSignupDisabled()) {
    throw new Error('Đăng ký công khai đã bị tắt bởi chủ sở hữu.');
  }
  if (!checkOwnerRestriction(email)) {
    throw new Error('Email này không thuộc chủ sở hữu được phép.');
  }

  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { display_name: displayName.trim() } },
    });
    if (error) throw new Error(translateSupabaseAuthError(error.message));
    if (!data.user) throw new Error('Vui lòng xác nhận email trước khi đăng nhập.');
    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('Email này đã được đăng ký trước đó. Hãy chuyển sang tab Đăng nhập.');
    }
    if (!data.session) {
      return {
        userId: data.user.id,
        sessionToken: null as string | null,
        requiresEmailConfirmation: true,
      };
    }
    await ensureSupabaseUserBootstrap(supabase, data.user);
    return {
      userId: data.user.id,
      sessionToken: null as string | null,
      requiresEmailConfirmation: false,
    };
  }

  const db = getLocalDb();
  const normEmail = email.trim().toLowerCase();
  const existing = db.prepare(`SELECT id FROM profiles WHERE email = ?`).get(normEmail);
  if (existing) throw new Error('Email đã được đăng ký.');

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO profiles (id, email, display_name, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(userId, normEmail, displayName.trim(), hashPasswordLocal(password), now, now);
    seedDefaultAccountsAndCategoriesLocal(db, userId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { userId, sessionToken: signLocalSessionToken(userId), requiresEmailConfirmation: false };
}

export async function loginUser(email: string, password: string) {
  if (!checkOwnerRestriction(email)) {
    throw new Error('Tài khoản này không được phép truy cập ứng dụng cá nhân.');
  }

  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error || !data.user) {
      throw new Error(translateSupabaseAuthError(error?.message || 'Sai email hoặc mật khẩu.'));
    }
    await ensureSupabaseUserBootstrap(supabase, data.user);
    return { userId: data.user.id, sessionToken: null as string | null };
  }

  const db = getLocalDb();
  const normEmail = email.trim().toLowerCase();
  const user = db.prepare(`SELECT * FROM profiles WHERE email = ?`).get(normEmail) as
    | { id: string; password_hash: string }
    | undefined;
  if (!user || !verifyPasswordLocal(password, user.password_hash)) {
    throw new Error('Sai email hoặc mật khẩu.');
  }
  return { userId: user.id, sessionToken: signLocalSessionToken(user.id) };
}

export async function logoutUser() {
  if (isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  }
}

export const LOCAL_SESSION_COOKIE_NAME = LOCAL_COOKIE_NAME;

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function getPeriodKey(dateStr: string, freq: string) {
  if (freq === 'monthly') return dateStr.slice(0, 7);
  if (freq === 'yearly') return dateStr.slice(0, 4);
  const d = new Date(`${dateStr}T00:00:00`);
  const day = d.getDay() || 7;
  const thursday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 4 - day);
  const jan1 = new Date(thursday.getFullYear(), 0, 1);
  const wk = Math.ceil(((thursday.getTime() - jan1.getTime()) / 86400000 + 1) / 7);
  return `${thursday.getFullYear()}-W${pad2(wk)}`;
}

function nextDueDateStr(cur: string, freq: string, dayOfMonth: number) {
  const [y, m, d] = cur.split('-').map(Number);
  if (freq === 'weekly') {
    const dt = new Date(y, m - 1, d + 7);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }
  if (freq === 'yearly') {
    const ny = y + 1;
    const maxD = new Date(ny, m, 0).getDate();
    return `${ny}-${pad2(m)}-${pad2(Math.min(dayOfMonth || d, maxD))}`;
  }
  const nmDate = new Date(y, m, 1);
  const ny = nmDate.getFullYear();
  const nm = nmDate.getMonth() + 1;
  const maxD = new Date(ny, nm, 0).getDate();
  return `${ny}-${pad2(nm)}-${pad2(Math.min(dayOfMonth || d, maxD))}`;
}

export async function getFinanceSnapshot(ctx: AuthenticatedContext): Promise<FinanceSnapshot> {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await ensureSupabaseUserBootstrap(supabase, { id: ctx.userId, email: ctx.email });
    await processRecurringAndAlertsSupabase(supabase, ctx.userId);

    const [
      { data: profileRow },
      { data: accRows },
      { data: connRows },
      { data: catRows },
      { data: ruleRows },
      { data: txRows },
      { data: linkRows },
      { data: budgetRows },
      { data: goalRows },
      { data: recRows },
      { data: syncRows },
      { data: notifRows },
    ] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', ctx.userId).single(),
      supabase.from('accounts').select('*').eq('user_id', ctx.userId).order('created_at', { ascending: true }),
      supabase
        .from('bank_connections')
        .select('id, provider, bank_code, bank_name, grant_id, status, last_synced_at, last_error_code, last_error_message, consent_expires_at, created_at, updated_at')
        .eq('user_id', ctx.userId)
        .order('created_at', { ascending: false }),
      supabase.from('transaction_categories').select('*').eq('user_id', ctx.userId).order('type').order('name'),
      supabase.from('categorization_rules').select('*').eq('user_id', ctx.userId).order('priority'),
      supabase.from('transactions').select('*').eq('user_id', ctx.userId).order('occurred_at', { ascending: false }),
      supabase.from('transaction_links').select('*').eq('user_id', ctx.userId),
      supabase.from('budgets').select('*').eq('user_id', ctx.userId).order('month', { ascending: false }),
      supabase.from('savings_goals').select('*').eq('user_id', ctx.userId).order('created_at', { ascending: true }),
      supabase.from('recurring_rules').select('*').eq('user_id', ctx.userId).order('next_due_date', { ascending: true }),
      supabase.from('sync_runs').select('*').eq('user_id', ctx.userId).order('started_at', { ascending: false }).limit(25),
      supabase.from('notifications').select('*').eq('user_id', ctx.userId).order('created_at', { ascending: false }).limit(40),
    ]);

    const linkMap = new Map((linkRows || []).map((l) => [l.manual_tx_id, l.bank_tx_id]));
    const transactions: Transaction[] = (txRows || []).map((r) => mapSupabaseTxRow(r, linkMap.get(r.id) || null));
    const bankConnections: BankConnectionView[] = (connRows || []).map((c) => ({
      id: c.id,
      provider: c.provider,
      bankCode: c.bank_code,
      bankName: c.bank_name,
      grantId: c.grant_id,
      status: c.status,
      lastSyncedAt: c.last_synced_at,
      lastErrorCode: c.last_error_code,
      lastErrorMessage: c.last_error_message,
      consentExpiresAt: c.consent_expires_at,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    }));

    const rawAccounts = (accRows || []).map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      sourceKind: a.source_kind,
      currency: 'VND' as const,
      initialBalance: Number(a.initial_balance),
      providerBalance: a.provider_balance !== null ? Number(a.provider_balance) : null,
      providerAvailableBalance: a.provider_available_balance !== null ? Number(a.provider_available_balance) : null,
      providerBalanceUpdatedAt: a.provider_balance_updated_at,
      reconciliationStatus: a.reconciliation_status,
      maskedAccountNumber: a.masked_account_number,
      bankConnectionId: a.bank_connection_id,
      color: a.color,
      icon: a.icon,
    }));

    const accounts = computeAccountBalances(rawAccounts, transactions, bankConnections);

    return {
      profile: {
        id: profileRow.id,
        email: profileRow.email,
        displayName: profileRow.display_name,
        currency: 'VND',
        alertSettings: profileRow.alert_settings,
        createdAt: profileRow.created_at,
      },
      storageMode: 'supabase',
      accounts,
      bankConnections,
      categories: (catRows || []).map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        icon: c.icon,
        color: c.color,
        isDefault: Boolean(c.is_default),
      })),
      categorizationRules: (ruleRows || []).map((r) => ({
        id: r.id,
        pattern: r.pattern,
        matchField: r.match_field,
        categoryId: r.category_id,
        txType: r.tx_type,
        priority: r.priority,
      })),
      transactions,
      budgets: (budgetRows || []).map((b) => ({
        id: b.id,
        categoryId: b.category_id,
        month: b.month,
        limitAmount: Number(b.limit_amount),
        includePending: Boolean(b.include_pending),
      })),
      savingsGoals: (goalRows || []).map((g) => ({
        id: g.id,
        name: g.name,
        targetAmount: Number(g.target_amount),
        currentAmount: Number(g.current_amount),
        targetDate: g.target_date,
        linkedAccountId: g.linked_account_id,
        icon: g.icon,
        color: g.color,
      })),
      recurringRules: (recRows || []).map((r) => ({
        id: r.id,
        title: r.title,
        direction: r.direction,
        amount: Number(r.amount),
        categoryId: r.category_id,
        accountId: r.account_id,
        frequency: r.frequency,
        dayOfMonth: r.day_of_month,
        nextDueDate: r.next_due_date,
        lastGeneratedPeriod: r.last_generated_period,
        active: Boolean(r.active),
        note: r.note,
      })),
      syncRuns: (syncRows || []).map((s) => ({
        id: s.id,
        bankConnectionId: s.bank_connection_id,
        triggerType: s.trigger_type,
        status: s.status,
        fetchedCount: s.fetched_count,
        insertedCount: s.inserted_count,
        updatedCount: s.updated_count,
        skippedDuplicateCount: s.skipped_duplicate_count,
        errorCode: s.error_code,
        errorMessage: s.error_message,
        startedAt: s.started_at,
        finishedAt: s.finished_at,
      })),
      notifications: (notifRows || []).map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        message: n.message,
        isRead: Boolean(n.is_read),
        createdAt: n.created_at,
      })),
      serverTime: new Date().toISOString(),
    };
  }

  // Local SQLite mode
  const db = getLocalDb();
  processRecurringAndAlertsLocal(db, ctx.userId);

  const profileRow = db.prepare(`SELECT * FROM profiles WHERE id = ?`).get(ctx.userId) as Record<string, unknown>;
  const accRows = db.prepare(`SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at ASC`).all(ctx.userId) as Array<Record<string, unknown>>;
  const connRows = db
    .prepare(
      `SELECT id, provider, bank_code, bank_name, grant_id, status, last_synced_at, last_error_code, last_error_message, consent_expires_at, created_at, updated_at
       FROM bank_connections WHERE user_id = ? ORDER BY created_at DESC`
    )
    .all(ctx.userId) as Array<Record<string, unknown>>;
  const catRows = db.prepare(`SELECT * FROM transaction_categories WHERE user_id = ? ORDER BY type, name`).all(ctx.userId) as Array<Record<string, unknown>>;
  const ruleRows = db.prepare(`SELECT * FROM categorization_rules WHERE user_id = ? ORDER BY priority ASC`).all(ctx.userId) as Array<Record<string, unknown>>;
  const txRows = db.prepare(`SELECT * FROM transactions WHERE user_id = ? ORDER BY occurred_at DESC, created_at DESC`).all(ctx.userId) as Array<Record<string, unknown>>;
  const linkRows = db.prepare(`SELECT * FROM transaction_links WHERE user_id = ?`).all(ctx.userId) as Array<Record<string, unknown>>;
  const budgetRows = db.prepare(`SELECT * FROM budgets WHERE user_id = ? ORDER BY month DESC`).all(ctx.userId) as Array<Record<string, unknown>>;
  const goalRows = db.prepare(`SELECT * FROM savings_goals WHERE user_id = ? ORDER BY created_at ASC`).all(ctx.userId) as Array<Record<string, unknown>>;
  const recRows = db.prepare(`SELECT * FROM recurring_rules WHERE user_id = ? ORDER BY next_due_date ASC`).all(ctx.userId) as Array<Record<string, unknown>>;
  const syncRows = db.prepare(`SELECT * FROM sync_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT 25`).all(ctx.userId) as Array<Record<string, unknown>>;
  const notifRows = db.prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`).all(ctx.userId) as Array<Record<string, unknown>>;

  const linkMap = new Map(linkRows.map((l) => [String(l.manual_tx_id), String(l.bank_tx_id)]));
  const transactions: Transaction[] = txRows.map((r) => mapLocalTxRow(r, linkMap.get(String(r.id)) || null));

  const bankConnections: BankConnectionView[] = connRows.map((c) => ({
    id: String(c.id),
    provider: c.provider as 'sepay' | 'manual_csv',
    bankCode: String(c.bank_code),
    bankName: String(c.bank_name),
    grantId: c.grant_id ? String(c.grant_id) : null,
    status: c.status as BankConnectionView['status'],
    lastSyncedAt: c.last_synced_at ? String(c.last_synced_at) : null,
    lastErrorCode: c.last_error_code ? String(c.last_error_code) : null,
    lastErrorMessage: c.last_error_message ? String(c.last_error_message) : null,
    consentExpiresAt: c.consent_expires_at ? String(c.consent_expires_at) : null,
    createdAt: String(c.created_at),
    updatedAt: String(c.updated_at),
  }));

  const rawAccounts = accRows.map((a) => ({
    id: String(a.id),
    name: String(a.name),
    type: a.type as AccountView['type'],
    sourceKind: a.source_kind as AccountView['sourceKind'],
    currency: 'VND' as const,
    initialBalance: Number(a.initial_balance),
    providerBalance: a.provider_balance !== null && a.provider_balance !== undefined ? Number(a.provider_balance) : null,
    providerAvailableBalance:
      a.provider_available_balance !== null && a.provider_available_balance !== undefined
        ? Number(a.provider_available_balance)
        : null,
    providerBalanceUpdatedAt: a.provider_balance_updated_at ? String(a.provider_balance_updated_at) : null,
    reconciliationStatus: a.reconciliation_status as AccountView['reconciliationStatus'],
    maskedAccountNumber: a.masked_account_number ? String(a.masked_account_number) : null,
    bankConnectionId: a.bank_connection_id ? String(a.bank_connection_id) : null,
    color: String(a.color),
    icon: String(a.icon),
  }));

  const accounts = computeAccountBalances(rawAccounts, transactions, bankConnections);

  return {
    profile: {
      id: String(profileRow.id),
      email: String(profileRow.email),
      displayName: String(profileRow.display_name),
      currency: 'VND',
      alertSettings: JSON.parse(String(profileRow.alert_settings || '{}')) as AlertSettings,
      createdAt: String(profileRow.created_at),
    },
    storageMode: 'local_sqlite',
    accounts,
    bankConnections,
    categories: catRows.map((c) => ({
      id: String(c.id),
      name: String(c.name),
      type: c.type as Category['type'],
      icon: String(c.icon),
      color: String(c.color),
      isDefault: Boolean(c.is_default),
    })),
    categorizationRules: ruleRows.map((r) => ({
      id: String(r.id),
      pattern: String(r.pattern),
      matchField: r.match_field as CategorizationRule['matchField'],
      categoryId: String(r.category_id),
      txType: r.tx_type as CategorizationRule['txType'],
      priority: Number(r.priority),
    })),
    transactions,
    budgets: budgetRows.map((b) => ({
      id: String(b.id),
      categoryId: String(b.category_id),
      month: String(b.month),
      limitAmount: Number(b.limit_amount),
      includePending: Boolean(b.include_pending),
    })),
    savingsGoals: goalRows.map((g) => ({
      id: String(g.id),
      name: String(g.name),
      targetAmount: Number(g.target_amount),
      currentAmount: Number(g.current_amount),
      targetDate: g.target_date ? String(g.target_date) : null,
      linkedAccountId: g.linked_account_id ? String(g.linked_account_id) : null,
      icon: String(g.icon),
      color: String(g.color),
    })),
    recurringRules: recRows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      direction: r.direction as RecurringRule['direction'],
      amount: Number(r.amount),
      categoryId: String(r.category_id),
      accountId: String(r.account_id),
      frequency: r.frequency as RecurringRule['frequency'],
      dayOfMonth: Number(r.day_of_month),
      nextDueDate: String(r.next_due_date),
      lastGeneratedPeriod: r.last_generated_period ? String(r.last_generated_period) : null,
      active: Boolean(r.active),
      note: String(r.note || ''),
    })),
    syncRuns: syncRows.map((s) => ({
      id: String(s.id),
      bankConnectionId: String(s.bank_connection_id),
      triggerType: s.trigger_type as SyncRun['triggerType'],
      status: s.status as SyncRun['status'],
      fetchedCount: Number(s.fetched_count),
      insertedCount: Number(s.inserted_count),
      updatedCount: Number(s.updated_count),
      skippedDuplicateCount: Number(s.skipped_duplicate_count),
      errorCode: s.error_code ? String(s.error_code) : null,
      errorMessage: s.error_message ? String(s.error_message) : null,
      startedAt: String(s.started_at),
      finishedAt: s.finished_at ? String(s.finished_at) : null,
    })),
    notifications: notifRows.map((n) => ({
      id: String(n.id),
      kind: String(n.kind),
      title: String(n.title),
      message: String(n.message),
      isRead: Boolean(n.is_read),
      createdAt: String(n.created_at),
    })),
    serverTime: new Date().toISOString(),
  };
}

function processRecurringAndAlertsLocal(db: ReturnType<typeof getLocalDb>, userId: string) {
  const now = new Date();
  const today = getCurrentVietnamDate();
  const curMonth = today.slice(0, 7);
  const prevMonth = shiftMonthStr(curMonth, -1);

  const profile = db.prepare(`SELECT alert_settings FROM profiles WHERE id = ?`).get(userId) as
    | { alert_settings: string }
    | undefined;
  const settings: AlertSettings = {
    budget80: true,
    budget100: true,
    anomaly: true,
    recurringDue: true,
    syncError: true,
    ...(profile ? JSON.parse(profile.alert_settings || '{}') : {}),
  };

  db.exec('BEGIN IMMEDIATE');
  try {
    const dueRules = db
      .prepare(`SELECT * FROM recurring_rules WHERE user_id = ? AND active = 1 AND next_due_date <= ?`)
      .all(userId, today) as Array<Record<string, unknown>>;

    const insTx = db.prepare(
      `INSERT OR IGNORE INTO transactions (
        id, user_id, account_id, to_account_id, category_id, direction, amount, currency,
        occurred_at, description, user_note, status, source_kind, recurring_rule_id, recurring_period_key,
        created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, 'VND', ?, ?, ?, 'posted', 'recurring', ?, ?, ?, ?)`
    );
    const updRule = db.prepare(
      `UPDATE recurring_rules SET next_due_date = ?, last_generated_period = ?, updated_at = ? WHERE id = ? AND user_id = ?`
    );
    const insNotif = db.prepare(
      `INSERT OR IGNORE INTO notifications (id, user_id, kind, title, message, dedupe_key, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
    );

    for (const r of dueRules) {
      let due = String(r.next_due_date);
      let lastPeriod = r.last_generated_period ? String(r.last_generated_period) : null;
      let guard = 0;
      const nowIso = now.toISOString();

      while (due <= today && guard < 12) {
        guard += 1;
        const periodKey = getPeriodKey(due, String(r.frequency));
        const res = insTx.run(
          crypto.randomUUID(),
          userId,
          String(r.account_id),
          String(r.category_id),
          String(r.direction),
          Number(r.amount),
          `${due}T08:00:00+07:00`,
          `${r.title} (Định kỳ)`,
          String(r.note || ''),
          String(r.id),
          periodKey,
          nowIso,
          nowIso
        );
        if (res.changes > 0 && settings.recurringDue) {
          insNotif.run(
            crypto.randomUUID(),
            userId,
            'recurring_generated',
            `Đã ghi nhận định kỳ: ${r.title}`,
            `Tự động ghi ${r.direction === 'income' ? 'thu' : 'chi'} ${Number(r.amount).toLocaleString('vi-VN')} ₫ cho kỳ ${periodKey}.`,
            `rec_gen:${r.id}:${periodKey}`,
            nowIso
          );
        }
        lastPeriod = periodKey;
        due = nextDueDateStr(due, String(r.frequency), Number(r.day_of_month));
      }
      updRule.run(due, lastPeriod, nowIso, String(r.id), userId);
    }

    // Evaluate budgets for curMonth
    const budgets = db
      .prepare(
        `SELECT b.*, c.name AS cat_name
         FROM budgets b JOIN transaction_categories c ON c.id = b.category_id
         WHERE b.user_id = ? AND b.month = ?`
      )
      .all(userId, curMonth) as Array<Record<string, unknown>>;

    const curTxs = db
      .prepare(
        `SELECT category_id, status, amount
         FROM transactions
         WHERE user_id = ? AND direction = 'expense' AND status != 'cancelled' AND substr(occurred_at, 1, 7) = ?`
      )
      .all(userId, curMonth) as Array<{ category_id: string | null; status: string; amount: number }>;

    const postedSpend: Record<string, number> = {};
    const allSpend: Record<string, number> = {};
    for (const t of curTxs) {
      if (!t.category_id) continue;
      allSpend[t.category_id] = roundMoney((allSpend[t.category_id] || 0) + Number(t.amount));
      if (t.status !== 'pending') {
        postedSpend[t.category_id] = roundMoney((postedSpend[t.category_id] || 0) + Number(t.amount));
      }
    }

    const nowIso = now.toISOString();
    for (const b of budgets) {
      const catId = String(b.category_id);
      const spent = b.include_pending ? allSpend[catId] || 0 : postedSpend[catId] || 0;
      const limit = Number(b.limit_amount);
      const ratio = spent / limit;
      if (ratio >= 1 && settings.budget100) {
        insNotif.run(
          crypto.randomUUID(),
          userId,
          'budget_100',
          `Vượt ngân sách: ${b.cat_name}`,
          `Đã chi ${Math.round(spent).toLocaleString('vi-VN')} ₫ / ${Math.round(limit).toLocaleString('vi-VN')} ₫ (${Math.round(ratio * 100)}%).`,
          `b100:${b.id}:${curMonth}`,
          nowIso
        );
      } else if (ratio >= 0.8 && settings.budget80) {
        insNotif.run(
          crypto.randomUUID(),
          userId,
          'budget_80',
          `Sắp chạm hạn mức: ${b.cat_name}`,
          `Ngân sách ${b.cat_name} đã đạt ${Math.round(ratio * 100)}% (${Math.round(spent).toLocaleString('vi-VN')} ₫).`,
          `b80:${b.id}:${curMonth}`,
          nowIso
        );
      }
    }

    // Anomaly alert vs previous month
    if (settings.anomaly) {
      const prevRows = db
        .prepare(
          `SELECT category_id, SUM(amount) AS total
           FROM transactions
           WHERE user_id = ? AND direction = 'expense' AND status = 'posted' AND substr(occurred_at, 1, 7) = ?
           GROUP BY category_id`
        )
        .all(userId, prevMonth) as Array<{ category_id: string | null; total: number }>;
      const prevMap = Object.fromEntries(prevRows.filter((r) => r.category_id).map((r) => [r.category_id!, Number(r.total)]));
      const cats = db
        .prepare(`SELECT id, name FROM transaction_categories WHERE user_id = ? AND type = 'expense'`)
        .all(userId) as Array<{ id: string; name: string }>;
      for (const c of cats) {
        const cur = postedSpend[c.id] || 0;
        const prev = prevMap[c.id] || 0;
        if (prev > 0 && cur > prev * 1.5 && cur - prev >= 500_000) {
          insNotif.run(
            crypto.randomUUID(),
            userId,
            'anomaly',
            `Chi tiêu tăng bất thường: ${c.name}`,
            `Chi ${c.name} tháng này (${Math.round(cur).toLocaleString('vi-VN')} ₫) tăng ${Math.round(((cur - prev) / prev) * 100)}% so với tháng trước.`,
            `anom:${c.id}:${curMonth}`,
            nowIso
          );
        }
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

async function processRecurringAndAlertsSupabase(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, userId: string) {
  const today = getCurrentVietnamDate();
  const { data: dueRules } = await supabase
    .from('recurring_rules')
    .select('*')
    .eq('user_id', userId)
    .eq('active', true)
    .lte('next_due_date', today);

  for (const r of dueRules || []) {
    let due = String(r.next_due_date);
    let lastPeriod = r.last_generated_period;
    let guard = 0;
    while (due <= today && guard < 12) {
      guard += 1;
      const periodKey = getPeriodKey(due, r.frequency);
      await supabase.from('transactions').upsert(
        {
          user_id: userId,
          account_id: r.account_id,
          category_id: r.category_id,
          direction: r.direction,
          amount: r.amount,
          occurred_at: `${due}T08:00:00+07:00`,
          description: `${r.title} (Định kỳ)`,
          user_note: r.note || '',
          status: 'posted',
          source_kind: 'recurring',
          recurring_rule_id: r.id,
          recurring_period_key: periodKey,
        },
        { onConflict: 'user_id,recurring_rule_id,recurring_period_key', ignoreDuplicates: true }
      );
      lastPeriod = periodKey;
      due = nextDueDateStr(due, r.frequency, r.day_of_month);
    }
    await supabase
      .from('recurring_rules')
      .update({ next_due_date: due, last_generated_period: lastPeriod })
      .eq('id', r.id)
      .eq('user_id', userId);
  }
}

// -------- MUTATION OPERATIONS --------

export async function createAccount(
  ctx: AuthenticatedContext,
  input: { name: string; type: 'cash' | 'bank' | 'ewallet' | 'savings'; initialBalance: number; color?: string; icon?: string }
) {
  const color = input.color || '#0f2942';
  const icon = input.icon || (input.type === 'cash' ? 'banknote' : input.type === 'savings' ? 'piggy-bank' : input.type === 'ewallet' ? 'smartphone' : 'landmark');

  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from('accounts').insert({
      user_id: ctx.userId,
      name: input.name.trim(),
      type: input.type,
      source_kind: 'manual',
      initial_balance: input.initialBalance,
      color,
      icon,
    });
    if (error) throw new Error(error.message);
    return;
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO accounts (id, user_id, name, type, source_kind, currency, initial_balance, reconciliation_status, color, icon, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'manual', 'VND', ?, 'reconciled', ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), ctx.userId, input.name.trim(), input.type, input.initialBalance, color, icon, now, now);
}

export async function adjustManualAccountBalance(
  ctx: AuthenticatedContext,
  accountId: string,
  targetBalance: number,
  reason: string
) {
  const snapshot = await getFinanceSnapshot(ctx);
  const acc = snapshot.accounts.find((a) => a.id === accountId);
  if (!acc) throw new Error('Không tìm thấy tài khoản.');
  if (acc.sourceKind === 'bank_synced') {
    throw new Error('Không thể điều chỉnh thủ công số dư tài khoản đồng bộ ngân hàng. Hãy bấm Đồng bộ ngay.');
  }

  const diff = roundMoney(targetBalance - acc.computedBalance);
  if (diff === 0) return;

  const direction = diff > 0 ? 'income' : 'expense';
  const fallbackCat = snapshot.categories.find((c) => c.type === direction);

  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase.from('transactions').insert({
      user_id: ctx.userId,
      account_id: accountId,
      category_id: fallbackCat?.id || null,
      direction,
      amount: Math.abs(diff),
      occurred_at: new Date().toISOString(),
      description: `Điều chỉnh số dư: ${reason}`,
      user_note: reason,
      status: 'adjusted',
      source_kind: 'manual',
    });
    await supabase.from('audit_logs').insert({
      user_id: ctx.userId,
      action: 'ADJUST_BALANCE',
      entity_type: 'account',
      entity_id: accountId,
      metadata: { targetBalance, diff, reason },
    });
    return;
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO transactions (
      id, user_id, account_id, category_id, direction, amount, currency, occurred_at,
      description, user_note, status, source_kind, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'VND', ?, ?, ?, 'adjusted', 'manual', ?, ?)`
  ).run(
    crypto.randomUUID(),
    ctx.userId,
    accountId,
    fallbackCat?.id || null,
    direction,
    Math.abs(diff),
    now,
    `Điều chỉnh số dư: ${reason}`,
    reason,
    now,
    now
  );
  db.prepare(
    `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, metadata, created_at)
     VALUES (?, ?, 'ADJUST_BALANCE', 'account', ?, ?, ?)`
  ).run(crypto.randomUUID(), ctx.userId, accountId, JSON.stringify({ targetBalance, diff, reason }), now);
}

export async function createManualTransaction(
  ctx: AuthenticatedContext,
  input: {
    direction: 'income' | 'expense' | 'transfer';
    amount: number;
    accountId: string;
    toAccountId?: string | null;
    categoryId?: string | null;
    occurredAt: string;
    description?: string;
    userNote?: string;
  }
) {
  const normalizedOccurredAt = normalizeVietnamIso(input.occurredAt);

  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from('transactions').insert({
      user_id: ctx.userId,
      account_id: input.accountId,
      to_account_id: input.direction === 'transfer' ? input.toAccountId || null : null,
      category_id: input.direction === 'transfer' ? null : input.categoryId || null,
      direction: input.direction,
      amount: input.amount,
      occurred_at: normalizedOccurredAt,
      description: input.description || '',
      user_note: input.userNote || '',
      status: 'posted',
      source_kind: 'manual',
    });
    if (error) throw new Error(error.message);
    return;
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO transactions (
      id, user_id, account_id, to_account_id, category_id, direction, amount, currency,
      occurred_at, description, user_note, status, source_kind, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'VND', ?, ?, ?, 'posted', 'manual', ?, ?)`
  ).run(
    crypto.randomUUID(),
    ctx.userId,
    input.accountId,
    input.direction === 'transfer' ? input.toAccountId || null : null,
    input.direction === 'transfer' ? null : input.categoryId || null,
    input.direction,
    input.amount,
    normalizedOccurredAt,
    input.description || '',
    input.userNote || '',
    now,
    now
  );
}

/**
 * Cập nhật giao dịch:
 * - Không cho phép sửa tùy ý số tiền/ngày/mô tả gốc của giao dịch ngân hàng (source_kind = 'bank_api').
 * - Cho phép cập nhật categoryId, userNote, needsReview, isSuspectedDuplicate và lưu quy tắc phân loại tương lai.
 */
export async function updateTransactionSafe(
  ctx: AuthenticatedContext,
  txId: string,
  patch: {
    categoryId?: string | null;
    userNote?: string;
    needsReview?: boolean;
    isSuspectedDuplicate?: boolean;
    applyRuleToSimilar?: boolean;
    direction?: 'income' | 'expense' | 'transfer';
    amount?: number;
    accountId?: string;
    toAccountId?: string | null;
    occurredAt?: string;
    description?: string;
  }
) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { data: existing } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', txId)
      .eq('user_id', ctx.userId)
      .single();
    if (!existing) throw new Error('Không tìm thấy giao dịch.');

    const isBankOrigin = existing.source_kind === 'bank_api';
    const updateData: Record<string, unknown> = {
      ...(patch.categoryId !== undefined ? { category_id: patch.categoryId } : {}),
      ...(patch.userNote !== undefined ? { user_note: patch.userNote } : {}),
      ...(patch.needsReview !== undefined ? { needs_review: patch.needsReview } : {}),
      ...(patch.isSuspectedDuplicate !== undefined ? { is_suspected_duplicate: patch.isSuspectedDuplicate } : {}),
    };

    if (!isBankOrigin) {
      if (patch.direction) updateData.direction = patch.direction;
      if (patch.amount !== undefined) updateData.amount = patch.amount;
      if (patch.accountId) updateData.account_id = patch.accountId;
      if (patch.toAccountId !== undefined) updateData.to_account_id = patch.toAccountId;
      if (patch.occurredAt) updateData.occurred_at = normalizeVietnamIso(patch.occurredAt);
      if (patch.description !== undefined) updateData.description = patch.description;
    }

    const { error } = await supabase
      .from('transactions')
      .update(updateData)
      .eq('id', txId)
      .eq('user_id', ctx.userId);
    if (error) throw new Error(error.message);

    if (patch.applyRuleToSimilar && patch.categoryId && existing.direction !== 'transfer') {
      const pattern = (existing.counterparty_name || existing.description || '').trim();
      if (pattern.length >= 3) {
        await supabase.from('categorization_rules').insert({
          user_id: ctx.userId,
          pattern: pattern.slice(0, 80),
          match_field: existing.counterparty_name ? 'counterparty' : 'description',
          category_id: patch.categoryId,
          tx_type: existing.direction,
          priority: 10,
        });
      }
    }
    return;
  }

  const db = getLocalDb();
  const existing = db
    .prepare(`SELECT * FROM transactions WHERE id = ? AND user_id = ?`)
    .get(txId, ctx.userId) as Record<string, unknown> | undefined;
  if (!existing) throw new Error('Không tìm thấy giao dịch.');

  const isBankOrigin = existing.source_kind === 'bank_api';
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE transactions
     SET category_id = ?, user_note = ?, needs_review = ?, is_suspected_duplicate = ?,
         direction = ?, amount = ?, account_id = ?, to_account_id = ?, occurred_at = ?, description = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    (patch.categoryId !== undefined ? patch.categoryId : (existing.category_id as string | null)) ?? null,
    patch.userNote !== undefined ? patch.userNote : String(existing.user_note || ''),
    patch.needsReview !== undefined ? (patch.needsReview ? 1 : 0) : Number(existing.needs_review || 0),
    patch.isSuspectedDuplicate !== undefined
      ? patch.isSuspectedDuplicate
        ? 1
        : 0
      : Number(existing.is_suspected_duplicate || 0),
    !isBankOrigin && patch.direction ? patch.direction : String(existing.direction),
    !isBankOrigin && patch.amount !== undefined ? patch.amount : Number(existing.amount),
    !isBankOrigin && patch.accountId ? patch.accountId : String(existing.account_id),
    (!isBankOrigin && patch.toAccountId !== undefined
      ? patch.toAccountId
      : (existing.to_account_id as string | null)) ?? null,
    !isBankOrigin && patch.occurredAt ? normalizeVietnamIso(patch.occurredAt) : String(existing.occurred_at),
    !isBankOrigin && patch.description !== undefined ? patch.description : String(existing.description || ''),
    now,
    txId,
    ctx.userId
  );

  if (patch.applyRuleToSimilar && patch.categoryId && existing.direction !== 'transfer') {
    const pattern = String(existing.counterparty_name || existing.description || '').trim();
    if (pattern.length >= 3) {
      db.prepare(
        `INSERT INTO categorization_rules (id, user_id, pattern, match_field, category_id, tx_type, priority, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 10, ?, ?)`
      ).run(
        crypto.randomUUID(),
        ctx.userId,
        pattern.slice(0, 80),
        existing.counterparty_name ? 'counterparty' : 'description',
        patch.categoryId,
        String(existing.direction),
        now,
        now
      );
    }
  }
}

export async function deleteManualTransaction(ctx: AuthenticatedContext, txId: string) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { data: existing } = await supabase
      .from('transactions')
      .select('source_kind')
      .eq('id', txId)
      .eq('user_id', ctx.userId)
      .single();
    if (!existing) throw new Error('Không tìm thấy giao dịch.');
    if (existing.source_kind === 'bank_api') {
      throw new Error('Không thể xóa giao dịch gốc đồng bộ từ ngân hàng.');
    }
    await supabase.from('transactions').delete().eq('id', txId).eq('user_id', ctx.userId);
    return;
  }

  const db = getLocalDb();
  const existing = db
    .prepare(`SELECT source_kind FROM transactions WHERE id = ? AND user_id = ?`)
    .get(txId, ctx.userId) as { source_kind: string } | undefined;
  if (!existing) throw new Error('Không tìm thấy giao dịch.');
  if (existing.source_kind === 'bank_api') {
    throw new Error('Không thể xóa giao dịch gốc đồng bộ từ ngân hàng.');
  }
  db.prepare(`DELETE FROM transactions WHERE id = ? AND user_id = ?`).run(txId, ctx.userId);
}

export async function linkManualToBankTransaction(ctx: AuthenticatedContext, manualTxId: string, bankTxId: string) {
  if (manualTxId === bankTxId) throw new Error('Hai giao dịch phải khác nhau.');
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from('transaction_links').insert({
      user_id: ctx.userId,
      manual_tx_id: manualTxId,
      bank_tx_id: bankTxId,
    });
    if (error) throw new Error(error.message);
    return;
  }

  const db = getLocalDb();
  db.prepare(
    `INSERT INTO transaction_links (id, user_id, manual_tx_id, bank_tx_id, created_at) VALUES (?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), ctx.userId, manualTxId, bankTxId, new Date().toISOString());
}

export async function upsertBudget(
  ctx: AuthenticatedContext,
  input: { categoryId: string; month: string; limitAmount: number; includePending?: boolean }
) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from('budgets').upsert(
      {
        user_id: ctx.userId,
        category_id: input.categoryId,
        month: input.month,
        limit_amount: input.limitAmount,
        include_pending: Boolean(input.includePending),
      },
      { onConflict: 'user_id,category_id,month' }
    );
    if (error) throw new Error(error.message);
    return;
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  const existing = db
    .prepare(`SELECT id FROM budgets WHERE user_id = ? AND category_id = ? AND month = ?`)
    .get(ctx.userId, input.categoryId, input.month) as { id: string } | undefined;
  if (existing) {
    db.prepare(`UPDATE budgets SET limit_amount = ?, include_pending = ?, updated_at = ? WHERE id = ?`).run(
      input.limitAmount,
      input.includePending ? 1 : 0,
      now,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO budgets (id, user_id, category_id, month, limit_amount, include_pending, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), ctx.userId, input.categoryId, input.month, input.limitAmount, input.includePending ? 1 : 0, now, now);
  }
}

export async function deleteBudget(ctx: AuthenticatedContext, id: string) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase.from('budgets').delete().eq('id', id).eq('user_id', ctx.userId);
    return;
  }
  getLocalDb().prepare(`DELETE FROM budgets WHERE id = ? AND user_id = ?`).run(id, ctx.userId);
}

export async function createSavingsGoal(
  ctx: AuthenticatedContext,
  input: {
    name: string;
    targetAmount: number;
    currentAmount?: number;
    targetDate?: string | null;
    linkedAccountId?: string | null;
    icon?: string;
    color?: string;
  }
) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from('savings_goals').insert({
      user_id: ctx.userId,
      name: input.name,
      target_amount: input.targetAmount,
      current_amount: input.currentAmount || 0,
      target_date: input.targetDate || null,
      linked_account_id: input.linkedAccountId || null,
      icon: input.icon || 'target',
      color: input.color || '#0284c7',
    });
    if (error) throw new Error(error.message);
    return;
  }
  const now = new Date().toISOString();
  getLocalDb()
    .prepare(
      `INSERT INTO savings_goals (id, user_id, name, target_amount, current_amount, target_date, linked_account_id, icon, color, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      crypto.randomUUID(),
      ctx.userId,
      input.name,
      input.targetAmount,
      input.currentAmount || 0,
      input.targetDate || null,
      input.linkedAccountId || null,
      input.icon || 'target',
      input.color || '#0284c7',
      now,
      now
    );
}

export async function contributeToGoal(
  ctx: AuthenticatedContext,
  goalId: string,
  input: { amount: number; fromAccountId?: string | null; note?: string }
) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { data: goal } = await supabase
      .from('savings_goals')
      .select('*')
      .eq('id', goalId)
      .eq('user_id', ctx.userId)
      .single();
    if (!goal) throw new Error('Không tìm thấy mục tiêu.');

    let transferTxId: string | null = null;
    if (input.fromAccountId && goal.linked_account_id && input.fromAccountId !== goal.linked_account_id) {
      const { data: tx } = await supabase
        .from('transactions')
        .insert({
          user_id: ctx.userId,
          account_id: input.fromAccountId,
          to_account_id: goal.linked_account_id,
          direction: 'transfer',
          amount: input.amount,
          occurred_at: new Date().toISOString(),
          description: `Góp mục tiêu: ${goal.name}`,
          user_note: input.note || '',
          status: 'posted',
          source_kind: 'manual',
        })
        .select('id')
        .single();
      transferTxId = tx?.id || null;
    }

    await supabase
      .from('savings_goals')
      .update({ current_amount: roundMoney(Number(goal.current_amount) + input.amount) })
      .eq('id', goalId)
      .eq('user_id', ctx.userId);

    await supabase.from('goal_contributions').insert({
      user_id: ctx.userId,
      goal_id: goalId,
      amount: input.amount,
      from_account_id: input.fromAccountId || null,
      transfer_tx_id: transferTxId,
      note: input.note || '',
    });
    return;
  }

  const db = getLocalDb();
  const goal = db
    .prepare(`SELECT * FROM savings_goals WHERE id = ? AND user_id = ?`)
    .get(goalId, ctx.userId) as Record<string, unknown> | undefined;
  if (!goal) throw new Error('Không tìm thấy mục tiêu.');

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    let transferTxId: string | null = null;
    if (input.fromAccountId && goal.linked_account_id && input.fromAccountId !== goal.linked_account_id) {
      transferTxId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO transactions (
          id, user_id, account_id, to_account_id, direction, amount, currency,
          occurred_at, description, user_note, status, source_kind, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'transfer', ?, 'VND', ?, ?, ?, 'posted', 'manual', ?, ?)`
      ).run(
        transferTxId,
        ctx.userId,
        input.fromAccountId,
        String(goal.linked_account_id),
        input.amount,
        now,
        `Góp mục tiêu: ${goal.name}`,
        input.note || '',
        now,
        now
      );
    }

    db.prepare(`UPDATE savings_goals SET current_amount = ?, updated_at = ? WHERE id = ? AND user_id = ?`).run(
      roundMoney(Number(goal.current_amount) + input.amount),
      now,
      goalId,
      ctx.userId
    );
    db.prepare(
      `INSERT INTO goal_contributions (id, user_id, goal_id, amount, from_account_id, transfer_tx_id, note, contributed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      ctx.userId,
      goalId,
      input.amount,
      input.fromAccountId || null,
      transferTxId,
      input.note || '',
      now,
      now
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function deleteSavingsGoal(ctx: AuthenticatedContext, id: string) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase.from('savings_goals').delete().eq('id', id).eq('user_id', ctx.userId);
    return;
  }
  getLocalDb().prepare(`DELETE FROM savings_goals WHERE id = ? AND user_id = ?`).run(id, ctx.userId);
}

export async function createRecurringRule(
  ctx: AuthenticatedContext,
  input: {
    title: string;
    direction: 'income' | 'expense';
    amount: number;
    categoryId: string;
    accountId: string;
    frequency: 'monthly' | 'weekly' | 'yearly';
    nextDueDate: string;
    note?: string;
  }
) {
  const day = Number(input.nextDueDate.split('-')[2] || 1);
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase.from('recurring_rules').insert({
      user_id: ctx.userId,
      title: input.title,
      direction: input.direction,
      amount: input.amount,
      category_id: input.categoryId,
      account_id: input.accountId,
      frequency: input.frequency,
      day_of_month: day,
      next_due_date: input.nextDueDate,
      note: input.note || '',
    });
    return;
  }
  const now = new Date().toISOString();
  getLocalDb()
    .prepare(
      `INSERT INTO recurring_rules (id, user_id, title, direction, amount, category_id, account_id, frequency, day_of_month, next_due_date, active, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      crypto.randomUUID(),
      ctx.userId,
      input.title,
      input.direction,
      input.amount,
      input.categoryId,
      input.accountId,
      input.frequency,
      day,
      input.nextDueDate,
      input.note || '',
      now,
      now
    );
}

export async function toggleRecurringRule(ctx: AuthenticatedContext, id: string) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase
      .from('recurring_rules')
      .select('active')
      .eq('id', id)
      .eq('user_id', ctx.userId)
      .single();
    if (data) {
      await supabase.from('recurring_rules').update({ active: !data.active }).eq('id', id).eq('user_id', ctx.userId);
    }
    return;
  }
  const db = getLocalDb();
  const row = db
    .prepare(`SELECT active FROM recurring_rules WHERE id = ? AND user_id = ?`)
    .get(id, ctx.userId) as { active: number } | undefined;
  if (row) {
    db.prepare(`UPDATE recurring_rules SET active = ?, updated_at = ? WHERE id = ? AND user_id = ?`).run(
      row.active ? 0 : 1,
      new Date().toISOString(),
      id,
      ctx.userId
    );
  }
}

export async function deleteRecurringRule(ctx: AuthenticatedContext, id: string) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase.from('recurring_rules').delete().eq('id', id).eq('user_id', ctx.userId);
    return;
  }
  getLocalDb().prepare(`DELETE FROM recurring_rules WHERE id = ? AND user_id = ?`).run(id, ctx.userId);
}

export async function updateAlertSettings(ctx: AuthenticatedContext, settings: AlertSettings) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase.from('profiles').update({ alert_settings: settings }).eq('id', ctx.userId);
    return;
  }
  getLocalDb()
    .prepare(`UPDATE profiles SET alert_settings = ?, updated_at = ? WHERE id = ?`)
    .run(JSON.stringify(settings), new Date().toISOString(), ctx.userId);
}

export async function markAllNotificationsRead(ctx: AuthenticatedContext) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase.from('notifications').update({ is_read: true }).eq('user_id', ctx.userId);
    return;
  }
  getLocalDb().prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(ctx.userId);
}

export async function importCsvTransactions(
  ctx: AuthenticatedContext,
  rows: Array<{
    occurredAt: string;
    direction: 'income' | 'expense';
    amount: number;
    description: string;
    accountId: string;
    categoryId: string | null;
    include: boolean;
  }>
) {
  let inserted = 0;
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const toInsert = rows
      .filter((r) => r.include)
      .map((r) => {
        const normalizedOccurredAt = normalizeVietnamIso(r.occurredAt);
        return {
          user_id: ctx.userId,
          account_id: r.accountId,
          category_id: r.categoryId,
          direction: r.direction,
          amount: r.amount,
          occurred_at: normalizedOccurredAt,
          description: r.description,
          status: 'posted',
          source_kind: 'csv_import',
          import_fingerprint: buildCsvImportFingerprint(normalizedOccurredAt, r.direction, r.amount, r.description),
          needs_review: !r.categoryId,
        };
      });
    if (toInsert.length > 0) {
      const { error } = await supabase.from('transactions').insert(toInsert);
      if (error) throw new Error(error.message);
      inserted = toInsert.length;
    }
    return { inserted };
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  const ins = db.prepare(
    `INSERT INTO transactions (
      id, user_id, account_id, category_id, direction, amount, currency,
      occurred_at, description, user_note, status, source_kind, import_fingerprint, needs_review, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'VND', ?, ?, '', 'posted', 'csv_import', ?, ?, ?, ?)`
  );
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of rows) {
      if (!r.include) continue;
      const normalizedOccurredAt = normalizeVietnamIso(r.occurredAt);
      ins.run(
        crypto.randomUUID(),
        ctx.userId,
        r.accountId,
        r.categoryId,
        r.direction,
        r.amount,
        normalizedOccurredAt,
        r.description,
        buildCsvImportFingerprint(normalizedOccurredAt, r.direction, r.amount, r.description),
        r.categoryId ? 0 : 1,
        now,
        now
      );
      inserted += 1;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { inserted };
}

// -------- SEPAY BANK INTEGRATION WORKFLOW --------

export async function connectSePayIntegration(
  ctx: AuthenticatedContext,
  input: { apiToken?: string; bankAccountNumber?: string }
) {
  const provider = new SePayProvider();
  const rawToken = (input.apiToken || process.env.SEPAY_API_TOKEN || '').trim();
  if (!rawToken) {
    throw new BankProviderError(
      'Chưa cấu hình SEPAY_API_TOKEN ở .env.local hoặc chưa nhập API Token từ my.sepay.vn.',
      'PROVIDER_NOT_CONFIGURED',
      false,
      503
    );
  }

  // Kiểm tra token thật với GET /bankaccounts/list của SePay trước khi lưu
  const linkedAccounts = await provider.getLinkedAccounts({ accessToken: rawToken });
  const targetMask = input.bankAccountNumber ? maskAccountNumber(input.bankAccountNumber) : null;
  const matched = targetMask
    ? linkedAccounts.find((a) => a.maskedAccountNumber === targetMask)
    : linkedAccounts[0];

  const bankName = matched ? matched.accountName : 'SePay Open Banking';
  const bankCode = matched?.bankBin || 'SEPAY';
  const encryptedToken = encryptSecret(rawToken);
  const connectionId = crypto.randomUUID();

  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase.from('bank_connections').insert({
      id: connectionId,
      user_id: ctx.userId,
      provider: 'sepay',
      bank_code: bankCode,
      bank_name: bankName,
      encrypted_access_token: encryptedToken,
      status: 'connected',
    });

    const syncSummary = await runBankSync({
      userId: ctx.userId,
      connectionId,
      bankName,
      accessToken: rawToken,
      triggerType: 'initial',
      provider,
      storage: createSupabaseSyncPort(supabase),
    });
    return { connectionId, syncSummary };
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO bank_connections (id, user_id, provider, bank_code, bank_name, encrypted_access_token, status, created_at, updated_at)
     VALUES (?, ?, 'sepay', ?, ?, ?, 'connected', ?, ?)`
  ).run(connectionId, ctx.userId, bankCode, bankName, encryptedToken, now, now);

  const syncSummary = await runBankSync({
    userId: ctx.userId,
    connectionId,
    bankName,
    accessToken: rawToken,
    triggerType: 'initial',
    provider,
    storage: createLocalSyncPort(db),
  });
  return { connectionId, syncSummary };
}

export async function triggerManualBankSync(ctx: AuthenticatedContext, connectionId: string) {
  const provider = new SePayProvider();

  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    const { data: conn } = await supabase
      .from('bank_connections')
      .select('*')
      .eq('id', connectionId)
      .eq('user_id', ctx.userId)
      .single();
    if (!conn) throw new Error('Không tìm thấy kết nối SePay.');
    const accessToken = conn.encrypted_access_token
      ? decryptSecret(conn.encrypted_access_token)
      : process.env.SEPAY_API_TOKEN || '';
    if (!accessToken) {
      throw new BankProviderError('Thiếu SEPAY_API_TOKEN để đồng bộ.', 'PROVIDER_NOT_CONFIGURED', false, 503);
    }
    return await runBankSync({
      userId: ctx.userId,
      connectionId,
      bankName: conn.bank_name,
      accessToken,
      triggerType: 'manual',
      provider,
      storage: createSupabaseSyncPort(supabase),
    });
  }

  const db = getLocalDb();
  const conn = db
    .prepare(`SELECT * FROM bank_connections WHERE id = ? AND user_id = ?`)
    .get(connectionId, ctx.userId) as Record<string, unknown> | undefined;
  if (!conn) throw new Error('Không tìm thấy kết nối SePay.');
  const accessToken = conn.encrypted_access_token
    ? decryptSecret(String(conn.encrypted_access_token))
    : process.env.SEPAY_API_TOKEN || '';
  if (!accessToken) {
    throw new BankProviderError('Thiếu SEPAY_API_TOKEN để đồng bộ.', 'PROVIDER_NOT_CONFIGURED', false, 503);
  }
  return await runBankSync({
    userId: ctx.userId,
    connectionId,
    bankName: String(conn.bank_name),
    accessToken,
    triggerType: 'manual',
    provider,
    storage: createLocalSyncPort(db),
  });
}

export async function revokeBankConnection(
  ctx: AuthenticatedContext,
  connectionId: string,
  deleteSyncedData = false
) {
  if (ctx.mode === 'supabase') {
    const supabase = await createSupabaseServerClient();
    await supabase
      .from('bank_connections')
      .update({ status: 'revoked', encrypted_access_token: null, grant_id: null })
      .eq('id', connectionId)
      .eq('user_id', ctx.userId);
    if (deleteSyncedData) {
      await supabase.from('accounts').delete().eq('bank_connection_id', connectionId).eq('user_id', ctx.userId);
    }
    return;
  }

  const db = getLocalDb();
  db.prepare(
    `UPDATE bank_connections SET status = 'revoked', encrypted_access_token = NULL, grant_id = NULL, updated_at = ? WHERE id = ? AND user_id = ?`
  ).run(new Date().toISOString(), connectionId, ctx.userId);

  if (deleteSyncedData) {
    db.prepare(`DELETE FROM accounts WHERE bank_connection_id = ? AND user_id = ?`).run(connectionId, ctx.userId);
  }
}

export async function handleSePayWebhookServer(rawBody: string, headers: Record<string, string | undefined>) {
  const provider = new SePayProvider();
  const event = await provider.verifyAndParseWebhook({ rawBody, headers });
  const maskedAcc = event.accountNumber ? maskAccountNumber(event.accountNumber) : null;

  if (isSupabaseConfigured()) {
    const admin = createSupabaseServiceClient();
    const { data: dup } = await admin
      .from('webhook_events')
      .select('id')
      .eq('provider', 'sepay')
      .eq('event_id', event.eventId)
      .maybeSingle();
    if (dup) return { deduplicated: true, eventId: event.eventId };

    // Tìm tài khoản ngân hàng khớp theo số tài khoản đã che hoặc kết nối SePay đang hoạt động
    let targetAccount: { id: string; user_id: string } | null = null;
    if (maskedAcc) {
      const { data } = await admin
        .from('accounts')
        .select('id, user_id')
        .eq('source_kind', 'bank_synced')
        .eq('masked_account_number', maskedAcc)
        .limit(1)
        .maybeSingle();
      targetAccount = data;
    }
    if (!targetAccount) {
      const { data: conn } = await admin
        .from('bank_connections')
        .select('id, user_id')
        .eq('provider', 'sepay')
        .eq('status', 'connected')
        .limit(1)
        .maybeSingle();
      if (conn) {
        const { data: acc } = await admin
          .from('accounts')
          .select('id, user_id')
          .eq('bank_connection_id', conn.id)
          .limit(1)
          .maybeSingle();
        targetAccount = acc;
      }
    }

    await admin.from('webhook_events').insert({
      user_id: targetAccount?.user_id || null,
      provider: 'sepay',
      event_id: event.eventId,
      event_type: event.webhookType,
      signature_verified: true,
      payload: event.rawPayload,
      status: 'received',
    });

    if (targetAccount && event.transaction) {
      const port = createSupabaseSyncPort(admin);
      const { categories, rules, recentTransactions } = await port.getCategoriesAndRules(targetAccount.user_id);
      const cat = suggestCategory({
        direction: event.transaction.direction,
        description: event.transaction.description,
        categories,
        rules,
        historicalTransactions: recentTransactions,
      });

      await port.insertBankTransaction(targetAccount.user_id, {
        accountId: targetAccount.id,
        toAccountId: null,
        categoryId: cat.categoryId,
        direction: event.transaction.direction,
        amount: event.transaction.amount,
        currency: 'VND',
        occurredAt: event.transaction.occurredAt,
        bookedAt: event.transaction.bookedAt,
        description: event.transaction.description,
        counterpartyName: null,
        counterpartyAccountMasked: event.transaction.counterpartyAccountMasked,
        userNote: '',
        status: 'posted',
        sourceKind: 'bank_api',
        sourceProvider: 'sepay',
        providerTxId: event.transaction.providerTxId,
        providerAccountId: event.transaction.providerAccountId,
        needsReview: cat.needsReview,
        isSuspectedDuplicate: false,
        linkedToTxId: null,
        recurringRuleId: null,
        providerSyncedAt: new Date().toISOString(),
      });

      if (event.accumulatedBalance !== null) {
        await admin
          .from('accounts')
          .update({
            provider_balance: event.accumulatedBalance,
            provider_available_balance: event.accumulatedBalance,
            provider_balance_updated_at: new Date().toISOString(),
            reconciliation_status: 'reconciled',
          })
          .eq('id', targetAccount.id);
      }
    }

    await admin
      .from('webhook_events')
      .update({ status: 'processed', processed_at: new Date().toISOString() })
      .eq('provider', 'sepay')
      .eq('event_id', event.eventId);

    return { deduplicated: false, eventId: event.eventId };
  }

  // Local SQLite webhook handling
  const db = getLocalDb();
  const dup = db
    .prepare(`SELECT id FROM webhook_events WHERE provider = 'sepay' AND event_id = ?`)
    .get(event.eventId);
  if (dup) return { deduplicated: true, eventId: event.eventId };

  let targetAccount = maskedAcc
    ? (db
        .prepare(
          `SELECT id, user_id FROM accounts WHERE source_kind = 'bank_synced' AND masked_account_number = ? LIMIT 1`
        )
        .get(maskedAcc) as { id: string; user_id: string } | undefined)
    : undefined;

  if (!targetAccount) {
    targetAccount = db
      .prepare(
        `SELECT a.id, a.user_id FROM accounts a
         JOIN bank_connections bc ON bc.id = a.bank_connection_id
         WHERE bc.provider = 'sepay' AND bc.status = 'connected' LIMIT 1`
      )
      .get() as { id: string; user_id: string } | undefined;
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO webhook_events (id, user_id, provider, event_id, event_type, signature_verified, payload, status, received_at)
     VALUES (?, ?, 'sepay', ?, ?, 1, ?, 'received', ?)`
  ).run(crypto.randomUUID(), targetAccount?.user_id || null, event.eventId, event.webhookType, rawBody, now);

  if (targetAccount && event.transaction) {
    const port = createLocalSyncPort(db);
    const { categories, rules, recentTransactions } = await port.getCategoriesAndRules(targetAccount.user_id);
    const cat = suggestCategory({
      direction: event.transaction.direction,
      description: event.transaction.description,
      categories,
      rules,
      historicalTransactions: recentTransactions,
    });

    await port.insertBankTransaction(targetAccount.user_id, {
      accountId: targetAccount.id,
      toAccountId: null,
      categoryId: cat.categoryId,
      direction: event.transaction.direction,
      amount: event.transaction.amount,
      currency: 'VND',
      occurredAt: event.transaction.occurredAt,
      bookedAt: event.transaction.bookedAt,
      description: event.transaction.description,
      counterpartyName: null,
      counterpartyAccountMasked: event.transaction.counterpartyAccountMasked,
      userNote: '',
      status: 'posted',
      sourceKind: 'bank_api',
      sourceProvider: 'sepay',
      providerTxId: event.transaction.providerTxId,
      providerAccountId: event.transaction.providerAccountId,
      needsReview: cat.needsReview,
      isSuspectedDuplicate: false,
      linkedToTxId: null,
      recurringRuleId: null,
      providerSyncedAt: now,
    });

    if (event.accumulatedBalance !== null) {
      db.prepare(
        `UPDATE accounts SET provider_balance = ?, provider_available_balance = ?, provider_balance_updated_at = ?, reconciliation_status = 'reconciled', updated_at = ?
         WHERE id = ?`
      ).run(event.accumulatedBalance, event.accumulatedBalance, now, now, targetAccount.id);
    }
  }

  db.prepare(`UPDATE webhook_events SET status = 'processed', processed_at = ? WHERE provider = 'sepay' AND event_id = ?`).run(
    new Date().toISOString(),
    event.eventId
  );

  return { deduplicated: false, eventId: event.eventId };
}
