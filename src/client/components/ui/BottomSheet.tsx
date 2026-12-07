import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface BottomSheetProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidthClass?: string;
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Mobile-first bottom sheet that adapts to a centered editorial modal on desktop.
 */
export function BottomSheet({
  title,
  subtitle,
  onClose,
  maxWidthClass = 'max-w-lg',
  footer,
  children,
}: BottomSheetProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`flex max-h-[88vh] w-full ${maxWidthClass} flex-col rounded-t-2xl border border-rule bg-linen shadow-[var(--shadow-floating)] sm:rounded-2xl`}
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-ink/20" />
        </div>

        <div className="flex items-start justify-between gap-3 border-b border-rule px-5 py-4">
          <div className="min-w-0">
            <h3 className="font-display text-lg font-medium text-ink">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-umber">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rule bg-ivory text-umber transition-colors duration-150 hover:bg-stone hover:text-ink"
          >
            <X className="h-4 w-4 stroke-[1.75]" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">{children}</div>

        {footer && (
          <div className="rounded-b-none border-t border-rule bg-ivory px-5 py-3.5 sm:rounded-b-2xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
