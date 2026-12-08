'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Landmark,
  Link2,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ACCOUNT_TYPE_LABELS,
  formatDateTimeVi,
  formatDateVi,
  formatTimeVi,
  formatVND,
  getVietnamDateKey,
  parseVietnamTimestampMs,
  TX_SOURCE_LABELS,
  TX_STATUS_LABELS,
} from '@frontend/lib/format';
import {
  AccountType,
  AccountView,
  FinanceSnapshot,
  Transaction,
  TransactionDirection,
  TransactionSourceKind,
  TransactionStatus,
} from '@shared/types';
import { IconBadge } from '../ui/IconBadge';
import { Badge, Button, Card } from '../ui/primitives';

interface TransactionsTabProps {
  snapshot: FinanceSnapshot;
  onEditTx: (tx: Transaction) => void;
  onOpenImport: () => void;
  onRefresh: () => Promise<void>;
}

export function TransactionsTab({ snapshot, onEditTx, onOpenImport, onRefresh }: TransactionsTabProps) {
  const [search, setSearch] = useState('');
  const [dirFilter, setDirFilter] = useState<'all' | TransactionDirection>('all');
  const [accFilter, setAccFilter] = useState('all');
  const [catFilter, setCatFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | TransactionSourceKind>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TransactionStatus>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<'date_desc' | 'amount_desc' | 'amount_asc'>('date_desc');

  // Account creation & balance adjustment
  const [showAccForm, setShowAccForm] = useState(false);
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('cash');
  const [accInit, setAccInit] = useState('0');
  const [adjustingAcc, setAdjustingAcc] = useState<AccountView | null>(null);
  const [adjustTarget, setAdjustTarget] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [busy, setBusy] = useState(false);

  const catMap = useMemo(() => Object.fromEntries(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);
  const accMap = useMemo(() => Object.fromEntries(snapshot.accounts.map((a) => [a.id, a])), [snapshot.accounts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = snapshot.transactions.filter((tx) => {
      if (dirFilter !== 'all' && tx.direction !== dirFilter) return false;
      if (accFilter !== 'all' && tx.accountId !== accFilter && tx.toAccountId !== accFilter) return false;
      if (catFilter === 'unclassified' && tx.categoryId !== null) return false;
      if (catFilter !== 'all' && catFilter !== 'unclassified' && tx.categoryId !== catFilter) return false;
      if (sourceFilter !== 'all' && tx.sourceKind !== sourceFilter) return false;
      if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
      const d = getVietnamDateKey(tx.occurredAt);
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      if (q) {
        const catName = tx.categoryId ? catMap[tx.categoryId]?.name.toLowerCase() || '' : 'chưa phân loại';
        const accNameStr = accMap[tx.accountId]?.name.toLowerCase() || '';
        const text = `${tx.description} ${tx.userNote} ${tx.counterpartyName || ''} ${catName} ${accNameStr}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'amount_desc') return [...list].sort((a, b) => b.amount - a.amount);
    if (sortBy === 'amount_asc') return [...list].sort((a, b) => a.amount - b.amount);
    return [...list].sort((a, b) => parseVietnamTimestampMs(b.occurredAt) - parseVietnamTimestampMs(a.occurredAt));
  }, [snapshot.transactions, dirFilter, accFilter, catFilter, sourceFilter, statusFilter, dateFrom, dateTo, search, sortBy, catMap, accMap]);

  const groupedByDate = useMemo(() => {
    const map: Record<string, Transaction[]> = {};
    for (const tx of filtered) {
      const day = getVietnamDateKey(tx.occurredAt);
      if (!map[day]) map[day] = [];
      map[day].push(tx);
    }
    return Object.entries(map);
  }, [filtered]);

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: accName,
          type: accType,
          initialBalance: Number(accInit) || 0,
        }),
      });
      if (res.ok) {
        setAccName('');
        setAccInit('0');
        setShowAccForm(false);
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleAdjustBalance(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustingAcc) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/accounts/${adjustingAcc.id}/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetBalance: Number(adjustTarget.replace(/[^\d-]/g, '')) || 0,
          reason: adjustReason,
        }),
      });
      if (res.ok) {
        setAdjustingAcc(null);
        setAdjustTarget('');
        setAdjustReason('');
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteManual(tx: Transaction) {
    if (!window.confirm(`Xóa giao dịch "${tx.description || formatVND(tx.amount)}"?`)) return;
    const res = await fetch(`/api/transactions/${tx.id}`, { method: 'DELETE' });
    if (res.ok) await onRefresh();
  }

  return (
    <div className="space-y-4">
      {/* Accounts & Reconciliation Strip */}
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">Tài khoản & Nguồn tiền</h2>
            <p className="text-xs text-slate-500">
              Phân tách rõ số dư ngân hàng cung cấp, số dư tính toán và tiền mặt thủ công.
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={onOpenImport}>
              <Upload className="w-3.5 h-3.5" /> Nhập CSV/XLSX
            </Button>
            <Button size="sm" onClick={() => setShowAccForm((v) => !v)}>
              <Plus className="w-3.5 h-3.5" /> Thêm ví thủ công
            </Button>
          </div>
        </div>

        {showAccForm && (
          <form onSubmit={handleCreateAccount} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tên tài khoản</label>
              <input
                type="text"
                required
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                placeholder="vd: Ví tiền mặt, Ví MoMo..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Loại</label>
              <select
                value={accType}
                onChange={(e) => setAccType(e.target.value as AccountType)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
              >
                <option value="cash">Tiền mặt</option>
                <option value="bank">Ngân hàng (thủ công)</option>
                <option value="ewallet">Ví điện tử</option>
                <option value="savings">Tiết kiệm</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Số dư ban đầu (₫)</label>
              <input
                type="number"
                value={accInit}
                onChange={(e) => setAccInit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs tabular-nums"
              />
            </div>
            <Button type="submit" size="sm" disabled={busy}>
              Lưu tài khoản
            </Button>
          </form>
        )}

        {adjustingAcc && (
          <form onSubmit={handleAdjustBalance} className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
            <div className="sm:col-span-1">
              <div className="text-xs font-bold text-amber-900">Điều chỉnh: {adjustingAcc.name}</div>
              <div className="text-[11px] text-amber-800">Hiện tại: {formatVND(adjustingAcc.computedBalance)}</div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-amber-900 mb-1">Số dư thực tế mới (₫)</label>
              <input
                type="number"
                required
                value={adjustTarget}
                onChange={(e) => setAdjustTarget(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-amber-300 bg-white text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-amber-900 mb-1">Lý do điều chỉnh</label>
              <input
                type="text"
                required
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="vd: Kiểm kê tiền mặt cuối tuần"
                className="w-full px-3 py-1.5 rounded-xl border border-amber-300 bg-white text-xs"
              />
            </div>
            <div className="flex gap-1.5">
              <Button type="submit" size="sm" disabled={busy}>
                Xác nhận
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAdjustingAcc(null)}>
                Hủy
              </Button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {snapshot.accounts.map((acc) => (
            <div
              key={acc.id}
              onClick={() => setAccFilter(accFilter === acc.id ? 'all' : acc.id)}
              className={`p-3.5 rounded-2xl border transition cursor-pointer ${
                accFilter === acc.id ? 'border-blue-600 bg-blue-50/40 ring-1 ring-blue-600' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-[11px] font-semibold text-slate-500">
                  {ACCOUNT_TYPE_LABELS[acc.type]} {acc.maskedAccountNumber || ''}
                </span>
                {acc.reconciliationStatus === 'reconciled' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                )}
              </div>
              <div className="text-sm font-bold text-slate-900 truncate">{acc.name}</div>
              <div className="text-base font-extrabold tabular-nums text-[#0f2942] mt-0.5">
                {formatVND(acc.displayBalance)}
              </div>
              <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-100 text-[10px] text-slate-500">
                <span>{acc.sourceKind === 'bank_synced' ? `Bank sync: ${formatDateTimeVi(acc.providerBalanceUpdatedAt)}` : 'Tính từ sổ cái'}</span>
                {acc.sourceKind === 'manual' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAdjustingAcc(acc);
                      setAdjustTarget(String(Math.round(acc.computedBalance)));
                    }}
                    className="text-blue-700 font-semibold hover:underline cursor-pointer"
                  >
                    Điều chỉnh
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Search & Multi-Filters */}
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mô tả, đối tác, ghi chú..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm"
            />
          </div>
          <select value={dirFilter} onChange={(e) => setDirFilter(e.target.value as 'all' | TransactionDirection)} className="px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white">
            <option value="all">Mọi loại giao dịch</option>
            <option value="expense">Chi tiêu</option>
            <option value="income">Thu nhập</option>
            <option value="transfer">Chuyển khoản nội bộ</option>
          </select>
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white">
            <option value="all">Mọi danh mục</option>
            <option value="unclassified">Chưa phân loại</option>
            {snapshot.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.type === 'income' ? 'Thu' : 'Chi'})
              </option>
            ))}
          </select>
          <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as 'all' | TransactionSourceKind)} className="px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white">
            <option value="all">Mọi nguồn dữ liệu</option>
            <option value="bank_api">Ngân hàng API</option>
            <option value="manual">Nhập tay</option>
            <option value="csv_import">Nhập CSV/XLSX</option>
            <option value="recurring">Định kỳ</option>
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | TransactionStatus)} className="px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white">
            <option value="all">Mọi trạng thái</option>
            <option value="posted">Đã hạch toán</option>
            <option value="pending">Đang chờ</option>
            <option value="refunded">Hoàn tiền</option>
            <option value="cancelled">Đã hủy</option>
            <option value="adjusted">Điều chỉnh</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-200" />
            <span>→</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-200" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-500">Sắp xếp:</span>
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="px-2 py-1 rounded-lg border border-slate-200 bg-white">
              <option value="date_desc">Mới nhất</option>
              <option value="amount_desc">Số tiền cao → thấp</option>
              <option value="amount_asc">Số tiền thấp → cao</option>
            </select>
          </div>
        </div>

        {/* Transaction List */}
        {groupedByDate.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">
            Chưa có giao dịch nào khớp bộ lọc. Nhấn nút <strong>+</strong> bên dưới để thêm giao dịch thủ công hoặc liên kết ngân hàng.
          </div>
        ) : (
          <div className="space-y-3">
            {groupedByDate.map(([day, items]) => (
              <div key={day} className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
                  {formatDateVi(day)} ({items.length} giao dịch)
                </div>
                <div className="divide-y divide-slate-100">
                  {items.map((tx) => {
                    const cat = tx.categoryId ? catMap[tx.categoryId] : null;
                    const acc = accMap[tx.accountId];
                    const toAcc = tx.toAccountId ? accMap[tx.toAccountId] : null;
                    return (
                      <div key={tx.id} className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70">
                        <div className="flex items-center gap-3 min-w-0">
                          <IconBadge
                            icon={tx.direction === 'transfer' ? 'wallet' : cat?.icon || 'tag'}
                            color={tx.direction === 'transfer' ? '#0f2942' : cat?.color || '#94a3b8'}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-slate-900 truncate">
                                {tx.direction === 'transfer'
                                  ? `${acc?.name || '?'} → ${toAcc?.name || '?'}`
                                  : tx.description || cat?.name || 'Giao dịch'}
                              </span>
                              {tx.sourceKind === 'bank_api' && (
                                <Badge tone="blue">
                                  <Landmark className="w-3 h-3" /> {TX_SOURCE_LABELS[tx.sourceKind]}
                                </Badge>
                              )}
                              {tx.status !== 'posted' && (
                                <Badge tone={tx.status === 'pending' ? 'amber' : 'slate'}>{TX_STATUS_LABELS[tx.status]}</Badge>
                              )}
                              {tx.needsReview && <Badge tone="amber">Cần kiểm tra</Badge>}
                              {tx.isSuspectedDuplicate && <Badge tone="rose">Nghi trùng</Badge>}
                              {tx.linkedToTxId && (
                                <Badge tone="slate">
                                  <Link2 className="w-3 h-3" /> Đã đối chiếu
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 mt-0.5">
                              <span
                                className="inline-flex items-center gap-1 font-semibold text-slate-700 tabular-nums"
                                title={`Thời gian giao dịch thực tế: ${formatDateTimeVi(tx.occurredAt)}`}
                              >
                                <Clock className="w-3 h-3 text-slate-400" />
                                {formatTimeVi(tx.occurredAt)}
                              </span>
                              <span>•</span>
                              <span>{cat?.name || (tx.direction === 'transfer' ? 'Chuyển nội bộ' : 'Chưa phân loại')}</span>
                              <span>•</span>
                              <span>{acc?.name}</span>
                              {tx.counterpartyName ? <span>• {tx.counterpartyName}</span> : null}
                              {tx.providerSyncedAt ? (
                                <span className="text-slate-400">• Đồng bộ lúc {formatDateTimeVi(tx.providerSyncedAt)}</span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`text-sm font-extrabold tabular-nums ${
                              tx.linkedToTxId || tx.status === 'cancelled'
                                ? 'line-through text-slate-400'
                                : tx.direction === 'income'
                                ? 'text-emerald-700'
                                : tx.direction === 'transfer'
                                ? 'text-[#0f2942]'
                                : 'text-rose-600'
                            }`}
                          >
                            {tx.direction === 'income' ? '+' : tx.direction === 'transfer' ? '' : '-'}
                            {formatVND(tx.amount)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onEditTx(tx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
                            title="Chi tiết / Sửa"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          {tx.sourceKind !== 'bank_api' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteManual(tx)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Xóa giao dịch thủ công"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
