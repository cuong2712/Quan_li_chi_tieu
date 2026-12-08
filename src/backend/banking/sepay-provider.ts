import crypto from 'node:crypto';
import { maskAccountNumber, verifySePayWebhookAuth } from '@backend/security/crypto';
import { normalizeVietnamIso } from '@shared/finance/datetime';
import {
  BankIntegrationProvider,
  BankProviderError,
  NormalizedProviderAccount,
  NormalizedProviderTransaction,
  ParsedWebhookEvent,
  SupportedBankProduct,
  TransactionPageResult,
} from './provider';

const DOCUMENTED_SEPAY_BANKS: SupportedBankProduct[] = [
  {
    bankCode: 'BIDV',
    bankName: 'BIDV (Open Banking đối tác chính thức)',
    bin: '970418',
    products: ['transactions', 'balance_hook'],
    docConfirmed: true,
    notes: 'Liên kết trên my.sepay.vn bằng STK BIDV + OTP.',
  },
  {
    bankCode: 'VCB',
    bankName: 'Vietcombank',
    bin: '970436',
    products: ['transactions', 'balance_hook'],
    docConfirmed: true,
    notes: 'Hỗ trợ qua SePay trên my.sepay.vn.',
  },
  {
    bankCode: 'MB',
    bankName: 'MB Bank',
    bin: '970422',
    products: ['transactions', 'balance_hook'],
    docConfirmed: true,
    notes: 'Hỗ trợ đồng bộ giao dịch qua SePay.',
  },
  {
    bankCode: 'ACB',
    bankName: 'ACB',
    bin: '970416',
    products: ['transactions', 'balance_hook'],
    docConfirmed: true,
    notes: 'Hỗ trợ đồng bộ giao dịch qua SePay.',
  },
  {
    bankCode: 'VPB',
    bankName: 'VPBank',
    bin: '970432',
    products: ['transactions', 'balance_hook'],
    docConfirmed: true,
    notes: 'Hỗ trợ đồng bộ giao dịch qua SePay.',
  },
  {
    bankCode: 'TPB',
    bankName: 'TPBank',
    bin: '970423',
    products: ['transactions', 'balance_hook'],
    docConfirmed: true,
    notes: 'Hỗ trợ đồng bộ giao dịch qua SePay.',
  },
  {
    bankCode: 'ICB',
    bankName: 'VietinBank',
    bin: '970415',
    products: ['transactions', 'balance_hook'],
    docConfirmed: true,
    notes: 'Hỗ trợ đồng bộ giao dịch qua SePay.',
  },
];

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SePayProvider implements BankIntegrationProvider {
  readonly providerId = 'sepay' as const;

  private get baseUrl(): string {
    return (process.env.SEPAY_API_BASE_URL || 'https://my.sepay.vn/userapi').replace(/\/+$/, '');
  }

  private get defaultApiToken(): string {
    return process.env.SEPAY_API_TOKEN || '';
  }

  private get webhookApiKey(): string {
    return process.env.SEPAY_WEBHOOK_API_KEY || '';
  }

  isConfigured(): boolean {
    return Boolean(this.defaultApiToken);
  }

  private buildHeaders(accessToken: string): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    };
  }

  private async fetchWithRetry<T>(
    endpointPath: string,
    accessToken: string,
    maxAttempts = 3
  ): Promise<T> {
    if (!accessToken) {
      throw new BankProviderError(
        'Chưa cấu hình SEPAY_API_TOKEN. Vui lòng lấy API Token tại my.sepay.vn và lưu vào .env.local.',
        'PROVIDER_NOT_CONFIGURED',
        false,
        503
      );
    }

    const url = `${this.baseUrl}${endpointPath}`;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12_000);
        const res = await fetch(url, {
          method: 'GET',
          headers: this.buildHeaders(accessToken),
          signal: controller.signal,
        });
        clearTimeout(timer);

        const body = await res.json().catch(() => ({}));
        if (res.ok && (body.status === undefined || body.status === 200)) {
          return body as T;
        }

        const errMsg = String(body?.error || body?.message || '');
        if (res.status === 401 || res.status === 403) {
          throw new BankProviderError(
            errMsg || 'SePay API Token không hợp lệ hoặc đã bị thu hồi.',
            'TOKEN_EXPIRED',
            false,
            401
          );
        }
        if (res.status === 429) {
          lastError = new BankProviderError('Vượt giới hạn tốc độ gọi API SePay.', 'RATE_LIMITED', true, 429);
        } else if (res.status >= 500) {
          lastError = new BankProviderError(
            errMsg || `Lỗi máy chủ SePay (${res.status})`,
            'TRANSIENT_UPSTREAM',
            true,
            502
          );
        } else {
          throw new BankProviderError(
            errMsg || `Yêu cầu SePay thất bại (${res.status})`,
            'BAD_REQUEST',
            false,
            res.status
          );
        }
      } catch (err) {
        if (err instanceof BankProviderError && !err.retryable) {
          throw err;
        }
        lastError = err instanceof Error ? err : new Error('Lỗi kết nối SePay API');
      }

      if (attempt < maxAttempts) {
        const baseDelay = lastError instanceof BankProviderError && lastError.code === 'RATE_LIMITED' ? 1500 : 450;
        await sleep(baseDelay * Math.pow(2, attempt - 1));
      }
    }

    throw lastError || new BankProviderError('Không thể kết nối SePay sau nhiều lần thử.', 'TRANSIENT_UPSTREAM', true, 502);
  }

  async listSupportedBanks(): Promise<SupportedBankProduct[]> {
    return DOCUMENTED_SEPAY_BANKS;
  }

  async getLinkedAccounts(params: { accessToken: string }): Promise<NormalizedProviderAccount[]> {
    const raw = await this.fetchWithRetry<{ bankaccounts?: Array<Record<string, unknown>> }>(
      '/bankaccounts/list',
      params.accessToken
    );
    return SePayProvider.normalizeAccountsResponse(raw);
  }

  async getAccountBalances(params: { accessToken: string }): Promise<NormalizedProviderAccount[]> {
    return this.getLinkedAccounts(params);
  }

  async fetchTransactions(params: {
    accessToken: string;
    cursor?: string | null;
    fromDate?: string | null;
  }): Promise<TransactionPageResult> {
    const qs = new URLSearchParams();
    qs.set('limit', '100');
    if (params.cursor) qs.set('since_id', params.cursor);
    if (params.fromDate) qs.set('transaction_date_min', params.fromDate);

    const [accRaw, txRaw] = await Promise.all([
      this.fetchWithRetry<Record<string, unknown>>('/bankaccounts/list', params.accessToken).catch(() => ({})),
      this.fetchWithRetry<Record<string, unknown>>(`/transactions/list?${qs.toString()}`, params.accessToken),
    ]);

    const accounts = SePayProvider.normalizeAccountsResponse(accRaw);
    return SePayProvider.normalizeTransactionsResponse(txRaw, accounts);
  }

  static normalizeAccountsResponse(raw: Record<string, unknown>): NormalizedProviderAccount[] {
    const list = (Array.isArray(raw.bankaccounts) ? raw.bankaccounts : []) as Array<Record<string, unknown>>;
    return list.map((a) => {
      const bankShort = String(a.bank_short_name || a.bank_brand_name || a.bank_code || 'Ngân hàng');
      const accNum = String(a.account_number || '');
      const masked = maskAccountNumber(accNum);
      const bal = a.accumulated !== undefined && a.accumulated !== null ? Number(a.accumulated) : null;
      return {
        providerAccountId: String(a.id || accNum || 'primary'),
        accountName: `${bankShort} (${masked})`,
        maskedAccountNumber: masked,
        accountHolder: a.account_holder_name ? String(a.account_holder_name) : undefined,
        bankBin: a.bank_bin ? String(a.bank_bin) : undefined,
        postedBalance: Number.isFinite(bal) ? bal : null,
        availableBalance: Number.isFinite(bal) ? bal : null,
        balanceAsOf: a.last_transaction ? normalizeVietnamIso(String(a.last_transaction)) : new Date().toISOString(),
      };
    });
  }

  static normalizeTransactionsResponse(
    raw: Record<string, unknown>,
    accounts: NormalizedProviderAccount[] = []
  ): TransactionPageResult {
    const rawTxs = (Array.isArray(raw.transactions) ? raw.transactions : []) as Array<Record<string, unknown>>;
    let maxNumericId = 0;

    const transactions: NormalizedProviderTransaction[] = rawTxs
      .map((t): NormalizedProviderTransaction | null => {
        const amountIn = Number(t.amount_in || 0);
        const amountOut = Number(t.amount_out || 0);
        const direction: 'income' | 'expense' | null =
          amountIn > 0 ? 'income' : amountOut > 0 ? 'expense' : null;
        if (!direction) return null;

        const amount = direction === 'income' ? amountIn : amountOut;
        const idStr = String(t.id || t.reference_number || '');
        const numId = Number(t.id);
        if (Number.isFinite(numId) && numId > maxNumericId) maxNumericId = numId;

        const accId = String(t.bank_account_id || t.account_number || accounts[0]?.providerAccountId || 'primary');
        const dateRaw = t.transaction_date ? String(t.transaction_date) : new Date().toISOString();
        const occurredAt = normalizeVietnamIso(dateRaw);

        return {
          providerTxId: idStr,
          providerAccountId: accId,
          occurredAt,
          bookedAt: occurredAt,
          amount,
          currency: 'VND',
          direction,
          description: String(t.transaction_content || t.code || 'Giao dịch ngân hàng SePay'),
          counterpartyName: null,
          counterpartyAccountMasked: t.sub_account ? maskAccountNumber(String(t.sub_account)) : null,
          status: 'posted',
          rawPayload: t,
        };
      })
      .filter((x): x is NormalizedProviderTransaction => Boolean(x));

    const nextCursor = maxNumericId > 0 ? String(maxNumericId) : null;
    return {
      transactions,
      nextCursor,
      hasMore: false,
      accounts,
    };
  }

  async verifyAndParseWebhook(params: {
    rawBody: string;
    headers: Record<string, string | undefined>;
  }): Promise<ParsedWebhookEvent> {
    const auth = params.headers['authorization'] || params.headers['Authorization'] || '';
    if (!this.webhookApiKey) {
      throw new BankProviderError(
        'Chưa cấu hình SEPAY_WEBHOOK_API_KEY trên máy chủ.',
        'PROVIDER_NOT_CONFIGURED',
        false,
        503
      );
    }

    if (!verifySePayWebhookAuth(auth, this.webhookApiKey)) {
      throw new BankProviderError('Header Authorization Apikey SePay không hợp lệ.', 'INVALID_SIGNATURE', false, 401);
    }

    const body = JSON.parse(params.rawBody) as Record<string, unknown>;
    const bodyHash = crypto.createHash('sha256').update(params.rawBody).digest('hex').slice(0, 16);
    const txId = String(body.id || body.referenceCode || bodyHash);
    const transferType = String(body.transferType || '').toLowerCase();
    const transferAmount = Math.abs(Number(body.transferAmount || 0));
    const accNum = body.accountNumber ? String(body.accountNumber) : null;
    const dateRaw = body.transactionDate ? String(body.transactionDate) : new Date().toISOString();
    const occurredAt = normalizeVietnamIso(dateRaw);

    const tx: NormalizedProviderTransaction | null =
      transferAmount > 0 && (transferType === 'in' || transferType === 'out')
        ? {
            providerTxId: txId,
            providerAccountId: accNum || 'primary',
            occurredAt,
            bookedAt: occurredAt,
            amount: transferAmount,
            currency: 'VND',
            direction: transferType === 'in' ? 'income' : 'expense',
            description: String(body.content || body.description || body.code || 'Biến động SePay'),
            counterpartyName: null,
            counterpartyAccountMasked: body.subAccount ? maskAccountNumber(String(body.subAccount)) : null,
            status: 'posted',
            rawPayload: body,
          }
        : null;

    const accBal = body.accumulated !== undefined && body.accumulated !== null ? Number(body.accumulated) : null;

    return {
      eventId: `sepay_${txId}`,
      webhookType: transferType === 'in' ? 'SEPAY_IN' : 'SEPAY_OUT',
      accountNumber: accNum,
      transaction: tx,
      accumulatedBalance: Number.isFinite(accBal) ? accBal : null,
      rawPayload: body,
    };
  }

  async getConnectionHealth(params: { accessToken: string }) {
    try {
      await this.getLinkedAccounts({ accessToken: params.accessToken });
      return { status: 'connected' as const };
    } catch (err) {
      if (err instanceof BankProviderError && err.code === 'TOKEN_EXPIRED') {
        return { status: 'reauth_required' as const, message: err.message };
      }
      return { status: 'error' as const, message: err instanceof Error ? err.message : 'Lỗi kết nối SePay' };
    }
  }
}
