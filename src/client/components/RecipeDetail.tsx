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
  Users,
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
import { SecondaryButton, SegmentedControl, TagPill } from './ui/index.js';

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

  const totalMacroG = Math.max(
    1,
    metrics.nutritionPerServing.proteinG +
      metrics.nutritionPerServing.carbsG +
      metrics.nutritionPerServing.fatG
  );
  const proteinPct = Math.round((metrics.nutritionPerServing.proteinG / totalMacroG) * 100);
  const carbsPct = Math.round((metrics.nutritionPerServing.carbsG / totalMacroG) * 100);
  const fatPct = Math.max(0, 100 - proteinPct - carbsPct);

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SecondaryButton size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </SecondaryButton>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleFavorite(recipe.id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
              recipe.isFavorite
                ? 'border-danger/25 bg-danger-soft text-danger'
                : 'border-border-warm bg-surface text-forest hover:bg-mist/80'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${recipe.isFavorite ? 'fill-danger text-danger' : ''}`} />
            {recipe.isFavorite ? 'Saved' : 'Save'}
          </button>

          <SegmentedControl
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'standard', label: 'Standard', icon: <ListOrdered className="h-3.5 w-3.5" /> },
              { value: 'cfe', label: 'Engineers Table', icon: <Table2 className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>
      </div>

      {/* Header + Live Cost & Nutrition */}
      <div className="rounded-3xl border border-border-warm bg-surface p-5 shadow-[var(--shadow-card)] space-y-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-1.5">
              {recipe.dietaryTags.map((t) => (
                <TagPill key={t} variant="lime">
                  {t}
                </TagPill>
              ))}
              {recipe.appliances.map((a) => (
                <TagPill key={a} variant="neutral">
                  {a}
                </TagPill>
              ))}
            </div>
            <h2 className="text-2xl font-bold text-forest">{recipe.title}</h2>
            {recipe.description && <p className="text-sm text-sage leading-relaxed">{recipe.description}</p>}
            <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs text-sage">
              <span className="inline-flex items-center gap-1 font-medium tabular-nums">
                <Clock className="h-3.5 w-3.5 text-forest/70" />
                {recipe.prepMin}m prep · {recipe.cookMin}m cook
              </span>
              {recipe.sourceUrl && (
                <a
                  href={recipe.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-forest underline decoration-lime decoration-2 underline-offset-2 hover:text-forest-hover"
                >
                  Source <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>

          {/* Servings Scaler + Price Pill */}
          <div className="flex flex-col items-end gap-2">
            <div className="rounded-full bg-forest px-3.5 py-1.5 text-xs font-bold tabular-nums text-white shadow-xs">
              {formatEur(metrics.costPerServingEur)} pp ·{' '}
              <span className="text-lime">{formatEur(metrics.totalCostEur)}</span>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-border-warm bg-cream px-2 py-1">
              <span className="pl-1.5 text-[11px] font-medium text-sage">Serves</span>
              <button
                type="button"
                aria-label="Decrease servings"
                onClick={() => setServings((s) => Math.max(1, s - 1))}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-surface text-forest shadow-xs ring-1 ring-border-warm hover:bg-mist"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="w-6 text-center text-sm font-bold tabular-nums text-forest">
                {servings}
              </span>
              <button
                type="button"
                aria-label="Increase servings"
                onClick={() => setServings((s) => Math.min(12, s + 1))}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-surface text-forest shadow-xs ring-1 ring-border-warm hover:bg-mist"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Whipp-style Summary & Macro Bar */}
        <div className="rounded-2xl border border-border-warm bg-cream/65 p-4 space-y-4">
          <div className="grid grid-cols-3 divide-x divide-border-warm text-center">
            <div className="px-2">
              <div className="text-lg font-bold tabular-nums text-forest">{servings}</div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-sage">
                <Users className="h-3 w-3" /> Serves
              </div>
            </div>
            <div className="px-2">
              <div className="text-lg font-bold tabular-nums text-forest">
                {recipe.prepMin + recipe.cookMin} min
              </div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-sage">
                <Clock className="h-3 w-3" /> Time
              </div>
            </div>
            <div className="px-2">
              <div className="text-lg font-bold tabular-nums text-forest">
                {metrics.nutritionPerServing.kcal}
              </div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-sage">
                <Flame className="h-3 w-3" /> kcal / srv
              </div>
            </div>
          </div>

          <div className="border-t border-border-warm pt-3.5 space-y-2.5">
            <div className="flex h-2.5 w-full gap-1 overflow-hidden rounded-full">
              <div className="rounded-full bg-forest" style={{ width: `${proteinPct}%` }} />
              <div className="rounded-full bg-[#87B322]" style={{ width: `${carbsPct}%` }} />
              <div className="rounded-full bg-lime" style={{ width: `${fatPct}%` }} />
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              <div>
                <div className="font-bold tabular-nums text-forest">
                  {metrics.nutritionPerServing.proteinG}g
                </div>
                <div className="flex items-center gap-1 text-[11px] text-sage">
                  <span className="h-2 w-2 rounded-full bg-forest" /> Protein
                </div>
              </div>
              <div>
                <div className="font-bold tabular-nums text-forest">
                  {metrics.nutritionPerServing.carbsG}g
                </div>
                <div className="flex items-center gap-1 text-[11px] text-sage">
                  <span className="h-2 w-2 rounded-full bg-[#87B322]" /> Carbs
                </div>
              </div>
              <div>
                <div className="font-bold tabular-nums text-forest">
                  {metrics.nutritionPerServing.fatG}g
                </div>
                <div className="flex items-center gap-1 text-[11px] text-sage">
                  <span className="h-2 w-2 rounded-full bg-lime ring-1 ring-forest/20" /> Fat
                </div>
              </div>
              <div>
                <div className="font-bold tabular-nums text-forest">
                  {metrics.nutritionPerServing.fiberG}g
                </div>
                <div className="text-[11px] text-sage">Fibre</div>
              </div>
            </div>
          </div>
        </div>

        {metrics.missingPriceIngredientIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-300/70 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              {metrics.missingPriceIngredientIds.length} ingredient(s) have no local price for {storeName} yet (counted as €0.00). Add their prices in the Profile tab for exact meal costing.
            </span>
          </div>
        )}

        {metrics.allergens.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-danger">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>Contains allergens:</span>
            {metrics.allergens.map((a) => (
              <TagPill key={a} variant="danger">
                {a}
              </TagPill>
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
          <div className="rounded-3xl border border-border-warm bg-surface p-5 shadow-[var(--shadow-card)]">
            <h3 className="mb-3 text-sm font-bold text-forest">
              Ingredients ({servings} servings)
            </h3>
            <ul className="divide-y divide-border-warm/80 text-sm">
              {recipe.ingredients.map((ing) => (
                <li key={ing.id} className="flex items-baseline justify-between gap-2 py-2.5">
                  <span className="font-medium text-forest">
                    {ing.name}
                    {ing.prepNote ? <span className="font-normal text-sage">, {ing.prepNote}</span> : null}
                  </span>
                  <span className="shrink-0 text-xs font-semibold tabular-nums text-sage">
                    {formatQuantity(scaleQuantity(ing.quantity, recipe.servings, servings), ing.unit)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-3xl border border-border-warm bg-surface p-5 shadow-[var(--shadow-card)] md:col-span-2">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-forest">Preparation</h3>
              <button
                type="button"
                onClick={() => setEditingCfe(true)}
                className="text-xs font-semibold text-forest underline decoration-lime decoration-2 underline-offset-2 hover:text-forest-hover"
              >
                Edit steps
              </button>
            </div>
            <ol className="space-y-4">
              {[...recipe.steps]
                .sort((a, b) => a.stageIndex - b.stageIndex)
                .map((step, i) => (
                  <li key={step.id} className="flex gap-3 text-sm text-forest">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-forest text-xs font-bold tabular-nums text-lime">
                      {i + 1}
                    </span>
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wide text-sage">
                        {step.stageLabel}
                        {step.durationMin ? ` · ${step.durationMin} min` : ''}
                      </div>
                      <p className="mt-0.5 leading-relaxed text-forest/90">{step.instruction}</p>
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
