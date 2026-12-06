import { NextResponse } from 'next/server';
import { BankProviderError } from '@backend/banking/provider';
import { getAuthenticatedContext, getFinanceSnapshot, triggerManualBankSync } from '@backend/db/service';
import { checkRateLimit } from '@backend/security/rate-limit';

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  if (!checkRateLimit(`bank_sync:${ctx.userId}`, 6, 60_000)) {
    return NextResponse.json({ error: 'Giới hạn tối đa 6 lần đồng bộ/phút. Vui lòng đợi.' }, { status: 429 });
  }

  try {
    const { id } = await context.params;
    const syncSummary = await triggerManualBankSync(ctx, id);
    const snapshot = await getFinanceSnapshot(ctx);
    return NextResponse.json({ syncSummary, snapshot });
  } catch (err) {
    if (err instanceof BankProviderError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.httpStatus });
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Đồng bộ thất bại' }, { status: 400 });
  }
}
