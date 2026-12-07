import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  BookOpen,
  ShoppingBag,
  User,
  Sparkles,
  RefreshCw,
  Lock,
  Unlock,
  Heart,
  Link2,
  Plus,
  Search,
  Check,
  Store,
} from 'lucide-react';
import {
  AISLE_ORDER,
  type IngredientCatalogItem,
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
import { ProfileTab } from './components/ProfileTab.js';
import {
  BottomSheet,
  CurvedHeader,
  LimeButton,
  NoticeBanner,
  SecondaryButton,
  TagPill,
} from './components/ui/index.js';

type Tab = 'plan' | 'recipes' | 'shop' | 'profile';
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const FULL_DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function App() {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>('plan');
  const [selectedWeek, setSelectedWeek] = useState<string>('');
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(null);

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

  // Store refresh & product picker state
  const [refreshingStore, setRefreshingStore] = useState(false);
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

  const handleSavePrice = async (
    storeId: StoreId,
    ingredientId: string,
    payload: { priceEur: number; packSize: number }
  ) => {
    await api.updateStorePrice(storeId, ingredientId, payload);
    await loadAll(selectedWeek);
  };

  const handleRestartOnboarding = () => {
    try {
      window.localStorage.removeItem('mise:onboarding-completed');
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent('mise:restart-onboarding'));
    setNotice('Onboarding reset — adjust your budget, diet, kitchen, and store settings anytime.');
  };

  if (loading || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-cream text-forest">
        <span className="text-2xl font-extrabold italic tracking-tight text-forest">mise</span>
        <span className="text-xs font-medium text-sage">Loading your kitchen…</span>
      </div>
    );
  }

  const budgetCap = data.settings.weeklyBudgetEur;
  const budgetPct = Math.min(100, Math.round((planTotalCost / Math.max(1, budgetCap)) * 100));
  const overBudget = planTotalCost > budgetCap + 0.001;
  const remainingShopItems = shopList ? shopList.totalCount - shopList.checkedCount : 0;

  const selectedRecipe = selectedRecipeId ? recipesById.get(selectedRecipeId) ?? null : null;

  const filteredRecipes = data.recipes.filter((r) => {
    if (onlyFavorites && !r.isFavorite) return false;
    if (recipeSearch.trim()) {
      const q = recipeSearch.toLowerCase();
      return r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q);
    }
    return true;
  });

  const navItems: ReadonlyArray<{
    key: Tab;
    label: string;
    desktopLabel: string;
    Icon: typeof CalendarDays;
    badge?: number;
  }> = [
    { key: 'plan', label: 'Plan', desktopLabel: 'Plan', Icon: CalendarDays },
    { key: 'recipes', label: 'Recipes', desktopLabel: 'Recipes', Icon: BookOpen },
    {
      key: 'shop',
      label: 'Shop',
      desktopLabel: `Shop (${remainingShopItems})`,
      Icon: ShoppingBag,
      badge: remainingShopItems > 0 ? remainingShopItems : undefined,
    },
    { key: 'profile', label: 'Profile', desktopLabel: 'Profile', Icon: User },
  ];

  return (
    <div className="min-h-screen bg-cream pb-28 text-forest sm:pb-12">
      {/* Desktop Top Navigation Bar */}
      <header className="sticky top-0 z-30 hidden border-b border-forest-soft bg-forest text-white shadow-sm sm:block">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setTab('plan');
                setSelectedRecipeId(null);
              }}
              className="text-xl font-extrabold italic tracking-tight text-lime transition hover:opacity-90"
            >
              mise
            </button>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-white/90">
              <Store className="h-3 w-3 text-lime" />
              {selectedStore?.name} · EUR
            </span>
          </div>

          <nav aria-label="Primary navigation" className="flex items-center gap-1 rounded-full bg-white/10 p-1">
            {navItems.map(({ key, desktopLabel, Icon }) => {
              const active = tab === key && !selectedRecipe;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setTab(key);
                    setSelectedRecipeId(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-lime text-forest shadow-xs'
                      : 'text-white/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {desktopLabel}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-5">
        {error && <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />}
        {notice && <NoticeBanner tone="success" message={notice} onDismiss={() => setNotice(null)} />}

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
                <CurvedHeader className="space-y-4">
                  {/* Top Row: Mobile Brand + Store / Week Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="text-2xl font-extrabold italic tracking-tight text-lime sm:hidden">
                        mise
                      </span>
                      <span className="hidden text-[11px] font-semibold uppercase tracking-[0.12em] text-lime sm:inline">
                        Weekly Meal Plan
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Select week"
                        value={selectedWeek}
                        onChange={(e) => setSelectedWeek(e.target.value)}
                        className="rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white focus:border-lime focus:outline-none"
                      >
                        {Array.from(new Set([data.currentWeek, ...data.plans.map((p) => p.weekStart)]))
                          .sort()
                          .reverse()
                          .map((w) => (
                            <option key={w} value={w} className="bg-forest text-white">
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
                        className="rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white focus:border-lime focus:outline-none"
                      >
                        {data.stores.map((s) => (
                          <option key={s.id} value={s.id} className="bg-forest text-white">
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Budget Summary + Generate CTA */}
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="text-3xl font-extrabold tabular-nums text-white sm:text-4xl">
                          {formatEur(planTotalCost)}
                        </span>
                        <span className="text-xs font-medium text-white/75 tabular-nums">
                          of {formatEur(budgetCap)} budget · {currentPlan?.days.length ?? 0} meals ·{' '}
                          {data.settings.servings} srv
                        </span>
                      </div>
                      <div
                        className={`text-xs font-semibold tabular-nums ${
                          overBudget ? 'text-rose-300' : 'text-lime'
                        }`}
                      >
                        {overBudget
                          ? `${formatEur(planTotalCost - budgetCap)} over cap — regenerate to fit`
                          : `${formatEur(budgetCap - planTotalCost)} under cap`}
                      </div>
                    </div>

                    <LimeButton size="md" onClick={handleGeneratePlan}>
                      <Sparkles className="h-4 w-4" />
                      Generate 7-Day Plan
                    </LimeButton>
                  </div>

                  {/* Budget Progress Bar */}
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        overBudget ? 'bg-rose-400' : 'bg-lime'
                      }`}
                      style={{ width: `${budgetPct}%` }}
                    />
                  </div>
                </CurvedHeader>

                {/* 7-Day Grid */}
                <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {(currentPlan?.days ?? []).map((day) => {
                    const recipe = recipesById.get(day.recipeId);
                    const metrics = data.metricsByRecipeId[day.recipeId];
                    if (!recipe || !metrics) return null;
                    return (
                      <article
                        key={day.dayIndex}
                        className="flex flex-col justify-between rounded-3xl border border-border-warm bg-surface p-4 shadow-[var(--shadow-card)] transition hover:border-forest/25"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-forest">
                              {FULL_DAY_NAMES[day.dayIndex]}
                            </span>
                            <span className="font-bold tabular-nums text-forest">
                              {formatEur(metrics.totalCostEur)}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {recipe.dietaryTags.slice(0, 2).map((tag) => (
                              <TagPill key={tag} variant="lime">
                                {tag}
                              </TagPill>
                            ))}
                            {recipe.appliances.slice(0, 2).map((a) => (
                              <TagPill key={a} variant="neutral">
                                {a}
                              </TagPill>
                            ))}
                          </div>

                          <button
                            type="button"
                            onClick={() => setSelectedRecipeId(recipe.id)}
                            className="block text-left text-base font-bold leading-snug text-forest transition hover:text-forest-soft"
                          >
                            {recipe.title}
                          </button>

                          {recipe.description && (
                            <p className="line-clamp-2 text-xs text-sage">{recipe.description}</p>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-sage tabular-nums">
                            <span>
                              {recipe.prepMin + recipe.cookMin} min · {metrics.nutritionPerServing.kcal} kcal ·{' '}
                              {metrics.nutritionPerServing.proteinG}g P
                            </span>
                            <span className="font-semibold text-forest">
                              {formatEur(metrics.costPerServingEur)} pp
                            </span>
                          </div>
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-border-warm pt-3">
                          <SecondaryButton size="sm" onClick={() => handleOpenSwap(day.dayIndex)}>
                            <RefreshCw className="h-3 w-3" />
                            Swap
                          </SecondaryButton>
                          <button
                            type="button"
                            onClick={() => handleToggleLock(day.dayIndex)}
                            title={day.locked ? 'Unlock day' : 'Lock day'}
                            aria-label={day.locked ? 'Unlock day' : 'Lock day'}
                            className={`rounded-full p-2 transition ${
                              day.locked
                                ? 'bg-forest text-lime shadow-xs'
                                : 'bg-cream text-sage hover:bg-mist hover:text-forest'
                            }`}
                          >
                            {day.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </section>
              </div>
            )}

            {/* RECIPES TAB */}
            {tab === 'recipes' && (
              <div className="space-y-5">
                <CurvedHeader className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-lime">
                        Recipe Library
                      </div>
                      <h1 className="text-2xl font-bold text-white sm:text-3xl">
                        {data.recipes.length} Recipes
                      </h1>
                    </div>
                    <LimeButton size="sm" onClick={() => setShowNewRecipe(true)}>
                      <Plus className="h-4 w-4" />
                      New Recipe
                    </LimeButton>
                  </div>

                  {/* Import URL Bar */}
                  <form onSubmit={handleImportUrl} className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                      <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/60" />
                      <input
                        type="url"
                        value={importUrl}
                        onChange={(e) => setImportUrl(e.target.value)}
                        placeholder="Paste any public recipe URL to import & build Engineers Table…"
                        className="w-full rounded-full border border-white/15 bg-white/10 py-2.5 pl-10 pr-4 text-xs text-white placeholder:text-white/60 focus:border-lime focus:bg-white/15 focus:outline-none"
                      />
                    </div>
                    <LimeButton type="submit" size="sm" disabled={importing} className="shrink-0">
                      {importing ? 'Importing…' : 'Import URL'}
                    </LimeButton>
                  </form>
                </CurvedHeader>

                {/* Search & Favourite Filter */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[200px] flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sage-light" />
                    <input
                      value={recipeSearch}
                      onChange={(e) => setRecipeSearch(e.target.value)}
                      placeholder="Search recipes…"
                      className="w-full rounded-full border border-border-warm bg-surface py-2.5 pl-10 pr-4 text-xs text-forest shadow-xs placeholder:text-sage-light focus:border-forest focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setOnlyFavorites((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2.5 text-xs font-semibold transition ${
                      onlyFavorites
                        ? 'border-forest bg-forest text-white shadow-xs'
                        : 'border-border-warm bg-surface text-forest hover:bg-mist'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${onlyFavorites ? 'fill-lime text-lime' : ''}`} />
                    Favourites
                  </button>
                </div>

                {/* Recipe Cards */}
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredRecipes.map((r) => {
                    const m = data.metricsByRecipeId[r.id];
                    return (
                      <article
                        key={r.id}
                        className="flex flex-col justify-between rounded-3xl border border-border-warm bg-surface p-4 shadow-[var(--shadow-card)] transition hover:border-forest/25"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex flex-wrap gap-1.5">
                              {r.dietaryTags.slice(0, 2).map((tag) => (
                                <TagPill key={tag} variant="lime">
                                  {tag}
                                </TagPill>
                              ))}
                            </div>
                            <button
                              type="button"
                              aria-label={r.isFavorite ? 'Remove from favourites' : 'Save to favourites'}
                              onClick={async () => {
                                await api.toggleFavorite(r.id);
                                await loadAll(selectedWeek);
                              }}
                              className="shrink-0 rounded-full p-1.5 text-sage transition hover:bg-danger-soft hover:text-danger"
                            >
                              <Heart
                                className={`h-4 w-4 ${r.isFavorite ? 'fill-danger text-danger' : ''}`}
                              />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => setSelectedRecipeId(r.id)}
                            className="block text-left text-base font-bold leading-snug text-forest hover:text-forest-soft"
                          >
                            {r.title}
                          </button>

                          <p className="line-clamp-2 text-xs text-sage">{r.description}</p>
                        </div>

                        {m && (
                          <div className="mt-4 flex items-center justify-between border-t border-border-warm pt-3 text-xs tabular-nums">
                            <span className="font-bold text-forest">
                              {formatEur(m.totalCostEur)}{' '}
                              <span className="font-medium text-sage">
                                ({formatEur(m.costPerServingEur)} pp)
                              </span>
                            </span>
                            <span className="font-medium text-sage">
                              {m.nutritionPerServing.kcal} kcal · {m.nutritionPerServing.proteinG}g P
                            </span>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SHOP TAB */}
            {tab === 'shop' && shopList && (
              <div className="space-y-5">
                <CurvedHeader>
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold text-white">
                        <Store className="h-3 w-3 text-lime" />
                        {selectedStore?.name}
                      </div>
                      <h1 className="text-2xl font-bold text-white sm:text-3xl">Grocery list</h1>
                      <p className="text-xs text-white/75 tabular-nums">
                        Week of {shopList.weekStart} · {shopList.checkedCount} / {shopList.totalCount} items in trolley
                      </p>
                    </div>

                    <div className="text-right">
                      <div className="text-[11px] font-semibold text-lime tabular-nums">
                        {shopList.totalCount} items
                      </div>
                      <div className="text-3xl font-extrabold tabular-nums text-white">
                        {formatEur(shopList.totalBasketCostEur)}
                      </div>
                      <div className="text-[11px] text-white/70 tabular-nums">
                        Est. basket ({formatEur(shopList.mealProportionalCostEur)} used in meals)
                      </div>
                    </div>
                  </div>
                </CurvedHeader>

                <div className="space-y-4">
                  {AISLE_ORDER.map((aisle) => {
                    const items = shopList.byAisle[aisle] ?? [];
                    if (items.length === 0) return null;
                    const checkedInAisle = items.filter((i) => i.checked).length;
                    return (
                      <section key={aisle} className="space-y-2">
                        <div className="flex items-center justify-between px-1">
                          <h2 className="text-sm font-bold text-forest">{aisle}</h2>
                          <span className="text-xs font-semibold tabular-nums text-sage">
                            {checkedInAisle}/{items.length}
                          </span>
                        </div>
                        <ul className="overflow-hidden rounded-3xl border border-border-warm bg-surface shadow-[var(--shadow-card)] divide-y divide-border-warm/80">
                          {items.map((item) => (
                            <li key={item.key}>
                              <button
                                type="button"
                                onClick={() => handleToggleCheck(item.key, !item.checked)}
                                className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-cream/70 ${
                                  item.checked ? 'opacity-55' : ''
                                }`}
                              >
                                <span
                                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition ${
                                    item.checked
                                      ? 'border-forest bg-forest text-lime'
                                      : 'border-border-warm bg-surface text-transparent'
                                  }`}
                                >
                                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                                </span>
                                {item.imageUrl && (
                                  <img
                                    src={item.imageUrl}
                                    alt=""
                                    className="h-10 w-10 shrink-0 rounded-xl border border-border-warm bg-white object-contain p-0.5"
                                    loading="lazy"
                                  />
                                )}
                                <div className="min-w-0 flex-1">
                                  <div
                                    className={`text-sm font-semibold ${
                                      item.checked ? 'line-through text-sage' : 'text-forest'
                                    }`}
                                  >
                                    {item.productName && item.priceSource === 'live'
                                      ? item.productName
                                      : item.name}
                                  </div>
                                  <div className="truncate text-[11px] text-sage">
                                    {item.brand ? `${item.brand} · ` : ''}Need {item.displayQty} ·{' '}
                                    {item.packsNeeded} pack{item.packsNeeded > 1 ? 's' : ''} ·{' '}
                                    {item.sourceRecipes.join(', ')}
                                  </div>
                                </div>
                                <div className="shrink-0 text-right text-sm font-bold tabular-nums text-forest">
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

            {/* PROFILE & SETTINGS TAB */}
            {tab === 'profile' && (
              <ProfileTab
                settings={data.settings}
                stores={data.stores}
                selectedStore={selectedStore}
                ingredients={data.ingredients}
                prices={data.prices}
                refreshingStore={refreshingStore}
                onUpdateSettings={handleUpdateSettings}
                onRefreshStore={handleRefreshStore}
                onOpenProductPicker={handleOpenProductPicker}
                onSavePrice={handleSavePrice}
                onRestartOnboarding={handleRestartOnboarding}
              />
            )}
          </>
        )}
      </main>

      {/* Mobile Floating Frosted-Glass Capsule Bottom Nav */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-4 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-40 mx-auto grid max-w-md grid-cols-4 gap-1 rounded-full border border-white/80 bg-white/85 p-1.5 shadow-[var(--shadow-floating)] backdrop-blur-xl sm:hidden"
      >
        {navItems.map(({ key, label, Icon, badge }) => {
          const active = tab === key && !selectedRecipe;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setSelectedRecipeId(null);
              }}
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-full py-2 text-[11px] font-semibold transition ${
                active
                  ? 'bg-mist/90 text-forest'
                  : 'text-sage hover:text-forest'
              }`}
            >
              <span className="relative">
                <Icon className="h-4 w-4" />
                {badge !== undefined && (
                  <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-lime px-1 text-[9px] font-extrabold tabular-nums text-forest ring-1 ring-forest/15">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Swap Meal Bottom Sheet */}
      {swapDayIndex !== null && (
        <BottomSheet
          title={`Swap ${DAY_NAMES[swapDayIndex]} Dinner`}
          subtitle="Eligible recipes within your remaining weekly budget & dietary filters."
          onClose={() => setSwapDayIndex(null)}
        >
          <div className="divide-y divide-border-warm p-3">
            {swapCandidates.length === 0 ? (
              <p className="p-4 text-center text-xs text-sage">
                No other eligible recipes fit under your remaining weekly budget cap.
              </p>
            ) : (
              swapCandidates.map((c) => (
                <button
                  key={c.recipe.id}
                  type="button"
                  onClick={() => handleConfirmSwap(c.recipe.id)}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-3 text-left transition hover:bg-surface"
                >
                  <div>
                    <div className="text-sm font-bold text-forest">{c.recipe.title}</div>
                    <div className="text-[11px] tabular-nums text-sage">
                      {c.metrics.nutritionPerServing.kcal} kcal · {c.metrics.nutritionPerServing.proteinG}g P
                    </div>
                  </div>
                  <span className="rounded-full bg-lime-soft px-3 py-1 text-xs font-bold tabular-nums text-forest">
                    {formatEur(c.metrics.totalCostEur)}
                  </span>
                </button>
              ))
            )}
          </div>
        </BottomSheet>
      )}

      {/* Store Product Picker Bottom Sheet */}
      {pickingIngredient && (
        <BottomSheet
          title={`Pick ${selectedStore?.name} Product`}
          subtitle={`For ${pickingIngredient.name} · links real brand, price & nutrition label`}
          onClose={() => setPickingIngredient(null)}
        >
          <form
            onSubmit={handleSearchStoreProducts}
            className="flex gap-2 border-b border-border-warm bg-surface px-4 py-3"
          >
            <input
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
              placeholder="Search brand or product (e.g. Kerrygold, Manor Farm)…"
              className="flex-1 rounded-full border border-border-warm bg-cream px-4 py-2 text-xs text-forest placeholder:text-sage-light focus:border-forest focus:outline-none"
            />
            <LimeButton type="submit" size="sm" disabled={searchingProducts}>
              {searchingProducts ? '…' : 'Search'}
            </LimeButton>
          </form>
          <div className="divide-y divide-border-warm p-3">
            {searchingProducts ? (
              <p className="p-4 text-center text-xs text-sage">
                Searching {selectedStore?.name}…
              </p>
            ) : productResults.length === 0 ? (
              <p className="p-4 text-center text-xs text-sage">
                No products found. Try a broader search term.
              </p>
            ) : (
              productResults.map((prod) => (
                <button
                  key={prod.sku}
                  type="button"
                  disabled={linkingSku !== null}
                  onClick={() => handleLinkStoreProduct(prod.sku)}
                  className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition hover:bg-surface disabled:opacity-50"
                >
                  {prod.imageUrl && (
                    <img
                      src={prod.imageUrl}
                      alt=""
                      className="h-10 w-10 shrink-0 rounded-xl border border-border-warm bg-white object-contain p-0.5"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-forest">{prod.name}</div>
                    <div className="text-[11px] text-sage">
                      <span className="font-semibold text-forest">{prod.brand}</span>
                      {prod.rawSizeLabel ? ` · ${prod.rawSizeLabel}` : ''}
                      {prod.pricePerUnit ? ` · ${prod.pricePerUnit}` : ''}
                    </div>
                  </div>
                  <div className="shrink-0 rounded-full bg-lime-soft px-2.5 py-1 text-right text-xs font-bold tabular-nums text-forest">
                    {linkingSku === prod.sku ? 'Linking…' : formatEur(prod.priceEur)}
                  </div>
                </button>
              ))
            )}
          </div>
        </BottomSheet>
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
