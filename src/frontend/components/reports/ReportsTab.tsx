'use client';

import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Flame,
  Printer,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computePeriodMetrics } from '@shared/finance/accounting';
import {
  ACCOUNT_TYPE_LABELS,
  formatCompactVND,
  formatDateVi,
  formatTimeVi,
  formatVND,
  getCurrentMonth,
  getVietnamDateKey,
  pad2,
  shiftMonthStr,
  TX_SOURCE_LABELS,
  TX_STATUS_LABELS,
} from '@frontend/lib/format';
import { FinanceSnapshot } from '@shared/types';
import { Button, Card } from '../ui/primitives';

interface ReportsTabProps {
  snapshot: FinanceSnapshot;
}

export function ReportsTab({ snapshot }: ReportsTabProps) {
  const [mode, setMode] = useState<'month' | 'year' | 'custom'>('month');
  const [month, setMonth] = useState(getCurrentMonth());
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [customFrom, setCustomFrom] = useState(`${getCurrentMonth()}-01`);
  const [customTo, setCustomTo] = useState(new Date().toISOString().slice(0, 10));

  const catMap = useMemo(() => Object.fromEntries(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);
  const accMap = useMemo(() => Object.fromEntries(snapshot.accounts.map((a) => [a.id, a])), [snapshot.accounts]);

  const { startIso, endIso, prevStart, prevEnd, label } = useMemo(() => {
    if (mode === 'month') {
      const [y, m] = month.split('-').map(Number);
      const lastD = new Date(y, m, 0).getDate();
      const prevM = shiftMonthStr(month, -1);
      const [py, pm] = prevM.split('-').map(Number);
      const pLast = new Date(py, pm, 0).getDate();
      return {
        startIso: `${month}-01`,
        endIso: `${month}-${pad2(lastD)}`,
        prevStart: `${prevM}-01`,
        prevEnd: `${prevM}-${pad2(pLast)}`,
        label: `Tháng ${m}/${y}`,
      };
    }
    if (mode === 'year') {
      const y = Number(year);
      return {
        startIso: `${y}-01-01`,
        endIso: `${y}-12-31`,
        prevStart: `${y - 1}-01-01`,
        prevEnd: `${y - 1}-12-31`,
        label: `Năm ${y}`,
      };
    }
    return {
      startIso: customFrom,
      endIso: customTo,
      prevStart: '',
      prevEnd: '',
      label: `${formatDateVi(customFrom)} – ${formatDateVi(customTo)}`,
    };
  }, [mode, month, year, customFrom, customTo]);

  const metrics = useMemo(
    () => computePeriodMetrics(snapshot.transactions, snapshot.bankConnections, startIso, endIso),
    [snapshot.transactions, snapshot.bankConnections, startIso, endIso]
  );

  const prevMetrics = useMemo(
    () =>
      prevStart && prevEnd
        ? computePeriodMetrics(snapshot.transactions, snapshot.bankConnections, prevStart, prevEnd)
        : null,
    [snapshot.transactions, snapshot.bankConnections, prevStart, prevEnd]
  );

  const periodTxs = useMemo(
    () =>
      snapshot.transactions.filter((tx) => {
        if (tx.status === 'cancelled' || tx.status === 'pending' || tx.linkedToTxId) return false;
        const d = getVietnamDateKey(tx.occurredAt);
        return d >= startIso && d <= endIso;
      }),
    [snapshot.transactions, startIso, endIso]
  );

  // Category breakdown + fastest growing category vs previous period
  const { categoryStats, fastestGrowing, topExpenses, accountBreakdown, cashVsBank } = useMemo(() => {
    const curCat: Record<string, number> = {};
    const prevCat: Record<string, number> = {};
    const byAcc: Record<string, { income: number; expense: number }> = {};
    let cashExp = 0;
    let bankExp = 0;

    for (const tx of periodTxs) {
      if (!byAcc[tx.accountId]) byAcc[tx.accountId] = { income: 0, expense: 0 };
      if (tx.direction === 'income') byAcc[tx.accountId].income += tx.amount;
      if (tx.direction === 'expense') {
        byAcc[tx.accountId].expense += tx.amount;
        const cid = tx.categoryId || 'unclassified';
        curCat[cid] = (curCat[cid] || 0) + tx.amount;
        const acc = accMap[tx.accountId];
        if (acc?.type === 'cash') cashExp += tx.amount;
        else bankExp += tx.amount;
      }
    }

    if (prevStart && prevEnd) {
      for (const tx of snapshot.transactions) {
        if (tx.direction !== 'expense' || tx.status === 'cancelled' || tx.status === 'pending' || tx.linkedToTxId) continue;
        const d = getVietnamDateKey(tx.occurredAt);
        if (d >= prevStart && d <= prevEnd) {
          const cid = tx.categoryId || 'unclassified';
          prevCat[cid] = (prevCat[cid] || 0) + tx.amount;
        }
      }
    }

    const catList = Object.entries(curCat)
      .map(([cid, amt]) => ({
        cid,
        name: cid === 'unclassified' ? 'Chưa phân loại' : catMap[cid]?.name || 'Khác',
        color: cid === 'unclassified' ? '#94a3b8' : catMap[cid]?.color || '#64748b',
        amount: amt,
        pct: metrics.totalExpense > 0 ? Math.round((amt / metrics.totalExpense) * 100) : 0,
        prevAmount: prevCat[cid] || 0,
        delta: amt - (prevCat[cid] || 0),
      }))
      .sort((a, b) => b.amount - a.amount);

    const fastest = [...catList].filter((c) => c.delta > 0).sort((a, b) => b.delta - a.delta)[0] || null;
    const topExp = periodTxs.filter((t) => t.direction === 'expense').sort((a, b) => b.amount - a.amount).slice(0, 5);

    const accList = Object.entries(byAcc).map(([aid, v]) => ({
      account: accMap[aid],
      income: v.income,
      expense: v.expense,
    }));

    return {
      categoryStats: catList,
      fastestGrowing: fastest,
      topExpenses: topExp,
      accountBreakdown: accList,
      cashVsBank: { cashExp, bankExp },
    };
  }, [periodTxs, snapshot.transactions, prevStart, prevEnd, catMap, accMap, metrics.totalExpense]);

  // Trend chart (12 months of selected year)
  const trendData = useMemo(() => {
    const y = mode === 'year' ? year : month.slice(0, 4);
    return Array.from({ length: 12 }, (_, idx) => {
      const m = `${y}-${pad2(idx + 1)}`;
      const res = computePeriodMetrics(snapshot.transactions, snapshot.bankConnections, `${m}-01`, `${m}-31`);
      return {
        name: `T${idx + 1}`,
        Thu: res.totalIncome,
        Chi: res.totalExpense,
        Rong: res.netCashFlow,
      };
    });
  }, [mode, year, month, snapshot.transactions, snapshot.bankConnections]);

  function buildExportRows() {
    return periodTxs.map((tx) => ({
      'Thời gian': `${getVietnamDateKey(tx.occurredAt)} ${formatTimeVi(tx.occurredAt)}`,
      'Loại': tx.direction === 'income' ? 'Thu nhập' : tx.direction === 'expense' ? 'Chi tiêu' : 'Chuyển khoản nội bộ',
      'Danh mục': tx.categoryId ? catMap[tx.categoryId]?.name || '' : tx.direction === 'transfer' ? 'Chuyển nội bộ' : 'Chưa phân loại',
      'Tài khoản': accMap[tx.accountId]?.name || '',
      'Số tiền (VND)': tx.amount,
      'Nguồn dữ liệu': TX_SOURCE_LABELS[tx.sourceKind],
      'Trạng thái': TX_STATUS_LABELS[tx.status],
      'Mô tả': tx.description,
      'Ghi chú': tx.userNote,
    }));
  }

  function exportXlsx() {
    const ws = XLSX.utils.json_to_sheet(buildExportRows());
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BaoCaoTaiChinh');
    XLSX.writeFile(wb, `MyFinance_BaoCao_${startIso}_${endIso}.xlsx`);
  }

  function exportCsv() {
    const ws = XLSX.utils.json_to_sheet(buildExportRows());
    const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MyFinance_BaoCao_${startIso}_${endIso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <CalendarRange className="w-5 h-5 text-[#0f2942]" /> Báo cáo tài chính: {label}
            </h2>
            <div className="mt-1">
              {metrics.hasIncompleteBankData ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                  <AlertTriangle className="w-3.5 h-3.5" /> Dữ liệu chưa đồng bộ đầy đủ (có kết nối ngân hàng đang lỗi hoặc chờ xác thực)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Dữ liệu đồng bộ đầy đủ trong phạm vi tài khoản hiện có
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 no-print">
            <Button size="sm" variant="outline" onClick={exportXlsx}>
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" /> XLSX
            </Button>
            <Button size="sm" variant="outline" onClick={exportCsv}>
              <Download className="w-3.5 h-3.5" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5 text-rose-600" /> PDF
            </Button>
          </div>
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="inline-flex bg-slate-100 p-1 rounded-xl gap-1">
            {(
              [
                ['month', 'Theo tháng'],
                ['year', 'Theo năm'],
                ['custom', 'Tùy chỉnh'],
              ] as const
            ).map(([k, text]) => (
              <button
                key={k}
                type="button"
                onClick={() => setMode(k)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  mode === k ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                }`}
              >
                {text}
              </button>
            ))}
          </div>
          {mode === 'month' && (
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs" />
          )}
          {mode === 'year' && (
            <select value={year} onChange={(e) => setYear(e.target.value)} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white">
              {['2024', '2025', '2026', '2027'].map((y) => (
                <option key={y} value={y}>
                  Năm {y}
                </option>
              ))}
            </select>
          )}
          {mode === 'custom' && (
            <div className="flex items-center gap-1.5 text-xs">
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="px-2.5 py-1.5 rounded-xl border border-slate-200" />
              <span>→</span>
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="px-2.5 py-1.5 rounded-xl border border-slate-200" />
            </div>
          )}
        </div>

        {/* Core KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-100">
            <div className="text-[11px] font-semibold text-emerald-700">Thu nhập</div>
            <div className="text-lg font-extrabold text-emerald-800 tabular-nums">{formatVND(metrics.totalIncome)}</div>
            {prevMetrics && <div className="text-[11px] text-emerald-700/80">Kỳ trước: {formatVND(prevMetrics.totalIncome)}</div>}
          </div>
          <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-100">
            <div className="text-[11px] font-semibold text-rose-700">Chi tiêu</div>
            <div className="text-lg font-extrabold text-rose-700 tabular-nums">{formatVND(metrics.totalExpense)}</div>
            {prevMetrics && <div className="text-[11px] text-rose-700/80">Kỳ trước: {formatVND(prevMetrics.totalExpense)}</div>}
          </div>
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] font-semibold text-slate-600">Dòng tiền ròng & Tiết kiệm</div>
            <div className={`text-lg font-extrabold tabular-nums ${metrics.netCashFlow >= 0 ? 'text-[#0f2942]' : 'text-rose-600'}`}>
              {formatVND(metrics.netCashFlow)}
            </div>
            <div className="text-[11px] text-slate-500">Tỷ lệ tiết kiệm: {metrics.savingsRate}%</div>
          </div>
          <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200">
            <div className="text-[11px] font-semibold text-amber-900 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-amber-600" /> Danh mục tăng mạnh nhất
            </div>
            {fastestGrowing ? (
              <>
                <div className="text-sm font-extrabold text-amber-950 truncate mt-0.5">{fastestGrowing.name}</div>
                <div className="text-xs font-bold text-amber-800 tabular-nums">+{formatVND(fastestGrowing.delta)}</div>
              </>
            ) : (
              <div className="text-xs text-amber-800 mt-1.5">Không có danh mục tăng đột biến</div>
            )}
          </div>
        </div>

        {/* Recharts 12-Month Trend */}
        <div>
          <h3 className="text-sm font-bold text-slate-900 mb-2 flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-blue-700" /> Biểu đồ xu hướng Thu – Chi – Dòng tiền ròng theo tháng
          </h3>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={(v) => formatCompactVND(Number(v))} tick={{ fontSize: 11 }} width={56} />
                <Tooltip formatter={(value) => formatVND(Number(value))} />
                <Line type="monotone" dataKey="Thu" stroke="#059669" strokeWidth={2.5} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="Chi" stroke="#e11d48" strokeWidth={2.5} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="Rong" stroke="#0f2942" strokeWidth={2} strokeDasharray="4 4" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </Card>

      {/* Category & Account & Cash vs Bank reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Chi tiêu theo danh mục</h3>
          {categoryStats.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">Chưa có khoản chi nào.</p>
          ) : (
            <div className="space-y-2.5">
              {categoryStats.map((c) => (
                <div key={c.cid}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-semibold text-slate-800">{c.name}</span>
                    <span className="font-bold tabular-nums">
                      {formatVND(c.amount)} ({c.pct}%)
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${c.pct}%`, backgroundColor: c.color }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 mb-2">Báo cáo Tiền mặt vs Ngân hàng / Ví</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                <div className="text-amber-900 font-semibold">Chi bằng Tiền mặt</div>
                <div className="text-base font-extrabold text-amber-950 tabular-nums mt-0.5">{formatVND(cashVsBank.cashExp)}</div>
              </div>
              <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200">
                <div className="text-blue-900 font-semibold">Chi qua Ngân hàng & Ví</div>
                <div className="text-base font-extrabold text-blue-950 tabular-nums mt-0.5">{formatVND(cashVsBank.bankExp)}</div>
              </div>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-bold text-slate-900 mb-2">Chi tiêu theo từng tài khoản</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {accountBreakdown.map((item, idx) => (
                <div key={item.account?.id || idx} className="py-2 flex justify-between">
                  <span className="font-semibold text-slate-800">
                    {item.account?.name || 'Tài khoản'} ({item.account ? ACCOUNT_TYPE_LABELS[item.account.type] : ''})
                  </span>
                  <span className="tabular-nums">
                    <span className="text-emerald-700 mr-2">+{formatVND(item.income)}</span>
                    <span className="text-rose-600 font-bold">-{formatVND(item.expense)}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-sm font-bold text-slate-900 mb-2">Top khoản chi lớn</h3>
            <div className="divide-y divide-slate-100 text-xs">
              {topExpenses.map((tx) => (
                <div key={tx.id} className="py-2 flex justify-between gap-2">
                  <span className="truncate text-slate-700">{tx.description || 'Chi tiêu'}</span>
                  <span className="font-bold text-rose-600 tabular-nums shrink-0">{formatVND(tx.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
