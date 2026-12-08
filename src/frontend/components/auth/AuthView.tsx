'use client';

import React, { useState } from 'react';
import { ArrowRight, Lock, ShieldCheck, Smartphone, Wallet } from 'lucide-react';
import { Button, Card } from '../ui/primitives';

interface AuthViewProps {
  signupDisabled: boolean;
  onAuthenticated: () => Promise<void>;
}

export function AuthView({ signupDisabled, onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload = mode === 'login' ? { email, password } : { email, displayName, password };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Xác thực thất bại.');
      if (mode === 'register' && data.requiresEmailConfirmation) {
        setNotice(
          'Đã tạo tài khoản thành công! Vui lòng mở email để bấm link xác nhận rồi quay lại Đăng nhập (hoặc tắt "Confirm email" trong Supabase Authentication → Providers → Email).'
        );
        setMode('login');
        return;
      }
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Có lỗi xảy ra');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4 pt-safe pb-safe">
      <div className="w-full max-w-4xl grid md:grid-cols-2 bg-white rounded-3xl shadow-xl overflow-hidden border border-slate-200">
        {/* Left Brand Panel */}
        <div className="bg-gradient-to-br from-[#0f2942] via-[#133b5c] to-blue-900 text-white p-7 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-xs font-semibold mb-5">
              <Wallet className="w-4 h-4 text-blue-300" />
              My Finance Personal
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold leading-tight mb-3">
              Quản lý tài chính cá nhân & đồng bộ ngân hàng an toàn
            </h1>
            <p className="text-slate-200 text-sm leading-relaxed mb-6">
              Không gian tài chính riêng tư cho một chủ tài khoản duy nhất. Rõ ràng từng khoản Thu – Chi, đối chiếu số dư
              chính xác và tối ưu thao tác một tay trên iPhone.
            </p>
            <div className="space-y-3 text-xs sm:text-sm text-slate-100">
              <div className="flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                <span>Dữ liệu được bảo vệ xác thực phiên phía server & PostgreSQL RLS.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                <span>Không bao giờ yêu cầu mật khẩu Internet Banking hay mã OTP.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Smartphone className="w-4 h-4 text-blue-300 shrink-0 mt-0.5" />
                <span>Cài đặt lên Màn hình chính iPhone (PWA) qua Safari.</span>
              </div>
            </div>
          </div>
          <div className="mt-8 pt-4 border-t border-white/15 text-[11px] text-slate-300">
            Tiền tệ mặc định: VNĐ • Giao diện tiếng Việt • Chỉ chủ sở hữu có quyền truy cập.
          </div>
        </div>

        {/* Right Form */}
        <Card className="border-0 rounded-none p-6 sm:p-8 flex flex-col justify-center">
          <div className="flex gap-1.5 bg-slate-100 p-1 rounded-xl mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition cursor-pointer ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
              }`}
            >
              Đăng nhập
            </button>
            {!signupDisabled && (
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`flex-1 py-2 text-sm font-semibold rounded-lg transition cursor-pointer ${
                  mode === 'register' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                }`}
              >
                Tạo tài khoản chủ sở hữu
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ban@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">Tên hiển thị</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="vd: Nguyễn Minh Anh"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">Mật khẩu</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tối thiểu 6 ký tự"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                {error}
              </div>
            )}

            {notice && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
                {notice}
              </div>
            )}

            <Button type="submit" disabled={loading} size="lg" className="w-full">
              {loading ? 'Đang xử lý...' : mode === 'login' ? 'Đăng nhập vào sổ tài chính' : 'Khởi tạo tài khoản cá nhân'}
              <ArrowRight className="w-4 h-4" />
            </Button>
          </form>

          {signupDisabled && (
            <p className="mt-4 text-xs text-slate-500 text-center">
              Chế độ khóa đăng ký đang bật (<code>DISABLE_PUBLIC_SIGNUP=true</code>) để bảo vệ ứng dụng riêng tư.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
