'use client';

import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, Link2, Lock, TrendingDown, TrendingUp, X } from 'lucide-react';
import { formatDateTimeVi, formatVND, getLocalDatetimeInput, toVietnamDatetimeInput } from '@frontend/lib/format';
import { AccountView, Category, Transaction, TransactionDirection } from '@shared/types';
import { IconBadge } from '../ui/IconBadge';
import { Button } from '../ui/primitives';

interface TransactionSheetProps {
  open: boolean;
  onClose: () => void;
  accounts: AccountView[];
  categories: Category[];
  allTransactions: Transaction[];
  editingTx?: Transaction | null;
  defaultDirection?: TransactionDirection;
  onSaved: () => Promise<void>;
}

const QUICK_CHIPS = [50_000, 100_000, 200_000, 500_000, 1_000_000];

export function TransactionSheet({
  open,
  onClose,
  accounts,
  categories,
  allTransactions,
  editingTx,
  defaultDirection = 'expense',
  onSaved,
}: TransactionSheetProps) {
  const [direction, setDirection] = useState<TransactionDirection>(defaultDirection);
  const [amountInput, setAmountInput] = useState('');
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [occurredAt, setOccurredAt] = useState(getLocalDatetimeInput());
  const [description, setDescription] = useState('');
  const [userNote, setUserNote] = useState('');
  const [needsReview, setNeedsReview] = useState(false);
  const [isSuspectedDuplicate, setIsSuspectedDuplicate] = useState(false);
  const [applyRuleToSimilar, setApplyRuleToSimilar] = useState(false);
  const [linkBankTxId, setLinkBankTxId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isBankOrigin = editingTx?.sourceKind === 'bank_api';

  useEffect(() => {
    if (!open) return;
    setError('');
    setApplyRuleToSimilar(false);
    setLinkBankTxId('');

    if (editingTx) {
      setDirection(editingTx.direction);
      setAmountInput(String(Math.round(editingTx.amount)));
      setAccountId(editingTx.accountId);
      setToAccountId(editingTx.toAccountId || accounts.find((a) => a.id !== editingTx.accountId)?.id || '');
      setCategoryId(editingTx.categoryId || '');
      setOccurredAt(toVietnamDatetimeInput(editingTx.occurredAt));
      setDescription(editingTx.description || '');
      setUserNote(editingTx.userNote || '');
      setNeedsReview(editingTx.needsReview);
      setIsSuspectedDuplicate(editingTx.isSuspectedDuplicate);
    } else {
      setDirection(defaultDirection);
      setAmountInput('');
      const manualFirst = accounts.find((a) => a.sourceKind === 'manual') || accounts[0];
      setAccountId(manualFirst?.id || '');
      setToAccountId(accounts.find((a) => a.id !== manualFirst?.id)?.id || '');
      const firstCat = categories.find((c) => c.type === (defaultDirection === 'income' ? 'income' : 'expense'));
      setCategoryId(firstCat?.id || '');
      setOccurredAt(getLocalDatetimeInput());
      setDescription('');
      setUserNote('');
      setNeedsReview(false);
      setIsSuspectedDuplicate(false);
    }
  }, [open, editingTx, defaultDirection, accounts, categories]);

  useEffect(() => {
    if (!open || direction === 'transfer' || isBankOrigin) return;
    const ok = categories.some((c) => c.id === categoryId && c.type === direction);
    if (!ok) {
      setCategoryId(categories.find((c) => c.type === direction)?.id || '');
    }
  }, [direction, categories, categoryId, open, isBankOrigin]);

  if (!open) return null;

  const numericAmount = Number(amountInput.replace(/[^\d]/g, '')) || 0;
  const filteredCats = categories.filter((c) => c.type === (direction === 'income' ? 'income' : 'expense'));

  // Matching bank transactions for linking manual tx (preventing double count)
  const bankCandidates =
    editingTx && editingTx.sourceKind === 'manual' && !editingTx.linkedToTxId
      ? allTransactions.filter(
          (t) =>
            t.sourceKind === 'bank_api' &&
            t.direction === editingTx.direction &&
            Math.abs(t.amount - editingTx.amount) <= 1000
        )
      : [];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!isBankOrigin && numericAmount <= 0) {
      setError('Vui lòng nhập số tiền lớn hơn 0.');
      return;
    }

    setSaving(true);
    try {
      if (editingTx) {
        const res = await fetch(`/api/transactions/${editingTx.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            categoryId: direction === 'transfer' ? null : categoryId || null,
            userNote,
            needsReview,
            isSuspectedDuplicate,
            applyRuleToSimilar,
            ...(!isBankOrigin
              ? {
                  direction,
                  amount: numericAmount,
                  accountId,
                  toAccountId: direction === 'transfer' ? toAccountId : null,
                  occurredAt,
                  description,
                }
              : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Không thể cập nhật giao dịch.');
      } else {
        const res = await fetch('/api/transactions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            direction,
            amount: numericAmount,
            accountId,
            toAccountId: direction === 'transfer' ? toAccountId : null,
            categoryId: direction === 'transfer' ? null : categoryId || null,
            occurredAt,
            description,
            userNote,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Không thể lưu giao dịch.');
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Có lỗi xảy ra');
    } finally {
      setSaving(false);
    }
  }

  async function handleLinkToBank() {
    if (!editingTx || !linkBankTxId) return;
    setSaving(true);
    try {
      const res = await fetch('/api/transactions/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manualTxId: editingTx.id, bankTxId: linkBankTxId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Không thể liên kết giao dịch.');
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi liên kết');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden pb-safe">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isBankOrigin
                ? 'Chi tiết & Phân loại giao dịch ngân hàng'
                : editingTx
                ? 'Chỉnh sửa giao dịch thủ công'
                : 'Ghi chép giao dịch nhanh'}
            </h3>
            {isBankOrigin && (
              <p className="text-[11px] text-blue-700 flex items-center gap-1 mt-0.5">
                <Lock className="w-3 h-3" /> Dữ liệu gốc ngân hàng được khóa để đảm bảo lịch sử chính xác.
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-4">
          {!isBankOrigin && (
            <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-2xl">
              <button
                type="button"
                onClick={() => setDirection('expense')}
                className={`py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  direction === 'expense' ? 'bg-rose-600 text-white shadow-2xs' : 'text-slate-600'
                }`}
              >
                <TrendingDown className="w-4 h-4" /> Chi tiêu
              </button>
              <button
                type="button"
                onClick={() => setDirection('income')}
                className={`py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  direction === 'income' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-slate-600'
                }`}
              >
                <TrendingUp className="w-4 h-4" /> Thu nhập
              </button>
              <button
                type="button"
                onClick={() => setDirection('transfer')}
                className={`py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  direction === 'transfer' ? 'bg-[#0f2942] text-white shadow-2xs' : 'text-slate-600'
                }`}
              >
                <ArrowRightLeft className="w-4 h-4" /> Chuyển ví
              </button>
            </div>
          )}

          {direction === 'transfer' && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-100 text-blue-900 text-xs">
              Chuyển tiền giữa hai tài khoản của chính bạn <strong>không</strong> tính là chi tiêu hay thu nhập mới.
            </div>
          )}

          {/* Amount */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Số tiền (VNĐ)</label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9.,]*"
                disabled={isBankOrigin}
                value={numericAmount > 0 ? numericAmount.toLocaleString('vi-VN') : ''}
                onChange={(e) => setAmountInput(e.target.value.replace(/[^\d]/g, ''))}
                placeholder="0"
                className={`w-full px-4 py-3 pr-12 text-2xl font-bold tabular-nums rounded-2xl border-2 focus:outline-none disabled:bg-slate-50 ${
                  direction === 'income'
                    ? 'border-emerald-200 focus:border-emerald-600 text-emerald-700'
                    : direction === 'transfer'
                    ? 'border-blue-200 focus:border-blue-600 text-slate-900'
                    : 'border-rose-200 focus:border-rose-600 text-rose-700'
                }`}
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">₫</span>
            </div>
            {!isBankOrigin && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {QUICK_CHIPS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAmountInput(String(numericAmount + c))}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    +{c >= 1_000_000 ? '1tr' : `${c / 1000}k`}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Account */}
          {!isBankOrigin && (
            <div className={`grid gap-3 ${direction === 'transfer' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {direction === 'income' ? 'Nhận vào tài khoản' : direction === 'transfer' ? 'Từ tài khoản' : 'Từ tài khoản'}
                </label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({formatVND(a.displayBalance)})
                    </option>
                  ))}
                </select>
              </div>
              {direction === 'transfer' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Đến tài khoản</label>
                  <select
                    value={toAccountId}
                    onChange={(e) => setToAccountId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    {accounts
                      .filter((a) => a.id !== accountId)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({formatVND(a.displayBalance)})
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Category grid */}
          {direction !== 'transfer' && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-600">
                  {direction === 'income' ? 'Danh mục Khoản Thu' : 'Danh mục Khoản Chi'}
                </label>
                {!categoryId && (
                  <span className="text-[11px] font-semibold text-amber-700">Chưa phân loại</span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1">
                {filteredCats.map((cat) => {
                  const selected = categoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategoryId(cat.id)}
                      className={`p-2 rounded-xl border flex flex-col items-center gap-1 transition cursor-pointer ${
                        selected
                          ? direction === 'income'
                            ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600'
                            : 'border-rose-600 bg-rose-50 ring-1 ring-rose-600'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <IconBadge icon={cat.icon} color={cat.color} size="sm" />
                      <span className="text-[11px] font-medium text-slate-800 text-center line-clamp-1">
                        {cat.name}
                      </span>
                    </button>
                  );
                })}
              </div>
              {editingTx && categoryId && (
                <label className="mt-2.5 flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyRuleToSimilar}
                    onChange={(e) => setApplyRuleToSimilar(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Áp dụng danh mục này cho các giao dịch tương tự trong tương lai
                </label>
              )}
            </div>
          )}

          {/* Date & Description */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Ngày giờ giao dịch</label>
              <input
                type="datetime-local"
                disabled={isBankOrigin}
                value={occurredAt}
                onChange={(e) => setOccurredAt(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {isBankOrigin ? 'Nội dung ngân hàng' : 'Mô tả'}
              </label>
              <input
                type="text"
                disabled={isBankOrigin}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="vd: Ăn trưa, Tiền điện..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm disabled:bg-slate-50"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Ghi chú cá nhân</label>
            <input
              type="text"
              value={userNote}
              onChange={(e) => setUserNote(e.target.value)}
              placeholder="Ghi chú riêng của bạn..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
          </div>

          {editingTx && (
            <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-700">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={needsReview} onChange={(e) => setNeedsReview(e.target.checked)} />
                Cần kiểm tra lại
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isSuspectedDuplicate}
                  onChange={(e) => setIsSuspectedDuplicate(e.target.checked)}
                />
                Nghi ngờ trùng
              </label>
            </div>
          )}

          {/* Link manual tx to bank tx */}
          {bankCandidates.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
              <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <Link2 className="w-4 h-4" /> Đối chiếu với giao dịch ngân hàng (tránh tính 2 lần)
              </div>
              <div className="flex gap-2">
                <select
                  value={linkBankTxId}
                  onChange={(e) => setLinkBankTxId(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                >
                  <option value="">Chọn giao dịch ngân hàng tương ứng...</option>
                  {bankCandidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {formatDateTimeVi(c.occurredAt)} — {formatVND(c.amount)} — {c.description.slice(0, 35)}
                    </option>
                  ))}
                </select>
                <Button type="button" size="sm" variant="secondary" disabled={!linkBankTxId || saving} onClick={handleLinkToBank}>
                  Liên kết
                </Button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {error}
            </div>
          )}

          <Button type="submit" disabled={saving} size="lg" className="w-full">
            {saving ? 'Đang lưu...' : editingTx ? 'Cập nhật giao dịch' : 'Lưu giao dịch'}
          </Button>
        </form>
      </div>
    </div>
  );
}
