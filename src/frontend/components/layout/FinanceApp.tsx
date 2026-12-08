'use client';

import React, { useCallback, useState } from 'react';
import {
  BarChart3,
  Bell,
  LayoutDashboard,
  ListOrdered,
  PiggyBank,
  Plus,
  Settings,
  Wallet,
} from 'lucide-react';
import { FinanceSnapshot, Transaction, TransactionDirection } from '@shared/types';
import { AuthView } from '../auth/AuthView';
import { BudgetsTab } from '../budgets/BudgetsTab';
import { CsvImportModal } from '../transactions/CsvImportModal';
import { DashboardTab } from '../dashboard/DashboardTab';
import { ReportsTab } from '../reports/ReportsTab';
import { SettingsTab } from '../settings/SettingsTab';
import { TransactionSheet } from '../transactions/TransactionSheet';
import { TransactionsTab } from '../transactions/TransactionsTab';

type TabKey = 'overview' | 'transactions' | 'budgets' | 'reports' | 'settings';

interface FinanceAppProps {
  initialSnapshot: FinanceSnapshot | null;
  signupDisabled: boolean;
}

const NAV_ITEMS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'overview', label: 'Tổng quan', icon: LayoutDashboard },
  { key: 'transactions', label: 'Giao dịch', icon: ListOrdered },
  { key: 'budgets', label: 'Ngân sách', icon: PiggyBank },
  { key: 'reports', label: 'Báo cáo', icon: BarChart3 },
  { key: 'settings', label: 'Cài đặt', icon: Settings },
];

export function FinanceApp({ initialSnapshot, signupDisabled }: FinanceAppProps) {
  const [snapshot, setSnapshot] = useState<FinanceSnapshot | null>(initialSnapshot);
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [txSheetOpen, setTxSheetOpen] = useState(false);
  const [txDefaultDir, setTxDefaultDir] = useState<TransactionDirection>('expense');
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [csvImportOpen, setCsvImportOpen] = useState(false);

  const refreshSnapshot = useCallback(async (throwOnError = false) => {
    const res = await fetch('/api/bootstrap', { cache: 'no-store' });
    if (res.status === 401) {
      setSnapshot(null);
      if (throwOnError) {
        throw new Error('Phiên đăng nhập chưa được kích hoạt. Nếu bạn vừa đăng ký, vui lòng xác nhận email rồi đăng nhập lại.');
      }
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as FinanceSnapshot;
      setSnapshot(data);
      return;
    }
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    if (throwOnError) {
      throw new Error(errData.error || 'Không thể kết nối cơ sở dữ liệu.');
    }
  }, []);

  if (!snapshot) {
    return <AuthView signupDisabled={signupDisabled} onAuthenticated={() => refreshSnapshot(true)} />;
  }

  const unreadCount = snapshot.notifications.filter((n) => !n.isRead).length;

  function openQuickAdd(dir: TransactionDirection = 'expense') {
    setEditingTx(null);
    setTxDefaultDir(dir);
    setTxSheetOpen(true);
  }

  async function handleSyncBank(connectionId: string) {
    const res = await fetch(`/api/banks/${connectionId}/sync`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      if (data.snapshot) setSnapshot(data.snapshot);
      else await refreshSnapshot();
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    setSnapshot(null);
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 p-4 justify-between no-print">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2 mb-6">
            <div className="w-10 h-10 rounded-2xl bg-[#0f2942] text-white flex items-center justify-center shadow-sm">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-extrabold text-slate-900">My Finance</div>
              <div className="text-[11px] text-slate-500">Personal • VND</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openQuickAdd('expense')}
            className="w-full py-3 px-4 rounded-2xl bg-[#0f2942] hover:bg-[#163a5c] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm mb-5 cursor-pointer"
          >
            <Plus className="w-5 h-5" /> Ghi thu chi nhanh
          </button>

          <nav className="space-y-1">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-between transition cursor-pointer ${
                  activeTab === key ? 'bg-blue-50 text-[#0f2942]' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" /> {label}
                </span>
                {key === 'settings' && unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                    {unreadCount}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
          <div className="font-bold text-slate-800 truncate">{snapshot.profile.displayName}</div>
          <div className="text-[11px] text-slate-500 truncate">{snapshot.profile.email}</div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Mobile Header */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 py-3 pt-safe flex items-center justify-between lg:hidden no-print">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#0f2942] text-white flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </div>
            <span className="font-extrabold text-sm text-slate-900">My Finance Personal</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className="relative p-2 rounded-xl hover:bg-slate-100 text-slate-700 cursor-pointer"
            aria-label="Thông báo"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />
            )}
          </button>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto p-3.5 sm:p-6 pb-28 lg:pb-10">
          {activeTab === 'overview' && (
            <DashboardTab
              snapshot={snapshot}
              onQuickAdd={openQuickAdd}
              onNavigate={setActiveTab}
              onSyncBank={handleSyncBank}
            />
          )}
          {activeTab === 'transactions' && (
            <TransactionsTab
              snapshot={snapshot}
              onEditTx={(tx) => {
                setEditingTx(tx);
                setTxSheetOpen(true);
              }}
              onOpenImport={() => setCsvImportOpen(true)}
              onRefresh={refreshSnapshot}
            />
          )}
          {activeTab === 'budgets' && <BudgetsTab snapshot={snapshot} onRefresh={refreshSnapshot} />}
          {activeTab === 'reports' && <ReportsTab snapshot={snapshot} />}
          {activeTab === 'settings' && (
            <SettingsTab snapshot={snapshot} onRefresh={refreshSnapshot} onLogout={handleLogout} />
          )}
        </main>
      </div>

      {/* Floating Quick-Add Button for Mobile One-Hand Operation */}
      <button
        type="button"
        onClick={() => openQuickAdd('expense')}
        className="lg:hidden fixed right-4 bottom-20 z-40 w-14 h-14 rounded-full bg-[#0f2942] hover:bg-[#163a5c] text-white shadow-xl flex items-center justify-center active:scale-95 transition cursor-pointer no-print"
        aria-label="Thêm giao dịch"
      >
        <Plus className="w-7 h-7" />
      </button>

      {/* Bottom 5-tab Mobile Navigation Bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-1 pt-1.5 pb-safe grid grid-cols-5 no-print">
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-semibold relative cursor-pointer ${
                active ? 'text-[#0f2942]' : 'text-slate-500'
              }`}
            >
              <Icon className={`w-5 h-5 mb-0.5 ${active ? 'text-blue-700' : ''}`} />
              <span className="truncate">{label}</span>
              {key === 'settings' && unreadCount > 0 && (
                <span className="absolute top-1 right-4 w-2 h-2 rounded-full bg-rose-500" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Modals */}
      <TransactionSheet
        open={txSheetOpen}
        onClose={() => {
          setTxSheetOpen(false);
          setEditingTx(null);
        }}
        accounts={snapshot.accounts}
        categories={snapshot.categories}
        allTransactions={snapshot.transactions}
        editingTx={editingTx}
        defaultDirection={txDefaultDir}
        onSaved={refreshSnapshot}
      />

      <CsvImportModal
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        accounts={snapshot.accounts}
        categories={snapshot.categories}
        rules={snapshot.categorizationRules}
        existingTransactions={snapshot.transactions}
        onImported={refreshSnapshot}
      />
    </div>
  );
}
