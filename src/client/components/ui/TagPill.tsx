import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

type TagVariant = 'lime' | 'neutral' | 'forest' | 'danger';

interface TagPillProps {
  children: ReactNode;
  variant?: TagVariant;
  className?: string;
}

const VARIANT_CLASSES: Record<TagVariant, string> = {
  lime: 'bg-lime-soft text-forest',
  neutral: 'bg-mist text-sage',
  forest: 'bg-forest text-white',
  danger: 'bg-danger-soft text-danger',
};

export function TagPill({ children, variant = 'lime', className = '' }: TagPillProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {children}
    </span>
  );
}

interface ToggleChipProps {
  label: string;
  active: boolean;
  onClick: () => void;
  tone?: 'forest' | 'danger';
  prefix?: ReactNode;
}

/**
 * Whipp-style selectable pill chip (dark forest-green with lime check circle when active).
 */
export function ToggleChip({
  label,
  active,
  onClick,
  tone = 'forest',
  prefix,
}: ToggleChipProps) {
  const activeClasses =
    tone === 'danger'
      ? 'border-danger bg-danger text-white shadow-sm'
      : 'border-forest bg-forest text-white shadow-sm';
  const inactiveClasses =
    'border-border-warm bg-surface text-forest hover:border-forest/30 hover:bg-cream';

  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold transition active:scale-[0.98] ${
        active ? activeClasses : inactiveClasses
      }`}
    >
      {active ? (
        <span
          className={`flex h-4 w-4 items-center justify-center rounded-full ${
            tone === 'danger' ? 'bg-white text-danger' : 'bg-lime text-forest'
          }`}
        >
          <Check className="h-2.5 w-2.5 stroke-[3]" />
        </span>
      ) : prefix ? (
        <span className="flex items-center">{prefix}</span>
      ) : null}
      <span>{label}</span>
    </button>
  );
}
