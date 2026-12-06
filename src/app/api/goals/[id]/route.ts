import { NextResponse } from 'next/server';
import { deleteSavingsGoal, getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;
  await deleteSavingsGoal(ctx, id);
  return NextResponse.json(await getFinanceSnapshot(ctx));
}
