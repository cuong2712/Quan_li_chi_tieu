import { NextResponse } from 'next/server';
import { getAuthenticatedContext, getFinanceSnapshot, linkManualToBankTransaction } from '@backend/db/service';
import { LinkManualTransactionSchema } from '@shared/validation';

export async function POST(req: Request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const parsed = LinkManualTransactionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Dữ liệu liên kết không hợp lệ.' }, { status: 400 });
    }
    await linkManualToBankTransaction(ctx, parsed.data.manualTxId, parsed.data.bankTxId);
    return NextResponse.json(await getFinanceSnapshot(ctx));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Lỗi liên kết' }, { status: 400 });
  }
}
