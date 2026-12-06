import { NextResponse } from 'next/server';
import { SePayProvider } from '@backend/banking/sepay-provider';
import { runBankSync } from '@backend/banking/sync-engine';
import { getLocalDb } from '@backend/db/local-sqlite';
import { createLocalSyncPort, createSupabaseSyncPort } from '@backend/db/sync-ports';
import { decryptSecret } from '@backend/security/crypto';
import { createSupabaseServiceClient, isSupabaseConfigured } from '@backend/supabase/server';

/**
 * Scheduled Bank Sync endpoint (gọi bởi Vercel Cron theo vercel.json).
 * Yêu cầu Authorization: Bearer <CRON_SECRET>.
 */
export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const auth = req.headers.get('authorization') || '';
  if (!cronSecret || auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const provider = new SePayProvider();
  const results: Array<{ connectionId: string; status: string }> = [];

  if (isSupabaseConfigured()) {
    const admin = createSupabaseServiceClient();
    const { data: conns } = await admin
      .from('bank_connections')
      .select('*')
      .eq('provider', 'sepay')
      .eq('status', 'connected');

    for (const c of conns || []) {
      const token = c.encrypted_access_token
        ? decryptSecret(c.encrypted_access_token)
        : process.env.SEPAY_API_TOKEN || '';
      if (!token) continue;
      const summary = await runBankSync({
        userId: c.user_id,
        connectionId: c.id,
        bankName: c.bank_name,
        accessToken: token,
        triggerType: 'scheduled',
        provider,
        storage: createSupabaseSyncPort(admin),
      });
      results.push({ connectionId: c.id, status: summary.status });
    }
    return NextResponse.json({ ok: true, synced: results });
  }

  const db = getLocalDb();
  const conns = db
    .prepare(`SELECT * FROM bank_connections WHERE provider = 'sepay' AND status = 'connected'`)
    .all() as Array<Record<string, unknown>>;

  for (const c of conns) {
    const token = c.encrypted_access_token
      ? decryptSecret(String(c.encrypted_access_token))
      : process.env.SEPAY_API_TOKEN || '';
    if (!token) continue;
    const summary = await runBankSync({
      userId: String(c.user_id),
      connectionId: String(c.id),
      bankName: String(c.bank_name),
      accessToken: token,
      triggerType: 'scheduled',
      provider,
      storage: createLocalSyncPort(db),
    });
    results.push({ connectionId: String(c.id), status: summary.status });
  }

  return NextResponse.json({ ok: true, synced: results });
}
