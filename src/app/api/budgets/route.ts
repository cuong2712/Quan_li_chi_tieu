import { NextResponse } from 'next/server';
import { getAuthenticatedContext, getFinanceSnapshot, upsertBudget } from '@backend/db/service';
import { UpsertBudgetSchema } from '@shared/validation';

export async function POST(req: Request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const parsed = UpsertBudgetSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Ngân sách không hợp lệ.' }, { status: 400 });
    }
    await upsertBudget(ctx, parsed.data);
    return NextResponse.json(await getFinanceSnapshot(ctx));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Lỗi lưu ngân sách' }, { status: 400 });
  }
}
