import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getAuthenticatedContext,
  getFinanceSnapshot,
  markAllNotificationsRead,
  updateAlertSettings,
} from '@backend/db/service';

const AlertSettingsSchema = z.object({
  budget80: z.boolean(),
  budget100: z.boolean(),
  anomaly: z.boolean(),
  recurringDue: z.boolean(),
  syncError: z.boolean(),
});

export async function PUT(req: Request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  if (body?.action === 'read_all_notifications') {
    await markAllNotificationsRead(ctx);
    return NextResponse.json(await getFinanceSnapshot(ctx));
  }

  const parsed = AlertSettingsSchema.safeParse(body?.alertSettings);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Cấu hình cảnh báo không hợp lệ.' }, { status: 400 });
  }
  await updateAlertSettings(ctx, parsed.data);
  return NextResponse.json(await getFinanceSnapshot(ctx));
}
