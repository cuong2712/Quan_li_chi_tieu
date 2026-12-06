import { NextResponse } from 'next/server';
import { LOCAL_SESSION_COOKIE_NAME, logoutUser } from '@backend/db/service';

export async function POST() {
  await logoutUser();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(LOCAL_SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    path: '/',
    maxAge: 0,
  });
  return res;
}
