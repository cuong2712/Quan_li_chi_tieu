import { NextResponse } from 'next/server';
import { isSignupDisabled, LOCAL_SESSION_COOKIE_NAME, registerUser } from '@backend/db/service';
import { checkRateLimit, getClientIp } from '@backend/security/rate-limit';
import { RegisterSchema } from '@shared/validation';

export async function POST(req: Request) {
  if (isSignupDisabled()) {
    return NextResponse.json({ error: 'Đăng ký mới đã được khóa bởi chủ sở hữu.' }, { status: 403 });
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(`register:${ip}`, 10, 60_000)) {
    return NextResponse.json({ error: 'Thử lại sau ít phút.' }, { status: 429 });
  }

  try {
    const body = await req.json();
    const parsed = RegisterSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' }, { status: 400 });
    }

    const { sessionToken, requiresEmailConfirmation } = await registerUser(
      parsed.data.email,
      parsed.data.password,
      parsed.data.displayName
    );
    const res = NextResponse.json(
      {
        ok: true,
        requiresEmailConfirmation: Boolean(requiresEmailConfirmation),
      },
      { status: 201 }
    );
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
      { error: err instanceof Error ? err.message : 'Đăng ký thất bại.' },
      { status: 400 }
    );
  }
}
