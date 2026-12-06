import { CategoryType } from '@shared/types';

export interface DefaultCategorySeed {
  name: string;
  type: CategoryType;
  icon: string;
  color: string;
}

export const DEFAULT_EXPENSE_CATEGORIES: DefaultCategorySeed[] = [
  { name: 'Ăn uống', type: 'expense', icon: 'utensils', color: '#f97316' },
  { name: 'Cà phê và giải trí', type: 'expense', icon: 'coffee', color: '#8b5cf6' },
  { name: 'Mua sắm', type: 'expense', icon: 'shopping-bag', color: '#ec4899' },
  { name: 'Di chuyển', type: 'expense', icon: 'car', color: '#3b82f6' },
  { name: 'Nhà ở', type: 'expense', icon: 'home', color: '#ef4444' },
  { name: 'Điện nước và Internet', type: 'expense', icon: 'zap', color: '#eab308' },
  { name: 'Học tập', type: 'expense', icon: 'graduation-cap', color: '#0ea5e9' },
  { name: 'Sức khỏe', type: 'expense', icon: 'heart-pulse', color: '#10b981' },
  { name: 'Gia đình', type: 'expense', icon: 'users', color: '#f59e0b' },
  { name: 'Du lịch', type: 'expense', icon: 'plane', color: '#06b6d4' },
  { name: 'Phí dịch vụ', type: 'expense', icon: 'receipt', color: '#6366f1' },
  { name: 'Khác', type: 'expense', icon: 'more-horizontal', color: '#64748b' },
];

export const DEFAULT_INCOME_CATEGORIES: DefaultCategorySeed[] = [
  { name: 'Lương', type: 'income', icon: 'briefcase', color: '#059669' },
  { name: 'Thưởng', type: 'income', icon: 'award', color: '#10b981' },
  { name: 'Làm thêm', type: 'income', icon: 'laptop', color: '#0d9488' },
  { name: 'Kinh doanh', type: 'income', icon: 'store', color: '#14b8a6' },
  { name: 'Lãi', type: 'income', icon: 'trending-up', color: '#22c55e' },
  { name: 'Thu nhập khác', type: 'income', icon: 'plus-circle', color: '#16a34a' },
];

export const ALL_DEFAULT_CATEGORIES: DefaultCategorySeed[] = [
  ...DEFAULT_EXPENSE_CATEGORIES,
  ...DEFAULT_INCOME_CATEGORIES,
];
