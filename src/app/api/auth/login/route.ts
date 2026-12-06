import { NextResponse } from 'next/server';
import { LOCAL_SESSION_COOKIE_NAME, loginUser } from '@backend/db/service';
import { checkRateLimit, getClientIp } from '@backend/security/rate-limit';
import { LoginSchema } from '@shared/validation';

export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!checkRateLimit(`login:${ip}`, 15, 60_000)) {
    return NextResponse.json({ error: 'Quá nhiều lần thử đăng nhập. Vui lòng đợi 1 phút.' }, { status: 429 });
  }

  try {
    const body = await req.json();
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' }, { status: 400 });
    }

    const { sessionToken } = await loginUser(parsed.data.email, parsed.data.password);
    const res = NextResponse.json({ ok: true });
    if (sessionToken) {
      res.cookies.set(LOCAL_SESSION_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
    }
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Đăng nhập thất bại.' },
      { status: 401 }
    );
  }
}
