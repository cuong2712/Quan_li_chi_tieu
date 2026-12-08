export const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const VIETNAM_OFFSET = '+07:00';

const VN_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: VIETNAM_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function hasTimezoneOffset(value: string): boolean {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim());
}

function formatPartsAsOffsetIso(parts: ReturnType<typeof extractParts>): string {
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${VIETNAM_OFFSET}`;
}

function extractParts(d: Date) {
  const map: Record<string, string> = {};
  for (const part of VN_FORMATTER.formatToParts(d)) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return {
    year: map.year || '1970',
    month: map.month || '01',
    day: map.day || '01',
    hour: map.hour === '24' ? '00' : map.hour || '00',
    minute: map.minute || '00',
    second: map.second || '00',
  };
}

function normalizeTimeFragment(rawTime: string | undefined, fallbackTime: string): string {
  const t = (rawTime || '').trim();
  const match = t.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return fallbackTime;
  const hh = match[1].padStart(2, '0');
  const mm = match[2];
  const ss = (match[3] || '00').padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Chuẩn hóa chuỗi ngày giờ từ SePay, CSV/XLSX hoặc datetime-local về ISO-8601 có múi giờ +07:00.
 * - Giữ nguyên các chuỗi đã có offset (Z hoặc ±HH:MM).
 * - Các chuỗi không có offset được hiểu là giờ địa phương Việt Nam (UTC+7).
 */
export function normalizeVietnamIso(raw: string | null | undefined, fallbackTime = '09:00:00'): string {
  const s = (raw || '').trim();
  if (!s) {
    return formatPartsAsOffsetIso(extractParts(new Date()));
  }

  if (hasTimezoneOffset(s)) {
    const normalized = s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s;
    const ms = Date.parse(normalized);
    if (!Number.isNaN(ms)) return normalized;
  }

  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[ T](.*))?$/);
  if (dmy) {
    const yyyy = dmy[3];
    const mm = dmy[2].padStart(2, '0');
    const dd = dmy[1].padStart(2, '0');
    const time = normalizeTimeFragment(dmy[4], fallbackTime);
    return `${yyyy}-${mm}-${dd}T${time}${VIETNAM_OFFSET}`;
  }

  const ymdOnly = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdOnly) {
    return `${s}T${fallbackTime}${VIETNAM_OFFSET}`;
  }

  const ymdTime = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)$/);
  if (ymdTime) {
    const datePart = `${ymdTime[1]}-${ymdTime[2]}-${ymdTime[3]}`;
    const timePart = normalizeTimeFragment(ymdTime[4], fallbackTime);
    return `${datePart}T${timePart}${VIETNAM_OFFSET}`;
  }

  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    return formatPartsAsOffsetIso(extractParts(new Date(parsed)));
  }

  return s;
}

/**
 * Chuyển chuỗi ngày/giờ sang epoch milliseconds theo chuẩn giờ Việt Nam (nếu thiếu offset).
 */
export function parseVietnamTimestampMs(iso: string | null | undefined): number {
  const s = (iso || '').trim();
  if (!s) return Number.NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.parse(`${s}T00:00:00${VIETNAM_OFFSET}`);
  }
  return Date.parse(normalizeVietnamIso(s));
}

export function getVietnamDateKey(iso: string | null | undefined): string {
  const s = (iso || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = parseVietnamTimestampMs(s);
  if (Number.isNaN(ms)) return s.slice(0, 10);
  const p = extractParts(new Date(ms));
  return `${p.year}-${p.month}-${p.day}`;
}

export function getVietnamMonthKey(iso: string | null | undefined): string {
  const key = getVietnamDateKey(iso);
  return key.slice(0, 7);
}

export function formatVietnamTime(iso: string | null | undefined): string {
  const ms = parseVietnamTimestampMs(iso);
  if (Number.isNaN(ms)) return '--:--';
  const p = extractParts(new Date(ms));
  return `${p.hour}:${p.minute}`;
}

export function formatVietnamDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = parseVietnamTimestampMs(iso);
  if (Number.isNaN(ms)) return iso.slice(0, 16).replace('T', ' ');
  const p = extractParts(new Date(ms));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

export function formatVietnamDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const s = iso.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-');
    return `${d}/${m}/${y}`;
  }
  const key = getVietnamDateKey(s);
  const [y, m, d] = key.split('-');
  return y && m && d ? `${d}/${m}/${y}` : s;
}

export function toVietnamDatetimeInput(iso?: string | null): string {
  const ms = iso ? parseVietnamTimestampMs(iso) : Date.now();
  const d = Number.isNaN(ms) ? new Date() : new Date(ms);
  const p = extractParts(d);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function getCurrentVietnamDate(): string {
  const p = extractParts(new Date());
  return `${p.year}-${p.month}-${p.day}`;
}

export function getCurrentVietnamMonth(): string {
  return getCurrentVietnamDate().slice(0, 7);
}

export function shiftMonthStr(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}
