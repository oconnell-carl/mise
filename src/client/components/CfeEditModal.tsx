import { useState } from 'react';
import { Plus, Trash2, X, Save } from 'lucide-react';
import type { Recipe, RecipeStep } from '../../shared/types.js';
import {
  formatTimestamp,
  isYouTubeUrl,
  parseTimestampToSeconds,
} from '../../shared/youtube.js';
import { PrimaryButton } from './ui/index.js';

interface Props {
  recipe: Recipe;
  onSave: (steps: RecipeStep[]) => Promise<void>;
  onClose: () => void;
}

export function CfeEditModal({ recipe, onSave, onClose }: Props) {
  const [steps, setSteps] = useState<RecipeStep[]>(() =>
    recipe.steps.map((s) => ({ ...s, ingredientIds: [...s.ingredientIds] }))
  );
  const [timestampInputs, setTimestampInputs] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      recipe.steps
        .filter((s) => s.videoTimestampSec !== undefined)
        .map((s) => [s.id, formatTimestamp(s.videoTimestampSec!)])
    )
  );
  const [saving, setSaving] = useState(false);

  const showVideoTimestamps =
    isYouTubeUrl(recipe.sourceUrl) || steps.some((s) => s.videoTimestampSec !== undefined);

  const updateStep = (idx: number, patch: Partial<RecipeStep>) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const toggleIngredientInStep = (stepIdx: number, ingId: string) => {
    setSteps((prev) =>
      prev.map((s, i) => {
        if (i !== stepIdx) return s;
        const exists = s.ingredientIds.includes(ingId);
        return {
          ...s,
          ingredientIds: exists
            ? s.ingredientIds.filter((id) => id !== ingId)
            : [...s.ingredientIds, ingId],
        };
      })
    );
  };

  const addStep = () => {
    const maxStage = steps.reduce((m, s) => Math.max(m, s.stageIndex), -1);
    setSteps((prev) => [
      ...prev,
      {
        id: `step-${Date.now()}`,
        stageIndex: maxStage + 1,
        stageLabel: `Stage ${maxStage + 2}`,
        instruction: '',
        ingredientIds: [],
      },
    ]);
  };

  const removeStep = (idx: number) => {
    setSteps((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const normalized = steps
        .filter((s) => s.instruction.trim().length > 0)
        .map((s) => {
          const rawTs = (timestampInputs[s.id] ?? '').trim();
          if (!rawTs) {
            const copy: RecipeStep = { ...s };
            delete copy.videoTimestampSec;
            return copy;
          }
          const parsedSec = parseTimestampToSeconds(rawTs);
          return {
            ...s,
            videoTimestampSec: parsedSec !== null ? parsedSec : s.videoTimestampSec,
          };
        });
      await onSave(normalized);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-2xl border border-rule bg-linen text-ink shadow-[var(--shadow-floating)] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-rule px-5 py-4">
          <div>
            <h3 className="font-display text-lg font-medium text-ink">Edit steps &amp; merges</h3>
            <p className="text-xs text-umber">
              Preparation and Cooking for Engineers views stay synced automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-rule bg-ivory text-umber transition-colors duration-150 hover:bg-stone hover:text-ink"
          >
            <X className="h-4 w-4 stroke-[1.75]" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {steps.map((step, idx) => (
            <div
              key={step.id}
              className="space-y-3 rounded-2xl border border-rule bg-ivory p-4 shadow-[var(--shadow-card)]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-umber">
                  Col
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={step.stageIndex}
                    onChange={(e) =>
                      updateStep(idx, { stageIndex: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-14 rounded-lg border border-rule bg-linen px-2.5 py-1.5 text-xs tabular-nums text-ink focus:border-ink focus:outline-none"
                  />
                </label>
                <input
                  type="text"
                  value={step.stageLabel}
                  onChange={(e) => updateStep(idx, { stageLabel: e.target.value })}
                  placeholder="Stage label (e.g. Sear)"
                  className="flex-1 rounded-lg border border-rule bg-linen px-3 py-1.5 text-xs text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                />
                <label className="flex items-center gap-1 text-xs font-medium text-umber">
                  Min
                  <input
                    type="number"
                    min={0}
                    value={step.durationMin ?? ''}
                    onChange={(e) =>
                      updateStep(idx, {
                        durationMin: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    className="w-14 rounded-lg border border-rule bg-linen px-2.5 py-1.5 text-xs tabular-nums text-ink focus:border-ink focus:outline-none"
                  />
                </label>
                {showVideoTimestamps && (
                  <label className="flex items-center gap-1 text-xs font-medium text-umber">
                    Video
                    <input
                      type="text"
                      inputMode="numeric"
                      value={timestampInputs[step.id] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setTimestampInputs((prev) => ({ ...prev, [step.id]: val }));
                        const parsed = parseTimestampToSeconds(val);
                        if (!val.trim()) {
                          updateStep(idx, { videoTimestampSec: undefined });
                        } else if (parsed !== null) {
                          updateStep(idx, { videoTimestampSec: parsed });
                        }
                      }}
                      placeholder="1:20"
                      aria-label={`Video timestamp for step ${idx + 1}`}
                      className="w-16 rounded-lg border border-rule bg-linen px-2 py-1.5 font-mono text-xs tabular-nums text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                    />
                  </label>
                )}
                <button
                  type="button"
                  onClick={() => removeStep(idx)}
                  className="rounded-lg p-1.5 text-ash transition-colors duration-150 hover:bg-danger-soft hover:text-danger"
                  title="Delete step"
                >
                  <Trash2 className="h-4 w-4 stroke-[1.5]" />
                </button>
              </div>

              <textarea
                rows={2}
                value={step.instruction}
                onChange={(e) => updateStep(idx, { instruction: e.target.value })}
                placeholder="Step instruction"
                className="w-full rounded-lg border border-rule bg-linen px-3 py-2 text-xs text-ink placeholder:text-ash focus:border-ink focus:outline-none"
              />

              <div>
                <div className="mb-1.5 text-xs font-medium text-umber">
                  Ingredients merged in this step ({step.ingredientIds.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recipe.ingredients.map((ing) => {
                    const active = step.ingredientIds.includes(ing.id);
                    return (
                      <button
                        key={ing.id}
                        type="button"
                        onClick={() => toggleIngredientInStep(idx, ing.id)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                          active
                            ? 'bg-copper-soft text-copper ring-1 ring-copper/35'
                            : 'bg-stone text-umber hover:bg-rule'
                        }`}
                      >
                        {ing.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={addStep}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-rule bg-ivory/70 py-3 text-xs font-medium text-ink transition-colors duration-150 hover:border-ink/40 hover:bg-ivory"
          >
            <Plus className="h-4 w-4 stroke-[1.75]" />
            Add step or stage
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-rule px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-medium text-umber transition-colors duration-150 hover:bg-stone hover:text-ink"
          >
            Cancel
          </button>
          <PrimaryButton size="sm" disabled={saving} onClick={handleSave}>
            <Save className="h-3.5 w-3.5 stroke-[1.75]" />
            {saving ? 'Saving…' : 'Save changes'}
          </PrimaryButton>
        </div>
      </div>
    </div>
  );
}
