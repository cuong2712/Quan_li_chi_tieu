import { NextResponse } from 'next/server';
import { adjustManualAccountBalance, getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';
import { AdjustAccountBalanceSchema } from '@shared/validation';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { id } = await context.params;
    const body = await req.json();
    const parsed = AdjustAccountBalanceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' }, { status: 400 });
    }
    await adjustManualAccountBalance(ctx, id, parsed.data.targetBalance, parsed.data.reason);
    return NextResponse.json(await getFinanceSnapshot(ctx));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Lỗi điều chỉnh số dư' }, { status: 400 });
  }
}
