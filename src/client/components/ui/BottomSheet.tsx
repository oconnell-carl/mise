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
 * Mobile-first bottom sheet that adapts to a centered rounded modal on desktop.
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-forest/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`flex max-h-[88vh] w-full ${maxWidthClass} flex-col rounded-t-[28px] border border-border-warm bg-cream shadow-2xl sm:rounded-3xl`}
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-forest/20" />
        </div>

        <div className="flex items-start justify-between gap-3 border-b border-border-warm px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-forest">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-sage">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full bg-surface p-1.5 text-sage shadow-xs ring-1 ring-border-warm transition hover:bg-mist hover:text-forest"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">{children}</div>

        {footer && (
          <div className="border-t border-border-warm bg-surface/80 px-5 py-3.5 rounded-b-none sm:rounded-b-3xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
