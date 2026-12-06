import { BankConnectionStatus, TransactionStatus } from '@shared/types';

export interface SupportedBankProduct {
  bankCode: string;
  bankName: string;
  bin: string;
  products: Array<'transactions' | 'balance_hook'>;
  docConfirmed: boolean;
  notes: string;
}

export interface NormalizedProviderAccount {
  providerAccountId: string;
  accountName: string;
  maskedAccountNumber: string;
  accountHolder?: string;
  bankBin?: string;
  postedBalance: number | null;
  availableBalance: number | null;
  balanceAsOf: string | null;
}

export interface NormalizedProviderTransaction {
  providerTxId: string;
  providerAccountId: string;
  occurredAt: string;
  bookedAt: string | null;
  amount: number;
  currency: 'VND';
  direction: 'income' | 'expense';
  description: string;
  counterpartyName: string | null;
  counterpartyAccountMasked: string | null;
  status: TransactionStatus;
  rawPayload: Record<string, unknown>;
}

export interface TransactionPageResult {
  transactions: NormalizedProviderTransaction[];
  nextCursor: string | null;
  hasMore: boolean;
  accounts?: NormalizedProviderAccount[];
}

export interface ParsedWebhookEvent {
  eventId: string;
  webhookType: string;
  accountNumber: string | null;
  transaction: NormalizedProviderTransaction | null;
  accumulatedBalance: number | null;
  rawPayload: Record<string, unknown>;
}

export class BankProviderError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'PROVIDER_NOT_CONFIGURED'
      | 'TOKEN_EXPIRED'
      | 'RATE_LIMITED'
      | 'TRANSIENT_UPSTREAM'
      | 'INVALID_SIGNATURE'
      | 'BAD_REQUEST',
    public readonly retryable: boolean = false,
    public readonly httpStatus: number = 500
  ) {
    super(message);
    this.name = 'BankProviderError';
  }
}

export interface BankIntegrationProvider {
  readonly providerId: 'sepay';
  isConfigured(): boolean;
  listSupportedBanks(): Promise<SupportedBankProduct[]>;
  getLinkedAccounts(params: { accessToken: string }): Promise<NormalizedProviderAccount[]>;
  getAccountBalances(params: { accessToken: string }): Promise<NormalizedProviderAccount[]>;
  fetchTransactions(params: {
    accessToken: string;
    cursor?: string | null;
    fromDate?: string | null;
  }): Promise<TransactionPageResult>;
  verifyAndParseWebhook(params: {
    rawBody: string;
    headers: Record<string, string | undefined>;
  }): Promise<ParsedWebhookEvent>;
  getConnectionHealth(params: { accessToken: string }): Promise<{
    status: BankConnectionStatus;
    message?: string;
  }>;
}
