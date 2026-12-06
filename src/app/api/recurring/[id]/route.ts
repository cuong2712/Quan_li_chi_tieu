import { NextResponse } from 'next/server';
import {
  deleteRecurringRule,
  getAuthenticatedContext,
  getFinanceSnapshot,
  toggleRecurringRule,
} from '@backend/db/service';

export async function PATCH(_req: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;
  await toggleRecurringRule(ctx, id);
  return NextResponse.json(await getFinanceSnapshot(ctx));
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await context.params;
  await deleteRecurringRule(ctx, id);
  return NextResponse.json(await getFinanceSnapshot(ctx));
}
