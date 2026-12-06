import { NextResponse } from 'next/server';
import { createSavingsGoal, getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';
import { CreateGoalSchema } from '@shared/validation';

export async function POST(req: Request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const parsed = CreateGoalSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Mục tiêu không hợp lệ.' }, { status: 400 });
    }
    await createSavingsGoal(ctx, parsed.data);
    return NextResponse.json(await getFinanceSnapshot(ctx), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Lỗi tạo mục tiêu' }, { status: 400 });
  }
}
