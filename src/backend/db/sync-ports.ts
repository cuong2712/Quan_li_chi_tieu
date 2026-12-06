import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DatabaseSync } from 'node:sqlite';
import { NormalizedProviderAccount } from '@backend/banking/provider';
import { SyncStoragePort } from '@backend/banking/sync-engine';
import { CategorizationRule, Category, Transaction } from '@shared/types';

export function createLocalSyncPort(db: DatabaseSync): SyncStoragePort {
  return {
    async acquireSyncLock(userId, connectionId) {
      const now = new Date().toISOString();
      const staleCutoff = new Date(Date.now() - 5 * 60_000).toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = db
          .prepare(`SELECT * FROM sync_cursors WHERE user_id = ? AND bank_connection_id = ?`)
          .get(userId, connectionId) as { id: string; cursor_value: string | null; is_locked: number; locked_at: string | null } | undefined;

        if (!row) {
          db.prepare(
            `INSERT INTO sync_cursors (id, user_id, bank_connection_id, cursor_value, is_locked, locked_at, updated_at)
             VALUES (?, ?, ?, NULL, 1, ?, ?)`
          ).run(crypto.randomUUID(), userId, connectionId, now, now);
          db.exec('COMMIT');
          return { acquired: true, cursor: null };
        }

        if (row.is_locked === 1 && row.locked_at && row.locked_at > staleCutoff) {
          db.exec('COMMIT');
          return { acquired: false, cursor: row.cursor_value };
        }

        db.prepare(`UPDATE sync_cursors SET is_locked = 1, locked_at = ?, updated_at = ? WHERE id = ?`).run(
          now,
          now,
          row.id
        );
        db.exec('COMMIT');
        return { acquired: true, cursor: row.cursor_value };
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    async releaseSyncLock(userId, connectionId, nextCursor, lastTxTs) {
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE sync_cursors
         SET is_locked = 0, locked_at = NULL, cursor_value = COALESCE(?, cursor_value),
             last_tx_timestamp = COALESCE(?, last_tx_timestamp), updated_at = ?
         WHERE user_id = ? AND bank_connection_id = ?`
      ).run(nextCursor, lastTxTs, now, userId, connectionId);
    },

    async updateConnectionState(userId, connectionId, patch) {
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE bank_connections
         SET status = ?,
             last_synced_at = COALESCE(?, last_synced_at),
             last_error_code = ?,
             last_error_message = ?,
             updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(
        patch.status,
        patch.lastSyncedAt ?? null,
        patch.lastErrorCode ?? null,
        patch.lastErrorMessage ?? null,
        now,
        connectionId,
        userId
      );
    },

    async upsertProviderAccounts(userId, connectionId, bankName, accounts: NormalizedProviderAccount[]) {
      const map = new Map<string, string>();
      const now = new Date().toISOString();

      for (const pa of accounts) {
        const existingBa = db
          .prepare(
            `SELECT * FROM bank_accounts WHERE user_id = ? AND bank_connection_id = ? AND provider_account_id = ?`
          )
          .get(userId, connectionId, pa.providerAccountId) as { id: string; account_id: string } | undefined;

        if (existingBa) {
          db.prepare(
            `UPDATE bank_accounts
             SET masked_number = ?, account_holder = ?, bank_bin = ?, posted_balance = ?, available_balance = ?, balance_as_of = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            pa.maskedAccountNumber,
            pa.accountHolder || null,
            pa.bankBin || null,
            pa.postedBalance,
            pa.availableBalance,
            pa.balanceAsOf,
            now,
            existingBa.id
          );
          db.prepare(
            `UPDATE accounts
             SET provider_balance = ?, provider_available_balance = ?, provider_balance_updated_at = ?,
                 masked_account_number = ?, reconciliation_status = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
          ).run(
            pa.postedBalance,
            pa.availableBalance,
            pa.balanceAsOf,
            pa.maskedAccountNumber,
            pa.postedBalance !== null ? 'reconciled' : 'needs_reconciliation',
            now,
            existingBa.account_id,
            userId
          );
          map.set(pa.providerAccountId, existingBa.account_id);
        } else {
          const accId = crypto.randomUUID();
          db.prepare(
            `INSERT INTO accounts (
              id, user_id, name, type, source_kind, currency, initial_balance,
              provider_balance, provider_available_balance, provider_balance_updated_at,
              reconciliation_status, masked_account_number, bank_connection_id, color, icon, created_at, updated_at
            ) VALUES (?, ?, ?, 'bank', 'bank_synced', 'VND', 0, ?, ?, ?, ?, ?, ?, '#0f2942', 'landmark', ?, ?)`
          ).run(
            accId,
            userId,
            pa.accountName || `${bankName} (${pa.maskedAccountNumber})`,
            pa.postedBalance,
            pa.availableBalance,
            pa.balanceAsOf,
            pa.postedBalance !== null ? 'reconciled' : 'needs_reconciliation',
            pa.maskedAccountNumber,
            connectionId,
            now,
            now
          );
          db.prepare(
            `INSERT INTO bank_accounts (
              id, user_id, bank_connection_id, account_id, provider_account_id, masked_number,
              account_holder, bank_bin, posted_balance, available_balance, balance_as_of, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            userId,
            connectionId,
            accId,
            pa.providerAccountId,
            pa.maskedAccountNumber,
            pa.accountHolder || null,
            pa.bankBin || null,
            pa.postedBalance,
            pa.availableBalance,
            pa.balanceAsOf,
            now,
            now
          );
          map.set(pa.providerAccountId, accId);
        }
      }

      return map;
    },

    async getMappedAccountMap(userId, connectionId) {
      const rows = db
        .prepare(`SELECT provider_account_id, account_id FROM bank_accounts WHERE user_id = ? AND bank_connection_id = ?`)
        .all(userId, connectionId) as Array<{ provider_account_id: string; account_id: string }>;
      return new Map(rows.map((r) => [r.provider_account_id, r.account_id]));
    },

    async findTransactionByProviderId(userId, provider, providerTxId) {
      const row = db
        .prepare(
          `SELECT * FROM transactions WHERE user_id = ? AND source_provider = ? AND provider_tx_id = ?`
        )
        .get(userId, provider, providerTxId) as Record<string, unknown> | undefined;
      if (!row) return null;
      return mapLocalTxRow(row, null);
    },

    async insertBankTransaction(userId, tx) {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT OR IGNORE INTO transactions (
          id, user_id, account_id, to_account_id, category_id, direction, amount, currency,
          occurred_at, booked_at, description, counterparty_name, counterparty_account_masked,
          user_note, status, source_kind, source_provider, provider_tx_id, provider_account_id,
          needs_review, is_suspected_duplicate, recurring_rule_id, provider_synced_at, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, 'VND', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        userId,
        tx.accountId,
        tx.categoryId,
        tx.direction,
        tx.amount,
        tx.occurredAt,
        tx.bookedAt,
        tx.description,
        tx.counterpartyName,
        tx.counterpartyAccountMasked,
        tx.userNote || '',
        tx.status,
        tx.sourceKind,
        tx.sourceProvider,
        tx.providerTxId,
        tx.providerAccountId,
        tx.needsReview ? 1 : 0,
        tx.isSuspectedDuplicate ? 1 : 0,
        tx.providerSyncedAt,
        now,
        now
      );
    },

    async updateBankTransactionState(userId, txId, patch) {
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE transactions
         SET status = ?, amount = ?, occurred_at = ?, booked_at = ?, description = ?, provider_synced_at = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(
        patch.status,
        patch.amount,
        patch.occurredAt,
        patch.bookedAt,
        patch.description,
        patch.providerSyncedAt,
        now,
        txId,
        userId
      );
    },

    async recordSyncRun(userId, run) {
      db.prepare(
        `INSERT INTO sync_runs (
          id, user_id, bank_connection_id, trigger_type, status, fetched_count,
          inserted_count, updated_count, skipped_duplicate_count, error_code,
          error_message, started_at, finished_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        userId,
        run.bankConnectionId,
        run.triggerType,
        run.status,
        run.fetchedCount,
        run.insertedCount,
        run.updatedCount,
        run.skippedDuplicateCount,
        run.errorCode || null,
        run.errorMessage || null,
        run.startedAt,
        run.finishedAt,
        new Date().toISOString()
      );
    },

    async getCategoriesAndRules(userId) {
      const cats = db
        .prepare(`SELECT * FROM transaction_categories WHERE user_id = ?`)
        .all(userId) as Array<Record<string, unknown>>;
      const rules = db
        .prepare(`SELECT * FROM categorization_rules WHERE user_id = ?`)
        .all(userId) as Array<Record<string, unknown>>;
      const txs = db
        .prepare(`SELECT * FROM transactions WHERE user_id = ? ORDER BY occurred_at DESC LIMIT 200`)
        .all(userId) as Array<Record<string, unknown>>;

      return {
        categories: cats.map((c) => ({
          id: String(c.id),
          name: String(c.name),
          type: c.type as Category['type'],
          icon: String(c.icon),
          color: String(c.color),
          isDefault: Boolean(c.is_default),
        })),
        rules: rules.map((r) => ({
          id: String(r.id),
          pattern: String(r.pattern),
          matchField: r.match_field as CategorizationRule['matchField'],
          categoryId: String(r.category_id),
          txType: r.tx_type as CategorizationRule['txType'],
          priority: Number(r.priority),
        })),
        recentTransactions: txs.map((t) => mapLocalTxRow(t, null)),
      };
    },
  };
}

export function createSupabaseSyncPort(supabase: SupabaseClient): SyncStoragePort {
  return {
    async acquireSyncLock(userId, connectionId) {
      const now = new Date().toISOString();
      const { data: existing } = await supabase
        .from('sync_cursors')
        .select('*')
        .eq('user_id', userId)
        .eq('bank_connection_id', connectionId)
        .maybeSingle();

      if (!existing) {
        await supabase.from('sync_cursors').insert({
          user_id: userId,
          bank_connection_id: connectionId,
          is_locked: true,
          locked_at: now,
        });
        return { acquired: true, cursor: null };
      }

      const staleCutoff = new Date(Date.now() - 5 * 60_000).toISOString();
      if (existing.is_locked && existing.locked_at && existing.locked_at > staleCutoff) {
        return { acquired: false, cursor: existing.cursor_value };
      }

      await supabase
        .from('sync_cursors')
        .update({ is_locked: true, locked_at: now })
        .eq('id', existing.id)
        .eq('user_id', userId);

      return { acquired: true, cursor: existing.cursor_value };
    },

    async releaseSyncLock(userId, connectionId, nextCursor, lastTxTs) {
      await supabase
        .from('sync_cursors')
        .update({
          is_locked: false,
          locked_at: null,
          ...(nextCursor ? { cursor_value: nextCursor } : {}),
          ...(lastTxTs ? { last_tx_timestamp: lastTxTs } : {}),
        })
        .eq('user_id', userId)
        .eq('bank_connection_id', connectionId);
    },

    async updateConnectionState(userId, connectionId, patch) {
      await supabase
        .from('bank_connections')
        .update({
          status: patch.status,
          ...(patch.lastSyncedAt ? { last_synced_at: patch.lastSyncedAt } : {}),
          last_error_code: patch.lastErrorCode ?? null,
          last_error_message: patch.lastErrorMessage ?? null,
        })
        .eq('id', connectionId)
        .eq('user_id', userId);
    },

    async upsertProviderAccounts(userId, connectionId, bankName, accounts) {
      const map = new Map<string, string>();
      for (const pa of accounts) {
        const { data: existingBa } = await supabase
          .from('bank_accounts')
          .select('id, account_id')
          .eq('user_id', userId)
          .eq('bank_connection_id', connectionId)
          .eq('provider_account_id', pa.providerAccountId)
          .maybeSingle();

        if (existingBa) {
          await supabase
            .from('bank_accounts')
            .update({
              masked_number: pa.maskedAccountNumber,
              account_holder: pa.accountHolder || null,
              bank_bin: pa.bankBin || null,
              posted_balance: pa.postedBalance,
              available_balance: pa.availableBalance,
              balance_as_of: pa.balanceAsOf,
            })
            .eq('id', existingBa.id);

          await supabase
            .from('accounts')
            .update({
              provider_balance: pa.postedBalance,
              provider_available_balance: pa.availableBalance,
              provider_balance_updated_at: pa.balanceAsOf,
              masked_account_number: pa.maskedAccountNumber,
              reconciliation_status: pa.postedBalance !== null ? 'reconciled' : 'needs_reconciliation',
            })
            .eq('id', existingBa.account_id)
            .eq('user_id', userId);

          map.set(pa.providerAccountId, existingBa.account_id);
        } else {
          const { data: newAcc } = await supabase
            .from('accounts')
            .insert({
              user_id: userId,
              name: pa.accountName || `${bankName} (${pa.maskedAccountNumber})`,
              type: 'bank',
              source_kind: 'bank_synced',
              initial_balance: 0,
              provider_balance: pa.postedBalance,
              provider_available_balance: pa.availableBalance,
              provider_balance_updated_at: pa.balanceAsOf,
              reconciliation_status: pa.postedBalance !== null ? 'reconciled' : 'needs_reconciliation',
              masked_account_number: pa.maskedAccountNumber,
              bank_connection_id: connectionId,
              color: '#0f2942',
              icon: 'landmark',
            })
            .select('id')
            .single();

          if (newAcc?.id) {
            await supabase.from('bank_accounts').insert({
              user_id: userId,
              bank_connection_id: connectionId,
              account_id: newAcc.id,
              provider_account_id: pa.providerAccountId,
              masked_number: pa.maskedAccountNumber,
              account_holder: pa.accountHolder || null,
              bank_bin: pa.bankBin || null,
              posted_balance: pa.postedBalance,
              available_balance: pa.availableBalance,
              balance_as_of: pa.balanceAsOf,
            });
            map.set(pa.providerAccountId, newAcc.id);
          }
        }
      }
      return map;
    },

    async getMappedAccountMap(userId, connectionId) {
      const { data } = await supabase
        .from('bank_accounts')
        .select('provider_account_id, account_id')
        .eq('user_id', userId)
        .eq('bank_connection_id', connectionId);
      return new Map((data || []).map((r) => [r.provider_account_id, r.account_id]));
    },

    async findTransactionByProviderId(userId, provider, providerTxId) {
      const { data } = await supabase
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .eq('source_provider', provider)
        .eq('provider_tx_id', providerTxId)
        .maybeSingle();
      return data ? mapSupabaseTxRow(data, null) : null;
    },

    async insertBankTransaction(userId, tx) {
      await supabase.from('transactions').upsert(
        {
          user_id: userId,
          account_id: tx.accountId,
          category_id: tx.categoryId,
          direction: tx.direction,
          amount: tx.amount,
          currency: 'VND',
          occurred_at: tx.occurredAt,
          booked_at: tx.bookedAt,
          description: tx.description,
          counterparty_name: tx.counterpartyName,
          counterparty_account_masked: tx.counterpartyAccountMasked,
          user_note: tx.userNote || '',
          status: tx.status,
          source_kind: tx.sourceKind,
          source_provider: tx.sourceProvider,
          provider_tx_id: tx.providerTxId,
          provider_account_id: tx.providerAccountId,
          needs_review: tx.needsReview,
          is_suspected_duplicate: tx.isSuspectedDuplicate,
          provider_synced_at: tx.providerSyncedAt,
        },
        { onConflict: 'user_id,source_provider,provider_tx_id', ignoreDuplicates: true }
      );
    },

    async updateBankTransactionState(userId, txId, patch) {
      await supabase
        .from('transactions')
        .update({
          status: patch.status,
          amount: patch.amount,
          occurred_at: patch.occurredAt,
          booked_at: patch.bookedAt,
          description: patch.description,
          provider_synced_at: patch.providerSyncedAt,
        })
        .eq('id', txId)
        .eq('user_id', userId);
    },

    async recordSyncRun(userId, run) {
      await supabase.from('sync_runs').insert({
        user_id: userId,
        bank_connection_id: run.bankConnectionId,
        trigger_type: run.triggerType,
        status: run.status,
        fetched_count: run.fetchedCount,
        inserted_count: run.insertedCount,
        updated_count: run.updatedCount,
        skipped_duplicate_count: run.skippedDuplicateCount,
        error_code: run.errorCode || null,
        error_message: run.errorMessage || null,
        started_at: run.startedAt,
        finished_at: run.finishedAt,
      });
    },

    async getCategoriesAndRules(userId) {
      const [{ data: cats }, { data: rules }, { data: txs }] = await Promise.all([
        supabase.from('transaction_categories').select('*').eq('user_id', userId),
        supabase.from('categorization_rules').select('*').eq('user_id', userId),
        supabase
          .from('transactions')
          .select('*')
          .eq('user_id', userId)
          .order('occurred_at', { ascending: false })
          .limit(200),
      ]);

      return {
        categories: (cats || []).map((c) => ({
          id: c.id,
          name: c.name,
          type: c.type,
          icon: c.icon,
          color: c.color,
          isDefault: Boolean(c.is_default),
        })),
        rules: (rules || []).map((r) => ({
          id: r.id,
          pattern: r.pattern,
          matchField: r.match_field,
          categoryId: r.category_id,
          txType: r.tx_type,
          priority: r.priority,
        })),
        recentTransactions: (txs || []).map((t) => mapSupabaseTxRow(t, null)),
      };
    },
  };
}

export function mapLocalTxRow(row: Record<string, unknown>, linkedToTxId: string | null): Transaction {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    toAccountId: row.to_account_id ? String(row.to_account_id) : null,
    categoryId: row.category_id ? String(row.category_id) : null,
    direction: row.direction as Transaction['direction'],
    amount: Number(row.amount),
    currency: 'VND',
    occurredAt: String(row.occurred_at),
    bookedAt: row.booked_at ? String(row.booked_at) : null,
    description: String(row.description || ''),
    counterpartyName: row.counterparty_name ? String(row.counterparty_name) : null,
    counterpartyAccountMasked: row.counterparty_account_masked ? String(row.counterparty_account_masked) : null,
    userNote: String(row.user_note || ''),
    status: row.status as Transaction['status'],
    sourceKind: row.source_kind as Transaction['sourceKind'],
    sourceProvider: row.source_provider ? String(row.source_provider) : null,
    providerTxId: row.provider_tx_id ? String(row.provider_tx_id) : null,
    providerAccountId: row.provider_account_id ? String(row.provider_account_id) : null,
    needsReview: Boolean(row.needs_review),
    isSuspectedDuplicate: Boolean(row.is_suspected_duplicate),
    linkedToTxId,
    recurringRuleId: row.recurring_rule_id ? String(row.recurring_rule_id) : null,
    providerSyncedAt: row.provider_synced_at ? String(row.provider_synced_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapSupabaseTxRow(row: Record<string, unknown>, linkedToTxId: string | null): Transaction {
  return mapLocalTxRow(row, linkedToTxId);
}
