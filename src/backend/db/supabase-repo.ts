import type { SupabaseClient } from '@supabase/supabase-js';
import { ALL_DEFAULT_CATEGORIES } from '@shared/finance/defaults';

/**
 * Khởi tạo dữ liệu nền (hồ sơ, danh mục chuẩn, ví tiền mặt mặc định) cho người dùng Supabase mới.
 * Chạy an toàn với idempotency (ON CONFLICT DO NOTHING / kiểm tra tồn tại).
 */
export async function ensureSupabaseUserBootstrap(supabase: SupabaseClient, user: { id: string; email?: string }) {
  const email = user.email || 'user@local';

  const { data: profile } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile) {
    await supabase.from('profiles').insert({
      id: user.id,
      email,
      display_name: email.split('@')[0] || 'Chủ tài khoản',
    });
  }

  const { count: catCount } = await supabase
    .from('transaction_categories')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id);

  if (!catCount || catCount === 0) {
    await supabase.from('transaction_categories').insert(
      ALL_DEFAULT_CATEGORIES.map((c) => ({
        user_id: user.id,
        name: c.name,
        type: c.type,
        icon: c.icon,
        color: c.color,
        is_default: true,
      }))
    );
  }

  const { count: accCount } = await supabase
    .from('accounts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id);

  if (!accCount || accCount === 0) {
    await supabase.from('accounts').insert([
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
  }
}
