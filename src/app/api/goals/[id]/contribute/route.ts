import { NextResponse } from 'next/server';
import { contributeToGoal, getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';
import { GoalContributionSchema } from '@shared/validation';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { id } = await context.params;
    const body = await req.json();
    const parsed = GoalContributionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Số tiền góp không hợp lệ.' }, { status: 400 });
    }
    await contributeToGoal(ctx, id, parsed.data);
    return NextResponse.json(await getFinanceSnapshot(ctx));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Lỗi góp mục tiêu' }, { status: 400 });
  }
}
