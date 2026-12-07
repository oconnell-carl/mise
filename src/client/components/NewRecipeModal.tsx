import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  ALL_APPLIANCES,
  ALL_DIETARY_TAGS,
  type Appliance,
  type DietaryTag,
  type IngredientCatalogItem,
  type Recipe,
  type RecipeIngredient,
  type Unit,
} from '../../shared/types.js';
import { deriveCfeStepsFromText } from '../../shared/cfe.js';
import { BottomSheet, LimeButton, SecondaryButton, ToggleChip } from './ui/index.js';

interface Props {
  catalog: IngredientCatalogItem[];
  onCreate: (recipe: Partial<Recipe>) => Promise<void>;
  onClose: () => void;
}

const UNITS: Unit[] = ['g', 'kg', 'ml', 'l', 'pcs', 'tbsp', 'tsp', 'clove', 'can', 'slice', 'bunch'];

export function NewRecipeModal({ catalog, onCreate, onClose }: Props) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [servings, setServings] = useState(4);
  const [prepMin, setPrepMin] = useState(10);
  const [cookMin, setCookMin] = useState(20);
  const [dietaryTags, setDietaryTags] = useState<DietaryTag[]>([]);
  const [appliances, setAppliances] = useState<Appliance[]>(['hob']);
  const [ingredients, setIngredients] = useState<
    Array<{ ingredientId: string; quantity: number; unit: Unit; prepNote: string }>
  >([{ ingredientId: catalog[0]?.id ?? 'chicken-breast', quantity: 400, unit: 'g', prepNote: '' }]);
  const [stepsText, setStepsText] = useState('');
  const [saving, setSaving] = useState(false);

  const toggleArr = <T,>(arr: T[], val: T, set: (next: T[]) => void) => {
    set(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const catMap = new Map(catalog.map((c) => [c.id, c]));
      const builtIngs: RecipeIngredient[] = ingredients.map((row, idx) => ({
        id: `ing-${idx + 1}`,
        ingredientId: row.ingredientId,
        name: catMap.get(row.ingredientId)?.name ?? row.ingredientId,
        quantity: row.quantity,
        unit: row.unit,
        prepNote: row.prepNote.trim() || undefined,
        orderIndex: idx,
      }));
      const rawSteps = stepsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const steps = deriveCfeStepsFromText(builtIngs, rawSteps);

      await onCreate({
        title: title.trim(),
        description: description.trim(),
        servings,
        prepMin,
        cookMin,
        dietaryTags,
        appliances: appliances.length > 0 ? appliances : ['hob'],
        ingredients: builtIngs,
        steps,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      title="Add Recipe"
      subtitle="Cooking for Engineers table is derived automatically from your steps."
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <div className="flex justify-end gap-2">
          <SecondaryButton size="sm" onClick={onClose}>
            Cancel
          </SecondaryButton>
          <LimeButton type="submit" form="new-recipe-form" size="sm" disabled={saving}>
            {saving ? 'Saving…' : 'Create Recipe'}
          </LimeButton>
        </div>
      }
    >
      <form id="new-recipe-form" onSubmit={handleSubmit} className="space-y-4 p-5 text-xs">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 sm:col-span-2">
            <span className="font-semibold text-forest">Title</span>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Garlic Butter Chicken & Broccoli"
              className="w-full rounded-2xl border border-border-warm bg-surface px-3.5 py-2.5 text-sm text-forest placeholder:text-sage-light focus:border-forest focus:outline-none"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="font-semibold text-forest">Short description</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Quick weeknight dinner..."
              className="w-full rounded-2xl border border-border-warm bg-surface px-3.5 py-2.5 text-sm text-forest placeholder:text-sage-light focus:border-forest focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-3 gap-2 sm:col-span-2">
            <label className="space-y-1">
              <span className="font-semibold text-sage">Servings</span>
              <input
                type="number"
                min={1}
                max={12}
                value={servings}
                onChange={(e) => setServings(Number(e.target.value) || 4)}
                className="w-full rounded-2xl border border-border-warm bg-surface px-3 py-2 text-sm font-semibold tabular-nums text-forest focus:border-forest focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-sage">Prep (min)</span>
              <input
                type="number"
                min={0}
                value={prepMin}
                onChange={(e) => setPrepMin(Number(e.target.value) || 0)}
                className="w-full rounded-2xl border border-border-warm bg-surface px-3 py-2 text-sm font-semibold tabular-nums text-forest focus:border-forest focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-sage">Cook (min)</span>
              <input
                type="number"
                min={0}
                value={cookMin}
                onChange={(e) => setCookMin(Number(e.target.value) || 0)}
                className="w-full rounded-2xl border border-border-warm bg-surface px-3 py-2 text-sm font-semibold tabular-nums text-forest focus:border-forest focus:outline-none"
              />
            </label>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-forest">Ingredients</span>
            <button
              type="button"
              onClick={() =>
                setIngredients((prev) => [
                  ...prev,
                  { ingredientId: catalog[0]?.id ?? 'onion', quantity: 100, unit: 'g', prepNote: '' },
                ])
              }
              className="inline-flex items-center gap-1 rounded-full bg-lime-soft px-3 py-1 font-semibold text-forest hover:bg-lime"
            >
              <Plus className="h-3.5 w-3.5" /> Add ingredient
            </button>
          </div>
          {ingredients.map((row, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2">
              <select
                value={row.ingredientId}
                onChange={(e) =>
                  setIngredients((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, ingredientId: e.target.value } : r))
                  )
                }
                className="col-span-5 rounded-xl border border-border-warm bg-surface px-2.5 py-2 text-forest focus:border-forest focus:outline-none"
              >
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="any"
                min={0.1}
                value={row.quantity}
                onChange={(e) =>
                  setIngredients((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, quantity: Number(e.target.value) || 0 } : r))
                  )
                }
                className="col-span-2 rounded-xl border border-border-warm bg-surface px-2.5 py-2 tabular-nums text-forest focus:border-forest focus:outline-none"
              />
              <select
                value={row.unit}
                onChange={(e) =>
                  setIngredients((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, unit: e.target.value as Unit } : r))
                  )
                }
                className="col-span-2 rounded-xl border border-border-warm bg-surface px-2 py-2 text-forest focus:border-forest focus:outline-none"
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
              <input
                placeholder="prep note"
                value={row.prepNote}
                onChange={(e) =>
                  setIngredients((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, prepNote: e.target.value } : r))
                  )
                }
                className="col-span-2 rounded-xl border border-border-warm bg-surface px-2.5 py-2 text-forest placeholder:text-sage-light focus:border-forest focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setIngredients((prev) => prev.filter((_, i) => i !== idx))}
                className="col-span-1 flex items-center justify-center rounded-full text-sage hover:bg-danger-soft hover:text-danger"
                aria-label="Remove ingredient"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        <label className="block space-y-1">
          <span className="font-semibold text-forest">
            Steps (one per line — Cooking for Engineers table is auto-derived and editable after saving)
          </span>
          <textarea
            rows={4}
            value={stepsText}
            onChange={(e) => setStepsText(e.target.value)}
            placeholder={'Dice chicken and chop garlic.\nSear chicken in olive oil 6 min.\nCombine with broccoli and serve.'}
            className="w-full rounded-2xl border border-border-warm bg-surface px-3.5 py-2.5 text-sm text-forest placeholder:text-sage-light focus:border-forest focus:outline-none"
          />
        </label>

        <div className="space-y-2">
          <span className="font-semibold text-sage">Appliances</span>
          <div className="flex flex-wrap gap-1.5">
            {ALL_APPLIANCES.map((a) => (
              <ToggleChip
                key={a}
                label={a}
                active={appliances.includes(a)}
                onClick={() => toggleArr(appliances, a, setAppliances)}
              />
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <span className="font-semibold text-sage">Dietary tags</span>
          <div className="flex flex-wrap gap-1.5">
            {ALL_DIETARY_TAGS.map((t) => (
              <ToggleChip
                key={t}
                label={t}
                active={dietaryTags.includes(t)}
                onClick={() => toggleArr(dietaryTags, t, setDietaryTags)}
              />
            ))}
          </div>
        </div>
      </form>
    </BottomSheet>
  );
}
