import { NextResponse } from 'next/server';
import { SePayProvider } from '@backend/banking/sepay-provider';
import { getAuthenticatedContext } from '@backend/db/service';

export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const provider = new SePayProvider();
  const banks = await provider.listSupportedBanks();
  return NextResponse.json({
    provider: 'sepay',
    configured: provider.isConfigured(),
    webhookConfigured: Boolean(process.env.SEPAY_WEBHOOK_API_KEY),
    banks,
  });
}
