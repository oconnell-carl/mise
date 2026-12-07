import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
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
import { PrimaryButton } from './ui/index.js';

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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-2xl border border-rule bg-linen text-ink shadow-[var(--shadow-floating)] sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-rule px-5 py-4">
          <h3 className="font-display text-lg font-medium text-ink">Add recipe</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-rule bg-ivory text-umber transition-colors duration-150 hover:bg-stone hover:text-ink"
          >
            <X className="h-4 w-4 stroke-[1.75]" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 sm:col-span-2">
              <span className="font-medium text-umber">Title</span>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Garlic butter chicken & broccoli"
                className="w-full rounded-xl border border-rule bg-ivory px-3.5 py-2.5 text-sm text-ink placeholder:text-ash focus:border-ink focus:outline-none"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="font-medium text-umber">Short description</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Quick weeknight dinner"
                className="w-full rounded-xl border border-rule bg-ivory px-3.5 py-2.5 text-sm text-ink placeholder:text-ash focus:border-ink focus:outline-none"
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
              <span className="font-semibold text-ink">Ingredients</span>
              <button
                type="button"
                onClick={() =>
                  setIngredients((prev) => [
                    ...prev,
                    { ingredientId: catalog[0]?.id ?? 'onion', quantity: 100, unit: 'g', prepNote: '' },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg bg-copper-soft px-2.5 py-1 text-xs font-medium text-copper transition-colors duration-150 hover:bg-copper hover:text-ivory"
              >
                <Plus className="h-3.5 w-3.5 stroke-[2]" /> Add ingredient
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
                  className="col-span-5 rounded-lg border border-rule bg-linen px-2.5 py-2 text-ink focus:border-ink focus:outline-none"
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
                  className="col-span-2 rounded-lg border border-rule bg-linen px-2 py-2 tabular-nums text-ink focus:border-ink focus:outline-none"
                />
                <select
                  value={row.unit}
                  onChange={(e) =>
                    setIngredients((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, unit: e.target.value as Unit } : r))
                    )
                  }
                  className="col-span-2 rounded-lg border border-rule bg-linen px-2 py-2 text-ink focus:border-ink focus:outline-none"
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
                  className="col-span-2 rounded-lg border border-rule bg-linen px-2 py-2 text-ink placeholder:text-ash focus:border-ink focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setIngredients((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label="Remove ingredient"
                  className="col-span-1 flex items-center justify-center rounded-lg text-ash transition-colors duration-150 hover:bg-danger-soft hover:text-danger"
                >
                  <Trash2 className="h-4 w-4 stroke-[1.5]" />
                </button>
              </div>
            ))}
          </div>

          <label className="block space-y-1">
            <span className="font-medium text-umber">
              Steps (one per line — Cooking for Engineers table is auto-derived and editable after saving)
            </span>
            <textarea
              rows={4}
              value={stepsText}
              onChange={(e) => setStepsText(e.target.value)}
              placeholder={'Dice chicken and chop garlic.\nSear chicken in olive oil 6 min.\nCombine with broccoli and serve.'}
              className="w-full rounded-xl border border-rule bg-ivory px-3.5 py-2.5 text-sm text-ink placeholder:text-ash focus:border-ink focus:outline-none"
            />
          </label>

          <div className="space-y-1.5">
            <span className="font-medium text-umber">Appliances</span>
            <div className="flex flex-wrap gap-1.5">
              {ALL_APPLIANCES.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleArr(appliances, a, setAppliances)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors duration-150 ${
                    appliances.includes(a)
                      ? 'bg-ink text-ivory'
                      : 'border border-rule bg-ivory text-umber hover:bg-stone hover:text-ink'
                  }`}
                >
                  {a.replace(/-/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="font-medium text-umber">Dietary tags</span>
            <div className="flex flex-wrap gap-1.5">
              {ALL_DIETARY_TAGS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggleArr(dietaryTags, t, setDietaryTags)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors duration-150 ${
                    dietaryTags.includes(t)
                      ? 'bg-herb-soft text-herb ring-1 ring-herb/30'
                      : 'border border-rule bg-ivory text-umber hover:bg-stone hover:text-ink'
                  }`}
                >
                  {t.replace(/-/g, ' ')}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-rule px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-medium text-umber transition-colors duration-150 hover:bg-stone hover:text-ink"
          >
            Cancel
          </button>
          <PrimaryButton type="submit" size="sm" disabled={saving}>
            {saving ? 'Saving…' : 'Create recipe'}
          </PrimaryButton>
        </div>
      </form>
    </div>
  );
}
