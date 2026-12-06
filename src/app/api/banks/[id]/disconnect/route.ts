import { NextResponse } from 'next/server';
import { getAuthenticatedContext, getFinanceSnapshot, revokeBankConnection } from '@backend/db/service';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    await revokeBankConnection(ctx, id, Boolean(body?.deleteSyncedData));
    return NextResponse.json(await getFinanceSnapshot(ctx));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Lỗi ngắt kết nối' }, { status: 400 });
  }
}
