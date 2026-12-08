'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Landmark,
  PiggyBank,
  RefreshCw,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computePeriodMetrics } from '@shared/finance/accounting';
import {
  BANK_STATUS_LABELS,
  formatCompactVND,
  formatDateTimeVi,
  formatDateVi,
  formatVND,
  getCurrentMonth,
  getVietnamDateKey,
  getVietnamMonthKey,
  pad2,
  shiftMonthStr,
} from '@frontend/lib/format';
import { FinanceSnapshot, TransactionDirection } from '@shared/types';
import { IconBadge } from '../ui/IconBadge';
import { Badge, Button, Card } from '../ui/primitives';

interface DashboardTabProps {
  snapshot: FinanceSnapshot;
  onQuickAdd: (dir: TransactionDirection) => void;
  onNavigate: (tab: 'transactions' | 'budgets' | 'reports' | 'settings') => void;
  onSyncBank: (connectionId: string) => Promise<void>;
}

type PeriodKey = 'day' | 'week' | 'month' | 'quarter' | 'year' | 'custom';

export function DashboardTab({ snapshot, onQuickAdd, onNavigate, onSyncBank }: DashboardTabProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [customFrom, setCustomFrom] = useState(`${getCurrentMonth()}-01`);
  const [customTo, setCustomTo] = useState(today);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const curMonth = getCurrentMonth();
  const prevMonth = shiftMonthStr(curMonth, -1);

  const { startIso, endIso, periodTitle } = useMemo(() => {
    const now = new Date();
    if (period === 'day') return { startIso: today, endIso: today, periodTitle: 'Hôm nay' };
    if (period === 'week') {
      const d = now.getDay() || 7;
      const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (d - 1));
      const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
      const fmt = (x: Date) => `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
      return { startIso: fmt(mon), endIso: fmt(sun), periodTitle: 'Tuần này' };
    }
    if (period === 'month') {
      const lastD = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      return { startIso: `${curMonth}-01`, endIso: `${curMonth}-${pad2(lastD)}`, periodTitle: `Tháng ${now.getMonth() + 1}/${now.getFullYear()}` };
    }
    if (period === 'quarter') {
      const q = Math.floor(now.getMonth() / 3) + 1;
      const sm = (q - 1) * 3 + 1;
      const em = q * 3;
      const ld = new Date(now.getFullYear(), em, 0).getDate();
      return {
        startIso: `${now.getFullYear()}-${pad2(sm)}-01`,
        endIso: `${now.getFullYear()}-${pad2(em)}-${pad2(ld)}`,
        periodTitle: `Quý ${q}/${now.getFullYear()}`,
      };
    }
    if (period === 'year') {
      return { startIso: `${now.getFullYear()}-01-01`, endIso: `${now.getFullYear()}-12-31`, periodTitle: `Năm ${now.getFullYear()}` };
    }
    return { startIso: customFrom, endIso: customTo, periodTitle: `${formatDateVi(customFrom)} – ${formatDateVi(customTo)}` };
  }, [period, today, curMonth, customFrom, customTo]);

  const metrics = useMemo(
    () => computePeriodMetrics(snapshot.transactions, snapshot.bankConnections, startIso, endIso),
    [snapshot.transactions, snapshot.bankConnections, startIso, endIso]
  );

  const curMonthMetrics = useMemo(
    () => computePeriodMetrics(snapshot.transactions, snapshot.bankConnections, `${curMonth}-01`, `${curMonth}-31`),
    [snapshot.transactions, snapshot.bankConnections, curMonth]
  );
  const prevMonthMetrics = useMemo(
    () => computePeriodMetrics(snapshot.transactions, snapshot.bankConnections, `${prevMonth}-01`, `${prevMonth}-31`),
    [snapshot.transactions, snapshot.bankConnections, prevMonth]
  );

  const monthExpenseDiffPct =
    prevMonthMetrics.totalExpense > 0
      ? Math.round(((curMonthMetrics.totalExpense - prevMonthMetrics.totalExpense) / prevMonthMetrics.totalExpense) * 100)
      : 0;

  const totalDisplayBalance = useMemo(() => {
    let sum = 0;
    let needsCheck = false;
    for (const a of snapshot.accounts) {
      if (a.displayBalance === null) needsCheck = true;
      else sum += a.displayBalance;
    }
    return { sum, needsCheck };
  }, [snapshot.accounts]);

  const catMap = useMemo(() => Object.fromEntries(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);

  // 6-month BarChart series using same statistical rule (computePeriodMetrics)
  const monthlyChartData = useMemo(() => {
    const months = [-5, -4, -3, -2, -1, 0].map((d) => shiftMonthStr(curMonth, d));
    return months.map((ym) => {
      const m = computePeriodMetrics(snapshot.transactions, snapshot.bankConnections, `${ym}-01`, `${ym}-31`);
      return {
        name: `T${Number(ym.slice(5, 7))}`,
        Thu: m.totalIncome,
        Chi: m.totalExpense,
      };
    });
  }, [curMonth, snapshot.transactions, snapshot.bankConnections]);

  // Expense category Pie data for active period
  const categoryPieData = useMemo(() => {
    const map: Record<string, number> = {};
    for (const tx of snapshot.transactions) {
      if (tx.status === 'cancelled' || tx.status === 'pending' || tx.linkedToTxId) continue;
      if (tx.direction !== 'expense') continue;
      const d = getVietnamDateKey(tx.occurredAt);
      if (d < startIso || d > endIso) continue;
      const key = tx.categoryId || 'unclassified';
      map[key] = (map[key] || 0) + tx.amount;
    }
    return Object.entries(map)
      .map(([cid, value]) => ({
        name: cid === 'unclassified' ? 'Chưa phân loại' : catMap[cid]?.name || 'Khác',
        value,
        color: cid === 'unclassified' ? '#94a3b8' : catMap[cid]?.color || '#64748b',
      }))
      .sort((a, b) => b.value - a.value);
  }, [snapshot.transactions, startIso, endIso, catMap]);

  const topTransactions = useMemo(
    () =>
      snapshot.transactions
        .filter((t) => t.direction === 'expense' && t.status !== 'cancelled' && !t.linkedToTxId)
        .filter((t) => {
          const d = getVietnamDateKey(t.occurredAt);
          return d >= startIso && d <= endIso;
        })
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 5),
    [snapshot.transactions, startIso, endIso]
  );

  const curMonthBudgets = useMemo(
    () => snapshot.budgets.filter((b) => b.month === curMonth),
    [snapshot.budgets, curMonth]
  );

  const curMonthSpendByCat = useMemo(() => {
    const m: Record<string, number> = {};
    for (const tx of snapshot.transactions) {
      if (tx.direction !== 'expense' || tx.status === 'cancelled' || tx.status === 'pending' || tx.linkedToTxId) continue;
      if (getVietnamMonthKey(tx.occurredAt) !== curMonth || !tx.categoryId) continue;
      m[tx.categoryId] = (m[tx.categoryId] || 0) + tx.amount;
    }
    return m;
  }, [snapshot.transactions, curMonth]);

  return (
    <div className="space-y-4">
      {/* Total Balance Hero */}
      <div className="rounded-3xl bg-gradient-to-br from-[#0f2942] via-[#133b5c] to-blue-900 text-white p-5 sm:p-6 shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-blue-200 text-xs font-medium">
              <Wallet className="w-4 h-4" /> Tổng số dư hiện tại
              {totalDisplayBalance.needsCheck && (
                <Badge tone="amber" className="ml-1">
                  Có tài khoản cần đối chiếu
                </Badge>
              )}
            </div>
            <div className="text-3xl sm:text-4xl font-extrabold tabular-nums mt-1">
              {formatVND(totalDisplayBalance.sum)}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              className="bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-300/30 text-white"
              onClick={() => onQuickAdd('income')}
            >
              + Thu nhập
            </Button>
            <Button
              size="sm"
              className="bg-rose-500/25 hover:bg-rose-500/40 border border-rose-300/30 text-white"
              onClick={() => onQuickAdd('expense')}
            >
              + Chi tiêu
            </Button>
            <Button
              size="sm"
              className="bg-white/15 hover:bg-white/25 border border-white/20 text-white"
              onClick={() => onQuickAdd('transfer')}
            >
              Chuyển ví
            </Button>
          </div>
        </div>

        {/* Account mini cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mt-4">
          {snapshot.accounts.map((acc) => (
            <div
              key={acc.id}
              onClick={() => onNavigate('transactions')}
              className="rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 p-3 cursor-pointer transition"
            >
              <div className="flex items-center justify-between text-[11px] text-blue-100">
                <span>{acc.sourceKind === 'bank_synced' ? 'Ngân hàng API' : 'Thủ công'}</span>
                {acc.reconciliationStatus !== 'reconciled' && (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                )}
              </div>
              <div className="text-xs font-semibold truncate mt-0.5">{acc.name}</div>
              <div className="text-sm font-bold tabular-nums mt-0.5">{formatVND(acc.displayBalance)}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Period Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap bg-white border border-slate-200 p-1 rounded-xl gap-1">
          {(
            [
              ['day', 'Ngày'],
              ['week', 'Tuần'],
              ['month', 'Tháng'],
              ['quarter', 'Quý'],
              ['year', 'Năm'],
              ['custom', 'Tùy chỉnh'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setPeriod(k)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                period === k ? 'bg-[#0f2942] text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {period === 'custom' && (
          <div className="flex items-center gap-1.5 text-xs">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white"
            />
            <span>→</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white"
            />
          </div>
        )}
      </div>

      {metrics.hasIncompleteBankData && (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Một kết nối ngân hàng đang lỗi hoặc cần xác thực lại — số liệu kỳ này có thể chưa đầy đủ.</span>
          </div>
          <button type="button" onClick={() => onNavigate('settings')} className="font-bold underline shrink-0 cursor-pointer">
            Kiểm tra
          </button>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Thu nhập ({periodTitle})</span>
            <ArrowDownRight className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-emerald-700 tabular-nums">
            {formatVND(metrics.totalIncome)}
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Chi tiêu ({periodTitle})</span>
            <ArrowUpRight className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-rose-600 tabular-nums">
            {formatVND(metrics.totalExpense)}
          </div>
          {metrics.pendingExpense > 0 && (
            <div className="text-[11px] text-amber-700 mt-0.5">Chờ hạch toán: {formatVND(metrics.pendingExpense)}</div>
          )}
        </Card>

        <Card className="p-4">
          <div className="text-xs text-slate-500 mb-1">Dòng tiền ròng</div>
          <div className={`text-lg sm:text-xl font-extrabold tabular-nums ${metrics.netCashFlow >= 0 ? 'text-[#0f2942]' : 'text-rose-600'}`}>
            {metrics.netCashFlow >= 0 ? `+${formatVND(metrics.netCashFlow)}` : formatVND(metrics.netCashFlow)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Tỷ lệ tiết kiệm: {metrics.savingsRate}%</div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-slate-500 mb-1">Tháng này vs tháng trước</div>
          <div className="text-lg sm:text-xl font-extrabold tabular-nums text-slate-900">
            {prevMonthMetrics.totalExpense > 0 ? `${monthExpenseDiffPct > 0 ? '+' : ''}${monthExpenseDiffPct}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Tháng trước: {formatVND(prevMonthMetrics.totalExpense)}
          </div>
        </Card>
      </div>

      {/* Recharts: BarChart Thu/Chi & PieChart Danh mục */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-1">Biểu đồ Thu & Chi 6 tháng</h3>
          <p className="text-xs text-slate-500 mb-3">Chỉ tính giao dịch đã hạch toán; loại trừ chuyển ví nội bộ</p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={(v) => formatCompactVND(Number(v))} tick={{ fontSize: 11 }} width={56} />
                <Tooltip formatter={(value) => formatVND(Number(value))} />
                <Bar dataKey="Thu" fill="#059669" radius={[6, 6, 0, 0]} />
                <Bar dataKey="Chi" fill="#e11d48" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-4 sm:p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-1">Chi tiêu theo danh mục ({periodTitle})</h3>
          <p className="text-xs text-slate-500 mb-3">Tổng chi: {formatVND(metrics.totalExpense)}</p>
          {categoryPieData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-400">
              Chưa có khoản chi đã hạch toán trong kỳ này.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={categoryPieData} dataKey="value" nameKey="name" innerRadius={48} outerRadius={78} paddingAngle={2}>
                      {categoryPieData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => formatVND(Number(value))} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {categoryPieData.map((c) => (
                  <div key={c.name} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 truncate">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                      <span className="truncate text-slate-700 font-medium">{c.name}</span>
                    </div>
                    <span className="font-bold tabular-nums text-slate-900 ml-2">{formatVND(c.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Bottom 3 summary blocks: Bank Sync Status, Budget Progress, Savings & Top Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Bank Sync Status */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Landmark className="w-4 h-4 text-blue-700" /> Trạng thái ngân hàng
            </h3>
            <button type="button" onClick={() => onNavigate('settings')} className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer">
              Quản lý →
            </button>
          </div>
          {snapshot.bankConnections.length === 0 ? (
            <div className="py-5 text-center space-y-2">
              <p className="text-xs text-slate-500">Chưa liên kết ngân hàng tự động.</p>
              <Button size="sm" variant="outline" onClick={() => onNavigate('settings')}>
                Liên kết ngân hàng
              </Button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {snapshot.bankConnections.map((conn) => {
                const st = BANK_STATUS_LABELS[conn.status];
                return (
                  <div key={conn.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{conn.bankName}</span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <div className="text-[11px] text-slate-500">Đồng bộ: {formatDateTimeVi(conn.lastSyncedAt)}</div>
                    {conn.status === 'connected' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full"
                        disabled={syncingId === conn.id}
                        onClick={async () => {
                          setSyncingId(conn.id);
                          try {
                            await onSyncBank(conn.id);
                          } finally {
                            setSyncingId(null);
                          }
                        }}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncingId === conn.id ? 'animate-spin' : ''}`} />
                        Đồng bộ ngay
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Budget Progress */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Tiến độ ngân sách tháng</h3>
            <button type="button" onClick={() => onNavigate('budgets')} className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer">
              Chi tiết →
            </button>
          </div>
          {curMonthBudgets.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">Chưa đặt ngân sách cho tháng này.</p>
          ) : (
            <div className="space-y-3">
              {curMonthBudgets.slice(0, 4).map((b) => {
                const cat = catMap[b.categoryId];
                const spent = curMonthSpendByCat[b.categoryId] || 0;
                const pct = Math.round((spent / b.limitAmount) * 100);
                return (
                  <div key={b.id}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-semibold text-slate-800">{cat?.name || 'Danh mục'}</span>
                      <span className={`font-bold tabular-nums ${pct >= 100 ? 'text-rose-600' : pct >= 80 ? 'text-amber-700' : 'text-slate-700'}`}>
                        {pct}% ({formatVND(spent)})
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-blue-600'}`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Savings Goals & Top Expenses */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <PiggyBank className="w-4 h-4 text-blue-700" /> Mục tiêu & Khoản chi lớn
            </h3>
          </div>
          {snapshot.savingsGoals.length > 0 && (
            <div className="space-y-2 pb-2 border-b border-slate-100">
              {snapshot.savingsGoals.slice(0, 2).map((g) => {
                const pct = Math.min(100, Math.round((g.currentAmount / g.targetAmount) * 100));
                return (
                  <div key={g.id} className="text-xs">
                    <div className="flex justify-between mb-1">
                      <span className="font-semibold text-slate-800 truncate">{g.name}</span>
                      <span className="font-bold text-blue-700">{pct}%</span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="space-y-2">
            {topTransactions.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-3">Chưa có khoản chi lớn trong kỳ.</p>
            ) : (
              topTransactions.slice(0, 3).map((tx) => {
                const cat = tx.categoryId ? catMap[tx.categoryId] : null;
                return (
                  <div key={tx.id} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <IconBadge icon={cat?.icon || 'tag'} color={cat?.color || '#64748b'} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-800">{tx.description || cat?.name || 'Chi tiêu'}</div>
                        <div className="text-[10px] text-slate-400 tabular-nums">{formatDateTimeVi(tx.occurredAt)}</div>
                      </div>
                    </div>
                    <span className="font-bold text-rose-600 tabular-nums shrink-0">-{formatVND(tx.amount)}</span>
                  </div>
                );
              })
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
