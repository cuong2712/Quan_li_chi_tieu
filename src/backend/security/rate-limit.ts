const buckets = new Map<string, { count: number; resetAt: number }>();

/**
 * Simple sliding-window rate limiter cho các endpoint nhạy cảm (đăng nhập, liên kết ngân hàng, đồng bộ).
 */
export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) {
    return false;
  }
  entry.count += 1;
  return true;
}

export function getClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for') || '';
  return fwd.split(',')[0]?.trim() || '127.0.0.1';
}
