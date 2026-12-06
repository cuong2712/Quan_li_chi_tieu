'use client';

import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { buildCsvImportFingerprint } from '@shared/finance/accounting';
import { suggestCategory } from '@shared/finance/categorizer';
import { formatVND } from '@frontend/lib/format';
import { AccountView, CategorizationRule, Category, Transaction } from '@shared/types';
import { Button } from '../ui/primitives';

interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  accounts: AccountView[];
  categories: Category[];
  rules?: CategorizationRule[];
  existingTransactions: Transaction[];
  onImported: () => Promise<void>;
}

interface PreviewRow {
  index: number;
  occurredAt: string;
  direction: 'income' | 'expense';
  amount: number;
  description: string;
  categoryId: string | null;
  matchedBy: 'rule' | 'history' | 'keyword' | 'unclassified';
  isDuplicate: boolean;
  include: boolean;
}

export function CsvImportModal({
  open,
  onClose,
  accounts,
  categories,
  rules = [],
  existingTransactions,
  onImported,
}: CsvImportModalProps) {
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [dateCol, setDateCol] = useState('');
  const [descCol, setDescCol] = useState('');
  const [amountCol, setAmountCol] = useState('');
  const [creditCol, setCreditCol] = useState('');
  const [targetAccountId, setTargetAccountId] = useState(accounts[0]?.id || '');
  const [excludedIdx, setExcludedIdx] = useState<Record<number, boolean>>({});
  const [customCatIdx, setCustomCatIdx] = useState<Record<number, string | null>>({});
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState('');

  const existingFingerprints = useMemo(
    () =>
      new Set(
        existingTransactions
          .filter((t) => t.direction !== 'transfer')
          .map((t) => buildCsvImportFingerprint(t.occurredAt, t.direction, t.amount, t.description))
      ),
    [existingTransactions]
  );

  const previewRows: PreviewRow[] = useMemo(() => {
    if (!rawRows.length || !dateCol || !amountCol) return [];
    const seen = new Set<string>();

    return rawRows
      .map((r, index) => {
        const rawDate = String(r[dateCol] || '').trim();
        let direction: 'income' | 'expense' = 'expense';
        let amount = 0;

        if (creditCol) {
          const debitNum = Math.abs(Number(String(r[amountCol] || '0').replace(/[^\d.-]/g, '')) || 0);
          const creditNum = Math.abs(Number(String(r[creditCol] || '0').replace(/[^\d.-]/g, '')) || 0);
          if (creditNum > 0) {
            direction = 'income';
            amount = creditNum;
          } else if (debitNum > 0) {
            direction = 'expense';
            amount = debitNum;
          }
        } else {
          const signed = Number(String(r[amountCol] || '0').replace(/[^\d.-]/g, ''));
          if (Number.isFinite(signed) && signed !== 0) {
            direction = signed >= 0 ? 'income' : 'expense';
            amount = Math.abs(signed);
          }
        }

        if (!rawDate || amount <= 0) return null;
        const description = descCol ? String(r[descCol] || '').trim() : 'Sao kê ngân hàng';

        let occurredAt = rawDate;
        const dmy = rawDate.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(.*)$/);
        if (dmy) {
          occurredAt = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}T09:00:00`;
        } else if (occurredAt.length === 10) {
          occurredAt = `${occurredAt}T09:00:00`;
        }

        const fp = buildCsvImportFingerprint(occurredAt, direction, amount, description);
        const isDuplicate = existingFingerprints.has(fp) || seen.has(fp);
        seen.add(fp);

        const suggestion = suggestCategory({
          direction,
          description,
          categories,
          rules,
          historicalTransactions: existingTransactions,
        });

        const categoryId =
          customCatIdx[index] !== undefined ? customCatIdx[index] : suggestion.categoryId;

        const defaultInclude = !isDuplicate;
        const include = excludedIdx[index] !== undefined ? !excludedIdx[index] : defaultInclude;

        return {
          index,
          occurredAt,
          direction,
          amount,
          description,
          categoryId,
          matchedBy: suggestion.matchedBy,
          isDuplicate,
          include,
        };
      })
      .filter((x): x is PreviewRow => Boolean(x));
  }, [
    rawRows,
    dateCol,
    descCol,
    amountCol,
    creditCol,
    categories,
    rules,
    existingTransactions,
    existingFingerprints,
    excludedIdx,
    customCatIdx,
  ]);

  if (!open) return null;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setMessage('');
    setExcludedIdx({});
    setCustomCatIdx({});

    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    if (json.length === 0) {
      setMessage('Tệp không có dữ liệu.');
      return;
    }
    const cols = Object.keys(json[0]);
    setRawRows(json);
    setColumns(cols);

    setDateCol(cols.find((c) => /ngay|date|time|when/i.test(c)) || cols[0] || '');
    setDescCol(cols.find((c) => /mo ta|noi dung|desc|note|detail/i.test(c)) || cols[1] || cols[0] || '');
    const debitCandidate = cols.find((c) => /ghi no|tien ra|phat sinh giam|debit|so tien|amount/i.test(c));
    const creditCandidate = cols.find((c) => /ghi co|tien vao|phat sinh tang|credit/i.test(c));
    setAmountCol(debitCandidate || cols[cols.length - 1] || '');
    setCreditCol(creditCandidate && creditCandidate !== debitCandidate ? creditCandidate : '');
  }

  function downloadSampleCsv() {
    const today = new Date().toISOString().slice(0, 10);
    const csv = `\uFEFFNgay,Noi dung giao dich,So tien\n${today},Thanh toan WinMart sieu thi,-320000\n${today},ShopeePay don hang thoi trang,-480000\n${today},Highlands Coffee,-55000\n${today},GrabCar di lam,-85000\n${today},Cong ty tra luong thang,22000000\n`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mau_sao_ke_ngan_hang.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCommit() {
    if (!targetAccountId) return;
    setImporting(true);
    setMessage('');
    try {
      const res = await fetch('/api/transactions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: previewRows.map((r) => ({
            occurredAt: r.occurredAt,
            direction: r.direction,
            amount: r.amount,
            description: r.description,
            accountId: targetAccountId,
            categoryId: r.categoryId,
            include: r.include,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi nhập file');
      await onImported();
      onClose();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Lỗi nhập dữ liệu');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-4xl bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden pb-safe">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-700" />
            <div>
              <h3 className="text-base font-bold text-slate-900">Nhập sao kê ngân hàng CSV / Excel (XLSX)</h3>
              <p className="text-[11px] text-slate-500">
                Tự động phân loại vào Ăn uống, Mua sắm, Di chuyển... & cảnh báo giao dịch trùng
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#0f2942] text-white text-xs font-semibold cursor-pointer">
              <Upload className="w-4 h-4" /> Chọn file sao kê .CSV hoặc .XLSX
              <input type="file" accept=".csv,.xlsx,.xls" onChange={handleFileChange} className="hidden" />
            </label>
            <button
              type="button"
              onClick={downloadSampleCsv}
              className="text-xs font-semibold text-blue-700 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Tải file CSV mẫu (có Ăn uống, Mua sắm, Lương)
            </button>
          </div>

          {columns.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tài khoản nhận</label>
                <select
                  value={targetAccountId}
                  onChange={(e) => setTargetAccountId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cột Ngày</label>
                <select
                  value={dateCol}
                  onChange={(e) => setDateCol(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {columns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {creditCol ? 'Cột Tiền ra (Ghi nợ)' : 'Cột Số tiền (+/-)'}
                </label>
                <select
                  value={amountCol}
                  onChange={(e) => setAmountCol(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {columns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cột Tiền vào (nếu tách)</label>
                <select
                  value={creditCol}
                  onChange={(e) => setCreditCol(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  <option value="">Không tách cột</option>
                  {columns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cột Nội dung</label>
                <select
                  value={descCol}
                  onChange={(e) => setDescCol(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {columns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {previewRows.length > 0 && (
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs flex flex-wrap justify-between gap-2">
                <span>
                  Xem trước <strong>{previewRows.length}</strong> dòng — Chọn nhập:{' '}
                  <strong>{previewRows.filter((r) => r.include).length}</strong>
                </span>
                <span className="text-amber-700 font-semibold">
                  Phát hiện trùng: {previewRows.filter((r) => r.isDuplicate).length}
                </span>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {previewRows.map((r) => (
                  <div key={r.index} className="px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 text-xs hover:bg-slate-50">
                    <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={r.include}
                        onChange={() => setExcludedIdx((p) => ({ ...p, [r.index]: r.include }))}
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 truncate">{r.description}</div>
                        <div className="text-[11px] text-slate-500">{r.occurredAt.slice(0, 10)}</div>
                      </div>
                    </label>

                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={r.categoryId || ''}
                        onChange={(e) =>
                          setCustomCatIdx((p) => ({ ...p, [r.index]: e.target.value || null }))
                        }
                        className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] max-w-[140px]"
                      >
                        <option value="">Chưa phân loại</option>
                        {categories
                          .filter((c) => c.type === r.direction)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                      </select>

                      {r.isDuplicate ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                          <AlertTriangle className="w-3 h-3" /> Trùng
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" /> Mới
                        </span>
                      )}

                      <span className={`font-bold tabular-nums min-w-[95px] text-right ${r.direction === 'income' ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {r.direction === 'income' ? '+' : '-'}
                        {formatVND(r.amount)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {message && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs">{message}</div>}

          {previewRows.length > 0 && (
            <Button
              type="button"
              onClick={handleCommit}
              disabled={importing || previewRows.filter((r) => r.include).length === 0}
              size="lg"
              className="w-full"
            >
              {importing ? 'Đang nhập...' : `Nhập ${previewRows.filter((r) => r.include).length} giao dịch đã chọn`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
