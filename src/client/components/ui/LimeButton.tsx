import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonSize = 'sm' | 'md' | 'lg';

interface PillButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: ButtonSize;
  children: ReactNode;
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'px-3.5 py-1.5 text-xs gap-1.5',
  md: 'px-5 py-2.5 text-sm gap-2',
  lg: 'px-6 py-3.5 text-sm gap-2',
};

export function LimeButton({
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}: PillButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-full bg-lime font-semibold text-forest shadow-[var(--shadow-lime)] transition hover:bg-lime-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function ForestButton({
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}: PillButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-full bg-forest font-semibold text-white transition hover:bg-forest-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}: PillButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-full border border-border-warm bg-surface font-semibold text-forest transition hover:bg-mist/80 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
