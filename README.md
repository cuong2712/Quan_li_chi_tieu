# My Finance Personal

Ứng dụng web quản lý tài chính cá nhân (tiếng Việt, tiền tệ VNĐ) tối ưu thao tác một tay trên **iPhone (PWA)**, hỗ trợ đồng bộ ngân hàng qua **SePay (`my.sepay.vn`)** kết hợp **nhập/xuất sao kê CSV & XLSX**, lưu trữ bảo mật trên **Supabase PostgreSQL + Auth + RLS** (kèm chế độ SQLite cục bộ khi chưa cấu hình Supabase).

## Cấu trúc thư mục (Frontend / Backend / Shared)

```text
src/
├── app/                         # Next.js App Router (Pages & API Route Handlers)
│   ├── api/                     # Backend endpoints (auth, accounts, transactions, budgets, goals, recurring, banks/sepay, webhooks/sepay, cron)
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
│
├── frontend/                    # Toàn bộ mã nguồn giao diện (Client-side, alias @frontend/*)
│   ├── components/
│   │   ├── auth/                # AuthView.tsx (Đăng nhập / Tạo tài khoản chủ sở hữu)
│   │   ├── budgets/             # BudgetsTab.tsx (Ngân sách, Mục tiêu tiết kiệm, Định kỳ)
│   │   ├── dashboard/           # DashboardTab.tsx (Tổng quan & Biểu đồ Recharts)
│   │   ├── layout/              # FinanceApp.tsx (Shell desktop sidebar + bottom nav iPhone)
│   │   ├── reports/             # ReportsTab.tsx (Báo cáo & Xuất XLSX/CSV/PDF)
│   │   ├── settings/            # SettingsTab.tsx (Kết nối SePay, Xuất Excel/CSV, Thông báo, Sao lưu, PWA)
│   │   ├── transactions/        # TransactionsTab.tsx, TransactionSheet.tsx, CsvImportModal.tsx
│   │   └── ui/                  # primitives.tsx, IconBadge.tsx
│   ├── services/                # api-client.ts
│   └── lib/                     # format.ts, supabase-client.ts
│
├── backend/                     # Toàn bộ mã nguồn xử lý phía máy chủ (Server-only, alias @backend/*)
│   ├── banking/                 # provider.ts, sepay-provider.ts, sync-engine.ts
│   ├── db/                      # service.ts, local-sqlite.ts, supabase-repo.ts, sync-ports.ts
│   ├── security/                # crypto.ts (AES-256-GCM, Authorization Apikey), rate-limit.ts
│   └── supabase/                # server.ts, middleware.ts
│
├── shared/                      # Quy tắc & Kiểu dữ liệu dùng chung Frontend & Backend (alias @shared/*)
│   ├── finance/                 # accounting.ts, categorizer.ts, defaults.ts
│   ├── types.ts
│   └── validation.ts            # Zod schemas
│
└── middleware.ts                # Next.js Middleware làm mới phiên Supabase SSR
```

## Tính năng chính
- **Tổng quan (Dashboard)**: Tổng số dư các nguồn tiền, Thu/Chi/Dòng tiền ròng/Tỷ lệ tiết kiệm theo Ngày/Tuần/Tháng/Quý/Năm/Tùy chọn, biểu đồ Recharts, so sánh tháng này với tháng trước, tiến độ ngân sách & mục tiêu tiết kiệm, trạng thái đồng bộ SePay.
- **Sổ Giao dịch & Nhập/Xuất CSV, XLSX**: Ghi chép thu/chi/chuyển ví nội bộ, tìm kiếm & lọc đa chiều, liên kết giao dịch nhập tay với giao dịch ngân hàng để tránh tính 2 lần, nhập sao kê CSV/XLSX (hỗ trợ cả cột gộp +/- lẫn cột tách Tiền ra/Tiền vào) với tự động phân loại *Ăn uống, Mua sắm, Di chuyển, Lương...* và phát hiện dòng trùng; xuất toàn bộ hoặc theo kỳ ra **XLSX, CSV, PDF**.
- **Kết nối Ngân hàng (SePay Adapter)**: Tích hợp `SePayProvider` qua `my.sepay.vn/userapi` (`/bankaccounts/list`, `/transactions/list`) và Webhook `/api/webhooks/sepay` xác minh `Authorization: Apikey ...`, chống trùng giao dịch, mã hóa token AES-256-GCM phía server.
- **Ngân sách, Mục tiêu & Định kỳ**: Cảnh báo 80%/100%, tính số tiền cần tiết kiệm hàng tháng, tự động ghi nhận giao dịch định kỳ không trùng lặp.

## Tài liệu chi tiết
Xem hướng dẫn cấu hình Supabase, SePay, Webhook, Deploy Vercel và cài đặt iPhone PWA tại [docs/DEPLOY_AND_OPERATIONS.md](docs/DEPLOY_AND_OPERATIONS.md).
