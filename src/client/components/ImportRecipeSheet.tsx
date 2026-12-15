import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Link2,
  Play,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  IngredientCatalogItem,
  Recipe,
  RecipeIngredient,
  RecipeStep,
  Unit,
} from '../../shared/types.js';
import { deriveCfeStepsFromText } from '../../shared/cfe.js';
import { slugifyIngredientId } from '../../shared/ingredientResolution.js';
import {
  buildYouTubeTimestampUrl,
  formatTimestamp,
  isYouTubeUrl,
  parseTimestampToSeconds,
} from '../../shared/youtube.js';
import type { ImportRecipeResponse } from '../api.js';
import { safeExternalUrl } from '../recipeDisplay.js';
import { InkButton, PrimaryButton } from './ui/index.js';

interface Props {
  importing: boolean;
  savingDraft?: boolean;
  error: string | null;
  draft?: ImportRecipeResponse | null;
  catalog?: IngredientCatalogItem[];
  onImport: (url: string) => Promise<void>;
  onSaveDraft?: (recipe: Partial<Recipe>) => Promise<void>;
  onDiscardDraft?: () => void;
  onOpenManual: () => void;
  onClose: () => void;
}

const SOURCE_CHIPS = ['YouTube', 'Recipe sites', 'TikTok', 'Instagram'] as const;
const UNITS: Unit[] = ['g', 'kg', 'ml', 'l', 'pcs', 'tbsp', 'tsp', 'clove', 'can', 'slice', 'bunch'];

interface DraftIngredientRow {
  rowKey: string;
  ingredientId: string;
  originalName: string;
  name: string;
  quantity: number;
  unit: Unit;
  prepNote: string;
}

interface DraftStepRow {
  rowKey: string;
  stageLabel: string;
  instruction: string;
  durationMin?: number;
  originalTimestampSec?: number;
  timestampText: string;
}

function ImportDraftEditor({
  draft,
  catalog,
  saving,
  error,
  onSave,
  onBack,
  onClose,
}: {
  draft: ImportRecipeResponse;
  catalog: IngredientCatalogItem[];
  saving: boolean;
  error: string | null;
  onSave: (recipe: Partial<Recipe>) => Promise<void>;
  onBack: () => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(draft.recipe.title);
  const [description, setDescription] = useState(draft.recipe.description);
  const [servings, setServings] = useState(draft.recipe.servings);
  const [prepMin, setPrepMin] = useState(draft.recipe.prepMin);
  const [cookMin, setCookMin] = useState(draft.recipe.cookMin);
  const [ingredients, setIngredients] = useState<DraftIngredientRow[]>(() =>
    draft.recipe.ingredients.map((ing, idx) => ({
      rowKey: ing.id || `ing-${idx + 1}`,
      ingredientId: ing.ingredientId,
      originalName: ing.name,
      name: ing.name,
      quantity: ing.quantity,
      unit: ing.unit,
      prepNote: ing.prepNote ?? '',
    }))
  );
  const [steps, setSteps] = useState<DraftStepRow[]>(() =>
    draft.recipe.steps.map((step, idx) => ({
      rowKey: step.id || `step-${idx + 1}`,
      stageLabel: step.stageLabel,
      instruction: step.instruction,
      durationMin: step.durationMin,
      originalTimestampSec: step.videoTimestampSec,
      timestampText:
        step.videoTimestampSec !== undefined ? formatTimestamp(step.videoTimestampSec) : '',
    }))
  );
  const [nextRowSeq, setNextRowSeq] = useState(
    Math.max(draft.recipe.ingredients.length, draft.recipe.steps.length) + 1
  );

  const safeSourceUrl = safeExternalUrl(draft.recipe.sourceUrl);
  const isYouTubeDraft = isYouTubeUrl(draft.recipe.sourceUrl);

  const addIngredientRow = () => {
    const seq = nextRowSeq;
    setNextRowSeq(seq + 1);
    setIngredients((prev) => [
      ...prev,
      {
        rowKey: `draft-ing-${seq}`,
        ingredientId: '',
        originalName: '',
        name: '',
        quantity: 100,
        unit: 'g',
        prepNote: '',
      },
    ]);
  };

  const addStepRow = () => {
    const seq = nextRowSeq;
    setNextRowSeq(seq + 1);
    setSteps((prev) => [
      ...prev,
      {
        rowKey: `draft-step-${seq}`,
        stageLabel: `Step ${prev.length + 1}`,
        instruction: '',
        timestampText: '',
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;

    const catalogByLowerName = new Map(
      catalog.map((item) => [item.name.trim().toLowerCase(), item])
    );

    const builtIngredients: RecipeIngredient[] = ingredients
      .filter((row) => row.name.trim().length > 0)
      .map((row, idx) => {
        const cleanName = row.name.trim();
        const catalogMatch = catalogByLowerName.get(cleanName.toLowerCase());
        const keepOriginalId =
          row.ingredientId &&
          row.originalName.trim().toLowerCase() === cleanName.toLowerCase();
        const ingredientId = catalogMatch
          ? catalogMatch.id
          : keepOriginalId
            ? row.ingredientId
            : `custom-${slugifyIngredientId(cleanName) || `item-${idx + 1}`}`;
        return {
          id: `ing-${idx + 1}`,
          ingredientId,
          name: catalogMatch?.name ?? cleanName,
          quantity: Math.max(0.1, Number(row.quantity) || 1),
          unit: row.unit,
          prepNote: row.prepNote.trim() || undefined,
          orderIndex: idx,
        };
      });

    const nonEmptySteps = steps.filter((s) => s.instruction.trim().length > 0);
    const derived = deriveCfeStepsFromText(
      builtIngredients,
      nonEmptySteps.map((s) => s.instruction.trim())
    );

    const builtSteps: RecipeStep[] =
      nonEmptySteps.length > 0
        ? derived.map((step, idx) => {
            const edited = nonEmptySteps[idx]!;
            const rawTs = edited.timestampText.trim();
            const resolvedTimestampSec = !rawTs
              ? undefined
              : parseTimestampToSeconds(rawTs) ?? edited.originalTimestampSec;
            return {
              ...step,
              stageLabel: edited.stageLabel.trim() || step.stageLabel,
              ...(edited.durationMin ? { durationMin: edited.durationMin } : {}),
              ...(resolvedTimestampSec !== undefined
                ? { videoTimestampSec: resolvedTimestampSec }
                : {}),
            };
          })
        : derived;

    await onSave({
      title: title.trim(),
      description: description.trim(),
      servings: Math.max(1, Math.min(12, Math.round(servings) || 4)),
      prepMin: Math.max(0, Math.round(prepMin) || 0),
      cookMin: Math.max(0, Math.round(cookMin) || 0),
      inspiredBy: draft.recipe.inspiredBy,
      sourceUrl: draft.recipe.sourceUrl,
      imageUrl: draft.recipe.imageUrl,
      dietaryTags: draft.recipe.dietaryTags,
      appliances: draft.recipe.appliances.length > 0 ? draft.recipe.appliances : ['hob'],
      ingredients: builtIngredients,
      steps: builtSteps,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-2xl border border-rule bg-linen text-ink shadow-[var(--shadow-floating)] sm:rounded-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-rule px-5 py-4">
        <div className="min-w-0">
          <h3 id="import-recipe-title" className="font-display text-lg font-medium text-ink">
            Review recipe draft
          </h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-umber">
            <span>Edit anything below before saving as a new recipe.</span>
            {safeSourceUrl && (
              <a
                href={safeSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-copper underline decoration-copper/40 underline-offset-2 hover:text-copper-dark"
              >
                {isYouTubeDraft ? 'Watch video' : 'Source'}
                <ExternalLink className="h-3 w-3 stroke-[1.75]" />
              </a>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          aria-label="Close"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rule bg-ivory text-umber transition-colors duration-150 hover:bg-stone hover:text-ink disabled:opacity-40"
        >
          <X className="h-4 w-4 stroke-[1.75]" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
        {draft.importNotice && (
          <div
            role="status"
            className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
              draft.isPartialDraft
                ? 'border-saffron/40 bg-saffron-soft text-ink'
                : 'border-herb/30 bg-herb-soft text-herb'
            }`}
          >
            {draft.isPartialDraft ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-saffron" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-herb" />
            )}
            <span>{draft.importNotice}</span>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-danger" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 sm:col-span-2">
            <span className="font-medium text-umber">Title</span>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-rule bg-ivory px-3.5 py-2 text-sm text-ink focus:border-ink focus:outline-none"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="font-medium text-umber">Short description</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-rule bg-ivory px-3.5 py-2 text-sm text-ink focus:border-ink focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-3 gap-2 sm:col-span-2">
            <label className="space-y-1">
              <span className="font-medium text-umber">Servings</span>
              <input
                type="number"
                min={1}
                max={12}
                value={servings}
                onChange={(e) => setServings(Number(e.target.value) || 4)}
                className="w-full rounded-xl border border-rule bg-ivory px-3 py-2 text-sm tabular-nums text-ink focus:border-ink focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-umber">Prep (min)</span>
              <input
                type="number"
                min={0}
                value={prepMin}
                onChange={(e) => setPrepMin(Number(e.target.value) || 0)}
                className="w-full rounded-xl border border-rule bg-ivory px-3 py-2 text-sm tabular-nums text-ink focus:border-ink focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-umber">Cook (min)</span>
              <input
                type="number"
                min={0}
                value={cookMin}
                onChange={(e) => setCookMin(Number(e.target.value) || 0)}
                className="w-full rounded-xl border border-rule bg-ivory px-3 py-2 text-sm tabular-nums text-ink focus:border-ink focus:outline-none"
              />
            </label>
          </div>
        </div>

        <div className="space-y-2.5 rounded-2xl border border-rule bg-ivory p-4">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-ink">
              Ingredients ({ingredients.length})
            </span>
            <button
              type="button"
              onClick={addIngredientRow}
              className="inline-flex items-center gap-1 rounded-lg bg-copper-soft px-2.5 py-1 text-xs font-medium text-copper transition-colors duration-150 hover:bg-copper hover:text-ivory"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2]" />
              Add ingredient
            </button>
          </div>

          {ingredients.length === 0 ? (
            <p className="rounded-lg border border-dashed border-rule bg-linen/60 px-3 py-2.5 text-xs text-umber">
              No ingredients were detected in the video description. Add ingredients above or save
              now and edit later.
            </p>
          ) : (
            ingredients.map((row, idx) => (
              <div key={row.rowKey} className="grid grid-cols-12 gap-2">
                <input
                  value={row.name}
                  onChange={(e) =>
                    setIngredients((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, name: e.target.value } : item
                      )
                    )
                  }
                  placeholder="Ingredient name"
                  aria-label={`Ingredient ${idx + 1} name`}
                  className="col-span-5 rounded-lg border border-rule bg-linen px-2.5 py-1.5 text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                />
                <input
                  type="number"
                  step="any"
                  min={0.1}
                  value={row.quantity}
                  onChange={(e) =>
                    setIngredients((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, quantity: Number(e.target.value) || 0 } : item
                      )
                    )
                  }
                  aria-label={`Ingredient ${idx + 1} quantity`}
                  className="col-span-2 rounded-lg border border-rule bg-linen px-2 py-1.5 tabular-nums text-ink focus:border-ink focus:outline-none"
                />
                <select
                  value={row.unit}
                  onChange={(e) =>
                    setIngredients((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, unit: e.target.value as Unit } : item
                      )
                    )
                  }
                  aria-label={`Ingredient ${idx + 1} unit`}
                  className="col-span-2 rounded-lg border border-rule bg-linen px-1.5 py-1.5 text-ink focus:border-ink focus:outline-none"
                >
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                <input
                  value={row.prepNote}
                  onChange={(e) =>
                    setIngredients((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, prepNote: e.target.value } : item
                      )
                    )
                  }
                  placeholder="prep note"
                  aria-label={`Ingredient ${idx + 1} prep note`}
                  className="col-span-2 rounded-lg border border-rule bg-linen px-2 py-1.5 text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setIngredients((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label={`Remove ingredient ${idx + 1}`}
                  className="col-span-1 flex items-center justify-center rounded-lg text-ash transition-colors duration-150 hover:bg-danger-soft hover:text-danger"
                >
                  <Trash2 className="h-4 w-4 stroke-[1.5]" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="space-y-2.5 rounded-2xl border border-rule bg-ivory p-4">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-ink">Steps &amp; timestamps ({steps.length})</span>
            <button
              type="button"
              onClick={addStepRow}
              className="inline-flex items-center gap-1 rounded-lg bg-copper-soft px-2.5 py-1 text-xs font-medium text-copper transition-colors duration-150 hover:bg-copper hover:text-ivory"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2]" />
              Add step
            </button>
          </div>

          {steps.map((step, idx) => {
            const parsedSec = step.timestampText.trim()
              ? parseTimestampToSeconds(step.timestampText)
              : null;
            const previewTsUrl =
              parsedSec !== null
                ? buildYouTubeTimestampUrl(draft.recipe.sourceUrl, parsedSec)
                : null;
            return (
              <div key={step.rowKey} className="space-y-2 rounded-xl border border-rule bg-linen/70 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={step.stageLabel}
                    onChange={(e) =>
                      setSteps((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, stageLabel: e.target.value } : s))
                      )
                    }
                    placeholder={`Step ${idx + 1}`}
                    aria-label={`Step ${idx + 1} label`}
                    className="min-w-0 flex-1 rounded-lg border border-rule bg-ivory px-2.5 py-1.5 text-xs font-medium text-ink focus:border-ink focus:outline-none"
                  />
                  {isYouTubeDraft && (
                    <label className="flex items-center gap-1 text-xs text-umber">
                      <span>Time</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={step.timestampText}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) =>
                              i === idx ? { ...s, timestampText: e.target.value } : s
                            )
                          )
                        }
                        placeholder="0:00"
                        aria-label={`Step ${idx + 1} timestamp`}
                        className="w-16 rounded-lg border border-rule bg-ivory px-2 py-1.5 font-mono text-xs tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                      />
                    </label>
                  )}
                  {previewTsUrl && parsedSec !== null && (
                    <a
                      href={previewTsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-copper/35 bg-copper-soft px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-copper transition-colors hover:bg-copper hover:text-ivory"
                    >
                      <Play className="h-2.5 w-2.5 fill-current stroke-[1.75]" />
                      <span>{formatTimestamp(parsedSec)}</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Remove step ${idx + 1}`}
                    className="rounded-lg p-1 text-ash transition-colors duration-150 hover:bg-danger-soft hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4 stroke-[1.5]" />
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={step.instruction}
                  onChange={(e) =>
                    setSteps((prev) =>
                      prev.map((s, i) => (i === idx ? { ...s, instruction: e.target.value } : s))
                    )
                  }
                  placeholder="Step instruction"
                  aria-label={`Step ${idx + 1} instruction`}
                  className="w-full rounded-lg border border-rule bg-ivory px-2.5 py-1.5 text-xs text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-rule px-5 py-4">
        <button
          type="button"
          onClick={onBack}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-umber transition-colors duration-150 hover:bg-stone hover:text-ink disabled:opacity-40"
        >
          <ArrowLeft className="h-3.5 w-3.5 stroke-[1.75]" />
          Back
        </button>
        <PrimaryButton type="submit" size="sm" disabled={saving || !title.trim()}>
          <Save className="h-3.5 w-3.5 stroke-[1.75]" />
          {saving ? 'Saving…' : 'Save recipe'}
        </PrimaryButton>
      </div>
    </form>
  );
}

export function ImportRecipeSheet({
  importing,
  savingDraft = false,
  error,
  draft = null,
  catalog = [],
  onImport,
  onSaveDraft,
  onDiscardDraft,
  onOpenManual,
  onClose,
}: Props) {
  const [url, setUrl] = useState('');
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const canSubmit = url.trim().length > 0 && !importing;
  const detectedYouTube = isYouTubeUrl(url);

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
        if (e.target === e.currentTarget && !importing && !savingDraft) onClose();
      }}
    >
      {draft && onSaveDraft && onDiscardDraft ? (
        <div role="dialog" aria-modal="true" aria-labelledby="import-recipe-title" className="w-full max-w-2xl">
          <ImportDraftEditor
            key={draft.recipe.id}
            draft={draft}
            catalog={catalog}
            saving={savingDraft}
            error={error}
            onSave={onSaveDraft}
            onBack={onDiscardDraft}
            onClose={onClose}
          />
        </div>
      ) : (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-recipe-title"
          className="w-full max-w-md rounded-t-2xl border border-rule bg-linen px-6 pb-8 pt-3 text-ink shadow-[var(--shadow-floating)] sm:rounded-2xl sm:pb-6"
        >
          <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-ink/20 sm:hidden" />

          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 id="import-recipe-title" className="font-display text-xl font-medium tracking-tight text-ink">
                Import a recipe
              </h3>
              <p className="mt-1 text-sm text-umber">
                Paste a public recipe page or YouTube cooking video link to build an editable
                Cooking for Engineers table.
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
            <div className="flex items-center gap-2 rounded-xl border border-rule bg-ivory p-1.5 pl-3.5 shadow-[var(--shadow-card)] focus-within:border-ink">
              <Link2 className="h-4 w-4 shrink-0 stroke-[1.5] text-ash" />
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Recipe or YouTube link"
                aria-label="Recipe link"
                autoFocus
                className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-ink placeholder:text-ash focus:outline-none"
              />
              <InkButton size="sm" onClick={handlePaste} className="shrink-0">
                Paste
              </InkButton>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {SOURCE_CHIPS.map((chip) => {
                const isActiveYouTube = chip === 'YouTube' && detectedYouTube;
                return (
                  <span
                    key={chip}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                      isActiveYouTube
                        ? 'bg-copper-soft text-copper ring-1 ring-copper/35'
                        : 'bg-stone text-umber'
                    }`}
                  >
                    {chip}
                  </span>
                );
              })}
            </div>

            {detectedYouTube && (
              <p className="rounded-xl border border-copper/25 bg-copper-soft/50 px-3 py-2 text-xs text-ink">
                YouTube video detected — we&apos;ll extract ingredients, chapters, and step
                timestamps into an editable draft before saving.
              </p>
            )}

            {pasteNotice && <p className="text-xs text-umber">{pasteNotice}</p>}

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-danger" />
                <span>{error}</span>
              </div>
            )}

            <PrimaryButton type="submit" size="lg" disabled={!canSubmit} className="w-full">
              {importing
                ? detectedYouTube
                  ? 'Extracting video recipe…'
                  : 'Importing…'
                : detectedYouTube
                  ? 'Build editable draft'
                  : 'Import recipe'}
            </PrimaryButton>
          </form>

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
      )}
    </div>
  );
}
