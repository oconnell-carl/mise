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
      className={`flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs font-medium shadow-xs ${
        isError
          ? 'border-danger/25 bg-danger-soft text-danger'
          : 'border-forest/15 bg-lime-soft text-forest'
      }`}
    >
      {isError ? (
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
      ) : (
        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-forest text-lime">
          <Check className="h-2.5 w-2.5 stroke-[3]" />
        </span>
      )}
      <span className="flex-1 leading-relaxed">{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className={`rounded-full p-0.5 transition ${
          isError ? 'text-danger/70 hover:bg-danger/10 hover:text-danger' : 'text-forest/60 hover:bg-forest/10 hover:text-forest'
        }`}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
