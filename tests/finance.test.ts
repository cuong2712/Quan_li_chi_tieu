import { describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as XLSX from 'xlsx';
import { SePayProvider } from '../src/backend/banking/sepay-provider';
import { BankIntegrationProvider, BankProviderError, TransactionPageResult } from '../src/backend/banking/provider';
import { buildCsvImportFingerprint, runBankSync } from '../src/backend/banking/sync-engine';
import { hashPasswordLocal, initLocalSchema, seedDefaultAccountsAndCategoriesLocal, verifyPasswordLocal } from '../src/backend/db/local-sqlite';
import { createLocalSyncPort } from '../src/backend/db/sync-ports';
import { signLocalSessionToken, verifyLocalSessionToken } from '../src/backend/db/service';
import { computeAccountBalances, computePeriodMetrics } from '../src/shared/finance/accounting';
import { suggestCategory } from '../src/shared/finance/categorizer';
import {
  formatVietnamDateTime,
  formatVietnamTime,
  getVietnamDateKey,
  normalizeVietnamIso,
  parseVietnamTimestampMs,
  toVietnamDatetimeInput,
} from '../src/shared/finance/datetime';
import { decryptSecret, encryptSecret, maskAccountNumber, verifySePayWebhookAuth } from '../src/backend/security/crypto';

function makeTestDb() {
  const db = new DatabaseSync(':memory:');
  initLocalSchema(db);
  return db;
}

function createTestUser(db: DatabaseSync, email = 'owner@test.vn') {
  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO profiles (id, email, display_name, password_hash, created_at, updated_at)
     VALUES (?, ?, 'Chủ tài khoản', ?, ?, ?)`
  ).run(userId, email, hashPasswordLocal('secret123'), now, now);
  seedDefaultAccountsAndCategoriesLocal(db, userId);
  return userId;
}

function makeFakeProvider(pages: Record<string, TransactionPageResult>, failWith?: BankProviderError): BankIntegrationProvider {
  return {
    providerId: 'sepay',
    isConfigured: () => true,
    listSupportedBanks: async () => [],
    getLinkedAccounts: async () => [],
    getAccountBalances: async () => [],
    fetchTransactions: async ({ cursor }) => {
      if (failWith) throw failWith;
      const key = cursor || 'START';
      return pages[key] || { transactions: [], nextCursor: null, hasMore: false, accounts: [] };
    },
    verifyAndParseWebhook: async () => ({
      eventId: 'sepay_1',
      webhookType: 'SEPAY_OUT',
      accountNumber: '039718179',
      transaction: null,
      accumulatedBalance: null,
      rawPayload: {},
    }),
    getConnectionHealth: async () => ({ status: 'connected' }),
  };
}

describe('My Finance Personal — 20 Core Security & Business Tests', () => {
  it('1. Đăng nhập, băm mật khẩu scrypt và bảo vệ session token', () => {
    const hash = hashPasswordLocal('MatKhauManh#2026');
    expect(verifyPasswordLocal('MatKhauManh#2026', hash)).toBe(true);
    expect(verifyPasswordLocal('SaiMatKhau', hash)).toBe(false);

    const token = signLocalSessionToken('user-123');
    expect(verifyLocalSessionToken(token)?.userId).toBe('user-123');
    expect(verifyLocalSessionToken(token + 'tampered')).toBeNull();
  });

  it('2 & 3. Đồng bộ lần đầu và đồng bộ tăng dần theo cursor', async () => {
    const db = makeTestDb();
    const userId = createTestUser(db);
    const connId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO bank_connections (id, user_id, provider, bank_code, bank_name, status, created_at, updated_at)
       VALUES (?, ?, 'sepay', 'VCB', 'Vietcombank', 'connected', ?, ?)`
    ).run(connId, userId, now, now);

    const port = createLocalSyncPort(db);
    const initialProvider = makeFakeProvider({
      START: {
        accounts: [
          {
            providerAccountId: 'vcb-1',
            accountName: 'VCB Chính',
            maskedAccountNumber: '•••• 8899',
            postedBalance: 15_000_000,
            availableBalance: 14_800_000,
            balanceAsOf: now,
          },
        ],
        transactions: [
          {
            providerTxId: 'TX_001',
            providerAccountId: 'vcb-1',
            occurredAt: '2026-12-01T09:00:00Z',
            bookedAt: '2026-12-01T09:05:00Z',
            amount: 20_000_000,
            currency: 'VND',
            direction: 'income',
            description: 'Tra luong thang 12',
            counterpartyName: 'Cong ty ABC',
            counterpartyAccountMasked: '•••• 1111',
            status: 'posted',
            rawPayload: {},
          },
        ],
        nextCursor: 'CURSOR_2',
        hasMore: false,
      },
      CURSOR_2: {
        accounts: [],
        transactions: [
          {
            providerTxId: 'TX_002',
            providerAccountId: 'vcb-1',
            occurredAt: '2026-12-02T12:00:00Z',
            bookedAt: '2026-12-02T12:00:00Z',
            amount: 65_000,
            currency: 'VND',
            direction: 'expense',
            description: 'Highlands Coffee',
            counterpartyName: 'Highlands',
            counterpartyAccountMasked: null,
            status: 'posted',
            rawPayload: {},
          },
        ],
        nextCursor: 'CURSOR_3',
        hasMore: false,
      },
    });

    const first = await runBankSync({
      userId,
      connectionId: connId,
      bankName: 'Vietcombank',
      accessToken: 'at',
      triggerType: 'initial',
      provider: initialProvider,
      storage: port,
    });
    expect(first.status).toBe('success');
    expect(first.insertedCount).toBe(1);

    const inc = await runBankSync({
      userId,
      connectionId: connId,
      bankName: 'Vietcombank',
      accessToken: 'at',
      triggerType: 'manual',
      provider: initialProvider,
      storage: port,
    });
    expect(inc.status).toBe('success');
    expect(inc.insertedCount).toBe(1);
    const totalTx = db.prepare(`SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = ?`).get(userId) as { cnt: number };
    expect(totalTx.cnt).toBe(2);
  });

  it('4. Xác minh SePay Webhook Authorization Apikey và chống xử lý lặp', async () => {
    const secret = 'sepay-webhook-secret-test';
    process.env.SEPAY_WEBHOOK_API_KEY = secret;
    expect(verifySePayWebhookAuth(`Apikey ${secret}`, secret)).toBe(true);
    expect(verifySePayWebhookAuth('Apikey wrong-key', secret)).toBe(false);

    const sepay = new SePayProvider();
    const rawBody = JSON.stringify({
      id: 92704,
      gateway: 'BIDV',
      transactionDate: '2026-12-06 11:08:33',
      accountNumber: '039718179',
      content: 'WINMART an uong',
      transferType: 'out',
      transferAmount: 250000,
      accumulated: 12000000,
    });
    const parsed = await sepay.verifyAndParseWebhook({
      rawBody,
      headers: { authorization: `Apikey ${secret}` },
    });
    expect(parsed.eventId).toBe('sepay_92704');
    expect(parsed.transaction?.direction).toBe('expense');
    expect(parsed.transaction?.amount).toBe(250000);

    const db = makeTestDb();
    db.prepare(
      `INSERT INTO webhook_events (id, provider, event_id, event_type, signature_verified, payload, status, received_at)
       VALUES (?, 'sepay', 'sepay_92704', 'SEPAY_OUT', 1, ?, 'processed', ?)`
    ).run(crypto.randomUUID(), rawBody, new Date().toISOString());

    expect(() =>
      db
        .prepare(
          `INSERT INTO webhook_events (id, provider, event_id, event_type, signature_verified, payload, status, received_at)
           VALUES (?, 'sepay', 'sepay_92704', 'SEPAY_OUT', 1, ?, 'received', ?)`
        )
        .run(crypto.randomUUID(), rawBody, new Date().toISOString())
    ).toThrow();
  });

  it('5, 6, 7 & 8. Giao dịch pending -> posted, cập nhật, hoàn tiền, và chống trùng đúng quy tắc', async () => {
    const db = makeTestDb();
    const userId = createTestUser(db);
    const connId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO bank_connections (id, user_id, provider, bank_code, bank_name, status, created_at, updated_at)
       VALUES (?, ?, 'sepay', 'MB', 'MB Bank', 'connected', ?, ?)`
    ).run(connId, userId, now, now);

    const port = createLocalSyncPort(db);
    // Sync 1: pending tx + 2 valid identical-amount/description txs with DIFFERENT providerTxId
    const p1 = makeFakeProvider({
      START: {
        accounts: [{ providerAccountId: 'mb-1', accountName: 'MB', maskedAccountNumber: '•••• 2222', postedBalance: 5_000_000, availableBalance: 4_800_000, balanceAsOf: now }],
        transactions: [
          { providerTxId: 'PEND_1', providerAccountId: 'mb-1', occurredAt: '2026-12-03T10:00:00Z', bookedAt: null, amount: 200_000, currency: 'VND', direction: 'expense', description: 'Shopee', counterpartyName: 'Shopee', counterpartyAccountMasked: null, status: 'pending', rawPayload: {} },
          { providerTxId: 'COFFEE_A', providerAccountId: 'mb-1', occurredAt: '2026-12-03T08:00:00Z', bookedAt: '2026-12-03T08:00:00Z', amount: 45_000, currency: 'VND', direction: 'expense', description: 'Ca phe sang', counterpartyName: 'Phuc Long', counterpartyAccountMasked: null, status: 'posted', rawPayload: {} },
          { providerTxId: 'COFFEE_B', providerAccountId: 'mb-1', occurredAt: '2026-12-03T14:00:00Z', bookedAt: '2026-12-03T14:00:00Z', amount: 45_000, currency: 'VND', direction: 'expense', description: 'Ca phe sang', counterpartyName: 'Phuc Long', counterpartyAccountMasked: null, status: 'posted', rawPayload: {} },
        ],
        nextCursor: null,
        hasMore: false,
      },
    });
    const r1 = await runBankSync({ userId, connectionId: connId, bankName: 'MB', accessToken: 'at', triggerType: 'initial', provider: p1, storage: port });
    expect(r1.insertedCount).toBe(3);

    // Sync 2: PEND_1 becomes posted + updated amount; COFFEE_A repeated (duplicate skipped); refund tx added
    const p2 = makeFakeProvider({
      START: {
        accounts: [{ providerAccountId: 'mb-1', accountName: 'MB', maskedAccountNumber: '•••• 2222', postedBalance: 4_710_000, availableBalance: 4_710_000, balanceAsOf: now }],
        transactions: [
          { providerTxId: 'PEND_1', providerAccountId: 'mb-1', occurredAt: '2026-12-03T10:00:00Z', bookedAt: '2026-12-03T18:00:00Z', amount: 210_000, currency: 'VND', direction: 'expense', description: 'Shopee (Posted)', counterpartyName: 'Shopee', counterpartyAccountMasked: null, status: 'posted', rawPayload: {} },
          { providerTxId: 'COFFEE_A', providerAccountId: 'mb-1', occurredAt: '2026-12-03T08:00:00Z', bookedAt: '2026-12-03T08:00:00Z', amount: 45_000, currency: 'VND', direction: 'expense', description: 'Ca phe sang', counterpartyName: 'Phuc Long', counterpartyAccountMasked: null, status: 'posted', rawPayload: {} },
          { providerTxId: 'REFUND_1', providerAccountId: 'mb-1', occurredAt: '2026-12-04T09:00:00Z', bookedAt: '2026-12-04T09:00:00Z', amount: 120_000, currency: 'VND', direction: 'income', description: 'Hoan tien don hang', counterpartyName: 'Shopee', counterpartyAccountMasked: null, status: 'refunded', rawPayload: {} },
        ],
        nextCursor: null,
        hasMore: false,
      },
    });
    const r2 = await runBankSync({ userId, connectionId: connId, bankName: 'MB', accessToken: 'at', triggerType: 'manual', provider: p2, storage: port });
    expect(r2.updatedCount).toBe(1);
    expect(r2.skippedDuplicateCount).toBe(1);
    expect(r2.insertedCount).toBe(1);

    const pendRow = db.prepare(`SELECT status, amount FROM transactions WHERE provider_tx_id = 'PEND_1'`).get() as { status: string; amount: number };
    expect(pendRow.status).toBe('posted');
    expect(pendRow.amount).toBe(210_000);
    // COFFEE_B was NOT deleted even though not in page 2
    const coffeeB = db.prepare(`SELECT id FROM transactions WHERE provider_tx_id = 'COFFEE_B'`).get();
    expect(coffeeB).toBeTruthy();
  });

  it('9, 10 & 11. Chuyển tiền nội bộ, tính số dư ngân hàng vs thủ công và báo cáo thống kê nhất quán', () => {
    const accounts = computeAccountBalances(
      [
        {
          id: 'cash',
          name: 'Ví tiền mặt',
          type: 'cash',
          sourceKind: 'manual',
          currency: 'VND',
          initialBalance: 1_000_000,
          providerBalance: null,
          providerAvailableBalance: null,
          providerBalanceUpdatedAt: null,
          reconciliationStatus: 'reconciled',
          maskedAccountNumber: null,
          bankConnectionId: null,
          color: '#f59e0b',
          icon: 'banknote',
        },
        {
          id: 'bank',
          name: 'VCB',
          type: 'bank',
          sourceKind: 'bank_synced',
          currency: 'VND',
          initialBalance: 0,
          providerBalance: 10_000_000,
          providerAvailableBalance: 10_000_000,
          providerBalanceUpdatedAt: new Date().toISOString(),
          reconciliationStatus: 'reconciled',
          maskedAccountNumber: '•••• 8899',
          bankConnectionId: 'c1',
          color: '#0f2942',
          icon: 'landmark',
        },
      ],
      [
        // Internal transfer 500k from bank -> cash
        {
          id: 't1', accountId: 'bank', toAccountId: 'cash', categoryId: null, direction: 'transfer', amount: 500_000,
          currency: 'VND', occurredAt: '2026-12-02T10:00:00Z', bookedAt: null, description: 'Rút tiền mặt',
          counterpartyName: null, counterpartyAccountMasked: null, userNote: '', status: 'posted', sourceKind: 'manual',
          sourceProvider: null, providerTxId: null, providerAccountId: null, needsReview: false, isSuspectedDuplicate: false,
          linkedToTxId: null, recurringRuleId: null, providerSyncedAt: null, createdAt: '', updatedAt: '',
        },
        // Bank synced tx 200k expense (should NOT be added on top of providerBalance)
        {
          id: 't2', accountId: 'bank', toAccountId: null, categoryId: 'c_food', direction: 'expense', amount: 200_000,
          currency: 'VND', occurredAt: '2026-12-02T12:00:00Z', bookedAt: null, description: 'WinMart',
          counterpartyName: null, counterpartyAccountMasked: null, userNote: '', status: 'posted', sourceKind: 'bank_api',
          sourceProvider: 'cas', providerTxId: 'TX99', providerAccountId: 'p1', needsReview: false, isSuspectedDuplicate: false,
          linkedToTxId: null, recurringRuleId: null, providerSyncedAt: null, createdAt: '', updatedAt: '',
        },
        // Manual tx linked to t2 (must NOT double count!)
        {
          id: 't3', accountId: 'cash', toAccountId: null, categoryId: 'c_food', direction: 'expense', amount: 200_000,
          currency: 'VND', occurredAt: '2026-12-02T12:05:00Z', bookedAt: null, description: 'WinMart nhap nham',
          counterpartyName: null, counterpartyAccountMasked: null, userNote: '', status: 'posted', sourceKind: 'manual',
          sourceProvider: null, providerTxId: null, providerAccountId: null, needsReview: false, isSuspectedDuplicate: false,
          linkedToTxId: 't2', recurringRuleId: null, providerSyncedAt: null, createdAt: '', updatedAt: '',
        },
        // Pending expense (must NOT count in posted metrics)
        {
          id: 't4', accountId: 'cash', toAccountId: null, categoryId: 'c_food', direction: 'expense', amount: 150_000,
          currency: 'VND', occurredAt: '2026-12-03T12:00:00Z', bookedAt: null, description: 'Pending',
          counterpartyName: null, counterpartyAccountMasked: null, userNote: '', status: 'pending', sourceKind: 'bank_api',
          sourceProvider: 'cas', providerTxId: 'TX_P', providerAccountId: 'p1', needsReview: false, isSuspectedDuplicate: false,
          linkedToTxId: null, recurringRuleId: null, providerSyncedAt: null, createdAt: '', updatedAt: '',
        },
      ],
      []
    );

    const cashAcc = accounts.find((a) => a.id === 'cash')!;
    const bankAcc = accounts.find((a) => a.id === 'bank')!;
    expect(cashAcc.displayBalance).toBe(1_500_000);
    expect(bankAcc.displayBalance).toBe(10_000_000);

    const metrics = computePeriodMetrics(
      [
        {
          id: 't1', accountId: 'bank', toAccountId: 'cash', categoryId: null, direction: 'transfer', amount: 500_000,
          currency: 'VND', occurredAt: '2026-12-02T10:00:00Z', bookedAt: null, description: 'Rút tiền mặt',
          counterpartyName: null, counterpartyAccountMasked: null, userNote: '', status: 'posted', sourceKind: 'manual',
          sourceProvider: null, providerTxId: null, providerAccountId: null, needsReview: false, isSuspectedDuplicate: false,
          linkedToTxId: null, recurringRuleId: null, providerSyncedAt: null, createdAt: '', updatedAt: '',
        },
        {
          id: 't2', accountId: 'bank', toAccountId: null, categoryId: 'c_food', direction: 'expense', amount: 200_000,
          currency: 'VND', occurredAt: '2026-12-02T12:00:00Z', bookedAt: null, description: 'WinMart',
          counterpartyName: null, counterpartyAccountMasked: null, userNote: '', status: 'posted', sourceKind: 'bank_api',
          sourceProvider: 'cas', providerTxId: 'TX99', providerAccountId: 'p1', needsReview: false, isSuspectedDuplicate: false,
          linkedToTxId: null, recurringRuleId: null, providerSyncedAt: null, createdAt: '', updatedAt: '',
        },
        {
          id: 't3', accountId: 'cash', toAccountId: null, categoryId: 'c_food', direction: 'expense', amount: 200_000,
          currency: 'VND', occurredAt: '2026-12-02T12:05:00Z', bookedAt: null, description: 'Linked',
          counterpartyName: null, counterpartyAccountMasked: null, userNote: '', status: 'posted', sourceKind: 'manual',
          sourceProvider: null, providerTxId: null, providerAccountId: null, needsReview: false, isSuspectedDuplicate: false,
          linkedToTxId: 't2', recurringRuleId: null, providerSyncedAt: null, createdAt: '', updatedAt: '',
        },
        {
          id: 't4', accountId: 'cash', toAccountId: null, categoryId: 'c_food', direction: 'expense', amount: 150_000,
          currency: 'VND', occurredAt: '2026-12-03T12:00:00Z', bookedAt: null, description: 'Pending',
          counterpartyName: null, counterpartyAccountMasked: null, userNote: '', status: 'pending', sourceKind: 'bank_api',
          sourceProvider: 'cas', providerTxId: 'TX_P', providerAccountId: 'p1', needsReview: false, isSuspectedDuplicate: false,
          linkedToTxId: null, recurringRuleId: null, providerSyncedAt: null, createdAt: '', updatedAt: '',
        },
      ],
      [],
      '2026-12-01',
      '2026-12-31'
    );
    expect(metrics.totalExpense).toBe(200_000);
    expect(metrics.pendingExpense).toBe(150_000);
  });

  it('12 & 13. Lỗi API + retry với backoff và token hết hạn chuyển trạng thái reauth_required', async () => {
    let txCalls = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/bankaccounts/list')) {
        return new Response(JSON.stringify({ status: 200, bankaccounts: [] }), { status: 200 });
      }
      txCalls += 1;
      if (txCalls < 3) {
        return new Response(JSON.stringify({ message: 'Upstream temporary error' }), { status: 502 });
      }
      return new Response(JSON.stringify({ status: 200, transactions: [] }), { status: 200 });
    });

    const sepay = new SePayProvider();
    const res = await sepay.fetchTransactions({ accessToken: 'test-token' });
    expect(txCalls).toBe(3);
    expect(res.transactions).toEqual([]);
    fetchSpy.mockRestore();

    // Token expired (401) sets connection to reauth_required
    const db = makeTestDb();
    const userId = createTestUser(db);
    const connId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO bank_connections (id, user_id, provider, bank_code, bank_name, status, created_at, updated_at)
       VALUES (?, ?, 'sepay', 'BIDV', 'BIDV', 'connected', ?, ?)`
    ).run(connId, userId, now, now);

    const expiredProvider = makeFakeProvider({}, new BankProviderError('Token expired', 'TOKEN_EXPIRED', false, 401));
    const syncRes = await runBankSync({
      userId,
      connectionId: connId,
      bankName: 'VCB',
      accessToken: 'expired',
      triggerType: 'manual',
      provider: expiredProvider,
      storage: createLocalSyncPort(db),
    });
    expect(syncRes.status).toBe('failed');
    const row = db.prepare(`SELECT status FROM bank_connections WHERE id = ?`).get(connId) as { status: string };
    expect(row.status).toBe('reauth_required');
  });

  it('14. Cô lập dữ liệu giữa các user & tồn tại chính sách RLS trong migration', () => {
    const db = makeTestDb();
    const userA = createTestUser(db, 'a@test.vn');
    const userB = createTestUser(db, 'b@test.vn');

    const accA = db.prepare(`SELECT id FROM accounts WHERE user_id = ?`).all(userA) as Array<{ id: string }>;
    const accB = db.prepare(`SELECT id FROM accounts WHERE user_id = ? AND id = ?`).all(userB, accA[0].id);
    expect(accB.length).toBe(0);

    const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0001_init.sql'), 'utf8');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('auth.uid() = user_id');
  });

  it('15. Không lộ API secret hoặc service-role key trong client components & mã hóa AES-256-GCM hoạt động', () => {
    const cipher = encryptSecret('access_token_live_123');
    expect(cipher).not.toContain('access_token_live_123');
    expect(decryptSecret(cipher)).toBe('access_token_live_123');
    expect(maskAccountNumber('19036281948011')).toBe('•••• 8011');

    const frontendDir = path.resolve(process.cwd(), 'src/frontend');
    const files = fs.readdirSync(frontendDir, { recursive: true }) as string[];
    const forbidden = [
      'process.env.SUPABASE_SERVICE_ROLE_KEY',
      'process.env.SEPAY_API_TOKEN',
      'process.env.SEPAY_WEBHOOK_API_KEY',
      'process.env.APP_ENCRYPTION_KEY',
      'NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'SEPAY_API_TOKEN',
      'SEPAY_WEBHOOK_API_KEY',
      'APP_ENCRYPTION_KEY',
      '@backend/',
    ];
    for (const f of files) {
      if (!f.endsWith('.ts') && !f.endsWith('.tsx')) continue;
      const content = fs.readFileSync(path.join(frontendDir, f), 'utf8');
      for (const secretName of forbidden) {
        expect(content).not.toContain(secretName);
      }
    }
  });

  it('16 & 17. Nhập CSV/XLSX phát hiện trùng & Xuất dữ liệu XLSX nguyên vẹn + Phân loại thông minh', () => {
    const fp1 = buildCsvImportFingerprint('2026-12-03T09:00:00', 'expense', 150000, 'An trua');
    const fp2 = buildCsvImportFingerprint('2026-12-03T12:00:00', 'expense', 150000, '  an trua  ');
    expect(fp1).toBe(fp2);

    const ws = XLSX.utils.json_to_sheet([{ Ngay: '2026-12-04', SoTien: -120000, MoTa: 'WinMart' }]);
    const buf = XLSX.write(
      { SheetNames: ['S1'], Sheets: { S1: ws } },
      { type: 'buffer', bookType: 'xlsx' }
    );
    const wbRead = XLSX.read(buf, { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json<{ Ngay: string; SoTien: number }>(wbRead.Sheets['S1']);
    expect(rows[0].SoTien).toBe(-120000);

    const catRes = suggestCategory({
      direction: 'expense',
      description: 'Thanh toan Highlands Coffee',
      categories: [
        { id: 'cat_cf', name: 'Cà phê và giải trí', type: 'expense', icon: 'coffee', color: '#000', isDefault: true },
      ],
      rules: [],
      historicalTransactions: [],
    });
    expect(catRes.categoryId).toBe('cat_cf');
    expect(catRes.needsReview).toBe(false);
  });

  it('18. Kiểm tra cấu hình PWA iPhone, manifest, service worker và safe-area', () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.webmanifest'), 'utf8'));
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    expect(fs.existsSync(path.resolve(process.cwd(), 'public/sw.js'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'public/icons/icon-192.png'))).toBe(true);
    const layout = fs.readFileSync(path.resolve(process.cwd(), 'src/app/layout.tsx'), 'utf8');
    expect(layout).toContain("viewportFit: 'cover'");
    expect(layout).toContain('appleWebApp');
  });

  it('19 & 20. Mất mạng lúc đồng bộ giải phóng lock & phát hiện dữ liệu stale / thiếu số dư', async () => {
    const db = makeTestDb();
    const userId = createTestUser(db);
    const connId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO bank_connections (id, user_id, provider, bank_code, bank_name, status, created_at, updated_at)
       VALUES (?, ?, 'sepay', 'TCB', 'Techcombank', 'connected', ?, ?)`
    ).run(connId, userId, now, now);

    const port = createLocalSyncPort(db);
    const offlineProvider = makeFakeProvider({}, new BankProviderError('Network offline', 'TRANSIENT_UPSTREAM', false, 502));
    const res = await runBankSync({
      userId,
      connectionId: connId,
      bankName: 'Techcombank',
      accessToken: 'at',
      triggerType: 'manual',
      provider: offlineProvider,
      storage: port,
    });
    expect(res.status).toBe('failed');

    // Lock must be released so subsequent sync can acquire it
    const lockRow = db.prepare(`SELECT is_locked FROM sync_cursors WHERE bank_connection_id = ?`).get(connId) as { is_locked: number };
    expect(lockRow.is_locked).toBe(0);

    // Stale > 72h and missing providerBalance
    const oldDate = new Date(Date.now() - 100 * 3600_000).toISOString();
    const accViews = computeAccountBalances(
      [
        {
          id: 'a1', name: 'TCB', type: 'bank', sourceKind: 'bank_synced', currency: 'VND', initialBalance: 0,
          providerBalance: 1_000_000, providerAvailableBalance: null, providerBalanceUpdatedAt: oldDate,
          reconciliationStatus: 'reconciled', maskedAccountNumber: '•••• 1234', bankConnectionId: connId,
          color: '#000', icon: 'landmark',
        },
        {
          id: 'a2', name: 'BIDV', type: 'bank', sourceKind: 'bank_synced', currency: 'VND', initialBalance: 0,
          providerBalance: null, providerAvailableBalance: null, providerBalanceUpdatedAt: null,
          reconciliationStatus: 'needs_reconciliation', maskedAccountNumber: '•••• 5678', bankConnectionId: connId,
          color: '#000', icon: 'landmark',
        },
      ],
      [],
      []
    );
    expect(accViews[0].reconciliationStatus).toBe('stale');
    expect(accViews[1].displayBalance).toBeNull();

    // SePay transactions/list & bankaccounts/list parsing
    const accounts = SePayProvider.normalizeAccountsResponse({
      bankaccounts: [
        {
          id: '18',
          account_holder_name: 'NGUYEN MANH CUONG',
          account_number: '039718179',
          accumulated: '15000000.00',
          bank_short_name: 'BIDV',
          bank_bin: '970418',
        },
      ],
    });
    const parsed = SePayProvider.normalizeTransactionsResponse(
      {
        transactions: [
          {
            id: '48673',
            transaction_date: '2026-12-06 12:01:00',
            account_number: '039718179',
            amount_in: '0.00',
            amount_out: '320000.00',
            accumulated: '14680000.00',
            transaction_content: 'Thanh toan WinMart',
            bank_account_id: '18',
          },
        ],
      },
      accounts
    );
    expect(parsed.accounts?.length).toBe(1);
    expect(parsed.accounts?.[0].maskedAccountNumber).toBe('•••• 8179');
    expect(parsed.transactions[0].providerTxId).toBe('48673');
    expect(parsed.transactions[0].direction).toBe('expense');
    expect(parsed.transactions[0].amount).toBe(320000);
    expect(parsed.transactions[0].occurredAt).toBe('2026-12-06T12:01:00+07:00');
  });

  it('21. Chuẩn hóa & hiển thị chính xác thời gian giao dịch theo múi giờ Việt Nam (UTC+7)', () => {
    expect(normalizeVietnamIso('2026-12-08 19:13:00')).toBe('2026-12-08T19:13:00+07:00');
    expect(normalizeVietnamIso('08/12/2026 19:13:45')).toBe('2026-12-08T19:13:45+07:00');
    expect(normalizeVietnamIso('2026-12-08T19:13')).toBe('2026-12-08T19:13:00+07:00');
    expect(normalizeVietnamIso('2026-12-07T18:30:00.000Z')).toBe('2026-12-07T18:30:00.000Z');

    // Legacy ISO without offset (local SQLite) & UTC Z across midnight in VN
    expect(formatVietnamTime('2026-12-08T19:13:00')).toBe('19:13');
    expect(formatVietnamDateTime('2026-12-08T19:13:00')).toBe('08/12/2026 19:13');
    expect(getVietnamDateKey('2026-12-07T18:30:00.000Z')).toBe('2026-12-08');
    expect(formatVietnamTime('2026-12-07T18:30:00.000Z')).toBe('01:30');
    expect(toVietnamDatetimeInput('2026-12-07T18:30:00.000Z')).toBe('2026-12-08T01:30');

    // Sorting mixes +07:00 and Z accurately by epoch milliseconds (13:30Z = 20:30 VN > 19:13 VN)
    expect(parseVietnamTimestampMs('2026-12-08T13:30:00Z')).toBeGreaterThan(
      parseVietnamTimestampMs('2026-12-08T19:13:00+07:00')
    );
  });
});
