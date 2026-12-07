import { useState } from 'react';
import { Link2, AlertCircle, X } from 'lucide-react';
import { InkButton, PrimaryButton } from './ui/index.js';

interface Props {
  importing: boolean;
  error: string | null;
  onImport: (url: string) => Promise<void>;
  onOpenManual: () => void;
  onClose: () => void;
}

const SOURCE_CHIPS = ['TikTok', 'Instagram', 'YouTube', 'Recipe sites'] as const;

/**
 * Editorial bottom sheet for importing a recipe from a public URL,
 * with inline clipboard Paste button, source hint chips, and fallback to manual entry.
 */
export function ImportRecipeSheet({
  importing,
  error,
  onImport,
  onOpenManual,
  onClose,
}: Props) {
  const [url, setUrl] = useState('');
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const canSubmit = url.trim().length > 0 && !importing;

  const handlePaste = async () => {
    setPasteNotice(null);
    if (!navigator.clipboard?.readText) {
      setPasteNotice('Clipboard access is unavailable in this browser — paste into the field directly.');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        setUrl(text.trim());
      } else {
        setPasteNotice('Your clipboard is empty.');
      }
    } catch {
      setPasteNotice('Clipboard permission denied — paste into the field directly.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setPasteNotice(null);
    await onImport(url.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !importing) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-recipe-title"
        className="w-full max-w-md rounded-t-2xl border border-rule bg-linen px-6 pb-8 pt-3 text-ink shadow-[var(--shadow-floating)] sm:rounded-2xl sm:pb-6"
      >
        {/* Drag handle */}
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-ink/20 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="import-recipe-title" className="font-display text-xl font-medium tracking-tight text-ink">
              Import a recipe
            </h3>
            <p className="mt-1 text-sm text-umber">
              Paste a public link to build a Cooking for Engineers table automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rule bg-ivory text-umber transition-colors duration-150 hover:bg-stone hover:text-ink disabled:opacity-40"
          >
            <X className="h-4 w-4 stroke-[1.75]" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {/* URL input with inline Paste button */}
          <div className="flex items-center gap-2 rounded-xl border border-rule bg-ivory p-1.5 pl-3.5 shadow-[var(--shadow-card)] focus-within:border-ink">
            <Link2 className="h-4 w-4 shrink-0 stroke-[1.5] text-ash" />
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Recipe link"
              aria-label="Recipe link"
              autoFocus
              className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-ink placeholder:text-ash focus:outline-none"
            />
            <InkButton size="sm" onClick={handlePaste} className="shrink-0">
              Paste
            </InkButton>
          </div>

          {/* Source hint tags */}
          <div className="flex flex-wrap items-center gap-1.5">
            {SOURCE_CHIPS.map((chip) => (
              <span
                key={chip}
                className="rounded-md bg-stone px-2.5 py-1 text-xs font-medium text-umber"
              >
                {chip}
              </span>
            ))}
          </div>

          {pasteNotice && (
            <p className="text-xs text-umber">{pasteNotice}</p>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-danger" />
              <span>{error}</span>
            </div>
          )}

          {/* Full-width burnt-copper Import CTA */}
          <PrimaryButton type="submit" size="lg" disabled={!canSubmit} className="w-full">
            {importing ? 'Importing…' : 'Import recipe'}
          </PrimaryButton>
        </form>

        {/* Secondary manual entry link */}
        <p className="mt-4 text-center text-xs text-umber">
          No link?{' '}
          <button
            type="button"
            onClick={onOpenManual}
            className="font-medium text-ink underline decoration-rule underline-offset-4 transition-colors duration-150 hover:text-copper hover:decoration-copper"
          >
            Create a recipe manually
          </button>
        </p>
      </div>
    </div>
  );
}
