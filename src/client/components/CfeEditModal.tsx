import { useState } from 'react';
import { Plus, Trash2, Save } from 'lucide-react';
import type { Recipe, RecipeStep } from '../../shared/types.js';
import { BottomSheet, LimeButton, SecondaryButton, ToggleChip } from './ui/index.js';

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
    <BottomSheet
      title="Edit Steps & Merges"
      subtitle="Both Standard and Cooking for Engineers views stay synced automatically."
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <div className="flex items-center justify-end gap-2">
          <SecondaryButton size="sm" onClick={onClose}>
            Cancel
          </SecondaryButton>
          <LimeButton size="sm" disabled={saving} onClick={handleSave}>
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving…' : 'Save Changes'}
          </LimeButton>
        </div>
      }
    >
      <div className="space-y-4 p-5">
        {steps.map((step, idx) => (
          <div
            key={step.id}
            className="space-y-3 rounded-2xl border border-border-warm bg-surface p-4 shadow-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-sage">
                Col
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={step.stageIndex}
                  onChange={(e) => updateStep(idx, { stageIndex: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-14 rounded-xl border border-border-warm bg-cream px-2.5 py-1.5 text-xs font-semibold tabular-nums text-forest focus:border-forest focus:outline-none"
                />
              </label>
              <input
                type="text"
                value={step.stageLabel}
                onChange={(e) => updateStep(idx, { stageLabel: e.target.value })}
                placeholder="Stage label (e.g. Sear)"
                className="flex-1 rounded-xl border border-border-warm bg-cream px-3 py-1.5 text-xs font-medium text-forest placeholder:text-sage-light focus:border-forest focus:outline-none"
              />
              <label className="flex items-center gap-1 text-xs font-medium text-sage">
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
                  className="w-14 rounded-xl border border-border-warm bg-cream px-2.5 py-1.5 text-xs font-semibold tabular-nums text-forest focus:border-forest focus:outline-none"
                />
              </label>
              <button
                type="button"
                onClick={() => removeStep(idx)}
                className="rounded-full p-1.5 text-sage hover:bg-danger-soft hover:text-danger"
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
              className="w-full rounded-xl border border-border-warm bg-cream px-3 py-2 text-xs text-forest placeholder:text-sage-light focus:border-forest focus:outline-none"
            />

            <div>
              <div className="mb-2 text-[11px] font-semibold text-sage">
                Ingredients merged in this step ({step.ingredientIds.length}):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recipe.ingredients.map((ing) => (
                  <ToggleChip
                    key={ing.id}
                    label={ing.name}
                    active={step.ingredientIds.includes(ing.id)}
                    onClick={() => toggleIngredientInStep(idx, ing.id)}
                  />
                ))}
              </div>
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={addStep}
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-forest/25 bg-surface py-3 text-xs font-semibold text-forest transition hover:border-forest hover:bg-lime-soft/50"
        >
          <Plus className="h-4 w-4" />
          Add Step / Stage
        </button>
      </div>
    </BottomSheet>
  );
}
