import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedContext, getFinanceSnapshot, importCsvTransactions } from '@backend/db/service';
import { ImportCsvRowSchema } from '@shared/validation';

const ImportPayloadSchema = z.object({
  rows: z.array(ImportCsvRowSchema).max(2000),
});

export async function POST(req: Request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json();
    const parsed = ImportPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Dữ liệu nhập CSV/XLSX không hợp lệ.' }, { status: 400 });
    }
    const result = await importCsvTransactions(ctx, parsed.data.rows);
    const snapshot = await getFinanceSnapshot(ctx);
    return NextResponse.json({ ...snapshot, importedCount: result.inserted });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Lỗi nhập dữ liệu' }, { status: 400 });
  }
}
