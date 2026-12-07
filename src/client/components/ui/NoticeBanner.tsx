import { AlertCircle, Check, X } from 'lucide-react';

interface NoticeBannerProps {
  tone: 'success' | 'error';
  message: string;
  onDismiss: () => void;
}

export function NoticeBanner({ tone, message, onDismiss }: NoticeBannerProps) {
  const isError = tone === 'error';
  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-[var(--shadow-card)] ${
        isError
          ? 'border-danger/25 bg-danger-soft text-danger'
          : 'border-herb/25 bg-herb-soft text-ink'
      }`}
    >
      {isError ? (
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-danger" />
      ) : (
        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-herb text-ivory">
          <Check className="h-2.5 w-2.5 stroke-[2.5]" />
        </span>
      )}
      <span className="flex-1 leading-relaxed">{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className={`rounded-lg p-0.5 transition-colors duration-150 ${
          isError
            ? 'text-danger/70 hover:bg-danger/10 hover:text-danger'
            : 'text-ink/60 hover:bg-ink/10 hover:text-ink'
        }`}
      >
        <X className="h-3.5 w-3.5 stroke-[1.75]" />
      </button>
    </div>
  );
}
