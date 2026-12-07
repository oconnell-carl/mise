import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: ButtonSize;
  children: ReactNode;
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-9 px-3.5 text-xs gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-sm gap-2',
};

/**
 * Primary burnt-copper CTA button (high-contrast white ink on copper).
 */
export function PrimaryButton({
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-xl bg-copper font-medium text-ivory shadow-[var(--shadow-card)] transition-[background-color,transform] duration-150 hover:bg-copper-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/**
 * Deep espresso-ink action button for secondary emphasis.
 */
export function InkButton({
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-xl bg-ink font-medium text-ivory transition-[background-color,transform] duration-150 hover:bg-ink-soft active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/**
 * Quiet porcelain surface button with hairline rule border.
 */
export function SecondaryButton({
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-xl border border-rule bg-ivory font-medium text-ink transition-[background-color,border-color,transform] duration-150 hover:bg-stone/70 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

// Compatibility aliases for existing callers
export const LimeButton = PrimaryButton;
export const ForestButton = InkButton;
