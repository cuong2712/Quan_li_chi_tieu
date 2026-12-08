import type { SupabaseClient } from '@supabase/supabase-js';
import { ALL_DEFAULT_CATEGORIES } from '@shared/finance/defaults';

function formatSupabaseDbError(err: { message?: string; code?: string } | null): Error {
  const msg = err?.message || 'Lỗi cơ sở dữ liệu Supabase.';
  if (
    err?.code === '42P01' ||
    err?.code === 'PGRST205' ||
    msg.includes('schema cache') ||
    msg.includes('does not exist')
  ) {
    return new Error(
      'Database Supabase chưa có bảng dữ liệu. Hãy mở Supabase → SQL Editor và chạy toàn bộ file supabase/migrations/0001_init.sql.'
    );
  }
  return new Error(msg);
}

/**
 * Khởi tạo dữ liệu nền (hồ sơ, danh mục chuẩn, ví tiền mặt mặc định) cho người dùng Supabase mới.
 * Chạy an toàn với idempotency (ON CONFLICT DO NOTHING / kiểm tra tồn tại).
 */
export async function ensureSupabaseUserBootstrap(supabase: SupabaseClient, user: { id: string; email?: string }) {
  const email = user.email || 'user@local';

  const { data: profile, error: profSelErr } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', user.id)
    .maybeSingle();
  if (profSelErr) throw formatSupabaseDbError(profSelErr);

  if (!profile) {
    const { error: profInsErr } = await supabase.from('profiles').insert({
      id: user.id,
      email,
      display_name: email.split('@')[0] || 'Chủ tài khoản',
    });
    if (profInsErr) throw formatSupabaseDbError(profInsErr);
  }

  const { count: catCount, error: catSelErr } = await supabase
    .from('transaction_categories')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id);
  if (catSelErr) throw formatSupabaseDbError(catSelErr);

  if (!catCount || catCount === 0) {
    const { error: catInsErr } = await supabase.from('transaction_categories').insert(
      ALL_DEFAULT_CATEGORIES.map((c) => ({
        user_id: user.id,
        name: c.name,
        type: c.type,
        icon: c.icon,
        color: c.color,
        is_default: true,
      }))
    );
    if (catInsErr) throw formatSupabaseDbError(catInsErr);
  }

  const { count: accCount, error: accSelErr } = await supabase
    .from('accounts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id);
  if (accSelErr) throw formatSupabaseDbError(accSelErr);

  if (!accCount || accCount === 0) {
    const { error: accInsErr } = await supabase.from('accounts').insert([
      {
        user_id: user.id,
        name: 'Ví tiền mặt',
        type: 'cash',
        source_kind: 'manual',
        initial_balance: 0,
        color: '#f59e0b',
        icon: 'banknote',
      },
      {
        user_id: user.id,
        name: 'Quỹ tiết kiệm cá nhân',
        type: 'savings',
        source_kind: 'manual',
        initial_balance: 0,
        color: '#0284c7',
        icon: 'piggy-bank',
      },
    ]);
    if (accInsErr) throw formatSupabaseDbError(accInsErr);
  }
}
