import { useState } from 'react';
import { Plus, Trash2, X, Save } from 'lucide-react';
import type { Recipe, RecipeStep } from '../../shared/types.js';

interface Props {
  recipe: Recipe;
  onSave: (steps: RecipeStep[]) => Promise<void>;
  onClose: () => void;
}

/**
 * Separate modal/drawer for editing Cooking for Engineers steps & ingredient merges
 * so the main cooking table stays clean and clutter-free.
 */
export function CfeEditModal({ recipe, onSave, onClose }: Props) {
  const [steps, setSteps] = useState<RecipeStep[]>(() =>
    recipe.steps.map((s) => ({ ...s, ingredientIds: [...s.ingredientIds] }))
  );
  const [saving, setSaving] = useState(false);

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
      await onSave(steps.filter((s) => s.instruction.trim().length > 0));
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-2xl border border-stone-700 bg-stone-900 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-stone-100">Edit Steps &amp; Merges</h3>
            <p className="text-xs text-stone-400">
              Both Standard and Cooking for Engineers views stay synced automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {steps.map((step, idx) => (
            <div key={step.id} className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/70 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-stone-400">
                  Col
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={step.stageIndex}
                    onChange={(e) => updateStep(idx, { stageIndex: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-14 rounded-md border border-stone-700 bg-stone-900 px-2 py-1 text-xs text-stone-100"
                  />
                </label>
                <input
                  type="text"
                  value={step.stageLabel}
                  onChange={(e) => updateStep(idx, { stageLabel: e.target.value })}
                  placeholder="Stage label (e.g. Sear)"
                  className="flex-1 rounded-md border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-100"
                />
                <label className="flex items-center gap-1 text-xs text-stone-400">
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
                    className="w-14 rounded-md border border-stone-700 bg-stone-900 px-2 py-1 text-xs text-stone-100"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => removeStep(idx)}
                  className="rounded-md p-1.5 text-stone-500 hover:bg-red-950/60 hover:text-red-400"
                  title="Delete step"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <textarea
                rows={2}
                value={step.instruction}
                onChange={(e) => updateStep(idx, { instruction: e.target.value })}
                placeholder="Step instruction..."
                className="w-full rounded-md border border-stone-700 bg-stone-900 px-3 py-2 text-xs text-stone-100"
              />

              <div>
                <div className="mb-1.5 text-[11px] font-medium text-stone-400">
                  Ingredients merged in this step ({step.ingredientIds.length}):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recipe.ingredients.map((ing) => {
                    const active = step.ingredientIds.includes(ing.id);
                    return (
                      <button
                        key={ing.id}
                        type="button"
                        onClick={() => toggleIngredientInStep(idx, ing.id)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          active
                            ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/50'
                            : 'bg-stone-800 text-stone-400 hover:bg-stone-700'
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
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-stone-700 py-2.5 text-xs font-medium text-stone-300 hover:border-stone-500 hover:bg-stone-800/50"
          >
            <Plus className="h-4 w-4" />
            Add Step / Stage
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3.5 py-2 text-xs font-medium text-stone-400 hover:text-stone-200"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
