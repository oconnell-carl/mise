import { useMemo, useState } from 'react';
import {
  CalendarPlus,
  ChefHat,
  ChevronLeft,
  Clock,
  Heart,
  ExternalLink,
  Minus,
  Play,
  Plus,
  Flame,
  Users,
  AlertTriangle,
  Edit3,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  IngredientCatalogItem,
  Recipe,
  RecipeStep,
  StoreId,
  StorePrice,
} from '../../shared/types.js';
import { calculateRecipeMetrics, priceKey } from '../../shared/calculations.js';
import { findUnresolvedIngredients } from '../../shared/ingredientResolution.js';
import { formatEur, formatQuantity, scaleQuantity } from '../../shared/units.js';
import { buildYouTubeTimestampUrl, formatTimestamp } from '../../shared/youtube.js';
import type { CreateIngredientPayload } from '../api.js';
import {
  computeMacroSegments,
  formatChefAttribution,
  getCfeDesktopMaxWidthClass,
  getEstimatedNutritionNames,
  safeExternalUrl,
} from '../recipeDisplay.js';
import { useKitchenTimers } from '../hooks/useKitchenTimers.js';
import { CfeTableView } from './CfeTableView.js';
import { CfeEditModal } from './CfeEditModal.js';
import { KitchenTimerDock } from './KitchenTimerDock.js';
import { KitchenTimerPill } from './KitchenTimerPill.js';
import { ResolveIngredientSheet } from './ResolveIngredientSheet.js';
import { PrimaryButton, SecondaryButton, SegmentedControl } from './ui/index.js';

interface Props {
  recipe: Recipe;
  defaultServings: number;
  initialTab?: DetailTab;
  storeId: StoreId;
  storeName: string;
  supportsLiveStoreSearch?: boolean;
  ingredientsCatalog: IngredientCatalogItem[];
  prices: StorePrice[];
  onBack: () => void;
  onToggleFavorite: (id: string) => Promise<void>;
  onUpdateSteps: (id: string, steps: RecipeStep[]) => Promise<void>;
  onAddToWeek?: (recipe: Recipe) => void;
  onResolveMatch?: (
    recipe: Recipe,
    targetIngredientId: string,
    matched: IngredientCatalogItem
  ) => Promise<void>;
  onResolveCreate?: (
    recipe: Recipe,
    targetIngredientId: string,
    payload: CreateIngredientPayload
  ) => Promise<void>;
}

type DetailTab = 'ingredients' | 'preparation' | 'cfe';

const DETAIL_TABS: ReadonlyArray<{ value: DetailTab; label: string }> = [
  { value: 'ingredients', label: 'Ingredients' },
  { value: 'preparation', label: 'Preparation' },
  { value: 'cfe', label: 'Engineers Table' },
];

function EstimatedNutritionNotice({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  const count = names.length;
  return (
    <div
      data-estimated-nutrition-warning="true"
      className="flex items-start gap-2.5 rounded-xl border border-saffron/30 bg-saffron-soft px-4 py-3 text-xs text-ink"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-saffron" />
      <span>
        {count} imported {count === 1 ? 'ingredient uses' : 'ingredients use'} estimated
        placeholder nutrition ({names.join(', ')}). Link a store product in Profile for verified
        nutrition.
      </span>
    </div>
  );
}

function KcalStatTile({ kcal, isEstimated }: { kcal: number; isEstimated: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center px-1">
      <div className="text-lg font-semibold tabular-nums text-ink">
        {isEstimated ? `~${kcal}` : kcal}
      </div>
      <div className="mt-1.5 inline-flex items-center gap-1 text-xs text-ash">
        <Flame className="h-3.5 w-3.5 stroke-[1.5]" />
        <span>{isEstimated ? 'kcal (est.)' : 'kcal'}</span>
      </div>
    </div>
  );
}

export function RecipeDetail({
  recipe,
  defaultServings,
  initialTab = 'ingredients',
  storeId,
  storeName,
  supportsLiveStoreSearch = false,
  ingredientsCatalog,
  prices,
  onBack,
  onToggleFavorite,
  onUpdateSteps,
  onAddToWeek,
  onResolveMatch,
  onResolveCreate,
}: Props) {
  const [prevServingsKey, setPrevServingsKey] = useState(`${recipe.id}:${defaultServings}`);
  const [prevRecipeId, setPrevRecipeId] = useState(recipe.id);
  const [servings, setServings] = useState(defaultServings);
  const [activeTab, setActiveTab] = useState<DetailTab>(initialTab);
  const [editingCfe, setEditingCfe] = useState(false);
  const [resolvingIngredientId, setResolvingIngredientId] = useState<string | null>(null);
  const [prevImageUrl, setPrevImageUrl] = useState(recipe.imageUrl);
  const [imgError, setImgError] = useState(false);
  const kitchenTimers = useKitchenTimers(recipe.id);

  if (prevRecipeId !== recipe.id) {
    setPrevRecipeId(recipe.id);
    setActiveTab(initialTab);
  }

  const servingsKey = `${recipe.id}:${defaultServings}`;
  if (prevServingsKey !== servingsKey) {
    setPrevServingsKey(servingsKey);
    setServings(defaultServings);
  }

  if (prevImageUrl !== recipe.imageUrl) {
    setPrevImageUrl(recipe.imageUrl);
    setImgError(false);
  }

  const catalogMap = useMemo(
    () => new Map(ingredientsCatalog.map((i) => [i.id, i])),
    [ingredientsCatalog]
  );

  const unresolvedIngredients = useMemo(
    () => findUnresolvedIngredients(recipe, catalogMap),
    [recipe, catalogMap]
  );

  const canResolve = Boolean(onResolveMatch && onResolveCreate);

  const metrics = useMemo(() => {
    const priceMap = new Map(prices.map((p) => [priceKey(p.storeId, p.ingredientId), p]));
    return calculateRecipeMetrics(recipe, servings, storeId, catalogMap, priceMap);
  }, [recipe, servings, storeId, catalogMap, prices]);

  const estimatedNutritionIdSet = useMemo(
    () => new Set(metrics.estimatedNutritionIngredientIds),
    [metrics.estimatedNutritionIngredientIds]
  );

  const estimatedNutritionNames = useMemo(
    () => getEstimatedNutritionNames(recipe, metrics.estimatedNutritionIngredientIds),
    [recipe, metrics.estimatedNutritionIngredientIds]
  );

  const hasEstimatedNutritionFlag = metrics.estimatedNutritionIngredientIds.length > 0;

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

  const cfeStageCount = useMemo(
    () => new Set(recipe.steps.map((step) => step.stageIndex)).size,
    [recipe.steps]
  );

  const isCfeTab = activeTab === 'cfe';
  const hasActiveTimers = kitchenTimers.activeTimers.length > 0;
  const cfeDesktopMaxWidthClass = getCfeDesktopMaxWidthClass(cfeStageCount);

  return (
    <div
      className={`-mx-4 -mt-5 min-h-[calc(100vh-3.5rem)] bg-linen text-ink sm:mx-auto sm:mt-0 sm:max-w-3xl sm:overflow-hidden sm:rounded-2xl sm:border sm:border-rule sm:shadow-[var(--shadow-raised)] lg:min-h-0 lg:max-w-none lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent lg:shadow-none ${
        isCfeTab ? 'lg:space-y-5' : ''
      } ${isCfeTab && hasActiveTimers ? 'lg:pb-24' : ''}`}
    >
      <div
        data-recipe-detail-card="true"
        className="lg:mx-auto lg:max-w-3xl lg:overflow-hidden lg:rounded-2xl lg:border lg:border-rule lg:bg-linen lg:shadow-[var(--shadow-raised)]"
      >
        <div className="relative h-60 w-full overflow-hidden sm:h-76">
        {heroImageUrl ? (
          <img
            src={heroImageUrl}
            alt={recipe.title}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="relative flex h-full w-full items-center justify-center bg-ink">
            <div className="flex flex-col items-center gap-2.5 pb-6 text-ivory">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-ivory/15 bg-ivory/8 text-copper-light">
                <UtensilsCrossed className="h-7 w-7 stroke-[1.5]" />
              </div>
              <span className="text-xs font-medium text-ivory/75">{storeName}</span>
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-ink/40 to-transparent" />

        <div className="absolute inset-x-4 top-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-rule/80 bg-ivory/95 text-ink shadow-[var(--shadow-card)] backdrop-blur-xs transition-colors duration-150 hover:bg-ivory active:scale-95"
          >
            <ChevronLeft className="h-5 w-5 stroke-[1.75]" />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleFavorite(recipe.id)}
              aria-label={recipe.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-rule/80 bg-ivory/95 text-ink shadow-[var(--shadow-card)] backdrop-blur-xs transition-colors duration-150 hover:bg-ivory active:scale-95"
            >
              <Heart
                className={`h-4 w-4 stroke-[1.75] ${
                  recipe.isFavorite ? 'fill-copper text-copper' : 'text-ink'
                }`}
              />
            </button>

            <div className="rounded-xl border border-rule/80 bg-ivory/95 px-3.5 py-2 text-sm font-semibold tabular-nums text-ink shadow-[var(--shadow-card)] backdrop-blur-xs">
              {formatEur(metrics.costPerServingEur)} pp
            </div>
          </div>
        </div>
      </div>

      <div
        className={`relative -mt-6 space-y-5 rounded-t-2xl bg-linen px-5 pt-6 ${
          isCfeTab
            ? 'pb-5 lg:pb-6'
            : hasActiveTimers
              ? 'pb-48 sm:pb-28'
              : 'pb-10'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {chefBadge && (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-ink px-2.5 py-1 text-xs font-medium text-ivory">
              <ChefHat className="h-3.5 w-3.5 stroke-[1.5] text-copper-light" />
              {chefBadge}
            </span>
          )}
          {recipe.cuisine && (
            <span className="rounded-md border border-rule bg-ivory px-2.5 py-1 text-xs font-medium text-ink">
              {recipe.cuisine}
            </span>
          )}
          {isQuickPrep && (
            <span className="rounded-md bg-herb-soft px-2.5 py-1 text-xs font-medium text-herb">
              Quick prep
            </span>
          )}
          {recipe.dietaryTags.map((tag) => (
            <span
              key={tag}
              className="rounded-md bg-herb-soft px-2.5 py-1 text-xs font-medium capitalize text-herb"
            >
              {tag.replace(/-/g, ' ')}
            </span>
          ))}
          {recipe.appliances.map((app) => (
            <span
              key={app}
              className="rounded-md bg-stone px-2.5 py-1 text-xs font-medium capitalize text-umber"
            >
              {app.replace(/-/g, ' ')}
            </span>
          ))}
          {safeSourceUrl && (
            <a
              href={safeSourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-rule bg-ivory px-2.5 py-1 text-xs font-medium text-ink transition-colors duration-150 hover:bg-stone"
            >
              Source
              <ExternalLink className="h-3 w-3 stroke-[1.75]" />
            </a>
          )}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-medium tracking-tight text-ink sm:text-3xl">
              {recipe.title}
            </h1>
            {recipe.description && (
              <p className="max-w-2xl text-sm leading-relaxed text-umber">{recipe.description}</p>
            )}
          </div>
          {onAddToWeek && (
            <button
              type="button"
              onClick={() => onAddToWeek(recipe)}
              className="inline-flex shrink-0 items-center justify-center gap-2 self-start rounded-xl bg-copper px-4 py-2.5 text-xs font-semibold text-ivory shadow-[var(--shadow-card)] transition-colors duration-150 hover:bg-copper-dark active:scale-95 sm:text-sm"
            >
              <CalendarPlus className="h-4 w-4 stroke-[1.75]" />
              Add to this week
            </button>
          )}
        </div>

        <section className="space-y-4 rounded-2xl border border-rule bg-ivory p-5 shadow-[var(--shadow-card)]">
          <div className="grid grid-cols-3 divide-x divide-rule text-center">
            <div className="flex flex-col items-center justify-center px-1">
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease servings"
                  onClick={() => setServings((s) => Math.max(1, s - 1))}
                  disabled={servings <= 1}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-rule bg-linen text-ink transition-colors duration-150 hover:bg-stone disabled:opacity-40"
                >
                  <Minus className="h-3 w-3 stroke-[2]" />
                </button>
                <span className="min-w-[1.5rem] text-lg font-semibold tabular-nums text-ink">
                  {servings}
                </span>
                <button
                  type="button"
                  aria-label="Increase servings"
                  onClick={() => setServings((s) => Math.min(12, s + 1))}
                  disabled={servings >= 12}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-rule bg-linen text-ink transition-colors duration-150 hover:bg-stone disabled:opacity-40"
                >
                  <Plus className="h-3 w-3 stroke-[2]" />
                </button>
              </div>
              <div className="mt-1.5 inline-flex items-center gap-1 text-xs text-ash">
                <Users className="h-3.5 w-3.5 stroke-[1.5]" />
                <span>Serves</span>
              </div>
            </div>

            <div
              className="flex flex-col items-center justify-center px-1"
              title={`${recipe.prepMin}m prep · ${recipe.cookMin}m cook`}
            >
              <div className="text-lg font-semibold tabular-nums text-ink">
                {totalTimeMin} min
              </div>
              <div className="mt-1.5 inline-flex items-center gap-1 text-xs text-ash">
                <Clock className="h-3.5 w-3.5 stroke-[1.5]" />
                <span>Time</span>
              </div>
            </div>

            <KcalStatTile
              kcal={metrics.nutritionPerServing.kcal}
              isEstimated={hasEstimatedNutritionFlag}
            />
          </div>

          <div className="space-y-3 border-t border-rule pt-4">
            <div
              className="flex h-2 w-full gap-1"
              role="img"
              aria-label={`Macros per serving: ${metrics.nutritionPerServing.proteinG}g protein, ${metrics.nutritionPerServing.carbsG}g carbs, ${metrics.nutritionPerServing.fatG}g fat`}
            >
              {macroSegments.hasMacros ? (
                <>
                  {macroSegments.proteinPct > 0 && (
                    <div
                      className="h-full rounded-full bg-ink transition-[width] duration-300"
                      style={{ width: `${macroSegments.proteinPct}%` }}
                    />
                  )}
                  {macroSegments.carbsPct > 0 && (
                    <div
                      className="h-full rounded-full bg-copper transition-[width] duration-300"
                      style={{ width: `${macroSegments.carbsPct}%` }}
                    />
                  )}
                  {macroSegments.fatPct > 0 && (
                    <div
                      className="h-full rounded-full bg-saffron transition-[width] duration-300"
                      style={{ width: `${macroSegments.fatPct}%` }}
                    />
                  )}
                </>
              ) : (
                <div className="h-full w-full rounded-full bg-stone" />
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <div className="text-base font-semibold tabular-nums text-ink">
                  {metrics.nutritionPerServing.proteinG}g
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-umber">
                  <span className="h-2 w-2 rounded-full bg-ink" />
                  <span>Protein</span>
                </div>
              </div>
              <div>
                <div className="text-base font-semibold tabular-nums text-ink">
                  {metrics.nutritionPerServing.carbsG}g
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-umber">
                  <span className="h-2 w-2 rounded-full bg-copper" />
                  <span>Carbs</span>
                </div>
              </div>
              <div>
                <div className="text-base font-semibold tabular-nums text-ink">
                  {metrics.nutritionPerServing.fatG}g
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-umber">
                  <span className="h-2 w-2 rounded-full bg-saffron" />
                  <span>Fat</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule/70 pt-3 text-xs text-umber">
              <span className="tabular-nums">
                Fibre: {metrics.nutritionPerServing.fiberG}g per serving
              </span>
              <span className="font-medium tabular-nums text-ink">
                {metrics.unknownIngredientIds.length > 0
                  ? `${formatEur(metrics.totalCostEur)} partial · ${storeName}`
                  : `${formatEur(metrics.totalCostEur)} total · ${storeName}`}
              </span>
            </div>
          </div>
        </section>

        {metrics.unknownIngredientIds.length > 0 && (
          <div className="flex flex-col gap-3 rounded-xl border border-saffron/40 bg-saffron-soft px-4 py-3.5 text-xs text-ink sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-saffron" />
              <div className="space-y-0.5">
                <div className="font-semibold text-ink">
                  {metrics.unknownIngredientIds.length} unresolved{' '}
                  {metrics.unknownIngredientIds.length === 1 ? 'ingredient' : 'ingredients'}
                </div>
                <p className="text-umber">
                  Allergens, nutrition, and cost are unknown for{' '}
                  {unresolvedIngredients.map((u) => `"${u.name}"`).join(', ')}. This recipe is held
                  out of auto-generated meal plans until matched or added to your local catalog.
                </p>
              </div>
            </div>
            {canResolve && unresolvedIngredients[0] && (
              <PrimaryButton
                size="sm"
                onClick={() => setResolvingIngredientId(unresolvedIngredients[0]!.ingredientId)}
              >
                Resolve
              </PrimaryButton>
            )}
          </div>
        )}

        {metrics.missingPriceIngredientIds.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-xl border border-saffron/30 bg-saffron-soft px-4 py-3 text-xs text-ink">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-saffron" />
            <span>
              {metrics.missingPriceIngredientIds.length} ingredient(s) have no local price for{' '}
              {storeName} yet (counted as €0.00). Add their prices in Profile for exact meal
              costing.
            </span>
          </div>
        )}

        <EstimatedNutritionNotice names={estimatedNutritionNames} />

        {metrics.allergens.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-umber">
            <AlertTriangle className="h-3.5 w-3.5 stroke-[1.75] text-saffron" />
            <span className="font-medium text-ink">Contains allergens:</span>
            {metrics.allergens.map((a) => (
              <span
                key={a}
                className="rounded-md border border-saffron/30 bg-saffron-soft px-2 py-0.5 text-xs font-medium capitalize text-ink"
              >
                {a}
              </span>
            ))}
          </div>
        )}

        <SegmentedControl
          options={DETAIL_TABS}
          value={activeTab}
          onChange={setActiveTab}
          variant="ink"
          fullWidth
        />

        {activeTab === 'ingredients' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1 text-xs text-umber tabular-nums">
              <span>
                Amounts for {servings} {servings === 1 ? 'serving' : 'servings'}
              </span>
              <span>{recipe.ingredients.length} ingredients</span>
            </div>

            <ul className="divide-y divide-rule overflow-hidden rounded-2xl border border-rule bg-ivory shadow-[var(--shadow-card)]">
              {recipe.ingredients.map((ing) => {
                const cat = catalogMap.get(ing.ingredientId);
                const isUnresolved = !cat;
                const isEstimatedNutrition = estimatedNutritionIdSet.has(ing.ingredientId);
                const scaledQty = formatQuantity(
                  scaleQuantity(ing.quantity, recipe.servings, servings),
                  ing.unit
                );
                return (
                  <li
                    key={ing.id}
                    className={`flex items-center justify-between gap-4 px-4 py-3.5 ${
                      isUnresolved ? 'bg-saffron-soft/60' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-ink">{ing.name}</span>
                        {isUnresolved && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-saffron/40 bg-saffron-soft px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                            Unresolved
                          </span>
                        )}
                        {isEstimatedNutrition && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-saffron/40 bg-saffron-soft px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                            Est. nutrition
                          </span>
                        )}
                      </div>
                      {isUnresolved ? (
                        <div className="truncate text-xs text-umber">
                          Not in local catalog ({ing.ingredientId})
                        </div>
                      ) : (
                        (ing.prepNote || cat.aisle) && (
                          <div className="truncate text-xs text-ash">
                            {ing.prepNote ?? cat.aisle}
                          </div>
                        )
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="font-mono text-xs font-medium tabular-nums text-umber">
                        {scaledQty}
                      </span>
                      {isUnresolved && canResolve && (
                        <SecondaryButton
                          size="sm"
                          onClick={() => setResolvingIngredientId(ing.ingredientId)}
                        >
                          Resolve
                        </SecondaryButton>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {activeTab === 'preparation' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs text-umber tabular-nums">
                {sortedSteps.length} {sortedSteps.length === 1 ? 'step' : 'steps'}
              </span>
              <SecondaryButton size="sm" onClick={() => setEditingCfe(true)}>
                <Edit3 className="h-3.5 w-3.5 stroke-[1.75]" />
                Edit steps
              </SecondaryButton>
            </div>

            <ol className="space-y-3">
              {sortedSteps.map((step, i) => {
                const stepTimestampUrl = buildYouTubeTimestampUrl(
                  recipe.sourceUrl,
                  step.videoTimestampSec
                );
                return (
                  <li
                    key={step.id}
                    className="flex gap-3.5 rounded-2xl border border-rule bg-ivory p-4 shadow-[var(--shadow-card)]"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-copper-soft text-xs font-semibold tabular-nums text-copper">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-ink">{step.stageLabel}</span>
                        {stepTimestampUrl && step.videoTimestampSec !== undefined ? (
                          <a
                            href={stepTimestampUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Watch ${step.stageLabel} at ${formatTimestamp(step.videoTimestampSec)} on YouTube`}
                            className="inline-flex items-center gap-1 rounded-full border border-copper/35 bg-copper-soft px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-copper transition-colors duration-150 hover:bg-copper hover:text-ivory"
                          >
                            <Play className="h-2.5 w-2.5 fill-current stroke-[1.75]" />
                            <span>{formatTimestamp(step.videoTimestampSec)}</span>
                          </a>
                        ) : null}
                        {step.durationMin ? (
                          <KitchenTimerPill
                            descriptor={{
                              id: step.id,
                              label: step.stageLabel,
                              durationMin: step.durationMin,
                            }}
                            timer={kitchenTimers.timers[step.id]}
                            onToggleStartPause={kitchenTimers.toggleStartPause}
                            onRestart={kitchenTimers.restartById}
                            onDismiss={kitchenTimers.dismissById}
                          />
                        ) : null}
                      </div>
                      <p className="text-sm leading-relaxed text-umber">{step.instruction}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
      </div>

      {isCfeTab && (
        <div
          data-cfe-layout-container="true"
          className={`px-5 lg:mx-auto lg:w-full lg:px-0 ${cfeDesktopMaxWidthClass} ${
            hasActiveTimers ? 'pb-48 sm:pb-28 lg:pb-0' : 'pb-10 lg:pb-0'
          }`}
        >
          <CfeTableView
            recipe={recipe}
            servings={servings}
            storeSummary={`${storeName} · ${formatEur(metrics.costPerServingEur)}/serving`}
            onOpenEditor={() => setEditingCfe(true)}
            timers={kitchenTimers.timers}
            onToggleTimer={kitchenTimers.toggleStartPause}
            onRestartTimer={kitchenTimers.restartById}
            onDismissTimer={kitchenTimers.dismissById}
          />
        </div>
      )}

      <KitchenTimerDock
        activeTimers={kitchenTimers.activeTimers}
        soundEnabled={kitchenTimers.soundEnabled}
        onToggleSound={kitchenTimers.toggleSound}
        onPause={kitchenTimers.pauseById}
        onResume={kitchenTimers.resumeById}
        onRestart={kitchenTimers.restartById}
        onDismiss={kitchenTimers.dismissById}
      />

      {editingCfe && (
        <CfeEditModal
          recipe={recipe}
          onSave={(steps) => onUpdateSteps(recipe.id, steps)}
          onClose={() => setEditingCfe(false)}
        />
      )}

      {resolvingIngredientId !== null && canResolve && onResolveMatch && onResolveCreate && (
        <ResolveIngredientSheet
          recipe={recipe}
          unresolvedIngredients={unresolvedIngredients}
          initialIngredientId={resolvingIngredientId}
          catalog={ingredientsCatalog}
          prices={prices}
          storeId={storeId}
          storeName={storeName}
          supportsLiveStoreSearch={supportsLiveStoreSearch}
          onMatchExisting={(targetId, matched) => onResolveMatch(recipe, targetId, matched)}
          onCreateAndLink={(targetId, payload) => onResolveCreate(recipe, targetId, payload)}
          onClose={() => setResolvingIngredientId(null)}
        />
      )}
    </div>
  );
}
