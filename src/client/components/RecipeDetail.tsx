import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Heart,
  ExternalLink,
  Table2,
  ListOrdered,
  Minus,
  Plus,
  Flame,
  AlertTriangle,
} from 'lucide-react';
import type {
  IngredientCatalogItem,
  Recipe,
  RecipeStep,
  StoreId,
  StorePrice,
} from '../../shared/types.js';
import { calculateRecipeMetrics, priceKey } from '../../shared/calculations.js';
import { formatEur, formatQuantity, scaleQuantity } from '../../shared/units.js';
import { CfeTableView } from './CfeTableView.js';
import { CfeEditModal } from './CfeEditModal.js';

interface Props {
  recipe: Recipe;
  defaultServings: number;
  storeId: StoreId;
  storeName: string;
  ingredientsCatalog: IngredientCatalogItem[];
  prices: StorePrice[];
  onBack: () => void;
  onToggleFavorite: (id: string) => Promise<void>;
  onUpdateSteps: (id: string, steps: RecipeStep[]) => Promise<void>;
}

export function RecipeDetail({
  recipe,
  defaultServings,
  storeId,
  storeName,
  ingredientsCatalog,
  prices,
  onBack,
  onToggleFavorite,
  onUpdateSteps,
}: Props) {
  const [servings, setServings] = useState(defaultServings);
  const [viewMode, setViewMode] = useState<'cfe' | 'standard'>('cfe');
  const [editingCfe, setEditingCfe] = useState(false);

  const metrics = useMemo(() => {
    const catalogMap = new Map(ingredientsCatalog.map((i) => [i.id, i]));
    const priceMap = new Map(prices.map((p) => [priceKey(p.storeId, p.ingredientId), p]));
    return calculateRecipeMetrics(recipe, servings, storeId, catalogMap, priceMap);
  }, [recipe, servings, storeId, ingredientsCatalog, prices]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 hover:bg-stone-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleFavorite(recipe.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
              recipe.isFavorite
                ? 'border-rose-500/40 bg-rose-950/40 text-rose-300'
                : 'border-stone-800 bg-stone-900 text-stone-300 hover:bg-stone-800'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${recipe.isFavorite ? 'fill-rose-400 text-rose-400' : ''}`} />
            {recipe.isFavorite ? 'Saved' : 'Save'}
          </button>

          <div className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('standard')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                viewMode === 'standard'
                  ? 'bg-stone-100 text-stone-950'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5" />
              Standard
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cfe')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                viewMode === 'cfe'
                  ? 'bg-amber-400 text-stone-950'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Engineers Table
            </button>
          </div>
        </div>
      </div>

      {/* Header + Live Cost & Nutrition */}
      <div className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <h2 className="text-xl font-bold text-stone-100">{recipe.title}</h2>
            {recipe.description && <p className="text-sm text-stone-400">{recipe.description}</p>}
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-stone-400">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {recipe.prepMin}m prep · {recipe.cookMin}m cook
              </span>
              {recipe.appliances.map((a) => (
                <span key={a} className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] text-stone-300">
                  {a}
                </span>
              ))}
              {recipe.dietaryTags.map((t) => (
                <span
                  key={t}
                  className="rounded-full bg-emerald-950/60 px-2 py-0.5 text-[11px] text-emerald-300 ring-1 ring-emerald-800/50"
                >
                  {t}
                </span>
              ))}
              {recipe.sourceUrl && (
                <a
                  href={recipe.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-amber-400 hover:underline"
                >
                  Source <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>

          {/* Servings Scaler */}
          <div className="flex flex-col items-end gap-1">
            <span className="text-[11px] uppercase tracking-wider text-stone-400">Scale servings</span>
            <div className="inline-flex items-center gap-2 rounded-xl border border-stone-700 bg-stone-950 px-2 py-1">
              <button
                type="button"
                aria-label="Decrease servings"
                onClick={() => setServings((s) => Math.max(1, s - 1))}
                className="rounded-md p-1 text-stone-300 hover:bg-stone-800"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="w-8 text-center font-mono text-sm font-semibold text-stone-100">
                {servings}
              </span>
              <button
                type="button"
                aria-label="Increase servings"
                onClick={() => setServings((s) => Math.min(12, s + 1))}
                className="rounded-md p-1 text-stone-300 hover:bg-stone-800"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Cost & Nutrition Strip */}
        <div className="grid grid-cols-2 gap-3 border-t border-stone-800 pt-4 sm:grid-cols-6">
          <div className="rounded-xl bg-stone-950/70 p-3">
            <div className="text-[11px] text-stone-400">{storeName}</div>
            <div className="text-lg font-bold text-emerald-400">{formatEur(metrics.totalCostEur)}</div>
            <div className="text-[11px] text-stone-500">
              {formatEur(metrics.costPerServingEur)} / serving
            </div>
          </div>
          <div className="rounded-xl bg-stone-950/70 p-3">
            <div className="flex items-center gap-1 text-[11px] text-stone-400">
              <Flame className="h-3 w-3 text-amber-400" /> Calories
            </div>
            <div className="text-lg font-bold text-stone-100">{metrics.nutritionPerServing.kcal}</div>
            <div className="text-[11px] text-stone-500">kcal / serving</div>
          </div>
          <div className="rounded-xl bg-stone-950/70 p-3">
            <div className="text-[11px] text-stone-400">Protein</div>
            <div className="text-lg font-bold text-sky-300">{metrics.nutritionPerServing.proteinG}g</div>
            <div className="text-[11px] text-stone-500">per serving</div>
          </div>
          <div className="rounded-xl bg-stone-950/70 p-3">
            <div className="text-[11px] text-stone-400">Carbs</div>
            <div className="text-lg font-bold text-amber-300">{metrics.nutritionPerServing.carbsG}g</div>
            <div className="text-[11px] text-stone-500">per serving</div>
          </div>
          <div className="rounded-xl bg-stone-950/70 p-3">
            <div className="text-[11px] text-stone-400">Fat</div>
            <div className="text-lg font-bold text-rose-300">{metrics.nutritionPerServing.fatG}g</div>
            <div className="text-[11px] text-stone-500">per serving</div>
          </div>
          <div className="rounded-xl bg-stone-950/70 p-3">
            <div className="text-[11px] text-stone-400">Fibre</div>
            <div className="text-lg font-bold text-emerald-300">{metrics.nutritionPerServing.fiberG}g</div>
            <div className="text-[11px] text-stone-500">per serving</div>
          </div>
        </div>

        {metrics.missingPriceIngredientIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-800/50 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              {metrics.missingPriceIngredientIds.length} ingredient(s) have no local price for {storeName} yet (counted as €0.00). Add their prices in the Stores tab for exact meal costing.
            </span>
          </div>
        )}

        {metrics.allergens.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>Contains allergens:</span>
            {metrics.allergens.map((a) => (
              <span key={a} className="rounded-md bg-amber-950/60 px-2 py-0.5 text-[11px] ring-1 ring-amber-700/50">
                {a}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Main Recipe Body */}
      {viewMode === 'cfe' ? (
        <CfeTableView
          recipe={recipe}
          servings={servings}
          onOpenEditor={() => setEditingCfe(true)}
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-3">
          <div className="rounded-2xl border border-stone-800 bg-stone-900/60 p-5">
            <h3 className="mb-3 text-sm font-semibold text-stone-100">
              Ingredients ({servings} servings)
            </h3>
            <ul className="space-y-2 text-sm">
              {recipe.ingredients.map((ing) => (
                <li key={ing.id} className="flex items-baseline justify-between gap-2 border-b border-stone-800/70 pb-1.5">
                  <span className="text-stone-200">
                    {ing.name}
                    {ing.prepNote ? <span className="text-stone-400">, {ing.prepNote}</span> : null}
                  </span>
                  <span className="shrink-0 font-mono text-xs text-stone-400">
                    {formatQuantity(scaleQuantity(ing.quantity, recipe.servings, servings), ing.unit)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-stone-800 bg-stone-900/60 p-5 md:col-span-2">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-stone-100">Method</h3>
              <button
                type="button"
                onClick={() => setEditingCfe(true)}
                className="text-xs text-amber-400 hover:underline"
              >
                Edit steps
              </button>
            </div>
            <ol className="space-y-3">
              {[...recipe.steps]
                .sort((a, b) => a.stageIndex - b.stageIndex)
                .map((step, i) => (
                  <li key={step.id} className="flex gap-3 text-sm text-stone-200">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-stone-800 font-mono text-xs font-semibold text-amber-400">
                      {i + 1}
                    </span>
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-stone-400">
                        {step.stageLabel}
                        {step.durationMin ? ` · ${step.durationMin} min` : ''}
                      </div>
                      <p className="mt-0.5 leading-relaxed">{step.instruction}</p>
                    </div>
                  </li>
                ))}
            </ol>
          </div>
        </div>
      )}

      {editingCfe && (
        <CfeEditModal
          recipe={recipe}
          onSave={(steps) => onUpdateSteps(recipe.id, steps)}
          onClose={() => setEditingCfe(false)}
        />
      )}
    </div>
  );
}
