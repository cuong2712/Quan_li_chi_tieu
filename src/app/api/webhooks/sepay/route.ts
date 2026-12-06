import { NextResponse } from 'next/server';
import { BankProviderError } from '@backend/banking/provider';
import { handleSePayWebhookServer } from '@backend/db/service';

/**
 * Webhook receiver cho SePay (my.sepay.vn):
 * - Xác minh header Authorization: Apikey <SEPAY_WEBHOOK_API_KEY>.
 * - Chống trùng lặp qua UNIQUE(provider, event_id) và UNIQUE(user_id, source_provider, provider_tx_id).
 */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const headers: Record<string, string | undefined> = {
      authorization: req.headers.get('authorization') || undefined,
    };
    const result = await handleSePayWebhookServer(rawBody, headers);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof BankProviderError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.httpStatus });
    }
    return NextResponse.json({ error: 'SePay webhook error' }, { status: 400 });
  }
}
