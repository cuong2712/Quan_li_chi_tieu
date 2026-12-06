import { NextResponse } from 'next/server';
import { BankProviderError } from '@backend/banking/provider';
import { connectSePayIntegration, getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';
import { checkRateLimit } from '@backend/security/rate-limit';
import { ConnectSePaySchema } from '@shared/validation';

export async function POST(req: Request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  if (!checkRateLimit(`sepay_connect:${ctx.userId}`, 10, 60_000)) {
    return NextResponse.json({ error: 'Quá nhiều yêu cầu kết nối. Vui lòng thử lại sau.' }, { status: 429 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const parsed = ConnectSePaySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' }, { status: 400 });
    }

    const result = await connectSePayIntegration(ctx, parsed.data);
    const snapshot = await getFinanceSnapshot(ctx);
    return NextResponse.json({ ...result, snapshot }, { status: 201 });
  } catch (err) {
    if (err instanceof BankProviderError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.httpStatus });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không thể kết nối tới SePay' },
      { status: 400 }
    );
  }
}
