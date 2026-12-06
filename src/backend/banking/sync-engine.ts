import { suggestCategory } from '@shared/finance/categorizer';
import {
  CategorizationRule,
  Category,
  Transaction,
} from '@shared/types';
import {
  BankIntegrationProvider,
  BankProviderError,
  NormalizedProviderAccount,
  NormalizedProviderTransaction,
} from './provider';

export interface SyncStoragePort {
  acquireSyncLock(userId: string, connectionId: string): Promise<{ acquired: boolean; cursor: string | null }>;
  releaseSyncLock(userId: string, connectionId: string, nextCursor: string | null, lastTxTs: string | null): Promise<void>;
  updateConnectionState(
    userId: string,
    connectionId: string,
    patch: {
      status: 'syncing' | 'connected' | 'reauth_required' | 'error' | 'revoked';
      lastSyncedAt?: string;
      lastErrorCode?: string | null;
      lastErrorMessage?: string | null;
    }
  ): Promise<void>;
  upsertProviderAccounts(
    userId: string,
    connectionId: string,
    bankName: string,
    accounts: NormalizedProviderAccount[]
  ): Promise<Map<string, string>>; // providerAccountId -> internal accountId
  getMappedAccountMap(userId: string, connectionId: string): Promise<Map<string, string>>;
  findTransactionByProviderId(
    userId: string,
    provider: string,
    providerTxId: string
  ): Promise<Transaction | null>;
  insertBankTransaction(userId: string, tx: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>): Promise<void>;
  updateBankTransactionState(
    userId: string,
    txId: string,
    patch: {
      status: Transaction['status'];
      amount: number;
      occurredAt: string;
      bookedAt: string | null;
      description: string;
      providerSyncedAt: string;
    }
  ): Promise<void>;
  recordSyncRun(
    userId: string,
    run: {
      bankConnectionId: string;
      triggerType: 'initial' | 'manual' | 'scheduled' | 'webhook';
      status: 'success' | 'partial' | 'failed';
      fetchedCount: number;
      insertedCount: number;
      updatedCount: number;
      skippedDuplicateCount: number;
      errorCode?: string | null;
      errorMessage?: string | null;
      startedAt: string;
      finishedAt: string;
    }
  ): Promise<void>;
  getCategoriesAndRules(userId: string): Promise<{
    categories: Category[];
    rules: CategorizationRule[];
    recentTransactions: Transaction[];
  }>;
}

export interface SyncSummary {
  status: 'success' | 'partial' | 'failed' | 'locked';
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  skippedDuplicateCount: number;
  errorMessage?: string;
}

/**
 * Chạy quy trình đồng bộ giao dịch an toàn:
 * 1. Khóa đồng bộ (acquireSyncLock) chống 2 tiến trình chạy song song tạo trùng.
 * 2. Lấy cursor/watermark để đồng bộ tăng dần.
 * 3. Đối chiếu từng giao dịch theo (sourceProvider, providerTxId):
 *    - Nếu chưa có: phân loại tự động (hoặc "Chưa phân loại" + needsReview) rồi chèn mới.
 *    - Nếu đã có và trạng thái thay đổi (vd: pending -> posted, hoặc cancelled, refunded, adjusted):
 *      CẬP NHẬT bản ghi hiện có thay vì tạo giao dịch chi tiêu thứ hai!
 *    - Nếu đã có và giống hệt: bỏ qua (skippedDuplicateCount++).
 * 4. KHÔNG BAO GIỜ xóa giao dịch đã hạch toán chỉ vì không còn nằm trong trang hiện tại.
 */
export async function runBankSync(params: {
  userId: string;
  connectionId: string;
  bankName: string;
  accessToken: string;
  triggerType: 'initial' | 'manual' | 'scheduled' | 'webhook';
  provider: BankIntegrationProvider;
  storage: SyncStoragePort;
}): Promise<SyncSummary> {
  const { userId, connectionId, bankName, accessToken, triggerType, provider, storage } = params;
  const startedAt = new Date().toISOString();

  const lock = await storage.acquireSyncLock(userId, connectionId);
  if (!lock.acquired) {
    return {
      status: 'locked',
      fetchedCount: 0,
      insertedCount: 0,
      updatedCount: 0,
      skippedDuplicateCount: 0,
      errorMessage: 'Kết nối đang được đồng bộ bởi một tiến trình khác.',
    };
  }

  let fetchedCount = 0;
  let insertedCount = 0;
  let updatedCount = 0;
  let skippedDuplicateCount = 0;
  let cursor = triggerType === 'initial' ? null : lock.cursor;
  let latestTxTs: string | null = null;

  try {
    await storage.updateConnectionState(userId, connectionId, { status: 'syncing', lastErrorCode: null, lastErrorMessage: null });

    const { categories, rules, recentTransactions } = await storage.getCategoriesAndRules(userId);
    const accountMap = await storage.getMappedAccountMap(userId, connectionId);
    let hasMore = true;
    let pageGuard = 0;

    while (hasMore && pageGuard < 20) {
      pageGuard += 1;
      const page = await provider.fetchTransactions({ accessToken, cursor });

      if (page.accounts && page.accounts.length > 0) {
        const mapped = await storage.upsertProviderAccounts(userId, connectionId, bankName, page.accounts);
        for (const [k, v] of mapped.entries()) accountMap.set(k, v);
      }

      const nowIso = new Date().toISOString();
      for (const ptx of page.transactions) {
        fetchedCount += 1;
        if (!latestTxTs || ptx.occurredAt > latestTxTs) {
          latestTxTs = ptx.occurredAt;
        }

        const internalAccountId =
          accountMap.get(ptx.providerAccountId) || Array.from(accountMap.values())[0];
        if (!internalAccountId || !ptx.providerTxId) {
          continue;
        }

        const existing = await storage.findTransactionByProviderId(userId, provider.providerId, ptx.providerTxId);
        if (existing) {
          const stateChanged =
            existing.status !== ptx.status ||
            existing.amount !== ptx.amount ||
            existing.occurredAt !== ptx.occurredAt ||
            existing.bookedAt !== ptx.bookedAt;

          if (stateChanged) {
            await storage.updateBankTransactionState(userId, existing.id, {
              status: ptx.status,
              amount: ptx.amount,
              occurredAt: ptx.occurredAt,
              bookedAt: ptx.bookedAt,
              description: ptx.description,
              providerSyncedAt: nowIso,
            });
            updatedCount += 1;
          } else {
            skippedDuplicateCount += 1;
          }
          continue;
        }

        const catSuggestion = suggestCategory({
          direction: ptx.direction,
          description: ptx.description,
          counterpartyName: ptx.counterpartyName,
          categories,
          rules,
          historicalTransactions: recentTransactions,
        });

        await storage.insertBankTransaction(userId, {
          accountId: internalAccountId,
          toAccountId: null,
          categoryId: catSuggestion.categoryId,
          direction: ptx.direction,
          amount: ptx.amount,
          currency: 'VND',
          occurredAt: ptx.occurredAt,
          bookedAt: ptx.bookedAt,
          description: ptx.description,
          counterpartyName: ptx.counterpartyName,
          counterpartyAccountMasked: ptx.counterpartyAccountMasked,
          userNote: '',
          status: ptx.status,
          sourceKind: 'bank_api',
          sourceProvider: provider.providerId,
          providerTxId: ptx.providerTxId,
          providerAccountId: ptx.providerAccountId,
          needsReview: catSuggestion.needsReview,
          isSuspectedDuplicate: false,
          linkedToTxId: null,
          recurringRuleId: null,
          providerSyncedAt: nowIso,
        });
        insertedCount += 1;
      }

      cursor = page.nextCursor;
      hasMore = page.hasMore && Boolean(page.nextCursor);
    }

    const finishedAt = new Date().toISOString();
    await storage.updateConnectionState(userId, connectionId, {
      status: 'connected',
      lastSyncedAt: finishedAt,
      lastErrorCode: null,
      lastErrorMessage: null,
    });
    await storage.releaseSyncLock(userId, connectionId, cursor, latestTxTs);
    await storage.recordSyncRun(userId, {
      bankConnectionId: connectionId,
      triggerType,
      status: 'success',
      fetchedCount,
      insertedCount,
      updatedCount,
      skippedDuplicateCount,
      startedAt,
      finishedAt,
    });

    return { status: 'success', fetchedCount, insertedCount, updatedCount, skippedDuplicateCount };
  } catch (err) {
    const finishedAt = new Date().toISOString();
    const isTokenExpired = err instanceof BankProviderError && err.code === 'TOKEN_EXPIRED';
    const errorCode = err instanceof BankProviderError ? err.code : 'SYNC_ERROR';
    const errorMessage = err instanceof Error ? err.message : 'Đồng bộ thất bại';

    await storage.updateConnectionState(userId, connectionId, {
      status: isTokenExpired ? 'reauth_required' : 'error',
      lastErrorCode: errorCode,
      lastErrorMessage: errorMessage,
    });
    await storage.releaseSyncLock(userId, connectionId, cursor, latestTxTs);
    await storage.recordSyncRun(userId, {
      bankConnectionId: connectionId,
      triggerType,
      status: 'failed',
      fetchedCount,
      insertedCount,
      updatedCount,
      skippedDuplicateCount,
      errorCode,
      errorMessage,
      startedAt,
      finishedAt,
    });

    return {
      status: 'failed',
      fetchedCount,
      insertedCount,
      updatedCount,
      skippedDuplicateCount,
      errorMessage,
    };
  }
}

export { buildCsvImportFingerprint } from '@shared/finance/accounting';
