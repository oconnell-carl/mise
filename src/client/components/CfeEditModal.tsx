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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#132A1B]/45 backdrop-blur-[2px] p-0 sm:items-center sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-[28px] border border-[#E6E3DA] bg-[#F6F5F0] text-[#132A1B] shadow-2xl sm:rounded-[28px]">
        <div className="flex items-center justify-between border-b border-[#E6E3DA] px-5 py-4">
          <div>
            <h3 className="text-base font-bold text-[#132A1B]">Edit Steps &amp; Merges</h3>
            <p className="text-xs text-[#5B655D]">
              Preparation and Cooking for Engineers views stay synced automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full bg-white p-2 text-[#5B655D] shadow-xs transition hover:bg-[#EAE8E1] hover:text-[#132A1B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {steps.map((step, idx) => (
            <div
              key={step.id}
              className="space-y-3 rounded-2xl border border-[#ECEAE3] bg-white p-4 shadow-[0_1px_6px_rgba(19,42,27,0.03)]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-[#5B655D]">
                  Col
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={step.stageIndex}
                    onChange={(e) =>
                      updateStep(idx, { stageIndex: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-14 rounded-xl border border-[#E4E1D8] bg-[#F6F5F0] px-2.5 py-1.5 text-xs text-[#132A1B] focus:border-[#132A1B] focus:outline-none"
                  />
                </label>
                <input
                  type="text"
                  value={step.stageLabel}
                  onChange={(e) => updateStep(idx, { stageLabel: e.target.value })}
                  placeholder="Stage label (e.g. Sear)"
                  className="flex-1 rounded-xl border border-[#E4E1D8] bg-[#F6F5F0] px-3 py-1.5 text-xs text-[#132A1B] placeholder:text-[#8E9690] focus:border-[#132A1B] focus:outline-none"
                />
                <label className="flex items-center gap-1 text-xs font-medium text-[#5B655D]">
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
                    className="w-14 rounded-xl border border-[#E4E1D8] bg-[#F6F5F0] px-2.5 py-1.5 text-xs text-[#132A1B] focus:border-[#132A1B] focus:outline-none"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => removeStep(idx)}
                  className="rounded-full p-1.5 text-[#8E9690] transition hover:bg-rose-50 hover:text-rose-600"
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
                className="w-full rounded-xl border border-[#E4E1D8] bg-[#F6F5F0] px-3 py-2 text-xs text-[#132A1B] placeholder:text-[#8E9690] focus:border-[#132A1B] focus:outline-none"
              />

              <div>
                <div className="mb-1.5 text-[11px] font-medium text-[#5B655D]">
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
                        className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                          active
                            ? 'bg-[#EEF6C7] text-[#132A1B] ring-1 ring-[#8DAE20]/60'
                            : 'bg-[#F0EFE9] text-[#5B655D] hover:bg-[#E6E4DC]'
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
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[#CFCBC0] bg-white/60 py-3 text-xs font-semibold text-[#132A1B] transition hover:border-[#132A1B] hover:bg-white"
          >
            <Plus className="h-4 w-4" />
            Add Step / Stage
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#E6E3DA] px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-4 py-2 text-xs font-medium text-[#5B655D] transition hover:bg-[#EAE8E1] hover:text-[#132A1B]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#C8E64C] px-5 py-2 text-xs font-semibold text-[#132A1B] transition hover:bg-[#bddb41] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
