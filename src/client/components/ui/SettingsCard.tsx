import type { ReactNode } from 'react';

interface SettingsCardProps {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * Porcelain-ivory grouped settings card on warm linen canvas.
 */
export function SettingsCard({
  title,
  subtitle,
  icon,
  action,
  children,
  className = '',
}: SettingsCardProps) {
  return (
    <section
      className={`space-y-4 rounded-2xl border border-rule bg-ivory p-5 shadow-[var(--shadow-card)] ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {icon && (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rule bg-linen text-umber">
              {icon}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="font-display text-lg font-medium leading-snug text-ink">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-umber">{subtitle}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}
