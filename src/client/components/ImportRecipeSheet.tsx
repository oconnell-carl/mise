import { useState } from 'react';
import { Link2, AlertCircle, X } from 'lucide-react';

interface Props {
  importing: boolean;
  error: string | null;
  onImport: (url: string) => Promise<void>;
  onOpenManual: () => void;
  onClose: () => void;
}

const SOURCE_CHIPS = ['TikTok', 'Instagram', 'YouTube', 'Recipe sites'] as const;

/**
 * Whipp-inspired bottom sheet for importing a recipe from a public URL,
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#132A1B]/45 backdrop-blur-[2px] p-0 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !importing) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-recipe-title"
        className="w-full max-w-md rounded-t-[28px] bg-[#F6F5F0] px-6 pt-3 pb-8 text-[#132A1B] shadow-2xl sm:rounded-[28px] sm:pb-6"
      >
        {/* Drag handle */}
        <div className="mx-auto mb-4 h-1.5 w-11 rounded-full bg-[#D5D2C8]" />

        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="import-recipe-title" className="text-xl font-bold tracking-tight text-[#132A1B]">
              Import a Recipe
            </h3>
            <p className="mt-1 text-sm text-[#5B655D]">
              Paste your link to import with a Cooking for Engineers table ready.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            aria-label="Close"
            className="rounded-full bg-white p-1.5 text-[#5B655D] shadow-xs transition hover:bg-[#EAE8E1] hover:text-[#132A1B] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {/* Pill URL input with inline forest-green Paste button */}
          <div className="flex items-center gap-2 rounded-2xl border border-[#E6E3DA] bg-white p-1.5 pl-3.5 shadow-[0_1px_6px_rgba(19,42,27,0.03)] focus-within:border-[#132A1B]">
            <Link2 className="h-4 w-4 shrink-0 text-[#7B847D]" />
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Recipe link"
              aria-label="Recipe link"
              autoFocus
              className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-[#132A1B] placeholder:text-[#8E9690] focus:outline-none"
            />
            <button
              type="button"
              onClick={handlePaste}
              className="shrink-0 rounded-full bg-[#132A1B] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1E3D28] active:scale-95"
            >
              Paste
            </button>
          </div>

          {/* Soft-lime source hint chips */}
          <div className="flex flex-wrap items-center gap-2">
            {SOURCE_CHIPS.map((chip) => (
              <span
                key={chip}
                className="rounded-full bg-[#EEF6C7] px-3 py-1 text-xs font-semibold text-[#1E3A24]"
              >
                {chip}
              </span>
            ))}
          </div>

          {pasteNotice && (
            <p className="text-xs text-[#6C756D]">{pasteNotice}</p>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              <span>{error}</span>
            </div>
          )}

          {/* Full-width electric-lime Import CTA */}
          <button
            type="submit"
            disabled={!canSubmit}
            className={`w-full rounded-full py-3.5 text-sm font-bold transition ${
              canSubmit
                ? 'bg-[#C8E64C] text-[#132A1B] shadow-xs hover:bg-[#bddb41] active:scale-[0.99]'
                : 'bg-[#EBF2C4] text-[#9EA88E] cursor-not-allowed'
            }`}
          >
            {importing ? 'Importing…' : 'Import'}
          </button>
        </form>

        {/* Secondary manual entry link */}
        <p className="mt-4 text-center text-xs text-[#5B655D]">
          No link?{' '}
          <button
            type="button"
            onClick={onOpenManual}
            className="font-bold text-[#132A1B] underline decoration-[#132A1B]/30 underline-offset-2 hover:decoration-[#132A1B]"
          >
            Create a recipe manually
          </button>
        </p>
      </div>
    </div>
  );
}
