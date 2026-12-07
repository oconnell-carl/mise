import { useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  ChefHat,
  ChevronLeft,
  Clock,
  Heart,
  ExternalLink,
  Minus,
  Plus,
  Flame,
  Users,
  AlertTriangle,
  Edit3,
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
import {
  computeMacroSegments,
  formatChefAttribution,
  getIngredientEmoji,
  getRecipeFallbackEmoji,
  safeExternalUrl,
} from '../recipeDisplay.js';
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
  onAddToWeek?: (recipe: Recipe) => void;
}

type DetailTab = 'ingredients' | 'preparation' | 'cfe';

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
  onAddToWeek,
}: Props) {
  const [servings, setServings] = useState(defaultServings);
  const [activeTab, setActiveTab] = useState<DetailTab>('ingredients');
  const [editingCfe, setEditingCfe] = useState(false);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setServings(defaultServings);
  }, [recipe.id, defaultServings]);

  useEffect(() => {
    setImgError(false);
  }, [recipe.imageUrl]);

  const catalogMap = useMemo(
    () => new Map(ingredientsCatalog.map((i) => [i.id, i])),
    [ingredientsCatalog]
  );

  const metrics = useMemo(() => {
    const priceMap = new Map(prices.map((p) => [priceKey(p.storeId, p.ingredientId), p]));
    return calculateRecipeMetrics(recipe, servings, storeId, catalogMap, priceMap);
  }, [recipe, servings, storeId, catalogMap, prices]);

  const totalTimeMin = recipe.prepMin + recipe.cookMin;
  const isQuickPrep = totalTimeMin > 0 && totalTimeMin <= 30;
  const heroImageUrl = !imgError ? safeExternalUrl(recipe.imageUrl) : null;
  const safeSourceUrl = safeExternalUrl(recipe.sourceUrl);
  const chefBadge = formatChefAttribution(recipe.inspiredBy);

  const macroSegments = useMemo(
    () =>
      computeMacroSegments(
        metrics.nutritionPerServing.proteinG,
        metrics.nutritionPerServing.carbsG,
        metrics.nutritionPerServing.fatG
      ),
    [metrics.nutritionPerServing]
  );

  const sortedSteps = useMemo(
    () => [...recipe.steps].sort((a, b) => a.stageIndex - b.stageIndex),
    [recipe.steps]
  );

  return (
    <div className="-mx-4 -mt-5 min-h-[calc(100vh-3.5rem)] bg-[#F6F5F0] text-[#132A1B] sm:mx-auto sm:mt-0 sm:max-w-3xl sm:overflow-hidden sm:rounded-[32px] sm:border sm:border-[#E6E3DA] sm:shadow-[0_8px_30px_rgba(19,42,27,0.08)]">
      {/* Full-bleed Hero Header */}
      <div className="relative h-64 w-full overflow-hidden sm:h-80">
        {heroImageUrl ? (
          <img
            src={heroImageUrl}
            alt={recipe.title}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="relative flex h-full w-full items-center justify-center bg-gradient-to-br from-[#163120] via-[#284D32] to-[#5F7B2E]">
            <div
              className="pointer-events-none absolute inset-0 opacity-35"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 28% 24%, rgba(200,230,76,0.45), transparent 52%), radial-gradient(circle at 78% 72%, rgba(246,245,240,0.22), transparent 50%)',
              }}
            />
            <div className="relative flex flex-col items-center gap-2 pb-6">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white/15 text-4xl shadow-inner backdrop-blur-xs ring-1 ring-white/25">
                <span role="img" aria-hidden="true">
                  {getRecipeFallbackEmoji(recipe)}
                </span>
              </div>
              <span className="rounded-full bg-black/20 px-3 py-0.5 text-[11px] font-medium tracking-wide text-[#EEF6C7] backdrop-blur-xs">
                {storeName}
              </span>
            </div>
          </div>
        )}

        {/* Subtle top gradient for legibility of floating controls */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/30 to-transparent" />

        {/* Floating Top Controls */}
        <div className="absolute inset-x-4 top-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#132A1B] shadow-md backdrop-blur-xs transition hover:bg-white active:scale-95"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleFavorite(recipe.id)}
              aria-label={recipe.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-[#132A1B] shadow-md backdrop-blur-xs transition hover:bg-white active:scale-95"
            >
              <Heart
                className={`h-5 w-5 transition ${
                  recipe.isFavorite ? 'fill-rose-500 text-rose-500' : 'text-[#132A1B]'
                }`}
              />
            </button>

            <div className="rounded-full bg-white/95 px-3.5 py-2 text-sm font-bold tracking-tight text-[#132A1B] shadow-md backdrop-blur-xs">
              {formatEur(metrics.costPerServingEur)} pp
            </div>
          </div>
        </div>
      </div>

      {/* Overlapping Warm-Cream Sheet */}
      <div className="relative -mt-7 rounded-t-[28px] bg-[#F6F5F0] px-5 pt-6 pb-10 space-y-5">
        {/* Tag Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {chefBadge && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#132A1B] px-3 py-1 text-xs font-semibold text-[#EEF6C7]">
              <ChefHat className="h-3.5 w-3.5 text-[#D8F94A]" />
              {chefBadge}
            </span>
          )}
          {recipe.cuisine && (
            <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#132A1B] ring-1 ring-[#E4E1D8]">
              {recipe.cuisine}
            </span>
          )}
          {isQuickPrep && (
            <span className="rounded-full bg-[#EEF6C7] px-3 py-1 text-xs font-semibold text-[#1E3A24]">
              Quick prep
            </span>
          )}
          {recipe.dietaryTags.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-[#EEF6C7] px-3 py-1 text-xs font-semibold capitalize text-[#1E3A24]"
            >
              {tag.replace(/-/g, ' ')}
            </span>
          ))}
          {recipe.appliances.map((app) => (
            <span
              key={app}
              className="rounded-full bg-[#EAE8E1] px-3 py-1 text-xs font-medium capitalize text-[#4A564C]"
            >
              {app.replace(/-/g, ' ')}
            </span>
          ))}
          {safeSourceUrl && (
            <a
              href={safeSourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#132A1B] ring-1 ring-[#E4E1D8] transition hover:bg-[#EEF6C7]/60"
            >
              Source
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        {/* Title & Description */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <h2 className="text-2xl font-bold tracking-tight text-[#132A1B] sm:text-3xl">
              {recipe.title}
            </h2>
            {recipe.description && (
              <p className="text-sm leading-relaxed text-[#5B655D]">{recipe.description}</p>
            )}
          </div>
          {onAddToWeek && (
            <button
              type="button"
              onClick={() => onAddToWeek(recipe)}
              className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-full bg-[#C8E64C] px-4 py-2.5 text-xs font-bold text-[#132A1B] shadow-xs transition hover:bg-[#bddb41] active:scale-95 sm:text-sm"
            >
              <CalendarPlus className="h-4 w-4" />
              Add to this week
            </button>
          )}
        </div>

        {/* White Nutrition & Meta Card */}
        <section className="rounded-3xl border border-[#ECEAE3] bg-white p-5 shadow-[0_2px_12px_rgba(19,42,27,0.05)] space-y-4">
          {/* 3-Column Meta Grid */}
          <div className="grid grid-cols-3 divide-x divide-[#ECEAE3] text-center">
            {/* Serves with interactive - / + */}
            <div className="flex flex-col items-center justify-center px-1">
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease servings"
                  onClick={() => setServings((s) => Math.max(1, s - 1))}
                  disabled={servings <= 1}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F6F5F0] text-[#132A1B] transition hover:bg-[#EAE8E1] disabled:opacity-40"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="min-w-[1.5rem] text-lg font-bold tabular-nums text-[#132A1B]">
                  {servings}
                </span>
                <button
                  type="button"
                  aria-label="Increase servings"
                  onClick={() => setServings((s) => Math.min(12, s + 1))}
                  disabled={servings >= 12}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F6F5F0] text-[#132A1B] transition hover:bg-[#EAE8E1] disabled:opacity-40"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <div className="mt-1 inline-flex items-center gap-1 text-xs text-[#6C756D]">
                <Users className="h-3.5 w-3.5" />
                <span>Serves</span>
              </div>
            </div>

            {/* Time */}
            <div
              className="flex flex-col items-center justify-center px-1"
              title={`${recipe.prepMin}m prep · ${recipe.cookMin}m cook`}
            >
              <div className="text-lg font-bold tabular-nums text-[#132A1B]">
                {totalTimeMin} min
              </div>
              <div className="mt-1 inline-flex items-center gap-1 text-xs text-[#6C756D]">
                <Clock className="h-3.5 w-3.5" />
                <span>Time</span>
              </div>
            </div>

            {/* kcal */}
            <div className="flex flex-col items-center justify-center px-1">
              <div className="text-lg font-bold tabular-nums text-[#132A1B]">
                {metrics.nutritionPerServing.kcal}
              </div>
              <div className="mt-1 inline-flex items-center gap-1 text-xs text-[#6C756D]">
                <Flame className="h-3.5 w-3.5" />
                <span>kcal</span>
              </div>
            </div>
          </div>

          {/* Proportional 3-Segment Macro Bar */}
          <div className="space-y-3 border-t border-[#F0EFE9] pt-4">
            <div
              className="flex h-2.5 w-full gap-1.5"
              role="img"
              aria-label={`Macros per serving: ${metrics.nutritionPerServing.proteinG}g protein, ${metrics.nutritionPerServing.carbsG}g carbs, ${metrics.nutritionPerServing.fatG}g fat`}
            >
              {macroSegments.hasMacros ? (
                <>
                  {macroSegments.proteinPct > 0 && (
                    <div
                      className="h-full rounded-full bg-[#132A1B] transition-all duration-300"
                      style={{ width: `${macroSegments.proteinPct}%` }}
                    />
                  )}
                  {macroSegments.carbsPct > 0 && (
                    <div
                      className="h-full rounded-full bg-[#8DAE20] transition-all duration-300"
                      style={{ width: `${macroSegments.carbsPct}%` }}
                    />
                  )}
                  {macroSegments.fatPct > 0 && (
                    <div
                      className="h-full rounded-full bg-[#D9F553] transition-all duration-300"
                      style={{ width: `${macroSegments.fatPct}%` }}
                    />
                  )}
                </>
              ) : (
                <div className="h-full w-full rounded-full bg-[#ECEAE3]" />
              )}
            </div>

            {/* Macro Callouts */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <div className="text-base font-bold tabular-nums text-[#132A1B]">
                  {metrics.nutritionPerServing.proteinG}g
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#6C756D]">
                  <span className="h-2 w-2 rounded-full bg-[#132A1B]" />
                  <span>Protein</span>
                </div>
              </div>
              <div>
                <div className="text-base font-bold tabular-nums text-[#132A1B]">
                  {metrics.nutritionPerServing.carbsG}g
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#6C756D]">
                  <span className="h-2 w-2 rounded-full bg-[#8DAE20]" />
                  <span>Carbs</span>
                </div>
              </div>
              <div>
                <div className="text-base font-bold tabular-nums text-[#132A1B]">
                  {metrics.nutritionPerServing.fatG}g
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#6C756D]">
                  <span className="h-2 w-2 rounded-full bg-[#D9F553]" />
                  <span>Fat</span>
                </div>
              </div>
            </div>

            {/* Fibre + Total Cost Summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F4F3EE] pt-3 text-xs text-[#6C756D]">
              <span>Fibre: {metrics.nutritionPerServing.fiberG}g / serving</span>
              <span className="font-medium text-[#132A1B]">
                {formatEur(metrics.totalCostEur)} total · {storeName}
              </span>
            </div>
          </div>
        </section>

        {/* Missing Price Notice */}
        {metrics.missingPriceIngredientIds.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-[#F0DCAA] bg-[#FEF9EC] px-4 py-3 text-xs text-[#7A5200]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B87D00]" />
            <span>
              {metrics.missingPriceIngredientIds.length} ingredient(s) have no local price for{' '}
              {storeName} yet (counted as €0.00). Add their prices in the Stores tab for exact meal
              costing.
            </span>
          </div>
        )}

        {/* Allergen Badges */}
        {metrics.allergens.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#7A5200]">
            <AlertTriangle className="h-3.5 w-3.5 text-[#B87D00]" />
            <span className="font-medium">Contains allergens:</span>
            {metrics.allergens.map((a) => (
              <span
                key={a}
                className="rounded-full bg-[#FEF4D6] px-2.5 py-0.5 text-[11px] font-medium capitalize text-[#7A5200] ring-1 ring-[#F0DCAA]"
              >
                {a}
              </span>
            ))}
          </div>
        )}

        {/* Segmented Pill Switcher: Ingredients | Preparation | Engineers Table */}
        <div
          role="tablist"
          aria-label="Recipe view"
          className="grid grid-cols-3 gap-1 rounded-full bg-[#E9E7E0] p-1"
        >
          {(
            [
              ['ingredients', 'Ingredients'],
              ['preparation', 'Preparation'],
              ['cfe', 'Engineers Table'],
            ] as const
          ).map(([key, label]) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(key)}
                className={`rounded-full px-2.5 py-2.5 text-xs font-semibold transition sm:text-sm ${
                  active
                    ? 'bg-[#132A1B] text-white shadow-xs'
                    : 'text-[#4A564C] hover:text-[#132A1B]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Ingredients Tab */}
        {activeTab === 'ingredients' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1 text-xs text-[#5B655D]">
              <span>
                Amounts for {servings} {servings === 1 ? 'serving' : 'servings'}
              </span>
              <span>{recipe.ingredients.length} ingredients</span>
            </div>

            <ul className="divide-y divide-[#F0EFE9] overflow-hidden rounded-3xl border border-[#ECEAE3] bg-white shadow-[0_2px_12px_rgba(19,42,27,0.04)]">
              {recipe.ingredients.map((ing) => {
                const cat = catalogMap.get(ing.ingredientId);
                const emoji = getIngredientEmoji(ing.name, cat?.aisle);
                const scaledQty = formatQuantity(
                  scaleQuantity(ing.quantity, recipe.servings, servings),
                  ing.unit
                );
                return (
                  <li
                    key={ing.id}
                    className="flex items-center justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        aria-hidden="true"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F6F5F0] text-lg"
                      >
                        {emoji}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-[#132A1B]">
                          {ing.name}
                        </div>
                        {ing.prepNote && (
                          <div className="truncate text-xs text-[#6C756D]">{ing.prepNote}</div>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 text-sm font-medium tabular-nums text-[#5B655D]">
                      {scaledQty}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Preparation Tab */}
        {activeTab === 'preparation' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs text-[#5B655D]">
                {sortedSteps.length} {sortedSteps.length === 1 ? 'step' : 'steps'}
              </span>
              <button
                type="button"
                onClick={() => setEditingCfe(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E4E1D8] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#132A1B] shadow-xs transition hover:bg-[#EEF6C7]/60"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit steps
              </button>
            </div>

            <ol className="space-y-3">
              {sortedSteps.map((step, i) => (
                <li
                  key={step.id}
                  className="flex gap-3.5 rounded-2xl border border-[#ECEAE3] bg-white p-4 shadow-[0_2px_8px_rgba(19,42,27,0.03)]"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#EEF6C7] text-xs font-bold text-[#132A1B]">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-[#5B655D]">
                        {step.stageLabel}
                      </span>
                      {step.durationMin ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#F6F5F0] px-2 py-0.5 text-[11px] font-medium text-[#5B655D]">
                          <Clock className="h-3 w-3" />
                          {step.durationMin} min
                        </span>
                      ) : null}
                    </div>
                    <p className="text-sm leading-relaxed text-[#1E3124]">{step.instruction}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Engineers Table Tab */}
        {activeTab === 'cfe' && (
          <CfeTableView
            recipe={recipe}
            servings={servings}
            onOpenEditor={() => setEditingCfe(true)}
          />
        )}
      </div>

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
