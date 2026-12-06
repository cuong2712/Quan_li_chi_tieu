import { BankConnectionStatus, TransactionSourceKind, TransactionStatus } from '@shared/types';

export function formatVND(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return 'Cần đối chiếu';
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`;
}

export function formatCompactVND(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1).replace('.', ',')} tỷ`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1).replace('.', ',')} tr`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return `${sign}${Math.round(abs)}`;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getCurrentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export function shiftMonthStr(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export function getLocalDatetimeInput(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDateTimeVi(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDateVi(iso: string | null | undefined): string {
  if (!iso) return '—';
  const part = iso.slice(0, 10);
  const [y, m, d] = part.split('-');
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

export const BANK_STATUS_LABELS: Record<BankConnectionStatus, { label: string; tone: 'slate' | 'amber' | 'blue' | 'emerald' | 'rose' }> = {
  disconnected: { label: 'Chưa kết nối', tone: 'slate' },
  pending_auth: { label: 'Đang chờ ủy quyền', tone: 'amber' },
  syncing: { label: 'Đang đồng bộ', tone: 'blue' },
  connected: { label: 'Đã kết nối', tone: 'emerald' },
  reauth_required: { label: 'Cần xác thực lại', tone: 'amber' },
  error: { label: 'Lỗi kết nối', tone: 'rose' },
  revoked: { label: 'Đã ngắt kết nối', tone: 'slate' },
};

export const TX_STATUS_LABELS: Record<TransactionStatus, string> = {
  pending: 'Đang chờ',
  posted: 'Đã hạch toán',
  cancelled: 'Đã hủy',
  refunded: 'Hoàn tiền',
  adjusted: 'Điều chỉnh',
};

export const TX_SOURCE_LABELS: Record<TransactionSourceKind, string> = {
  manual: 'Nhập tay',
  bank_api: 'Ngân hàng API',
  csv_import: 'Nhập CSV/XLSX',
  recurring: 'Định kỳ',
};

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  cash: 'Tiền mặt',
  bank: 'Ngân hàng',
  ewallet: 'Ví điện tử',
  savings: 'Tiết kiệm',
};
