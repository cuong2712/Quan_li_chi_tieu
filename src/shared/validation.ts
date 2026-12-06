import { z } from 'zod';

export const LoginSchema = z.object({
  email: z.string().email('Email không hợp lệ').max(200),
  password: z.string().min(6, 'Mật khẩu tối thiểu 6 ký tự').max(128),
});

export const RegisterSchema = LoginSchema.extend({
  displayName: z.string().min(2, 'Tên hiển thị tối thiểu 2 ký tự').max(80),
});

export const CreateAccountSchema = z.object({
  name: z.string().min(1, 'Vui lòng nhập tên tài khoản').max(80),
  type: z.enum(['cash', 'bank', 'ewallet', 'savings']),
  initialBalance: z.number().finite(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  icon: z.string().max(40).optional(),
});

export const AdjustAccountBalanceSchema = z.object({
  targetBalance: z.number().finite(),
  reason: z.string().min(2, 'Vui lòng ghi rõ lý do điều chỉnh số dư').max(200),
});

export const CreateTransactionSchema = z
  .object({
    direction: z.enum(['income', 'expense', 'transfer']),
    amount: z.number().positive('Số tiền phải lớn hơn 0').finite(),
    accountId: z.string().min(1, 'Vui lòng chọn tài khoản'),
    toAccountId: z.string().nullable().optional(),
    categoryId: z.string().nullable().optional(),
    occurredAt: z.string().min(10, 'Ngày giờ không hợp lệ'),
    description: z.string().max(300).optional(),
    userNote: z.string().max(300).optional(),
    applyRuleToSimilar: z.boolean().optional(),
  })
  .refine(
    (d) => (d.direction === 'transfer' ? Boolean(d.toAccountId && d.toAccountId !== d.accountId) : Boolean(d.categoryId)),
    {
      message: 'Chuyển khoản cần chọn tài khoản đích khác tài khoản nguồn; thu/chi cần chọn danh mục.',
    }
  );

export const UpdateTransactionSchema = z.object({
  categoryId: z.string().nullable().optional(),
  userNote: z.string().max(300).optional(),
  needsReview: z.boolean().optional(),
  isSuspectedDuplicate: z.boolean().optional(),
  applyRuleToSimilar: z.boolean().optional(),
  // Chỉ cho phép sửa amount/accountId/occurredAt/description nếu là giao dịch nhập tay
  direction: z.enum(['income', 'expense', 'transfer']).optional(),
  amount: z.number().positive().finite().optional(),
  accountId: z.string().optional(),
  toAccountId: z.string().nullable().optional(),
  occurredAt: z.string().optional(),
  description: z.string().max(300).optional(),
});

export const LinkManualTransactionSchema = z.object({
  manualTxId: z.string().min(1),
  bankTxId: z.string().min(1),
});

export const UpsertBudgetSchema = z.object({
  categoryId: z.string().min(1),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Tháng phải có dạng YYYY-MM'),
  limitAmount: z.number().positive('Hạn mức phải lớn hơn 0').finite(),
  includePending: z.boolean().optional(),
});

export const CreateGoalSchema = z.object({
  name: z.string().min(1, 'Vui lòng nhập tên mục tiêu').max(120),
  targetAmount: z.number().positive().finite(),
  currentAmount: z.number().min(0).finite().optional(),
  targetDate: z.string().nullable().optional(),
  linkedAccountId: z.string().nullable().optional(),
  icon: z.string().max(40).optional(),
  color: z.string().max(20).optional(),
});

export const GoalContributionSchema = z.object({
  amount: z.number().positive().finite(),
  fromAccountId: z.string().nullable().optional(),
  note: z.string().max(200).optional(),
});

export const CreateRecurringSchema = z.object({
  title: z.string().min(1).max(120),
  direction: z.enum(['income', 'expense']),
  amount: z.number().positive().finite(),
  categoryId: z.string().min(1),
  accountId: z.string().min(1),
  frequency: z.enum(['monthly', 'weekly', 'yearly']),
  nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().max(200).optional(),
});

export const ConnectSePaySchema = z.object({
  bankAccountNumber: z.string().max(40).optional(),
  apiToken: z.string().max(500).optional(),
});

export const ImportCsvRowSchema = z.object({
  occurredAt: z.string().min(8),
  direction: z.enum(['income', 'expense']),
  amount: z.number().positive().finite(),
  description: z.string().max(300),
  accountId: z.string().min(1),
  categoryId: z.string().nullable(),
  include: z.boolean(),
});
