import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  BookOpen,
  ShoppingCart,
  Store,
  Sparkles,
  RefreshCw,
  Lock,
  Unlock,
  Heart,
  Link2,
  Plus,
  CheckSquare,
  Square,
  AlertCircle,
  Search,
  Check,
} from 'lucide-react';
import {
  AISLE_ORDER,
  ALL_ALLERGENS,
  ALL_APPLIANCES,
  ALL_DIETARY_TAGS,
  FOOD_PRIORITY_OPTIONS,
  type Allergen,
  type Appliance,
  type DietaryTag,
  type HouseholdSettings,
  type IngredientCatalogItem,
  type Recipe,
  type RecipeStep,
  type ShoppingListSummary,
  type StoreId,
  type StoreProductCandidate,
} from '../shared/types.js';
import type { EligibleRecipe } from '../shared/planner.js';
import { formatEur } from '../shared/units.js';
import { api, type BootstrapPayload } from './api.js';
import { RecipeDetail } from './components/RecipeDetail.js';
import { NewRecipeModal } from './components/NewRecipeModal.js';
import { OnboardingFlow } from './components/OnboardingFlow.js';

type Tab = 'plan' | 'recipes' | 'shop' | 'stores';
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function App() {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>('plan');
  const [selectedWeek, setSelectedWeek] = useState<string>('');
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);

  // Shopping list state
  const [shopList, setShopList] = useState<ShoppingListSummary | null>(null);

  // Recipes tab filters & modals
  const [recipeSearch, setRecipeSearch] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [showNewRecipe, setShowNewRecipe] = useState(false);

  // Swap modal state
  const [swapDayIndex, setSwapDayIndex] = useState<number | null>(null);
  const [swapCandidates, setSwapCandidates] = useState<EligibleRecipe[]>([]);

  // Stores tab state
  const [storeSearch, setStoreSearch] = useState('');
  const [refreshingStore, setRefreshingStore] = useState(false);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState({ priceEur: '', packSize: '' });
  const [pickingIngredient, setPickingIngredient] = useState<IngredientCatalogItem | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [productResults, setProductResults] = useState<StoreProductCandidate[]>([]);
  const [searchingProducts, setSearchingProducts] = useState(false);
  const [linkingSku, setLinkingSku] = useState<string | null>(null);

  const loadAll = useCallback(async (keepWeek?: string) => {
    try {
      const payload = await api.bootstrap();
      setData(payload);
      const week = keepWeek || payload.currentWeek;
      setSelectedWeek(week);
      const list = await api.getShoppingList(week);
      setShopList(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load mise.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadShoppingList = useCallback(async (weekStart: string) => {
    if (!weekStart) return;
    try {
      const list = await api.getShoppingList(weekStart);
      setShopList(list);
    } catch {
      // ignore transient
    }
  }, []);

  useEffect(() => {
    if (selectedWeek && data) {
      void loadShoppingList(selectedWeek);
    }
  }, [selectedWeek, data, loadShoppingList]);

  const currentPlan = useMemo(
    () => data?.plans.find((p) => p.weekStart === selectedWeek) ?? null,
    [data, selectedWeek]
  );

  const recipesById = useMemo(
    () => new Map((data?.recipes ?? []).map((r) => [r.id, r])),
    [data]
  );

  const selectedStore = useMemo(
    () => data?.stores.find((s) => s.id === data.settings.selectedStoreId) ?? null,
    [data]
  );

  const planTotalCost = useMemo(() => {
    if (!currentPlan || !data) return 0;
    return currentPlan.days.reduce((sum, d) => {
      const m = data.metricsByRecipeId[d.recipeId];
      return sum + (m ? m.totalCostEur : 0);
    }, 0);
  }, [currentPlan, data]);

  const handleGeneratePlan = async () => {
    if (!selectedWeek) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.generatePlan(selectedWeek, true);
      setNotice(
        `Generated 7-day plan (${formatEur(res.totalCostEur)} — ${formatEur(res.remainingBudgetEur)} under cap).`
      );
      await loadAll(selectedWeek);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate plan.');
    }
  };

  const handleOpenSwap = async (dayIndex: number) => {
    if (!selectedWeek) return;
    setError(null);
    try {
      const res = await api.getSwapCandidates(selectedWeek, dayIndex);
      setSwapCandidates(res.candidates);
      setSwapDayIndex(dayIndex);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load swap options.');
    }
  };

  const handleConfirmSwap = async (recipeId: string) => {
    if (swapDayIndex === null || !selectedWeek) return;
    try {
      await api.swapDay(selectedWeek, swapDayIndex, recipeId);
      setSwapDayIndex(null);
      await loadAll(selectedWeek);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Swap failed.');
    }
  };

  const handleToggleLock = async (dayIndex: number) => {
    if (!selectedWeek) return;
    await api.toggleLockDay(selectedWeek, dayIndex);
    await loadAll(selectedWeek);
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.importRecipeUrl(importUrl.trim());
      setImportUrl('');
      setNotice(`Imported "${res.recipe.title}" with Cooking for Engineers table ready.`);
      await loadAll(selectedWeek);
      setSelectedRecipeId(res.recipe.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleToggleCheck = async (itemKey: string, checked: boolean) => {
    if (!selectedWeek) return;
    // Optimistic update
    setShopList((prev) => {
      if (!prev) return prev;
      const items = prev.items.map((i) => (i.key === itemKey ? { ...i, checked } : i));
      const byAisle = { ...prev.byAisle };
      for (const a of AISLE_ORDER) {
        byAisle[a] = byAisle[a].map((i) => (i.key === itemKey ? { ...i, checked } : i));
      }
      return { ...prev, items, byAisle, checkedCount: items.filter((i) => i.checked).length };
    });
    await api.toggleShopCheck(selectedWeek, itemKey, checked);
  };

  const handleUpdateSettings = async (patch: Parameters<typeof api.updateSettings>[0]) => {
    setError(null);
    await api.updateSettings(patch);
    await loadAll(selectedWeek);
  };

  const handleCompleteOnboarding = async (nextSettings: HouseholdSettings) => {
    if (!data) return;
    const week = selectedWeek || data.currentWeek;
    await api.updateSettings({
      ...nextSettings,
      nutritionTargets: nextSettings.nutritionTargets ?? null,
      onboardingCompleted: data.settings.onboardingCompleted,
    });
    const res = await api.generatePlan(week, false);
    if (!data.settings.onboardingCompleted) {
      await api.updateSettings({ onboardingCompleted: true });
    }
    await loadAll(week);
    setShowOnboarding(false);
    setTab('plan');
    setNotice(
      `Your 7-day plan is ready (${formatEur(res.totalCostEur)} — ${formatEur(res.remainingBudgetEur)} under cap).`
    );
  };

  const handleSkipOnboarding = async () => {
    if (data && !data.settings.onboardingCompleted) {
      await api.updateSettings({ onboardingCompleted: true });
      await loadAll(selectedWeek);
    }
    setShowOnboarding(false);
  };

  const handleRefreshStore = async (storeId: StoreId) => {
    setRefreshingStore(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.refreshStorePrices(storeId);
      setNotice(res.message);
      await loadAll(selectedWeek);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Store refresh failed.');
    } finally {
      setRefreshingStore(false);
    }
  };

  const handleOpenProductPicker = async (ing: IngredientCatalogItem) => {
    if (!data) return;
    setPickingIngredient(ing);
    setProductQuery(ing.name);
    setProductResults([]);
    setSearchingProducts(true);
    try {
      const res = await api.searchStoreProducts(data.settings.selectedStoreId, ing.name, ing.id);
      setProductResults(res.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Product search failed.');
    } finally {
      setSearchingProducts(false);
    }
  };

  const handleSearchStoreProducts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !pickingIngredient || !productQuery.trim()) return;
    setSearchingProducts(true);
    try {
      const res = await api.searchStoreProducts(
        data.settings.selectedStoreId,
        productQuery.trim(),
        pickingIngredient.id
      );
      setProductResults(res.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Product search failed.');
    } finally {
      setSearchingProducts(false);
    }
  };

  const handleLinkStoreProduct = async (sku: string) => {
    if (!data || !pickingIngredient) return;
    setLinkingSku(sku);
    setError(null);
    try {
      const linked = await api.linkStoreProduct(data.settings.selectedStoreId, pickingIngredient.id, sku);
      setPickingIngredient(null);
      setNotice(
        `Linked ${linked.productName} (${formatEur(linked.priceEur)})${
          linked.nutritionPer100 ? ` · ${linked.nutritionPer100.kcal} kcal/100g` : ''
        }.`
      );
      await loadAll(selectedWeek);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link product.');
    } finally {
      setLinkingSku(null);
    }
  };

  const handleSavePrice = async (storeId: StoreId, ingredientId: string) => {
    const priceEur = Number(priceDraft.priceEur);
    const packSize = Number(priceDraft.packSize);
    if (!Number.isFinite(priceEur) || !Number.isFinite(packSize) || packSize <= 0) return;
    await api.updateStorePrice(storeId, ingredientId, { priceEur, packSize });
    setEditingPriceId(null);
    await loadAll(selectedWeek);
  };

  if (loading || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-stone-400">
        Loading mise…
      </div>
    );
  }

  if (showOnboarding || !data.settings.onboardingCompleted) {
    return (
      <OnboardingFlow
        initialSettings={data.settings}
        stores={data.stores}
        canCancel={data.settings.onboardingCompleted}
        onComplete={handleCompleteOnboarding}
        onSkip={handleSkipOnboarding}
        onCancel={() => setShowOnboarding(false)}
      />
    );
  }

  const budgetCap = data.settings.weeklyBudgetEur;
  const budgetPct = Math.min(100, Math.round((planTotalCost / Math.max(1, budgetCap)) * 100));
  const overBudget = planTotalCost > budgetCap + 0.001;

  const selectedRecipe = selectedRecipeId ? recipesById.get(selectedRecipeId) ?? null : null;

  const filteredRecipes = data.recipes.filter((r) => {
    if (onlyFavorites && !r.isFavorite) return false;
    if (recipeSearch.trim()) {
      const q = recipeSearch.toLowerCase();
      return r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q);
    }
    return true;
  });

  const storePricesForSelected = data.prices.filter(
    (p) => p.storeId === data.settings.selectedStoreId
  );
  const priceByIng = new Map(storePricesForSelected.map((p) => [p.ingredientId, p]));
  const filteredIngredients = data.ingredients.filter((i) =>
    storeSearch.trim() ? i.name.toLowerCase().includes(storeSearch.toLowerCase()) : true
  );

  return (
    <div className="min-h-screen bg-stone-950 pb-24 text-stone-100 sm:pb-10">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-stone-800/90 bg-stone-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="text-lg font-bold tracking-tight text-stone-100">mise</span>
            <span className="hidden rounded-full bg-stone-800 px-2.5 py-0.5 text-[11px] font-medium text-stone-300 sm:inline">
              {selectedStore?.name} · EUR
            </span>
          </div>

          {/* Desktop Tab Bar */}
          <nav className="hidden items-center gap-1 rounded-xl border border-stone-800 bg-stone-900 p-1 sm:flex">
            {(
              [
                ['plan', 'Plan', CalendarDays],
                ['recipes', 'Recipes', BookOpen],
                ['shop', `Shop (${shopList ? shopList.totalCount - shopList.checkedCount : 0})`, ShoppingCart],
                ['stores', 'Stores & Prefs', Store],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTab(key);
                  setSelectedRecipeId(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tab === key
                    ? 'bg-stone-100 text-stone-950'
                    : 'text-stone-400 hover:text-stone-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-5">
        {error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-800/70 bg-red-950/50 p-3.5 text-xs text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-red-400 hover:underline">
              Dismiss
            </button>
          </div>
        )}
        {notice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-800/70 bg-emerald-950/40 p-3.5 text-xs text-emerald-200">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span className="flex-1">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-emerald-400 hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Recipe Detail View (accessible from Plan or Recipes tab) */}
        {selectedRecipe ? (
          <RecipeDetail
            recipe={selectedRecipe}
            defaultServings={data.settings.servings}
            storeId={data.settings.selectedStoreId}
            storeName={selectedStore?.name ?? data.settings.selectedStoreId}
            ingredientsCatalog={data.ingredients}
            prices={data.prices}
            onBack={() => setSelectedRecipeId(null)}
            onToggleFavorite={async (id) => {
              await api.toggleFavorite(id);
              await loadAll(selectedWeek);
            }}
            onUpdateSteps={async (id: string, steps: RecipeStep[]) => {
              await api.updateRecipe(id, { steps });
              await loadAll(selectedWeek);
            }}
          />
        ) : (
          <>
            {/* PLAN TAB */}
            {tab === 'plan' && (
              <div className="space-y-5">
                <section className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Select week"
                        value={selectedWeek}
                        onChange={(e) => setSelectedWeek(e.target.value)}
                        className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-100"
                      >
                        {Array.from(new Set([data.currentWeek, ...data.plans.map((p) => p.weekStart)]))
                          .sort()
                          .reverse()
                          .map((w) => (
                            <option key={w} value={w}>
                              Week of {w} {w === data.currentWeek ? '(Current)' : ''}
                            </option>
                          ))}
                      </select>

                      <select
                        aria-label="Select Irish supermarket"
                        value={data.settings.selectedStoreId}
                        onChange={(e) =>
                          handleUpdateSettings({ selectedStoreId: e.target.value as StoreId })
                        }
                        className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-100"
                      >
                        {data.stores.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={handleGeneratePlan}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-300"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Generate 7-Day Plan
                    </button>
                  </div>

                  {/* Budget Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-stone-300">
                        <strong className="text-stone-100">{formatEur(planTotalCost)}</strong> /{' '}
                        {formatEur(budgetCap)} weekly budget ({data.settings.servings} servings)
                      </span>
                      <span className={overBudget ? 'font-semibold text-red-400' : 'font-semibold text-emerald-400'}>
                        {overBudget
                          ? `${formatEur(planTotalCost - budgetCap)} over cap — regenerate to fit`
                          : `${formatEur(budgetCap - planTotalCost)} under cap`}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-stone-800">
                      <div
                        className={`h-full rounded-full transition-all ${
                          overBudget ? 'bg-red-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${budgetPct}%` }}
                      />
                    </div>
                  </div>
                </section>

                {/* 7-Day Grid */}
                <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {(currentPlan?.days ?? []).map((day) => {
                    const recipe = recipesById.get(day.recipeId);
                    const metrics = data.metricsByRecipeId[day.recipeId];
                    if (!recipe || !metrics) return null;
                    return (
                      <div
                        key={day.dayIndex}
                        className="flex flex-col justify-between rounded-2xl border border-stone-800 bg-stone-900/60 p-4 transition hover:border-stone-700"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold uppercase tracking-wider text-stone-400">
                              {DAY_NAMES[day.dayIndex]}
                            </span>
                            <span className="font-mono font-semibold text-emerald-400">
                              {formatEur(metrics.totalCostEur)}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => setSelectedRecipeId(recipe.id)}
                            className="text-left text-sm font-semibold text-stone-100 hover:text-amber-300"
                          >
                            {recipe.title}
                          </button>

                          <div className="flex flex-wrap gap-2 text-[11px] text-stone-400">
                            <span>{metrics.nutritionPerServing.kcal} kcal</span>
                            <span>· {metrics.nutritionPerServing.proteinG}g P</span>
                            <span>· {formatEur(metrics.costPerServingEur)}/srv</span>
                          </div>

                          <div className="flex flex-wrap gap-1">
                            {recipe.appliances.map((a) => (
                              <span
                                key={a}
                                className="rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] text-stone-300"
                              >
                                {a}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-stone-800/80 pt-3">
                          <button
                            type="button"
                            onClick={() => handleOpenSwap(day.dayIndex)}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800/80 px-2.5 py-1 text-[11px] font-medium text-stone-200 hover:bg-stone-700"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Swap
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleLock(day.dayIndex)}
                            title={day.locked ? 'Unlock day' : 'Lock day'}
                            className={`rounded-lg p-1.5 ${
                              day.locked
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'text-stone-500 hover:bg-stone-800 hover:text-stone-300'
                            }`}
                          >
                            {day.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </section>
              </div>
            )}

            {/* RECIPES TAB */}
            {tab === 'recipes' && (
              <div className="space-y-5">
                {/* Import URL + Add */}
                <form
                  onSubmit={handleImportUrl}
                  className="flex flex-col gap-2 rounded-2xl border border-stone-800 bg-stone-900/70 p-4 sm:flex-row"
                >
                  <div className="relative flex-1">
                    <Link2 className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-stone-500" />
                    <input
                      type="url"
                      value={importUrl}
                      onChange={(e) => setImportUrl(e.target.value)}
                      placeholder="Paste any public recipe URL to import & auto-build Cooking for Engineers table…"
                      className="w-full rounded-xl border border-stone-700 bg-stone-950 py-2 pl-9 pr-3 text-xs text-stone-100 placeholder:text-stone-500"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={importing}
                      className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-300 disabled:opacity-50"
                    >
                      {importing ? 'Importing…' : 'Import URL'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNewRecipe(true)}
                      className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-2 text-xs font-medium text-stone-100 hover:bg-stone-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New
                    </button>
                  </div>
                </form>

                {/* Search & Favourite Filter */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-stone-500" />
                    <input
                      value={recipeSearch}
                      onChange={(e) => setRecipeSearch(e.target.value)}
                      placeholder="Search recipes…"
                      className="w-full rounded-xl border border-stone-800 bg-stone-900 py-2 pl-9 pr-3 text-xs text-stone-100"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setOnlyFavorites((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium ${
                      onlyFavorites
                        ? 'border-rose-500/40 bg-rose-950/40 text-rose-300'
                        : 'border-stone-800 bg-stone-900 text-stone-300'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${onlyFavorites ? 'fill-rose-400' : ''}`} />
                    Favourites
                  </button>
                </div>

                {/* Recipe Cards */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredRecipes.map((r) => {
                    const m = data.metricsByRecipeId[r.id];
                    return (
                      <div
                        key={r.id}
                        className="flex flex-col justify-between rounded-2xl border border-stone-800 bg-stone-900/60 p-4 hover:border-stone-700"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedRecipeId(r.id)}
                              className="text-left text-sm font-semibold text-stone-100 hover:text-amber-300"
                            >
                              {r.title}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.toggleFavorite(r.id);
                                await loadAll(selectedWeek);
                              }}
                              className="shrink-0 text-stone-500 hover:text-rose-400"
                            >
                              <Heart
                                className={`h-4 w-4 ${r.isFavorite ? 'fill-rose-400 text-rose-400' : ''}`}
                              />
                            </button>
                          </div>
                          <p className="line-clamp-2 text-xs text-stone-400">{r.description}</p>
                        </div>

                        {m && (
                          <div className="mt-4 flex items-center justify-between border-t border-stone-800/80 pt-3 text-xs">
                            <span className="font-mono font-semibold text-emerald-400">
                              {formatEur(m.totalCostEur)}{' '}
                              <span className="font-normal text-stone-500">
                                ({formatEur(m.costPerServingEur)}/srv)
                              </span>
                            </span>
                            <span className="text-stone-400">
                              {m.nutritionPerServing.kcal} kcal · {m.nutritionPerServing.proteinG}g P
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SHOP TAB */}
            {tab === 'shop' && shopList && (
              <div className="space-y-5">
                <section className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-stone-100">
                        Shopping List — {selectedStore?.name}
                      </h2>
                      <p className="text-xs text-stone-400">
                        Week of {shopList.weekStart} · {shopList.checkedCount} / {shopList.totalCount} items in trolley
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold text-emerald-400">
                        {formatEur(shopList.totalBasketCostEur)}
                      </div>
                      <div className="text-[11px] text-stone-400">
                        Est. supermarket basket ({formatEur(shopList.mealProportionalCostEur)} used in meals)
                      </div>
                    </div>
                  </div>
                </section>

                <div className="space-y-4">
                  {AISLE_ORDER.map((aisle) => {
                    const items = shopList.byAisle[aisle] ?? [];
                    if (items.length === 0) return null;
                    return (
                      <section
                        key={aisle}
                        className="rounded-2xl border border-stone-800 bg-stone-900/60 overflow-hidden"
                      >
                        <div className="border-b border-stone-800 bg-stone-900 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-stone-400">
                          {aisle} ({items.length})
                        </div>
                        <ul className="divide-y divide-stone-800/70">
                          {items.map((item) => (
                            <li key={item.key}>
                              <button
                                type="button"
                                onClick={() => handleToggleCheck(item.key, !item.checked)}
                                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-stone-800/40 ${
                                  item.checked ? 'opacity-50' : ''
                                }`}
                              >
                                {item.checked ? (
                                  <CheckSquare className="h-5 w-5 shrink-0 text-emerald-400" />
                                ) : (
                                  <Square className="h-5 w-5 shrink-0 text-stone-500" />
                                )}
                                {item.imageUrl && (
                                  <img
                                    src={item.imageUrl}
                                    alt=""
                                    className="h-9 w-9 shrink-0 rounded-lg bg-white object-contain p-0.5"
                                    loading="lazy"
                                  />
                                )}
                                <div className="flex-1 min-w-0">
                                  <div className={`text-sm font-medium ${item.checked ? 'line-through' : 'text-stone-100'}`}>
                                    {item.productName && item.priceSource === 'live' ? item.productName : item.name}
                                  </div>
                                  <div className="truncate text-[11px] text-stone-400">
                                    {item.brand ? `${item.brand} · ` : ''}Need {item.displayQty} · {item.packsNeeded} pack{item.packsNeeded > 1 ? 's' : ''} ·{' '}
                                    {item.sourceRecipes.join(', ')}
                                  </div>
                                </div>
                                <div className="shrink-0 text-right font-mono text-xs text-stone-200">
                                  {formatEur(item.estimatedCostEur)}
                                </div>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              </div>
            )}

            {/* STORES & HOUSEHOLD PREFS TAB */}
            {tab === 'stores' && (
              <div className="space-y-5">
                {/* Household Preferences */}
                <section className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-sm font-bold text-stone-100">Household Budget, Diet &amp; Kitchen</h2>
                    <button
                      type="button"
                      onClick={() => setShowOnboarding(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-300"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Re-run Setup Wizard
                    </button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <label className="space-y-1 text-xs">
                      <span className="text-stone-400">Weekly Budget Cap (EUR)</span>
                      <input
                        type="number"
                        min={15}
                        max={500}
                        step={5}
                        value={data.settings.weeklyBudgetEur}
                        onChange={(e) =>
                          handleUpdateSettings({ weeklyBudgetEur: Number(e.target.value) || 80 })
                        }
                        className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-stone-400">Household Servings</span>
                      <input
                        type="number"
                        min={1}
                        max={12}
                        value={data.settings.servings}
                        onChange={(e) =>
                          handleUpdateSettings({ servings: Number(e.target.value) || 4 })
                        }
                        className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-stone-400">Selected Irish Supermarket</span>
                      <select
                        value={data.settings.selectedStoreId}
                        onChange={(e) =>
                          handleUpdateSettings({ selectedStoreId: e.target.value as StoreId })
                        }
                        className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
                      >
                        {data.stores.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="space-y-2 text-xs">
                    <span className="text-stone-400">Dietary Preferences</span>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_DIETARY_TAGS.map((tag: DietaryTag) => {
                        const active = data.settings.dietaryPreferences.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() =>
                              handleUpdateSettings({
                                dietaryPreferences: active
                                  ? data.settings.dietaryPreferences.filter((x) => x !== tag)
                                  : [...data.settings.dietaryPreferences, tag],
                              })
                            }
                            className={`rounded-full px-3 py-1 font-medium ${
                              active
                                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/50'
                                : 'bg-stone-800 text-stone-400'
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <span className="text-stone-400">Blocked Allergens (strictly excluded)</span>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_ALLERGENS.map((al: Allergen) => {
                        const active = data.settings.blockedAllergens.includes(al);
                        return (
                          <button
                            key={al}
                            type="button"
                            onClick={() =>
                              handleUpdateSettings({
                                blockedAllergens: active
                                  ? data.settings.blockedAllergens.filter((x) => x !== al)
                                  : [...data.settings.blockedAllergens, al],
                              })
                            }
                            className={`rounded-full px-3 py-1 font-medium ${
                              active
                                ? 'bg-red-500/20 text-red-300 ring-1 ring-red-500/50'
                                : 'bg-stone-800 text-stone-400'
                            }`}
                          >
                            No {al}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <span className="text-stone-400">Available Kitchen Appliances</span>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_APPLIANCES.map((app: Appliance) => {
                        const active = data.settings.availableAppliances.includes(app);
                        return (
                          <button
                            key={app}
                            type="button"
                            onClick={() =>
                              handleUpdateSettings({
                                availableAppliances: active
                                  ? data.settings.availableAppliances.filter((x) => x !== app)
                                  : [...data.settings.availableAppliances, app],
                              })
                            }
                            className={`rounded-full px-3 py-1 font-medium ${
                              active
                                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/50'
                                : 'bg-stone-800 text-stone-400'
                            }`}
                          >
                            {app}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <span className="text-stone-400">Food Priorities</span>
                    <div className="flex flex-wrap gap-1.5">
                      {FOOD_PRIORITY_OPTIONS.map((opt) => {
                        const priorities = data.settings.foodPriorities ?? [];
                        const active = priorities.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              handleUpdateSettings({
                                foodPriorities: active
                                  ? priorities.filter((x) => x !== opt.id)
                                  : [...priorities, opt.id],
                              })
                            }
                            className={`rounded-full px-3 py-1 font-medium ${
                              active
                                ? 'bg-lime-400/20 text-lime-300 ring-1 ring-lime-400/50'
                                : 'bg-stone-800 text-stone-400'
                            }`}
                          >
                            {opt.emoji} {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {(data.settings.nutritionTargets || data.settings.kidFriendly) && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-stone-800/80 pt-3 text-xs text-stone-300">
                      {data.settings.nutritionTargets && (
                        <span className="rounded-lg bg-stone-800/90 px-2.5 py-1">
                          Targets:{' '}
                          {[
                            data.settings.nutritionTargets.perMealKcal
                              ? `${data.settings.nutritionTargets.perMealKcal} kcal/meal`
                              : null,
                            data.settings.nutritionTargets.dailyKcal
                              ? `${data.settings.nutritionTargets.dailyKcal} kcal/day`
                              : null,
                            data.settings.nutritionTargets.proteinG !== undefined
                              ? `${data.settings.nutritionTargets.proteinG}g P`
                              : null,
                            data.settings.nutritionTargets.carbsG !== undefined
                              ? `${data.settings.nutritionTargets.carbsG}g C`
                              : null,
                            data.settings.nutritionTargets.fatG !== undefined
                              ? `${data.settings.nutritionTargets.fatG}g F`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                      {data.settings.kidFriendly && (
                        <span className="rounded-lg bg-emerald-950/70 px-2.5 py-1 text-emerald-300">
                          Kid-friendly dinners prioritized
                        </span>
                      )}
                    </div>
                  )}
                </section>

                {/* Store Catalogue & Live Price Refresh */}
                <section className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold text-stone-100">
                        {selectedStore?.name} Price Catalogue (EUR)
                      </h2>
                      <p className="text-xs text-stone-400">
                        {data.settings.selectedStoreId === 'dunnes' ||
                        data.settings.selectedStoreId === 'supervalu'
                          ? 'Live storefront API sync: real brands, EUR prices, pack sizes & per-100g nutrition.'
                          : selectedStore?.supportsLiveFetch
                            ? 'Polite public price check (falls back to local editable EUR catalogue if site blocks automated fetching).'
                            : 'Local editable EUR catalogue (no public online grocery catalogue).'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={refreshingStore}
                      onClick={() => handleRefreshStore(data.settings.selectedStoreId)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-2 text-xs font-medium text-stone-100 hover:bg-stone-700 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${refreshingStore ? 'animate-spin' : ''}`} />
                      {refreshingStore ? 'Checking live prices…' : 'Refresh Live Prices'}
                    </button>
                  </div>

                  <input
                    value={storeSearch}
                    onChange={(e) => setStoreSearch(e.target.value)}
                    placeholder="Filter ingredients…"
                    className="w-full rounded-xl border border-stone-800 bg-stone-950 px-3 py-2 text-xs text-stone-100"
                  />

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-stone-800 text-stone-400">
                          <th className="py-2 pr-3">Ingredient &amp; Brand</th>
                          <th className="py-2 pr-3">Nutrition / 100g</th>
                          <th className="py-2 pr-3">Pack</th>
                          <th className="py-2 pr-3">Price</th>
                          <th className="py-2 pr-3">Source</th>
                          <th className="py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/60">
                        {filteredIngredients.map((ing) => {
                          const p = priceByIng.get(ing.id);
                          const isEditing = editingPriceId === ing.id;
                          const nutr = p?.nutritionPer100 ?? ing.nutritionPer100;
                          const canPickLive =
                            data.settings.selectedStoreId === 'dunnes' ||
                            data.settings.selectedStoreId === 'supervalu';
                          return (
                            <tr key={ing.id}>
                              <td className="py-2.5 pr-3">
                                <div className="flex items-center gap-2.5">
                                  {p?.imageUrl && (
                                    <img
                                      src={p.imageUrl}
                                      alt=""
                                      className="h-8 w-8 shrink-0 rounded-md bg-white object-contain p-0.5"
                                      loading="lazy"
                                    />
                                  )}
                                  <div className="min-w-0">
                                    <div className="font-medium text-stone-200">{ing.name}</div>
                                    <div className="truncate max-w-[230px] text-[11px] text-stone-400">
                                      {p?.brand ? <span className="text-amber-300/90">{p.brand}</span> : null}
                                      {p?.brand && p?.productName ? ' · ' : ''}
                                      {p?.productName ?? ing.aisle}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-[11px] text-stone-400">
                                <div>{nutr.kcal} kcal · {nutr.proteinG}g P</div>
                                <div className="text-[10px] text-stone-500">
                                  {nutr.carbsG}g C · {nutr.fatG}g F
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-stone-300">
                                {isEditing ? (
                                  <input
                                    type="number"
                                    value={priceDraft.packSize}
                                    onChange={(e) =>
                                      setPriceDraft((d) => ({ ...d, packSize: e.target.value }))
                                    }
                                    className="w-20 rounded border border-stone-700 bg-stone-950 px-2 py-1 text-xs"
                                  />
                                ) : (
                                  <div>
                                    <div>{`${p?.packSize ?? '-'} ${p?.packUnit ?? ing.baseUnit}`}</div>
                                    {p?.pricePerUnit && (
                                      <div className="text-[10px] text-stone-500">{p.pricePerUnit}</div>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pr-3 font-mono text-emerald-400">
                                {isEditing ? (
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={priceDraft.priceEur}
                                    onChange={(e) =>
                                      setPriceDraft((d) => ({ ...d, priceEur: e.target.value }))
                                    }
                                    className="w-20 rounded border border-stone-700 bg-stone-950 px-2 py-1 text-xs text-stone-100"
                                  />
                                ) : p ? (
                                  formatEur(p.priceEur)
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2.5 pr-3">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                                    p?.source === 'live'
                                      ? 'bg-emerald-950 text-emerald-300'
                                      : 'bg-stone-800 text-stone-400'
                                  }`}
                                >
                                  {p?.source ?? 'local'}
                                </span>
                              </td>
                              <td className="py-2.5 text-right whitespace-nowrap space-x-2">
                                {isEditing ? (
                                  <button
                                    type="button"
                                    onClick={() => handleSavePrice(data.settings.selectedStoreId, ing.id)}
                                    className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                                  >
                                    Save
                                  </button>
                                ) : (
                                  <>
                                    {canPickLive && (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenProductPicker(ing)}
                                        className="text-emerald-400 hover:underline"
                                      >
                                        Brand
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingPriceId(ing.id);
                                        setPriceDraft({
                                          priceEur: String(p?.priceEur ?? 1.5),
                                          packSize: String(p?.packSize ?? 100),
                                        });
                                      }}
                                      className="text-amber-400 hover:underline"
                                    >
                                      Edit
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-stone-800 bg-stone-950/95 backdrop-blur sm:hidden">
        {(
          [
            ['plan', 'Plan', CalendarDays],
            ['recipes', 'Recipes', BookOpen],
            ['shop', 'Shop', ShoppingCart],
            ['stores', 'Stores', Store],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              setSelectedRecipeId(null);
            }}
            className={`flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium ${
              tab === key ? 'text-amber-400' : 'text-stone-400'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </nav>

      {/* Swap Meal Modal */}
      {swapDayIndex !== null && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4">
          <div className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-t-2xl border border-stone-700 bg-stone-900 sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
              <h3 className="text-sm font-semibold text-stone-100">
                Swap {DAY_NAMES[swapDayIndex]} Dinner (within budget &amp; filters)
              </h3>
              <button
                type="button"
                onClick={() => setSwapDayIndex(null)}
                className="text-xs text-stone-400 hover:text-stone-200"
              >
                Close
              </button>
            </div>
            <div className="flex-1 divide-y divide-stone-800 overflow-y-auto p-3">
              {swapCandidates.length === 0 ? (
                <p className="p-4 text-xs text-stone-400">
                  No other eligible recipes fit under your remaining weekly budget cap.
                </p>
              ) : (
                swapCandidates.map((c) => (
                  <button
                    key={c.recipe.id}
                    type="button"
                    onClick={() => handleConfirmSwap(c.recipe.id)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left hover:bg-stone-800/70"
                  >
                    <div>
                      <div className="text-sm font-medium text-stone-100">{c.recipe.title}</div>
                      <div className="text-[11px] text-stone-400">
                        {c.metrics.nutritionPerServing.kcal} kcal · {c.metrics.nutritionPerServing.proteinG}g P
                      </div>
                    </div>
                    <span className="font-mono text-xs font-semibold text-emerald-400">
                      {formatEur(c.metrics.totalCostEur)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {pickingIngredient && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-2xl border border-stone-700 bg-stone-900 sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-stone-100">
                  Pick {selectedStore?.name} Product
                </h3>
                <p className="text-[11px] text-stone-400">
                  For {pickingIngredient.name} · links real brand, price &amp; nutrition label
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickingIngredient(null)}
                className="text-xs text-stone-400 hover:text-stone-200"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSearchStoreProducts} className="flex gap-2 border-b border-stone-800 px-4 py-3">
              <input
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="Search brand or product (e.g. Kerrygold, Manor Farm)…"
                className="flex-1 rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100"
              />
              <button
                type="submit"
                disabled={searchingProducts}
                className="rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {searchingProducts ? '…' : 'Search'}
              </button>
            </form>
            <div className="flex-1 divide-y divide-stone-800 overflow-y-auto p-3">
              {searchingProducts ? (
                <p className="p-4 text-center text-xs text-stone-400">
                  Searching {selectedStore?.name}…
                </p>
              ) : productResults.length === 0 ? (
                <p className="p-4 text-center text-xs text-stone-400">
                  No products found. Try a broader search term.
                </p>
              ) : (
                productResults.map((prod) => (
                  <button
                    key={prod.sku}
                    type="button"
                    disabled={linkingSku !== null}
                    onClick={() => handleLinkStoreProduct(prod.sku)}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-stone-800/70 disabled:opacity-50"
                  >
                    {prod.imageUrl && (
                      <img
                        src={prod.imageUrl}
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-lg bg-white object-contain p-0.5"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-stone-100">{prod.name}</div>
                      <div className="text-[11px] text-stone-400">
                        <span className="text-amber-300/90">{prod.brand}</span>
                        {prod.rawSizeLabel ? ` · ${prod.rawSizeLabel}` : ''}
                        {prod.pricePerUnit ? ` · ${prod.pricePerUnit}` : ''}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono text-xs font-semibold text-emerald-400">
                      {linkingSku === prod.sku ? 'Linking…' : formatEur(prod.priceEur)}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showNewRecipe && (
        <NewRecipeModal
          catalog={data.ingredients}
          onCreate={async (recipe) => {
            await api.createRecipe(recipe);
            await loadAll(selectedWeek);
          }}
          onClose={() => setShowNewRecipe(false)}
        />
      )}
    </div>
  );
}
