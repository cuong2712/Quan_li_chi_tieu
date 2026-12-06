import { NextResponse } from 'next/server';
import { createAccount, getAuthenticatedContext, getFinanceSnapshot } from '@backend/db/service';
import { CreateAccountSchema } from '@shared/validation';

export async function POST(req: Request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const parsed = CreateAccountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' }, { status: 400 });
    }
    await createAccount(ctx, parsed.data);
    return NextResponse.json(await getFinanceSnapshot(ctx), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Lỗi tạo tài khoản' }, { status: 400 });
  }
}
