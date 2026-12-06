import { NextResponse } from 'next/server';
import { getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';

export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const snapshot = await getFinanceSnapshot(ctx);
  return NextResponse.json(snapshot);
}
