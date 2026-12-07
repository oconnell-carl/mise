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
 * Clean pure-white grouped settings card on warm cream canvas.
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
      className={`rounded-3xl border border-border-warm bg-surface p-5 shadow-[var(--shadow-card)] space-y-4 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          {icon && (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-lime-soft text-forest">
              {icon}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-bold text-forest">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-sage">{subtitle}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}
