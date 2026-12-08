import { BankConnectionStatus, TransactionSourceKind, TransactionStatus } from '@shared/types';
import {
  formatVietnamDate,
  formatVietnamDateTime,
  formatVietnamTime,
  getCurrentVietnamDate,
  getCurrentVietnamMonth,
  getVietnamDateKey,
  getVietnamMonthKey,
  normalizeVietnamIso,
  pad2,
  parseVietnamTimestampMs,
  shiftMonthStr,
  toVietnamDatetimeInput,
} from '@shared/finance/datetime';

export {
  formatVietnamTime as formatTimeVi,
  getCurrentVietnamDate,
  getVietnamDateKey,
  getVietnamMonthKey,
  normalizeVietnamIso,
  pad2,
  parseVietnamTimestampMs,
  shiftMonthStr,
  toVietnamDatetimeInput,
};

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

export function getCurrentMonth(): string {
  return getCurrentVietnamMonth();
}

export function getLocalDatetimeInput(): string {
  return toVietnamDatetimeInput();
}

export function formatDateTimeVi(iso: string | null | undefined): string {
  return formatVietnamDateTime(iso);
}

export function formatDateVi(iso: string | null | undefined): string {
  return formatVietnamDate(iso);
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
