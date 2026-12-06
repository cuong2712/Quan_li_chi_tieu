export type AccountType = 'cash' | 'bank' | 'ewallet' | 'savings';
export type AccountSourceKind = 'manual' | 'bank_synced';
export type ReconciliationStatus = 'reconciled' | 'needs_reconciliation' | 'stale' | 'error';

export type BankConnectionStatus =
  | 'disconnected'
  | 'pending_auth'
  | 'syncing'
  | 'connected'
  | 'reauth_required'
  | 'error'
  | 'revoked';

export type TransactionDirection = 'income' | 'expense' | 'transfer';
export type TransactionStatus = 'pending' | 'posted' | 'cancelled' | 'refunded' | 'adjusted';
export type TransactionSourceKind = 'manual' | 'bank_api' | 'csv_import' | 'recurring';
export type CategoryType = 'income' | 'expense';
export type FrequencyType = 'monthly' | 'weekly' | 'yearly';

export interface AlertSettings {
  budget80: boolean;
  budget100: boolean;
  anomaly: boolean;
  recurringDue: boolean;
  syncError: boolean;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  currency: 'VND';
  alertSettings: AlertSettings;
  createdAt: string;
}

export interface BankConnectionView {
  id: string;
  provider: 'sepay' | 'manual_csv';
  bankCode: string;
  bankName: string;
  grantId: string | null;
  status: BankConnectionStatus;
  lastSyncedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  consentExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccountView {
  id: string;
  name: string;
  type: AccountType;
  sourceKind: AccountSourceKind;
  currency: 'VND';
  initialBalance: number;
  computedBalance: number;
  providerBalance: number | null;
  providerAvailableBalance: number | null;
  providerBalanceUpdatedAt: string | null;
  displayBalance: number | null; // null if needs_reconciliation & ambiguous
  reconciliationStatus: ReconciliationStatus;
  maskedAccountNumber: string | null;
  bankConnectionId: string | null;
  color: string;
  icon: string;
}

export interface Category {
  id: string;
  name: string;
  type: CategoryType;
  icon: string;
  color: string;
  isDefault: boolean;
}

export interface CategorizationRule {
  id: string;
  pattern: string;
  matchField: 'description' | 'counterparty' | 'any';
  categoryId: string;
  txType: CategoryType;
  priority: number;
}

export interface Transaction {
  id: string;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  direction: TransactionDirection;
  amount: number;
  currency: 'VND';
  occurredAt: string;
  bookedAt: string | null;
  description: string;
  counterpartyName: string | null;
  counterpartyAccountMasked: string | null;
  userNote: string;
  status: TransactionStatus;
  sourceKind: TransactionSourceKind;
  sourceProvider: string | null;
  providerTxId: string | null;
  providerAccountId: string | null;
  needsReview: boolean;
  isSuspectedDuplicate: boolean;
  linkedToTxId: string | null;
  recurringRuleId: string | null;
  providerSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Budget {
  id: string;
  categoryId: string;
  month: string;
  limitAmount: number;
  includePending: boolean;
}

export interface SavingsGoal {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  targetDate: string | null;
  linkedAccountId: string | null;
  icon: string;
  color: string;
}

export interface SyncRun {
  id: string;
  bankConnectionId: string;
  triggerType: 'initial' | 'manual' | 'scheduled' | 'webhook';
  status: 'running' | 'success' | 'partial' | 'failed';
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  skippedDuplicateCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface RecurringRule {
  id: string;
  title: string;
  direction: 'income' | 'expense';
  amount: number;
  categoryId: string;
  accountId: string;
  frequency: FrequencyType;
  dayOfMonth: number;
  nextDueDate: string;
  lastGeneratedPeriod: string | null;
  active: boolean;
  note: string;
}

export interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface FinanceSnapshot {
  profile: UserProfile;
  storageMode: 'supabase' | 'local_sqlite';
  accounts: AccountView[];
  bankConnections: BankConnectionView[];
  categories: Category[];
  categorizationRules: CategorizationRule[];
  transactions: Transaction[];
  budgets: Budget[];
  savingsGoals: SavingsGoal[];
  recurringRules: RecurringRule[];
  syncRuns: SyncRun[];
  notifications: NotificationItem[];
  serverTime: string;
}
