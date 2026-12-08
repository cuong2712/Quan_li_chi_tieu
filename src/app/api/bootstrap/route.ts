import { NextResponse } from 'next/server';
import { getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';

export async function GET() {
  try {
    const ctx = await getAuthenticatedContext();
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const snapshot = await getFinanceSnapshot(ctx);
    return NextResponse.json(snapshot);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không thể tải dữ liệu từ cơ sở dữ liệu.' },
      { status: 500 }
    );
  }
}
