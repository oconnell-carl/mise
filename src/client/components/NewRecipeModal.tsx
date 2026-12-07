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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#132A1B]/45 backdrop-blur-[2px] p-0 sm:items-center sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-[28px] border border-[#E6E3DA] bg-[#F6F5F0] text-[#132A1B] shadow-2xl sm:rounded-[28px]"
      >
        <div className="flex items-center justify-between border-b border-[#E6E3DA] px-5 py-4">
          <h3 className="text-base font-bold text-[#132A1B]">Add Recipe</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full bg-white p-2 text-[#5B655D] shadow-xs transition hover:bg-[#EAE8E1] hover:text-[#132A1B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 sm:col-span-2">
              <span className="font-medium text-[#5B655D]">Title</span>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Garlic Butter Chicken & Broccoli"
                className="w-full rounded-2xl border border-[#E4E1D8] bg-white px-3.5 py-2.5 text-sm text-[#132A1B] placeholder:text-[#8E9690] focus:border-[#132A1B] focus:outline-none"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="font-medium text-[#5B655D]">Short description</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Quick weeknight dinner..."
                className="w-full rounded-2xl border border-[#E4E1D8] bg-white px-3.5 py-2.5 text-sm text-[#132A1B] placeholder:text-[#8E9690] focus:border-[#132A1B] focus:outline-none"
              />
            </label>
            <div className="grid grid-cols-3 gap-2 sm:col-span-2">
              <label className="space-y-1">
                <span className="font-medium text-[#5B655D]">Servings</span>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={servings}
                  onChange={(e) => setServings(Number(e.target.value) || 4)}
                  className="w-full rounded-2xl border border-[#E4E1D8] bg-white px-3 py-2 text-sm text-[#132A1B] focus:border-[#132A1B] focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-[#5B655D]">Prep (min)</span>
                <input
                  type="number"
                  min={0}
                  value={prepMin}
                  onChange={(e) => setPrepMin(Number(e.target.value) || 0)}
                  className="w-full rounded-2xl border border-[#E4E1D8] bg-white px-3 py-2 text-sm text-[#132A1B] focus:border-[#132A1B] focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-[#5B655D]">Cook (min)</span>
                <input
                  type="number"
                  min={0}
                  value={cookMin}
                  onChange={(e) => setCookMin(Number(e.target.value) || 0)}
                  className="w-full rounded-2xl border border-[#E4E1D8] bg-white px-3 py-2 text-sm text-[#132A1B] focus:border-[#132A1B] focus:outline-none"
                />
              </label>
            </div>
          </div>

          <div className="space-y-2 rounded-2xl border border-[#ECEAE3] bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#132A1B]">Ingredients</span>
              <button
                type="button"
                onClick={() =>
                  setIngredients((prev) => [
                    ...prev,
                    { ingredientId: catalog[0]?.id ?? 'onion', quantity: 100, unit: 'g', prepNote: '' },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-full bg-[#EEF6C7] px-3 py-1 text-xs font-semibold text-[#132A1B] transition hover:bg-[#C8E64C]"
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
                  className="col-span-5 rounded-xl border border-[#E4E1D8] bg-[#F6F5F0] px-2.5 py-2 text-[#132A1B] focus:border-[#132A1B] focus:outline-none"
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
                  className="col-span-2 rounded-xl border border-[#E4E1D8] bg-[#F6F5F0] px-2 py-2 text-[#132A1B] focus:border-[#132A1B] focus:outline-none"
                />
                <select
                  value={row.unit}
                  onChange={(e) =>
                    setIngredients((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, unit: e.target.value as Unit } : r))
                    )
                  }
                  className="col-span-2 rounded-xl border border-[#E4E1D8] bg-[#F6F5F0] px-2 py-2 text-[#132A1B] focus:border-[#132A1B] focus:outline-none"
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
                  className="col-span-2 rounded-xl border border-[#E4E1D8] bg-[#F6F5F0] px-2 py-2 text-[#132A1B] placeholder:text-[#8E9690] focus:border-[#132A1B] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setIngredients((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label="Remove ingredient"
                  className="col-span-1 flex items-center justify-center rounded-full text-[#8E9690] transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <label className="block space-y-1">
            <span className="font-medium text-[#5B655D]">
              Steps (one per line — Cooking for Engineers table is auto-derived and editable after saving)
            </span>
            <textarea
              rows={4}
              value={stepsText}
              onChange={(e) => setStepsText(e.target.value)}
              placeholder={'Dice chicken and chop garlic.\nSear chicken in olive oil 6 min.\nCombine with broccoli and serve.'}
              className="w-full rounded-2xl border border-[#E4E1D8] bg-white px-3.5 py-2.5 text-sm text-[#132A1B] placeholder:text-[#8E9690] focus:border-[#132A1B] focus:outline-none"
            />
          </label>

          <div className="space-y-1.5">
            <span className="font-medium text-[#5B655D]">Appliances</span>
            <div className="flex flex-wrap gap-1.5">
              {ALL_APPLIANCES.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleArr(appliances, a, setAppliances)}
                  className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition ${
                    appliances.includes(a)
                      ? 'bg-[#132A1B] text-white'
                      : 'bg-white text-[#5B655D] ring-1 ring-[#E4E1D8] hover:bg-[#EAE8E1]'
                  }`}
                >
                  {a.replace(/-/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="font-medium text-[#5B655D]">Dietary tags</span>
            <div className="flex flex-wrap gap-1.5">
              {ALL_DIETARY_TAGS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggleArr(dietaryTags, t, setDietaryTags)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold capitalize transition ${
                    dietaryTags.includes(t)
                      ? 'bg-[#EEF6C7] text-[#132A1B] ring-1 ring-[#8DAE20]/60'
                      : 'bg-white text-[#5B655D] ring-1 ring-[#E4E1D8] hover:bg-[#EAE8E1]'
                  }`}
                >
                  {t.replace(/-/g, ' ')}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-[#E6E3DA] px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-4 py-2 text-xs font-medium text-[#5B655D] transition hover:bg-[#EAE8E1] hover:text-[#132A1B]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-full bg-[#C8E64C] px-5 py-2 text-xs font-bold text-[#132A1B] transition hover:bg-[#bddb41] disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Create Recipe'}
          </button>
        </div>
      </form>
    </div>
  );
}
