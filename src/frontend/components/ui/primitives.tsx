import React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('bg-white rounded-2xl border border-slate-200/90 shadow-2xs', className)}
      {...props}
    />
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}) {
  const variants = {
    primary: 'bg-[#0f2942] hover:bg-[#163a5c] text-white shadow-xs',
    secondary: 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs',
    outline: 'border border-slate-200 bg-white hover:bg-slate-50 text-slate-800',
    danger: 'bg-rose-600 hover:bg-rose-700 text-white',
    ghost: 'hover:bg-slate-100 text-slate-600',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs rounded-xl',
    md: 'px-4 py-2.5 text-sm rounded-xl',
    lg: 'px-5 py-3 text-sm rounded-2xl',
  };
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-1.5 font-semibold transition disabled:opacity-50 cursor-pointer',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    />
  );
}

export function Badge({
  tone = 'slate',
  className,
  children,
}: {
  tone?: 'slate' | 'emerald' | 'rose' | 'amber' | 'blue';
  className?: string;
  children: React.ReactNode;
}) {
  const tones = {
    slate: 'bg-slate-100 text-slate-700',
    emerald: 'bg-emerald-50 text-emerald-700 border border-emerald-200/60',
    rose: 'bg-rose-50 text-rose-700 border border-rose-200/60',
    amber: 'bg-amber-50 text-amber-800 border border-amber-200/60',
    blue: 'bg-blue-50 text-blue-700 border border-blue-200/60',
  };
  return (
    <span className={cn('inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold', tones[tone], className)}>
      {children}
    </span>
  );
}
