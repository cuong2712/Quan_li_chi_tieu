'use client';

import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Bell,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Landmark,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Unlink,
} from 'lucide-react';
import {
  BANK_STATUS_LABELS,
  formatDateTimeVi,
  formatTimeVi,
  formatVND,
  getCurrentVietnamDate,
  getVietnamDateKey,
  TX_SOURCE_LABELS,
  TX_STATUS_LABELS,
} from '@frontend/lib/format';
import { AlertSettings, FinanceSnapshot } from '@shared/types';
import { Badge, Button, Card } from '../ui/primitives';

interface SettingsTabProps {
  snapshot: FinanceSnapshot;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function SettingsTab({ snapshot, onRefresh, onLogout }: SettingsTabProps) {
  const [sepayConfigured, setSepayConfigured] = useState(false);
  const [webhookConfigured, setWebhookConfigured] = useState(false);
  const [showConnectForm, setShowConnectForm] = useState(false);
  const [apiTokenInput, setApiTokenInput] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankError, setBankError] = useState('');
  const [bankInfo, setBankInfo] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<AlertSettings>(snapshot.profile.alertSettings);

  useEffect(() => {
    setAlerts(snapshot.profile.alertSettings);
  }, [snapshot.profile.alertSettings]);

  useEffect(() => {
    fetch('/api/banks/supported')
      .then((r) => r.json())
      .then((data) => {
        setSepayConfigured(Boolean(data.configured));
        setWebhookConfigured(Boolean(data.webhookConfigured));
      })
      .catch(() => undefined);
  }, []);

  async function handleConnectSePay(e: React.FormEvent) {
    e.preventDefault();
    setBankError('');
    setBankInfo('');
    setBusyId('connect');
    try {
      const res = await fetch('/api/banks/sepay/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiToken: apiTokenInput.trim() || undefined,
          bankAccountNumber: bankAccountNumber.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể kết nối SePay.');
      setApiTokenInput('');
      setShowConnectForm(false);
      const sum = data.syncSummary;
      setBankInfo(
        sum
          ? `Kết nối SePay thành công! Nhận ${sum.fetchedCount} giao dịch, thêm mới ${sum.insertedCount}, bỏ qua trùng ${sum.skippedDuplicateCount}.`
          : 'Kết nối SePay thành công!'
      );
      await onRefresh();
    } catch (err) {
      setBankError(err instanceof Error ? err.message : 'Lỗi kết nối SePay');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSyncNow(connectionId: string) {
    setBankError('');
    setBankInfo('');
    setBusyId(connectionId);
    try {
      const res = await fetch(`/api/banks/${connectionId}/sync`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Đồng bộ thất bại.');
      const sum = data.syncSummary;
      setBankInfo(
        `Đồng bộ hoàn tất: nhận ${sum.fetchedCount} bản ghi, thêm mới ${sum.insertedCount}, cập nhật ${sum.updatedCount}, bỏ qua trùng ${sum.skippedDuplicateCount}.`
      );
      await onRefresh();
    } catch (err) {
      setBankError(err instanceof Error ? err.message : 'Lỗi đồng bộ');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDisconnect(connectionId: string) {
    const ok = window.confirm('Ngắt kết nối SePay này? Dữ liệu giao dịch đã đồng bộ sẽ được giữ lại.');
    if (!ok) return;
    setBusyId(connectionId);
    try {
      const res = await fetch(`/api/banks/${connectionId}/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deleteSyncedData: false }),
      });
      if (res.ok) await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function saveAlertSettings(next: AlertSettings) {
    setAlerts(next);
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alertSettings: next }),
    });
    await onRefresh();
  }

  function buildAllTxExportRows() {
    const catMap = Object.fromEntries(snapshot.categories.map((c) => [c.id, c]));
    const accMap = Object.fromEntries(snapshot.accounts.map((a) => [a.id, a]));
    return snapshot.transactions.map((tx) => ({
      'Thời gian': `${getVietnamDateKey(tx.occurredAt)} ${formatTimeVi(tx.occurredAt)}`,
      'Loại': tx.direction === 'income' ? 'Thu nhập' : tx.direction === 'expense' ? 'Chi tiêu' : 'Chuyển ví',
      'Danh mục': tx.categoryId ? catMap[tx.categoryId]?.name || '' : tx.direction === 'transfer' ? 'Chuyển nội bộ' : 'Chưa phân loại',
      'Tài khoản': accMap[tx.accountId]?.name || '',
      'Số tiền (VND)': tx.amount,
      'Nguồn': TX_SOURCE_LABELS[tx.sourceKind],
      'Trạng thái': TX_STATUS_LABELS[tx.status],
      'Mô tả': tx.description,
      'Ghi chú': tx.userNote,
    }));
  }

  function exportAllXlsx() {
    const ws = XLSX.utils.json_to_sheet(buildAllTxExportRows());
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'TatCaGiaoDich');
    XLSX.writeFile(wb, `MyFinance_TatCaGiaoDich_${getCurrentVietnamDate()}.xlsx`);
  }

  function exportAllCsv() {
    const ws = XLSX.utils.json_to_sheet(buildAllTxExportRows());
    const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MyFinance_TatCaGiaoDich_${getCurrentVietnamDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportBackupJson() {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MyFinance_Backup_${getCurrentVietnamDate()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      {/* 1. TRANG TÀI KHOẢN NGÂN HÀNG (SePay Open Banking) */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <Landmark className="w-5 h-5 text-blue-700" /> Tài khoản ngân hàng (SePay)
            </h2>
            <p className="text-xs text-slate-500">
              Nhà cung cấp: <strong>SePay (my.sepay.vn)</strong> •{' '}
              {sepayConfigured ? (
                <span className="text-emerald-700 font-semibold">Đã cấu hình API Token trên server</span>
              ) : (
                <span className="text-amber-700 font-semibold">Chưa cấu hình API Token mặc định trên server</span>
              )}{' '}
              • Webhook: {webhookConfigured ? 'Đã bật Apikey' : 'Chưa đặt Apikey'}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setShowConnectForm((v) => !v)}>
            + Liên kết SePay
          </Button>
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            Bạn liên kết tài khoản BIDV/ngân hàng trên <strong>my.sepay.vn</strong> bằng xác thực OTP chính thức, sau đó tạo{' '}
            <strong>API Token</strong>. Website mã hóa token bằng AES-256-GCM phía máy chủ và tuyệt đối{' '}
            <strong>không</strong> bao giờ hỏi mật khẩu Internet Banking hay OTP của bạn.
          </div>
        </div>

        {showConnectForm && (
          <form onSubmit={handleConnectSePay} className="p-4 rounded-2xl bg-blue-50/60 border border-blue-200 space-y-3">
            <div className="text-xs font-bold text-slate-900">Kết nối tài khoản ngân hàng qua SePay</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  SePay API Token {sepayConfigured ? '(Để trống nếu dùng token trong .env.local)' : '(Bắt buộc)'}
                </label>
                <input
                  type="password"
                  required={!sepayConfigured}
                  value={apiTokenInput}
                  onChange={(e) => setApiTokenInput(e.target.value)}
                  placeholder="Dán API Token từ my.sepay.vn..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Số tài khoản cần ưu tiên (tùy chọn, vd: 039718179)
                </label>
                <input
                  type="text"
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  placeholder="vd: 039718179"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-600">
                Webhook URL để nhận biến động realtime: <code>/api/webhooks/sepay</code> (Header: <code>Authorization: Apikey ...</code>)
              </span>
              <Button type="submit" size="sm" disabled={busyId === 'connect'}>
                {busyId === 'connect' ? 'Đang kiểm tra & đồng bộ...' : 'Kết nối & Đồng bộ ngay'}
              </Button>
            </div>
          </form>
        )}

        {bankError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{bankError}</span>
          </div>
        )}

        {bankInfo && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{bankInfo}</span>
          </div>
        )}

        {snapshot.bankConnections.length === 0 ? (
          <div className="py-5 text-center text-xs text-slate-400">
            Chưa có kết nối SePay nào. Bạn có thể bấm <strong>+ Liên kết SePay</strong> hoặc dùng tính năng{' '}
            <strong>Nhập CSV/XLSX</strong> trong tab Giao dịch.
          </div>
        ) : (
          <div className="space-y-3">
            {snapshot.bankConnections.map((conn) => {
              const st = BANK_STATUS_LABELS[conn.status];
              const linkedAccs = snapshot.accounts.filter((a) => a.bankConnectionId === conn.id);
              return (
                <div key={conn.id} className="p-4 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{conn.bankName}</span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      {conn.status !== 'revoked' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === conn.id}
                          onClick={() => handleSyncNow(conn.id)}
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${busyId === conn.id ? 'animate-spin' : ''}`} /> Đồng bộ ngay
                        </Button>
                      )}
                      {conn.status !== 'revoked' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busyId === conn.id}
                          onClick={() => handleDisconnect(conn.id)}
                          className="text-rose-600 hover:bg-rose-50"
                        >
                          <Unlink className="w-3.5 h-3.5" /> Ngắt kết nối
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="text-xs text-slate-500">
                    Lần đồng bộ gần nhất: <strong>{formatDateTimeVi(conn.lastSyncedAt)}</strong>
                    {conn.lastErrorMessage && (
                      <div className="text-rose-600 mt-1">Lỗi gần nhất: {conn.lastErrorMessage}</div>
                    )}
                  </div>
                  {linkedAccs.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {linkedAccs.map((a) => (
                        <div key={a.id} className="px-3 py-2 rounded-xl bg-slate-50 text-xs flex justify-between">
                          <span className="font-semibold text-slate-800">
                            {a.name}
                            {a.maskedAccountNumber && !a.name.includes(a.maskedAccountNumber)
                              ? ` (${a.maskedAccountNumber})`
                              : ''}
                          </span>
                          <span className="font-bold tabular-nums">{formatVND(a.displayBalance)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {snapshot.syncRuns.length > 0 && (
          <div className="pt-2">
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">Lịch sử các lần đồng bộ</h3>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs max-h-48 overflow-y-auto">
              {snapshot.syncRuns.map((run) => (
                <div key={run.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">{run.triggerType}</span> • {formatDateTimeVi(run.startedAt)}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={run.status === 'success' ? 'emerald' : run.status === 'failed' ? 'rose' : 'amber'}>
                      {run.status}
                    </Badge>
                    <span className="text-slate-500">
                      +{run.insertedCount} mới / {run.updatedCount} cập nhật / {run.skippedDuplicateCount} trùng
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* 2. Thông báo & Cảnh báo */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Bell className="w-5 h-5 text-amber-600" /> Cảnh báo & Thông báo
          </h2>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await fetch('/api/settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'read_all_notifications' }),
              });
              await onRefresh();
            }}
          >
            Đánh dấu đã đọc
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {(
            [
              ['budget80', 'Cảnh báo chạm 80% ngân sách'],
              ['budget100', 'Cảnh báo vượt 100% ngân sách'],
              ['anomaly', 'Cảnh báo chi tiêu tăng bất thường (>50%)'],
              ['recurringDue', 'Nhắc giao dịch định kỳ'],
              ['syncError', 'Cảnh báo lỗi đồng bộ ngân hàng'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between cursor-pointer">
              <span className="font-medium text-slate-800">{label}</span>
              <input
                type="checkbox"
                checked={Boolean(alerts[key])}
                onChange={() => saveAlertSettings({ ...alerts, [key]: !alerts[key] })}
                className="w-4 h-4 accent-[#0f2942]"
              />
            </label>
          ))}
        </div>

        {snapshot.notifications.length > 0 && (
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {snapshot.notifications.map((n) => (
              <div
                key={n.id}
                className={`p-3 rounded-xl border text-xs ${
                  n.isRead ? 'bg-white border-slate-100 text-slate-600' : 'bg-blue-50/50 border-blue-200 text-slate-900'
                }`}
              >
                <div className="font-bold">{n.title}</div>
                <div className="mt-0.5">{n.message}</div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* 3. Xuất CSV/XLSX, Sao lưu, iPhone PWA & Đăng xuất */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5 space-y-2.5">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-blue-700" /> Cài lên Màn hình chính iPhone (PWA)
          </h3>
          <ol className="text-xs text-slate-600 space-y-1.5 list-decimal list-inside">
            <li>Mở địa chỉ website HTTPS của bạn bằng <strong>Safari</strong> trên iPhone.</li>
            <li>Chạm nút <strong>Chia sẻ (Share)</strong> ở thanh dưới cùng.</li>
            <li>Chọn <strong>Thêm vào Màn hình chính (Add to Home Screen)</strong>.</li>
            <li>Mở biểu tượng <strong>My Finance</strong> để sử dụng toàn màn hình như app.</li>
          </ol>
        </Card>

        <Card className="p-4 sm:p-5 flex flex-col justify-between space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Xuất CSV / XLSX, Sao lưu & Tài khoản</h3>
            <p className="text-xs text-slate-500 mt-1">
              Đang đăng nhập: <strong>{snapshot.profile.email}</strong> ({snapshot.storageMode === 'supabase' ? 'Supabase PostgreSQL + RLS' : 'SQLite cục bộ'})
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={exportAllXlsx}>
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" /> Xuất Excel (.xlsx)
            </Button>
            <Button size="sm" variant="outline" onClick={exportAllCsv}>
              <Download className="w-3.5 h-3.5" /> Xuất CSV (.csv)
            </Button>
            <Button size="sm" variant="outline" onClick={exportBackupJson}>
              Sao lưu JSON
            </Button>
            <Button size="sm" variant="danger" onClick={onLogout}>
              <LogOut className="w-3.5 h-3.5" /> Đăng xuất
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
