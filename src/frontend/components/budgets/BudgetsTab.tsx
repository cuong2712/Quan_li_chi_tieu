'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Pause,
  PiggyBank,
  Play,
  Plus,
  Repeat,
  Target,
  Trash2,
} from 'lucide-react';
import { formatDateVi, formatVND, getCurrentMonth, getCurrentVietnamDate, getVietnamMonthKey, shiftMonthStr } from '@frontend/lib/format';
import { FinanceSnapshot, FrequencyType } from '@shared/types';
import { IconBadge } from '../ui/IconBadge';
import { Badge, Button, Card } from '../ui/primitives';

interface BudgetsTabProps {
  snapshot: FinanceSnapshot;
  onRefresh: () => Promise<void>;
}

export function BudgetsTab({ snapshot, onRefresh }: BudgetsTabProps) {
  const [month, setMonth] = useState(getCurrentMonth());
  const prevMonth = shiftMonthStr(month, -1);

  const expenseCats = useMemo(() => snapshot.categories.filter((c) => c.type === 'expense'), [snapshot.categories]);
  const catMap = useMemo(() => Object.fromEntries(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);

  // Budget form
  const [showBudgetForm, setShowBudgetForm] = useState(false);
  const [bCatId, setBCatId] = useState(expenseCats[0]?.id || '');
  const [bLimit, setBLimit] = useState('');
  const [bIncludePending, setBIncludePending] = useState(false);

  // Goal form
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [gName, setGName] = useState('');
  const [gTarget, setGTarget] = useState('');
  const [gDate, setGDate] = useState('');
  const [contribGoalId, setContribGoalId] = useState<string | null>(null);
  const [contribAmt, setContribAmt] = useState('');
  const [contribAcc, setContribAcc] = useState(snapshot.accounts[0]?.id || '');

  // Recurring form
  const [showRecForm, setShowRecForm] = useState(false);
  const [rTitle, setRTitle] = useState('');
  const [rDir, setRDir] = useState<'income' | 'expense'>('expense');
  const [rAmount, setRAmount] = useState('');
  const [rCatId, setRCatId] = useState(expenseCats[0]?.id || '');
  const [rAccId, setRAccId] = useState(snapshot.accounts[0]?.id || '');
  const [rFreq, setRFreq] = useState<FrequencyType>('monthly');
  const [rDue, setRDue] = useState(getCurrentVietnamDate());

  const { postedByCat, pendingByCat, prevPostedByCat } = useMemo(() => {
    const p: Record<string, number> = {};
    const pend: Record<string, number> = {};
    const prevP: Record<string, number> = {};
    for (const tx of snapshot.transactions) {
      if (tx.direction !== 'expense' || tx.status === 'cancelled' || tx.linkedToTxId || !tx.categoryId) continue;
      const m = getVietnamMonthKey(tx.occurredAt);
      if (m === month) {
        if (tx.status === 'pending') pend[tx.categoryId] = (pend[tx.categoryId] || 0) + tx.amount;
        else p[tx.categoryId] = (p[tx.categoryId] || 0) + tx.amount;
      } else if (m === prevMonth && tx.status !== 'pending') {
        prevP[tx.categoryId] = (prevP[tx.categoryId] || 0) + tx.amount;
      }
    }
    return { postedByCat: p, pendingByCat: pend, prevPostedByCat: prevP };
  }, [snapshot.transactions, month, prevMonth]);

  const monthBudgets = useMemo(() => snapshot.budgets.filter((b) => b.month === month), [snapshot.budgets, month]);

  async function saveBudget(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/budgets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        categoryId: bCatId || expenseCats[0]?.id,
        month,
        limitAmount: Number(bLimit.replace(/[^\d]/g, '')),
        includePending: bIncludePending,
      }),
    });
    if (res.ok) {
      setBLimit('');
      setShowBudgetForm(false);
      await onRefresh();
    }
  }

  async function saveGoal(e: React.FormEvent) {
    e.preventDefault();
    const savAcc = snapshot.accounts.find((a) => a.type === 'savings')?.id || null;
    const res = await fetch('/api/goals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: gName,
        targetAmount: Number(gTarget.replace(/[^\d]/g, '')),
        targetDate: gDate || null,
        linkedAccountId: savAcc,
      }),
    });
    if (res.ok) {
      setGName('');
      setGTarget('');
      setGDate('');
      setShowGoalForm(false);
      await onRefresh();
    }
  }

  async function contributeGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!contribGoalId) return;
    const res = await fetch(`/api/goals/${contribGoalId}/contribute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: Number(contribAmt.replace(/[^\d]/g, '')),
        fromAccountId: contribAcc || null,
      }),
    });
    if (res.ok) {
      setContribGoalId(null);
      setContribAmt('');
      await onRefresh();
    }
  }

  async function saveRecurring(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/recurring', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: rTitle,
        direction: rDir,
        amount: Number(rAmount.replace(/[^\d]/g, '')),
        categoryId: rCatId || snapshot.categories.find((c) => c.type === rDir)?.id,
        accountId: rAccId || snapshot.accounts[0]?.id,
        frequency: rFreq,
        nextDueDate: rDue,
      }),
    });
    if (res.ok) {
      setRTitle('');
      setRAmount('');
      setShowRecForm(false);
      await onRefresh();
    }
  }

  return (
    <div className="space-y-5">
      {/* Budgets */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">Ngân sách tháng & theo danh mục</h2>
            <p className="text-xs text-slate-500">
              Cảnh báo 80% / 100%; không tính chuyển khoản nội bộ; tùy chọn tính giao dịch chờ hạch toán.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-slate-100 rounded-xl p-1">
              <button type="button" onClick={() => setMonth(shiftMonthStr(month, -1))} className="p-1.5 rounded-lg hover:bg-white cursor-pointer">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2.5 text-xs font-bold">{month}</span>
              <button type="button" onClick={() => setMonth(shiftMonthStr(month, 1))} className="p-1.5 rounded-lg hover:bg-white cursor-pointer">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <Button size="sm" onClick={() => setShowBudgetForm((v) => !v)}>
              <Plus className="w-3.5 h-3.5" /> Đặt hạn mức
            </Button>
          </div>
        </div>

        {showBudgetForm && (
          <form onSubmit={saveBudget} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Danh mục chi</label>
                <select value={bCatId} onChange={(e) => setBCatId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs">
                  {expenseCats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Hạn mức (₫)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={bLimit}
                  onChange={(e) => setBLimit(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="vd: 4000000"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs tabular-nums"
                />
              </div>
              <Button type="submit" size="sm">
                Lưu ngân sách
              </Button>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input type="checkbox" checked={bIncludePending} onChange={(e) => setBIncludePending(e.target.checked)} />
              Đưa giao dịch đang chờ (pending) vào ước tính ngân sách
            </label>
          </form>
        )}

        {monthBudgets.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6">Chưa đặt ngân sách cho tháng {month}.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {monthBudgets.map((b) => {
              const cat = catMap[b.categoryId];
              const posted = postedByCat[b.categoryId] || 0;
              const pending = pendingByCat[b.categoryId] || 0;
              const prev = prevPostedByCat[b.categoryId] || 0;
              const effectiveSpent = b.includePending ? posted + pending : posted;
              const pct = Math.round((effectiveSpent / b.limitAmount) * 100);
              const remaining = b.limitAmount - effectiveSpent;
              return (
                <div key={b.id} className="p-4 rounded-2xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <IconBadge icon={cat?.icon || 'tag'} color={cat?.color || '#64748b'} size="sm" />
                      <div>
                        <div className="text-sm font-bold text-slate-900">{cat?.name}</div>
                        <div className="text-[11px] text-slate-500">Hạn mức: {formatVND(b.limitAmount)}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {pct >= 100 ? (
                        <Badge tone="rose">
                          <AlertTriangle className="w-3 h-3" /> Vượt ({pct}%)
                        </Badge>
                      ) : pct >= 80 ? (
                        <Badge tone="amber">Cảnh báo {pct}%</Badge>
                      ) : (
                        <Badge tone="emerald">{pct}%</Badge>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/budgets/${b.id}`, { method: 'DELETE' });
                          await onRefresh();
                        }}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${pct >= 100 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-blue-600'}`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap justify-between text-[11px] text-slate-600 tabular-nums">
                    <span>Đã chi: <strong>{formatVND(effectiveSpent)}</strong></span>
                    <span className={remaining >= 0 ? 'text-emerald-700 font-semibold' : 'text-rose-600 font-bold'}>
                      {remaining >= 0 ? `Còn: ${formatVND(remaining)}` : `Vượt: ${formatVND(Math.abs(remaining))}`}
                    </span>
                  </div>
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span>Tháng trước: {formatVND(prev)}</span>
                    {pending > 0 && <span>Đang chờ: {formatVND(pending)}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Savings Goals */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <PiggyBank className="w-5 h-5 text-blue-700" /> Mục tiêu tiết kiệm
            </h2>
            <p className="text-xs text-slate-500">Tự động tính số tiền cần tiết kiệm mỗi tháng theo ngày mục tiêu.</p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setShowGoalForm((v) => !v)}>
            <Plus className="w-3.5 h-3.5" /> Tạo mục tiêu
          </Button>
        </div>

        {showGoalForm && (
          <form onSubmit={saveGoal} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tên mục tiêu</label>
              <input type="text" required value={gName} onChange={(e) => setGName(e.target.value)} placeholder="vd: Quỹ dự phòng" className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Số tiền cần đạt (₫)</label>
              <input type="text" inputMode="numeric" required value={gTarget} onChange={(e) => setGTarget(e.target.value.replace(/[^\d]/g, ''))} placeholder="50000000" className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Ngày mục tiêu</label>
              <input type="date" value={gDate} onChange={(e) => setGDate(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs" />
            </div>
            <Button type="submit" size="sm">
              Lưu mục tiêu
            </Button>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {snapshot.savingsGoals.map((g) => {
            const pct = Math.min(100, Math.round((g.currentAmount / g.targetAmount) * 100));
            const remaining = Math.max(0, g.targetAmount - g.currentAmount);
            let monthlyNeeded: number | null = null;
            if (g.targetDate && remaining > 0) {
              const targetD = new Date(g.targetDate);
              const now = new Date();
              const monthsLeft = Math.max(
                1,
                (targetD.getFullYear() - now.getFullYear()) * 12 + (targetD.getMonth() - now.getMonth())
              );
              monthlyNeeded = Math.ceil(remaining / monthsLeft);
            }

            return (
              <div key={g.id} className="p-4 rounded-2xl border border-slate-200 flex flex-col justify-between space-y-3">
                <div>
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="font-bold text-sm text-slate-900">{g.name}</div>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/goals/${g.id}`, { method: 'DELETE' });
                        await onRefresh();
                      }}
                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="text-xs tabular-nums mb-1">
                    <strong>{formatVND(g.currentAmount)}</strong> / {formatVND(g.targetAmount)} ({pct}%)
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden mb-2">
                    <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                  {g.targetDate && (
                    <div className="text-[11px] text-slate-500">
                      Hạn: {formatDateVi(g.targetDate)}
                      {monthlyNeeded !== null && ` • Cần góp ~${formatVND(monthlyNeeded)}/tháng`}
                    </div>
                  )}
                </div>

                {contribGoalId === g.id ? (
                  <form onSubmit={contributeGoal} className="space-y-2 pt-2 border-t border-slate-100">
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      value={contribAmt}
                      onChange={(e) => setContribAmt(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="Số tiền góp (₫)"
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
                    />
                    <select value={contribAcc} onChange={(e) => setContribAcc(e.target.value)} className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs bg-white">
                      <option value="">Chỉ ghi nhận tiến độ</option>
                      {snapshot.accounts
                        .filter((a) => a.id !== g.linkedAccountId)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            Chuyển từ: {a.name}
                          </option>
                        ))}
                    </select>
                    <div className="flex gap-1.5">
                      <Button type="submit" size="sm" className="flex-1">
                        Xác nhận
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setContribGoalId(null)}>
                        Hủy
                      </Button>
                    </div>
                  </form>
                ) : (
                  <Button size="sm" variant="outline" className="w-full" onClick={() => setContribGoalId(g.id)}>
                    <Target className="w-3.5 h-3.5" /> Góp thêm tiền
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      {/* Recurring Rules */}
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Repeat className="w-5 h-5 text-[#0f2942]" /> Giao dịch định kỳ
            </h2>
            <p className="text-xs text-slate-500">Tự động ghi nhận đúng kỳ và chống tạo trùng ở tầng database.</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setShowRecForm((v) => !v)}>
            <Plus className="w-3.5 h-3.5" /> Thêm định kỳ
          </Button>
        </div>

        {showRecForm && (
          <form onSubmit={saveRecurring} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
            <input type="text" required value={rTitle} onChange={(e) => setRTitle(e.target.value)} placeholder="Tên khoản (vd: Tiền nhà)" className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs" />
            <select value={rDir} onChange={(e) => setRDir(e.target.value as 'income' | 'expense')} className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs">
              <option value="expense">Chi tiêu</option>
              <option value="income">Thu nhập</option>
            </select>
            <input type="text" inputMode="numeric" required value={rAmount} onChange={(e) => setRAmount(e.target.value.replace(/[^\d]/g, ''))} placeholder="Số tiền (₫)" className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs" />
            <select value={rCatId} onChange={(e) => setRCatId(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs">
              {snapshot.categories.filter((c) => c.type === rDir).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <select value={rAccId} onChange={(e) => setRAccId(e.target.value)} className="w-1/2 px-2 py-2 rounded-xl border border-slate-200 bg-white text-xs">
                {snapshot.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select value={rFreq} onChange={(e) => setRFreq(e.target.value as FrequencyType)} className="w-1/2 px-2 py-2 rounded-xl border border-slate-200 bg-white text-xs">
                <option value="monthly">Hàng tháng</option>
                <option value="weekly">Hàng tuần</option>
                <option value="yearly">Hàng năm</option>
              </select>
            </div>
            <div className="flex gap-2">
              <input type="date" required value={rDue} onChange={(e) => setRDue(e.target.value)} className="flex-1 px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs" />
              <Button type="submit" size="sm">
                Lưu
              </Button>
            </div>
          </form>
        )}

        <div className="divide-y divide-slate-100">
          {snapshot.recurringRules.map((r) => (
            <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
              <div>
                <div className={`font-bold ${r.active ? 'text-slate-900' : 'text-slate-400 line-through'}`}>{r.title}</div>
                <div className="text-slate-500">Kỳ tới: {formatDateVi(r.nextDueDate)}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`font-bold tabular-nums ${r.direction === 'income' ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {formatVND(r.amount)}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/recurring/${r.id}`, { method: 'PATCH' });
                    await onRefresh();
                  }}
                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer"
                >
                  {r.active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/recurring/${r.id}`, { method: 'DELETE' });
                    await onRefresh();
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
