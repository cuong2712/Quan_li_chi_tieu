# Tài liệu Triển khai, Bảo mật & Vận hành — My Finance Personal

Tài liệu này hướng dẫn cấu hình hoàn chỉnh **Supabase PostgreSQL + Auth + RLS**, tích hợp **SePay (`my.sepay.vn`)**, nhập/xuất **CSV & XLSX**, triển khai lên **Vercel**, cài đặt **PWA trên iPhone**, sao lưu/phục hồi và kiểm thử.

---

## 1. Cấu trúc kiến trúc & Trạng thái hoàn thiện

- **Next.js App Router + TypeScript + Tailwind CSS + Recharts + Zod** tách rõ 3 tầng `src/frontend/`, `src/backend/`, `src/shared/`.
- **Xác thực & Cô lập dữ liệu**:
  - Chế độ Production: **Supabase Auth + `@supabase/ssr` + PostgreSQL RLS** (`supabase/migrations/0001_init.sql`).
  - Chế độ Local (khi chưa cấu hình Supabase env): **SQLite (`node:sqlite`)** với phiên HTTP-only cookie ký HMAC-SHA256 và khóa đăng ký chủ sở hữu (`DISABLE_PUBLIC_SIGNUP`, `OWNER_EMAIL`).
- **SePay Open Banking (`src/backend/banking/sepay-provider.ts`)**:
  - Đồng bộ danh sách tài khoản (`/bankaccounts/list`) và lịch sử giao dịch (`/transactions/list`) qua `SEPAY_API_TOKEN` được mã hóa AES-256-GCM phía máy chủ.
  - Nhận biến động tức thì qua Webhook `POST /api/webhooks/sepay` xác minh bằng `Authorization: Apikey <SEPAY_WEBHOOK_API_KEY>`.
  - Tự động phân loại giao dịch vào *Ăn uống, Mua sắm, Di chuyển, Lương...* ngay khi đồng bộ hoặc khi nhập CSV/XLSX.
- **Nhập & Xuất CSV / XLSX**:
  - Nhập sao kê từ app ngân hàng ở tab **Giao dịch → Nhập CSV/XLSX** (hỗ trợ cả cột số tiền +/- và cột tách Tiền ra / Tiền vào).
  - Xuất báo cáo **XLSX, CSV, PDF** ở tab **Báo cáo** hoặc xuất toàn bộ giao dịch ở tab **Cài đặt**.

---

## 2. Cấu hình Supabase & Migration + RLS

1. Tạo project mới tại [supabase.com](https://supabase.com/).
2. Vào **SQL Editor** và chạy toàn bộ nội dung file `supabase/migrations/0001_init.sql` (`NUMERIC(18,2)` cho tiền tệ, ràng buộc `UNIQUE` chống trùng giao dịch/webhook, và chính sách RLS `auth.uid() = user_id` trên 100% bảng cá nhân).
3. Lấy các khóa tại **Project Settings → API**:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (**CHỈ đặt ở biến môi trường server Vercel/.env.local, tuyệt đối không gắn `NEXT_PUBLIC_`**).
4. Sau khi tạo xong tài khoản chủ sở hữu duy nhất, đặt `DISABLE_PUBLIC_SIGNUP=true` và `OWNER_EMAIL=email-cua-ban` để khóa đăng ký mới.

---

## 3. Tích hợp SePay (`my.sepay.vn`) & Webhook

1. Đăng nhập **[my.sepay.vn](https://my.sepay.vn/)** → liên kết tài khoản ngân hàng của bạn (ví dụ BIDV, Vietcombank, MB Bank...) bằng xác thực OTP chính thức trên SePay.
2. Vào mục **Tích hợp & API** trên SePay để lấy **API Token**, điền vào `SEPAY_API_TOKEN` trong `.env.local` (hoặc Vercel Environment Variables), hoặc dán trực tiếp trong form **Cài đặt → + Liên kết SePay**.
3. Cấu hình Webhook trên SePay (khi đã deploy HTTPS lên Vercel):
   - **Webhook URL**: `https://ten-mien-cua-ban/api/webhooks/sepay`
   - **Kiểu chứng thực**: `API Key` → nhập chuỗi bí mật giống với `SEPAY_WEBHOOK_API_KEY` trong biến môi trường server.
4. Đồng bộ định kỳ dự phòng: `vercel.json` đã khai báo cron chạy mỗi 4 giờ gọi `/api/cron/sync-banks` (bảo vệ bởi `Authorization: Bearer <CRON_SECRET>`).

---

## 4. Chạy Local & Kiểm thử

```bash
# 1. Cài đặt thư viện
npm install

# 2. Tạo .env.local từ .env.example
cp .env.example .env.local

# 3. Chạy kiểm thử nghiệp vụ & bảo mật
npm test

# 4. Kiểm tra kiểu dữ liệu & build production
npm run typecheck
npm run build

# 5. Khởi chạy server
npm run dev
```

Mở `http://localhost:3000` trên máy tính hoặc `http://<IP-LAN-cua-may>:3000` trên iPhone cùng mạng Wi-Fi.

---

## 5. Triển khai Vercel & Cài PWA trên iPhone

1. Đưa mã nguồn lên GitHub **Private** và import vào [vercel.com](https://vercel.com/).
2. Nhập đầy đủ biến môi trường từ `.env.example` (chú ý `APP_ENCRYPTION_KEY` là chuỗi ngẫu nhiên 64 ký tự hex).
3. Deploy — Vercel tự cấp HTTPS.
4. Trên iPhone: mở link HTTPS bằng **Safari** → chạm **Chia sẻ (Share)** → **Thêm vào Màn hình chính (Add to Home Screen)** để dùng như ứng dụng độc lập.

---

## 6. Sao lưu, Phục hồi & Ngắt kết nối

- **Xuất dữ liệu**: Tab **Báo cáo** (theo kỳ: XLSX/CSV/PDF) hoặc tab **Cài đặt** (toàn bộ giao dịch: XLSX/CSV và sao lưu JSON).
- **Ngắt kết nối SePay**: Tab **Cài đặt → Tài khoản ngân hàng → Ngắt kết nối**. Hệ thống xóa ngay token mã hóa khỏi `bank_connections`.
