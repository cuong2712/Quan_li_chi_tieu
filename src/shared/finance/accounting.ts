import { AccountView, BankConnectionView, Transaction } from '@shared/types';
import { getVietnamDateKey } from './datetime';

/**
 * Làm tròn tiền tệ chính xác theo đơn vị VND (tránh sai số dấu phẩy động).
 */
export function roundMoney(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

/**
 * Xác định các giao dịch có hiệu lực tính toán số dư / báo cáo:
 * - Bỏ qua giao dịch đã hủy (cancelled).
 * - Bỏ qua giao dịch nhập tay đã được liên kết (linkedToTxId) với giao dịch ngân hàng để tránh tính 2 lần.
 * - Giao dịch pending không tính vào số dư đã hạch toán.
 */
export function isEffectivePostedTransaction(tx: Transaction): boolean {
  if (tx.status === 'cancelled') return false;
  if (tx.linkedToTxId) return false;
  if (tx.status === 'pending') return false;
  return true;
}

/**
 * Tính toán lại trạng thái số dư & đối chiếu cho từng tài khoản:
 * - Tài khoản thủ công / tiền mặt: computedBalance = initialBalance + thu - chi - chuyển đi + chuyển đến.
 * - Tài khoản ngân hàng đồng bộ:
 *   + Nếu providerBalance được cung cấp và kết nối đang ổn định -> dùng providerBalance làm displayBalance
 *     (KHÔNG cộng thêm giao dịch đã đồng bộ lên providerBalance một lần nữa).
 *   + Nếu kết nối đang lỗi/cần xác thực lại hoặc thiếu dữ liệu quá 7 ngày -> đánh dấu reconciliationStatus tương ứng.
 */
export function computeAccountBalances(
  accounts: Omit<AccountView, 'computedBalance' | 'displayBalance'>[],
  transactions: Transaction[],
  connections: BankConnectionView[],
  now = new Date()
): AccountView[] {
  const connMap = new Map(connections.map((c) => [c.id, c]));
  const deltaMap = new Map<string, number>();
  for (const a of accounts) deltaMap.set(a.id, 0);

  for (const tx of transactions) {
    if (!isEffectivePostedTransaction(tx)) continue;
    const amt = Number(tx.amount);
    if (tx.direction === 'income') {
      deltaMap.set(tx.accountId, roundMoney((deltaMap.get(tx.accountId) || 0) + amt));
    } else if (tx.direction === 'expense') {
      deltaMap.set(tx.accountId, roundMoney((deltaMap.get(tx.accountId) || 0) - amt));
    } else if (tx.direction === 'transfer') {
      deltaMap.set(tx.accountId, roundMoney((deltaMap.get(tx.accountId) || 0) - amt));
      if (tx.toAccountId) {
        deltaMap.set(tx.toAccountId, roundMoney((deltaMap.get(tx.toAccountId) || 0) + amt));
      }
    }
  }

  return accounts.map((acc) => {
    const computedBalance = roundMoney(Number(acc.initialBalance) + (deltaMap.get(acc.id) || 0));
    let reconciliationStatus = acc.reconciliationStatus;
    let displayBalance: number | null = computedBalance;

    if (acc.sourceKind === 'bank_synced') {
      const conn = acc.bankConnectionId ? connMap.get(acc.bankConnectionId) : undefined;
      if (acc.providerBalance !== null && acc.providerBalanceUpdatedAt) {
        const ageHours = (now.getTime() - new Date(acc.providerBalanceUpdatedAt).getTime()) / 3_600_000;
        if (ageHours > 72) {
          reconciliationStatus = 'stale';
        }
        // Không cộng các giao dịch đồng bộ lên số dư ngân hàng trả về lần thứ 2
        displayBalance = roundMoney(acc.providerBalance);
      } else {
        reconciliationStatus = 'needs_reconciliation';
        displayBalance = null;
      }

      if (conn && (conn.status === 'error' || conn.status === 'reauth_required')) {
        reconciliationStatus = 'error';
      }
    }

    return {
      ...acc,
      computedBalance,
      displayBalance,
      reconciliationStatus,
    };
  });
}

export interface PeriodMetrics {
  totalIncome: number;
  totalExpense: number;
  netCashFlow: number;
  savingsRate: number;
  pendingExpense: number;
  pendingIncome: number;
  txCount: number;
  hasIncompleteBankData: boolean;
}

/**
 * Thống kê chuẩn hóa dùng chung cho cả Dashboard và Báo cáo.
 * - Chuyển tiền nội bộ (transfer) KHÔNG tính vào thu nhập hoặc chi tiêu.
 * - Giao dịch pending được tách riêng, không trộn vào số liệu đã hạch toán.
 * - Giao dịch manual đã link với bank_tx không bị tính 2 lần.
 */
export function computePeriodMetrics(
  transactions: Transaction[],
  connections: BankConnectionView[],
  startIso: string,
  endIso: string
): PeriodMetrics {
  let totalIncome = 0;
  let totalExpense = 0;
  let pendingIncome = 0;
  let pendingExpense = 0;
  let txCount = 0;

  for (const tx of transactions) {
    if (tx.status === 'cancelled' || tx.linkedToTxId) continue;
    const d = getVietnamDateKey(tx.occurredAt);
    if (d < startIso || d > endIso) continue;
    if (tx.direction === 'transfer') continue;

    txCount += 1;
    if (tx.status === 'pending') {
      if (tx.direction === 'income') pendingIncome = roundMoney(pendingIncome + tx.amount);
      else if (tx.direction === 'expense') pendingExpense = roundMoney(pendingExpense + tx.amount);
      continue;
    }

    if (tx.direction === 'income') {
      totalIncome = roundMoney(totalIncome + tx.amount);
    } else if (tx.direction === 'expense') {
      totalExpense = roundMoney(totalExpense + tx.amount);
    }
  }

  const netCashFlow = roundMoney(totalIncome - totalExpense);
  const savingsRate = totalIncome > 0 ? Math.round((netCashFlow / totalIncome) * 100) : 0;
  const hasIncompleteBankData = connections.some(
    (c) => c.status === 'error' || c.status === 'reauth_required' || c.status === 'pending_auth'
  );

  return {
    totalIncome,
    totalExpense,
    netCashFlow,
    savingsRate,
    pendingIncome,
    pendingExpense,
    txCount,
    hasIncompleteBankData,
  };
}

/**
 * Tạo dấu vân tay phát hiện trùng khi nhập sao kê CSV/XLSX.
 */
export function buildCsvImportFingerprint(
  occurredAt: string,
  direction: string,
  amount: number,
  description: string
): string {
  const day = getVietnamDateKey(occurredAt);
  const normDesc = description.trim().toLowerCase().replace(/\s+/g, ' ');
  return `${day}|${direction}|${Math.round(amount)}|${normDesc}`;
}
