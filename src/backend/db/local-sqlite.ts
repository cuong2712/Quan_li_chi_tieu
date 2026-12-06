import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ALL_DEFAULT_CATEGORIES } from '@shared/finance/defaults';

let _db: DatabaseSync | null = null;

export function getLocalDb(customPath?: string): DatabaseSync {
  if (_db && !customPath) return _db;
  const targetPath = customPath || path.resolve(process.cwd(), 'data', 'my-finance.db');
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  initLocalSchema(db);
  if (!customPath) _db = db;
  return db;
}

export function initLocalSchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL DEFAULT 'Chủ tài khoản',
      password_hash TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'VND',
      alert_settings TEXT NOT NULL DEFAULT '{"budget80":true,"budget100":true,"anomaly":true,"recurringDue":true,"syncError":true}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bank_connections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      provider TEXT NOT NULL CHECK (provider IN ('sepay', 'manual_csv')),
      bank_code TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      grant_id TEXT,
      encrypted_access_token TEXT,
      status TEXT NOT NULL DEFAULT 'disconnected',
      last_synced_at TEXT,
      last_error_code TEXT,
      last_error_message TEXT,
      consent_expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('cash', 'bank', 'ewallet', 'savings')),
      source_kind TEXT NOT NULL DEFAULT 'manual' CHECK (source_kind IN ('manual', 'bank_synced')),
      currency TEXT NOT NULL DEFAULT 'VND',
      initial_balance REAL NOT NULL DEFAULT 0,
      provider_balance REAL,
      provider_available_balance REAL,
      provider_balance_updated_at TEXT,
      reconciliation_status TEXT NOT NULL DEFAULT 'reconciled',
      masked_account_number TEXT,
      bank_connection_id TEXT REFERENCES bank_connections(id) ON DELETE SET NULL,
      color TEXT NOT NULL DEFAULT '#0f2942',
      icon TEXT NOT NULL DEFAULT 'wallet',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bank_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      bank_connection_id TEXT NOT NULL REFERENCES bank_connections(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      provider_account_id TEXT NOT NULL,
      masked_number TEXT NOT NULL,
      account_holder TEXT,
      bank_bin TEXT,
      posted_balance REAL,
      available_balance REAL,
      balance_as_of TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, bank_connection_id, provider_account_id)
    );

    CREATE TABLE IF NOT EXISTS transaction_categories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
      icon TEXT NOT NULL DEFAULT 'tag',
      color TEXT NOT NULL DEFAULT '#64748b',
      is_default INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, type, name)
    );

    CREATE TABLE IF NOT EXISTS categorization_rules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      pattern TEXT NOT NULL,
      match_field TEXT NOT NULL DEFAULT 'any',
      category_id TEXT NOT NULL REFERENCES transaction_categories(id) ON DELETE CASCADE,
      tx_type TEXT NOT NULL CHECK (tx_type IN ('income', 'expense')),
      priority INTEGER NOT NULL DEFAULT 100,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      to_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      category_id TEXT REFERENCES transaction_categories(id) ON DELETE SET NULL,
      direction TEXT NOT NULL CHECK (direction IN ('income', 'expense', 'transfer')),
      amount REAL NOT NULL CHECK (amount > 0),
      currency TEXT NOT NULL DEFAULT 'VND',
      occurred_at TEXT NOT NULL,
      booked_at TEXT,
      description TEXT NOT NULL DEFAULT '',
      counterparty_name TEXT,
      counterparty_account_masked TEXT,
      user_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'posted',
      source_kind TEXT NOT NULL DEFAULT 'manual',
      source_provider TEXT,
      provider_tx_id TEXT,
      provider_account_id TEXT,
      import_fingerprint TEXT,
      needs_review INTEGER NOT NULL DEFAULT 0,
      is_suspected_duplicate INTEGER NOT NULL DEFAULT 0,
      recurring_rule_id TEXT,
      recurring_period_key TEXT,
      provider_synced_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_local_tx_provider_unique
      ON transactions (user_id, source_provider, provider_tx_id)
      WHERE provider_tx_id IS NOT NULL AND source_provider IS NOT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_local_tx_recurring_unique
      ON transactions (user_id, recurring_rule_id, recurring_period_key)
      WHERE recurring_rule_id IS NOT NULL AND recurring_period_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS transaction_links (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      manual_tx_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      bank_tx_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE (user_id, manual_tx_id),
      UNIQUE (user_id, bank_tx_id)
    );

    CREATE TABLE IF NOT EXISTS budgets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      category_id TEXT NOT NULL REFERENCES transaction_categories(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      limit_amount REAL NOT NULL CHECK (limit_amount > 0),
      include_pending INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, category_id, month)
    );

    CREATE TABLE IF NOT EXISTS savings_goals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      target_amount REAL NOT NULL CHECK (target_amount > 0),
      current_amount REAL NOT NULL DEFAULT 0,
      target_date TEXT,
      linked_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      icon TEXT NOT NULL DEFAULT 'target',
      color TEXT NOT NULL DEFAULT '#0284c7',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS goal_contributions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      goal_id TEXT NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      from_account_id TEXT,
      transfer_tx_id TEXT,
      note TEXT NOT NULL DEFAULT '',
      contributed_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_runs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      bank_connection_id TEXT NOT NULL REFERENCES bank_connections(id) ON DELETE CASCADE,
      trigger_type TEXT NOT NULL,
      status TEXT NOT NULL,
      fetched_count INTEGER NOT NULL DEFAULT 0,
      inserted_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
      error_code TEXT,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_cursors (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      bank_connection_id TEXT NOT NULL REFERENCES bank_connections(id) ON DELETE CASCADE,
      cursor_value TEXT,
      last_tx_timestamp TEXT,
      is_locked INTEGER NOT NULL DEFAULT 0,
      locked_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, bank_connection_id)
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      provider TEXT NOT NULL,
      event_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      signature_verified INTEGER NOT NULL DEFAULT 0,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'received',
      error_message TEXT,
      received_at TEXT NOT NULL,
      processed_at TEXT,
      UNIQUE (provider, event_id)
    );

    CREATE TABLE IF NOT EXISTS recurring_rules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
      amount REAL NOT NULL CHECK (amount > 0),
      category_id TEXT NOT NULL REFERENCES transaction_categories(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'weekly', 'yearly')),
      day_of_month INTEGER NOT NULL DEFAULT 1,
      next_due_date TEXT NOT NULL,
      last_generated_period TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      dedupe_key TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_local_notif_dedupe
      ON notifications (user_id, dedupe_key)
      WHERE dedupe_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);

  // Safe migration from legacy 'cas' constraint to 'sepay' on existing local SQLite databases
  const tableDef = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bank_connections'`)
    .get() as { sql?: string } | undefined;
  if (tableDef?.sql && tableDef.sql.includes("'cas'")) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN IMMEDIATE;
      DELETE FROM transactions WHERE source_provider = 'cas';
      DELETE FROM accounts WHERE source_kind = 'bank_synced';
      DELETE FROM bank_accounts;
      DELETE FROM sync_runs;
      DELETE FROM sync_cursors;
      DELETE FROM webhook_events WHERE provider = 'cas';
      DROP TABLE bank_connections;
      CREATE TABLE bank_connections (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        provider TEXT NOT NULL CHECK (provider IN ('sepay', 'manual_csv')),
        bank_code TEXT NOT NULL,
        bank_name TEXT NOT NULL,
        grant_id TEXT,
        encrypted_access_token TEXT,
        status TEXT NOT NULL DEFAULT 'disconnected',
        last_synced_at TEXT,
        last_error_code TEXT,
        last_error_message TEXT,
        consent_expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  }
}

export function hashPasswordLocal(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPasswordLocal(password: string, stored: string): boolean {
  const [salt, key] = String(stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function seedDefaultAccountsAndCategoriesLocal(db: DatabaseSync, userId: string) {
  const now = new Date().toISOString();
  const existingCats = db
    .prepare(`SELECT COUNT(*) AS cnt FROM transaction_categories WHERE user_id = ?`)
    .get(userId) as { cnt: number };

  if (existingCats.cnt === 0) {
    const insCat = db.prepare(
      `INSERT INTO transaction_categories (id, user_id, name, type, icon, color, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );
    for (const c of ALL_DEFAULT_CATEGORIES) {
      insCat.run(crypto.randomUUID(), userId, c.name, c.type, c.icon, c.color, now, now);
    }
  }

  const existingAccs = db
    .prepare(`SELECT COUNT(*) AS cnt FROM accounts WHERE user_id = ?`)
    .get(userId) as { cnt: number };
  if (existingAccs.cnt === 0) {
    const insAcc = db.prepare(
      `INSERT INTO accounts (id, user_id, name, type, source_kind, currency, initial_balance, reconciliation_status, color, icon, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'manual', 'VND', 0, 'reconciled', ?, ?, ?, ?)`
    );
    insAcc.run(crypto.randomUUID(), userId, 'Ví tiền mặt', 'cash', '#f59e0b', 'banknote', now, now);
    insAcc.run(crypto.randomUUID(), userId, 'Quỹ tiết kiệm cá nhân', 'savings', '#0284c7', 'piggy-bank', now, now);
  }
}
