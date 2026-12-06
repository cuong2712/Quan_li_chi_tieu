import { NextResponse } from 'next/server';
import { createManualTransaction, getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';
import { CreateTransactionSchema } from '@shared/validation';

export async function POST(req: Request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const parsed = CreateTransactionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' }, { status: 400 });
    }
    await createManualTransaction(ctx, parsed.data);
    return NextResponse.json(await getFinanceSnapshot(ctx), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Không thể tạo giao dịch' }, { status: 400 });
  }
}
