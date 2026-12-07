import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

type TagVariant = 'copper' | 'herb' | 'neutral' | 'ink' | 'danger' | 'lime' | 'forest';

interface TagPillProps {
  children: ReactNode;
  variant?: TagVariant;
  className?: string;
}

const VARIANT_CLASSES: Record<TagVariant, string> = {
  copper: 'bg-copper-soft text-copper',
  herb: 'bg-herb-soft text-herb',
  neutral: 'bg-stone text-umber',
  ink: 'bg-ink text-ivory',
  danger: 'bg-danger-soft text-danger',
  // Legacy compatibility mappings
  lime: 'bg-herb-soft text-herb',
  forest: 'bg-ink text-ivory',
};

export function TagPill({ children, variant = 'herb', className = '' }: TagPillProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {children}
    </span>
  );
}

interface ToggleChipProps {
  label: string;
  active: boolean;
  onClick: () => void;
  tone?: 'ink' | 'copper' | 'danger' | 'forest';
  prefix?: ReactNode;
}

/**
 * Tactile selectable preference chip with hairline border when idle
 * and deep ink or danger fill when active.
 */
export function ToggleChip({
  label,
  active,
  onClick,
  tone = 'ink',
  prefix,
}: ToggleChipProps) {
  const activeClasses =
    tone === 'danger'
      ? 'border-danger bg-danger text-ivory'
      : tone === 'copper'
        ? 'border-copper bg-copper text-ivory'
        : 'border-ink bg-ink text-ivory';
  const inactiveClasses =
    'border-rule bg-ivory text-ink hover:border-ink/35 hover:bg-linen';

  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] ${
        active ? activeClasses : inactiveClasses
      }`}
    >
      {active ? (
        <span
          className={`flex h-4 w-4 items-center justify-center rounded-full ${
            tone === 'danger'
              ? 'bg-ivory text-danger'
              : tone === 'copper'
                ? 'bg-ivory text-copper'
                : 'bg-copper-light text-ink'
          }`}
        >
          <Check className="h-2.5 w-2.5 stroke-[2.5]" />
        </span>
      ) : prefix ? (
        <span className="flex items-center text-ash">{prefix}</span>
      ) : null}
      <span className="capitalize">{label}</span>
    </button>
  );
}
