import React from 'react';
import {
  Award,
  Banknote,
  Briefcase,
  Car,
  Coffee,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  Laptop,
  MoreHorizontal,
  PiggyBank,
  Plane,
  PlusCircle,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Store,
  Tag,
  Target,
  TrendingUp,
  Users,
  Utensils,
  Wallet,
  Zap,
} from 'lucide-react';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  utensils: Utensils,
  coffee: Coffee,
  'shopping-bag': ShoppingBag,
  car: Car,
  home: Home,
  zap: Zap,
  'graduation-cap': GraduationCap,
  'heart-pulse': HeartPulse,
  users: Users,
  plane: Plane,
  receipt: Receipt,
  'more-horizontal': MoreHorizontal,
  briefcase: Briefcase,
  award: Award,
  laptop: Laptop,
  store: Store,
  'trending-up': TrendingUp,
  'plus-circle': PlusCircle,
  banknote: Banknote,
  landmark: Landmark,
  smartphone: Smartphone,
  'piggy-bank': PiggyBank,
  wallet: Wallet,
  'shield-check': ShieldCheck,
  target: Target,
  tag: Tag,
};

export function IconBadge({
  icon,
  color = '#0f2942',
  size = 'md',
}: {
  icon: string;
  color?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const IconComp = ICON_MAP[icon] || Tag;
  const box = size === 'sm' ? 'w-8 h-8 rounded-xl' : size === 'lg' ? 'w-11 h-11 rounded-2xl' : 'w-9 h-9 rounded-xl';
  const ic = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-5 h-5' : 'w-4 h-4';

  return (
    <div
      className={`${box} flex items-center justify-center shrink-0`}
      style={{ backgroundColor: `${color}1A`, color }}
    >
      <IconComp className={ic} />
    </div>
  );
}
