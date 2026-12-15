import { useCallback, useMemo, useState } from 'react';
import { useMountTask, useSyncValue } from './hooks/useLifecycleEffects.js';
import {
  CalendarDays,
  BookOpen,
  ShoppingBag,
  User,
  Store,
} from 'lucide-react';
import {
  AISLE_ORDER,
  type HouseholdSettings,
  type IngredientCatalogItem,
  type Recipe,
  type RecipeStep,
  type ShoppingListSummary,
  type StoreId,
  type StoreProductCandidate,
} from '../shared/types.js';
import type { EligibleRecipe } from '../shared/planner.js';
import { replaceUnknownIngredientInRecipe } from '../shared/ingredientResolution.js';
import { formatEur } from '../shared/units.js';
import { isYouTubeUrl } from '../shared/youtube.js';
import {
  api,
  type BootstrapPayload,
  type CreateIngredientPayload,
  type ImportRecipeResponse,
} from './api.js';
import { safeExternalUrl } from './recipeDisplay.js';
import { RecipeDetail } from './components/RecipeDetail.js';
import { NewRecipeModal } from './components/NewRecipeModal.js';
import { ProfileTab } from './components/ProfileTab.js';
import { WeeklyPlanView, formatWeekRangeLabel } from './components/WeeklyPlanView.js';
import { WeeklyQuizFlow } from './components/WeeklyQuizFlow.js';
import { RecipesView } from './components/RecipesView.js';
import { AddToWeekSheet } from './components/AddToWeekSheet.js';
import { ImportRecipeSheet } from './components/ImportRecipeSheet.js';
import { GroceryListView } from './components/GroceryListView.js';
import { OnboardingFlow } from './components/OnboardingFlow.js';
import {
  BottomSheet,
  PrimaryButton,
  NoticeBanner,
} from './components/ui/index.js';

type Tab = 'plan' | 'recipes' | 'shop' | 'profile';
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function App() {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>('plan');
  const [selectedWeek, setSelectedWeek] = useState<string>('');
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(null);
  const [selectedRecipeTab, setSelectedRecipeTab] = useState<'ingredients' | 'cfe'>('ingredients');
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showWeeklyQuiz, setShowWeeklyQuiz] = useState(false);

  const [shopList, setShopList] = useState<ShoppingListSummary | null>(null);

  const [importing, setImporting] = useState(false);
  const [savingImportDraft, setSavingImportDraft] = useState(false);
  const [importDraft, setImportDraft] = useState<ImportRecipeResponse | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [showImportSheet, setShowImportSheet] = useState(false);
  const [showNewRecipe, setShowNewRecipe] = useState(false);

  const [swapDayIndex, setSwapDayIndex] = useState<number | null>(null);
  const [swapCandidates, setSwapCandidates] = useState<EligibleRecipe[]>([]);
  const [regeneratingPlan, setRegeneratingPlan] = useState(false);

  const [addToWeekRecipe, setAddToWeekRecipe] = useState<Recipe | null>(null);
  const [addingToWeekDay, setAddingToWeekDay] = useState<number | null>(null);
  const [addToWeekError, setAddToWeekError] = useState<string | null>(null);

  const [refreshingStore, setRefreshingStore] = useState(false);
  const [pickingIngredient, setPickingIngredient] = useState<IngredientCatalogItem | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [productResults, setProductResults] = useState<StoreProductCandidate[]>([]);
  const [searchingProducts, setSearchingProducts] = useState(false);
  const [linkingSku, setLinkingSku] = useState<string | null>(null);

  const loadAll = useCallback(async (keepWeek?: string) => {
    try {
      const payload = await api.bootstrap();
      const week = keepWeek || payload.currentWeek;
      const list = await api.getShoppingList(week);
      setData(payload);
      setSelectedWeek(week);
      setShopList(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load mise.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadInitialData = useCallback(() => {
    void loadAll();
  }, [loadAll]);

  useMountTask(loadInitialData);

  const loadShoppingList = useCallback(async (weekStart: string) => {
    if (!weekStart) return;
    try {
      const list = await api.getShoppingList(weekStart);
      setShopList(list);
    } catch {
      return;
    }
  }, []);

  const syncShoppingListWeek = useCallback(
    (weekStart: string) => {
      void loadShoppingList(weekStart);
    },
    [loadShoppingList]
  );

  const staleShopWeek =
    selectedWeek && shopList && shopList.weekStart !== selectedWeek ? selectedWeek : null;
  useSyncValue(staleShopWeek, syncShoppingListWeek);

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

  const availableWeeks = useMemo(
    () =>
      data
        ? Array.from(new Set([data.currentWeek, ...data.plans.map((p) => p.weekStart)])).sort().reverse()
        : [],
    [data]
  );

  const handleGeneratePlan = async () => {
    if (!selectedWeek) return;
    setError(null);
    setNotice(null);
    setRegeneratingPlan(true);
    try {
      const res = await api.generatePlan(selectedWeek, true);
      if (res.shoppingList) {
        setShopList(res.shoppingList);
      }
      setNotice(
        `Generated 7-day plan (${formatEur(res.totalCostEur)} — ${formatEur(res.remainingBudgetEur)} under cap). Grocery list updated.`
      );
      await loadAll(selectedWeek);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate plan.');
    } finally {
      setRegeneratingPlan(false);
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

  const handleOpenAddToWeek = (recipe: Recipe) => {
    setAddToWeekError(null);
    setAddingToWeekDay(null);
    setAddToWeekRecipe(recipe);
  };

  const handleConfirmAddToWeek = async (dayIndex: number) => {
    if (!addToWeekRecipe || !selectedWeek) return;
    setAddingToWeekDay(dayIndex);
    setAddToWeekError(null);
    try {
      await api.swapDay(selectedWeek, dayIndex, addToWeekRecipe.id);
      const addedTitle = addToWeekRecipe.title;
      setAddToWeekRecipe(null);
      setNotice(`Added "${addedTitle}" to ${DAY_NAMES[dayIndex]}'s dinner.`);
      await loadAll(selectedWeek);
    } catch (err) {
      setAddToWeekError(
        err instanceof Error
          ? err.message
          : 'Could not add recipe to that day. Check your budget cap and dietary filters.'
      );
    } finally {
      setAddingToWeekDay(null);
    }
  };

  const handleToggleLock = async (dayIndex: number) => {
    if (!selectedWeek) return;
    await api.toggleLockDay(selectedWeek, dayIndex);
    await loadAll(selectedWeek);
  };

  const handleImportUrl = async (url: string) => {
    if (!url.trim()) return;
    setImporting(true);
    setImportError(null);
    setError(null);
    setNotice(null);
    try {
      const trimmedUrl = url.trim();
      if (isYouTubeUrl(trimmedUrl)) {
        const res = await api.importRecipeUrl(trimmedUrl, { draft: true });
        setImportDraft(res);
        return;
      }
      const res = await api.importRecipeUrl(trimmedUrl);
      setShowImportSheet(false);
      setImportDraft(null);
      setNotice(
        res.importNotice || `Imported "${res.recipe.title}" with Cooking for Engineers table ready.`
      );
      await loadAll(selectedWeek);
      setSelectedRecipeTab(
        res.recipe.steps.some((s) => s.videoTimestampSec !== undefined) ? 'cfe' : 'ingredients'
      );
      setSelectedRecipeId(res.recipe.id);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleSaveImportDraft = async (draftRecipe: Partial<Recipe>) => {
    setSavingImportDraft(true);
    setImportError(null);
    try {
      const created = await api.createRecipe(draftRecipe, {
        autoCreateCustomIngredients: true,
      });
      setShowImportSheet(false);
      setImportDraft(null);
      setNotice(`Saved "${created.title}" with Cooking for Engineers table ready.`);
      await loadAll(selectedWeek);
      setSelectedRecipeTab(
        created.steps.some((s) => s.videoTimestampSec !== undefined) ? 'cfe' : 'ingredients'
      );
      setSelectedRecipeId(created.id);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not save imported draft.');
    } finally {
      setSavingImportDraft(false);
    }
  };

  const handleToggleCheck = async (itemKey: string, checked: boolean) => {
    if (!selectedWeek) return;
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

  const handleResolveMatch = async (
    recipe: Recipe,
    targetIngredientId: string,
    matched: IngredientCatalogItem
  ) => {
    setError(null);
    const updatedIngredients = replaceUnknownIngredientInRecipe(
      recipe,
      targetIngredientId,
      matched
    );
    await api.updateRecipe(recipe.id, { ingredients: updatedIngredients });
    await loadAll(selectedWeek);
    setNotice(`Linked ingredient to "${matched.name}" in "${recipe.title}".`);
  };

  const handleResolveCreate = async (
    recipe: Recipe,
    targetIngredientId: string,
    payload: CreateIngredientPayload
  ) => {
    setError(null);
    const { ingredient } = await api.createIngredient(payload);
    const updatedIngredients = replaceUnknownIngredientInRecipe(
      recipe,
      targetIngredientId,
      ingredient,
      { updateDisplayName: true }
    );
    await api.updateRecipe(recipe.id, { ingredients: updatedIngredients });
    await loadAll(selectedWeek);
    setNotice(`Added "${ingredient.name}" to your local catalog and updated "${recipe.title}".`);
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

  const handleCompleteOnboardingWithQuiz = async (nextSettings: HouseholdSettings) => {
    if (!data) return;
    const week = selectedWeek || data.currentWeek;
    await api.updateSettings({
      ...nextSettings,
      nutritionTargets: nextSettings.nutritionTargets ?? null,
      onboardingCompleted: true,
    });
    await loadAll(week);
    setShowOnboarding(false);
    setTab('plan');
    setShowWeeklyQuiz(true);
  };

  const handleSaveQuizPlan = async (days: Parameters<typeof api.savePlan>[1]) => {
    if (!selectedWeek) return;
    setError(null);
    const res = await api.savePlan(selectedWeek, days);
    if (res.shoppingList) {
      setShopList(res.shoppingList);
    }
    await loadAll(selectedWeek);
    setShowWeeklyQuiz(false);
    setTab('plan');
    setNotice(
      `Locked in your week (${formatEur(res.totalCostEur)} — ${formatEur(res.remainingBudgetEur)} under cap). Grocery list updated.`
    );
  };

  const handleSkipOnboarding = async () => {
    if (data && !data.settings.onboardingCompleted) {
      await api.updateSettings({ onboardingCompleted: true });
      await loadAll(selectedWeek);
    }
    setShowOnboarding(false);
  };

  const handleRestartOnboarding = () => {
    setShowOnboarding(true);
  };

  if (loading || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 bg-linen text-ink">
        <span className="inline-flex items-baseline gap-1 font-display text-3xl font-semibold tracking-tight text-ink">
          mise
          <span className="h-1.5 w-1.5 rounded-full bg-copper" aria-hidden="true" />
        </span>
        <span className="text-xs text-umber">Preparing your kitchen…</span>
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
        onCompleteWithQuiz={handleCompleteOnboardingWithQuiz}
        onSkip={handleSkipOnboarding}
        onCancel={() => setShowOnboarding(false)}
      />
    );
  }

  const budgetCap = data.settings.weeklyBudgetEur;
  const remainingShopItems = shopList ? shopList.totalCount - shopList.checkedCount : 0;

  const selectedRecipe = selectedRecipeId ? recipesById.get(selectedRecipeId) ?? null : null;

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
      desktopLabel: remainingShopItems > 0 ? `Shop (${remainingShopItems})` : 'Shop',
      Icon: ShoppingBag,
      badge: remainingShopItems > 0 ? remainingShopItems : undefined,
    },
    { key: 'profile', label: 'Profile', desktopLabel: 'Profile', Icon: User },
  ];

  return (
    <div className="min-h-screen bg-linen pb-28 text-ink sm:pb-12">
      <header className="sticky top-0 z-30 hidden border-b border-rule bg-ivory/95 backdrop-blur-md sm:block">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                setTab('plan');
                setSelectedRecipeId(null);
              }}
              className="inline-flex items-baseline gap-1 font-display text-2xl font-semibold tracking-tight text-ink transition-opacity duration-150 hover:opacity-80"
            >
              mise
              <span className="h-1.5 w-1.5 rounded-full bg-copper" aria-hidden="true" />
            </button>
            <span className="h-4 w-px bg-rule" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-umber">
              <Store className="h-3.5 w-3.5 stroke-[1.5] text-ash" />
              {selectedStore?.name} · EUR
            </span>
          </div>

          <nav aria-label="Primary navigation" className="flex items-center gap-1 rounded-xl bg-stone p-1">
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
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    active
                      ? 'bg-ivory text-ink shadow-[var(--shadow-card)]'
                      : 'text-umber hover:text-ink'
                  }`}
                >
                  <Icon className="h-4 w-4 stroke-[1.5]" />
                  <span>{desktopLabel}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main
        className={`mx-auto space-y-5 px-4 py-5 sm:px-6 ${
          selectedRecipe ? 'max-w-5xl lg:max-w-7xl' : 'max-w-5xl'
        }`}
      >
        {error && (
          <div className={selectedRecipe ? 'mx-auto max-w-3xl' : undefined}>
            <NoticeBanner tone="error" message={error} onDismiss={() => setError(null)} />
          </div>
        )}
        {notice && (
          <div className={selectedRecipe ? 'mx-auto max-w-3xl' : undefined}>
            <NoticeBanner tone="success" message={notice} onDismiss={() => setNotice(null)} />
          </div>
        )}

        {selectedRecipe ? (
          <RecipeDetail
            recipe={selectedRecipe}
            defaultServings={data.settings.servings}
            initialTab={selectedRecipeTab}
            storeId={data.settings.selectedStoreId}
            storeName={selectedStore?.name ?? data.settings.selectedStoreId}
            supportsLiveStoreSearch={Boolean(selectedStore?.supportsLiveFetch)}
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
            onAddToWeek={handleOpenAddToWeek}
            onResolveMatch={handleResolveMatch}
            onResolveCreate={handleResolveCreate}
          />
        ) : (
          <>
            {tab === 'plan' && (
              <WeeklyPlanView
                selectedWeek={selectedWeek}
                currentWeek={data.currentWeek}
                availableWeeks={availableWeeks}
                plan={currentPlan}
                recipesById={recipesById}
                metricsByRecipeId={data.metricsByRecipeId}
                stores={data.stores}
                selectedStoreId={data.settings.selectedStoreId}
                budgetCap={budgetCap}
                servings={data.settings.servings}
                groceryItemCount={remainingShopItems}
                regenerating={regeneratingPlan}
                onSelectWeek={(w) => setSelectedWeek(w)}
                onSelectStore={(storeId) => handleUpdateSettings({ selectedStoreId: storeId })}
                onRegeneratePlan={handleGeneratePlan}
                onSelectRecipe={(id) => {
                  setSelectedRecipeTab('ingredients');
                  setSelectedRecipeId(id);
                }}
                onOpenSwap={handleOpenSwap}
                onToggleLock={handleToggleLock}
                onGoToShop={() => setTab('shop')}
                onOpenQuiz={() => setShowWeeklyQuiz(true)}
              />
            )}

            {tab === 'recipes' && (
              <RecipesView
                recipes={data.recipes}
                metricsByRecipeId={data.metricsByRecipeId}
                onSelectRecipe={(id) => {
                  setSelectedRecipeTab('ingredients');
                  setSelectedRecipeId(id);
                }}
                onToggleFavorite={async (id) => {
                  await api.toggleFavorite(id);
                  await loadAll(selectedWeek);
                }}
                onAddToWeek={handleOpenAddToWeek}
                onOpenImportSheet={() => {
                  setImportError(null);
                  setImportDraft(null);
                  setShowImportSheet(true);
                }}
              />
            )}

            {tab === 'shop' && shopList && (
              <GroceryListView
                shopList={shopList}
                stores={data.stores}
                selectedStore={selectedStore}
                selectedWeek={selectedWeek}
                currentWeek={data.currentWeek}
                plans={data.plans}
                onBackToPlan={() => setTab('plan')}
                onOpenStores={() => setTab('profile')}
                onSelectStore={(storeId) => handleUpdateSettings({ selectedStoreId: storeId })}
                onSelectWeek={(weekStart) => setSelectedWeek(weekStart)}
                onToggleCheck={handleToggleCheck}
              />
            )}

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

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-4 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto grid max-w-md grid-cols-4 gap-1 rounded-2xl border border-rule bg-ivory/95 p-1.5 shadow-[var(--shadow-floating)] backdrop-blur-xl sm:hidden"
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
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[11px] font-medium transition-colors duration-150 ${
                active
                  ? 'bg-stone text-ink'
                  : 'text-umber hover:text-ink'
              }`}
            >
              <span className="relative">
                <Icon className={`h-[18px] w-[18px] stroke-[1.6] ${active ? 'text-copper' : ''}`} />
                {badge !== undefined && (
                  <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-copper px-1 text-[9px] font-semibold tabular-nums text-ivory">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {addToWeekRecipe && (
        <AddToWeekSheet
          recipe={addToWeekRecipe}
          recipeMetrics={data.metricsByRecipeId[addToWeekRecipe.id]}
          plan={currentPlan}
          recipesById={recipesById}
          submittingDay={addingToWeekDay}
          generatingPlan={regeneratingPlan}
          error={addToWeekError}
          onPickDay={handleConfirmAddToWeek}
          onGeneratePlan={handleGeneratePlan}
          onClose={() => {
            setAddToWeekRecipe(null);
            setAddToWeekError(null);
          }}
        />
      )}

      {swapDayIndex !== null && (
        <BottomSheet
          title={`Swap ${DAY_NAMES[swapDayIndex]} dinner`}
          subtitle="Eligible recipes within your remaining weekly budget and dietary filters"
          onClose={() => setSwapDayIndex(null)}
        >
          <div className="divide-y divide-rule p-3">
            {swapCandidates.length === 0 ? (
              <p className="p-4 text-center text-xs text-umber">
                No other eligible recipes fit under your remaining weekly budget cap.
              </p>
            ) : (
              swapCandidates.map((c) => (
                <button
                  key={c.recipe.id}
                  type="button"
                  onClick={() => handleConfirmSwap(c.recipe.id)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-3 text-left transition-colors duration-150 hover:bg-ivory"
                >
                  <div className="min-w-0">
                    <div className="truncate font-display text-base font-medium text-ink">
                      {c.recipe.title}
                    </div>
                    <div className="text-xs tabular-nums text-umber">
                      {c.metrics.nutritionPerServing.kcal} kcal · {c.metrics.nutritionPerServing.proteinG}g protein
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-copper-soft px-2.5 py-1 text-xs font-semibold tabular-nums text-copper">
                    {formatEur(c.metrics.totalCostEur)}
                  </span>
                </button>
              ))
            )}
          </div>
        </BottomSheet>
      )}

      {pickingIngredient && (
        <BottomSheet
          title={`Pick ${selectedStore?.name} product`}
          subtitle={`For ${pickingIngredient.name} — links brand, price and nutrition`}
          onClose={() => setPickingIngredient(null)}
        >
          <form
            onSubmit={handleSearchStoreProducts}
            className="flex gap-2 border-b border-rule bg-ivory px-4 py-3"
          >
            <input
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
              placeholder="Search brand or product"
              className="flex-1 rounded-xl border border-rule bg-linen px-3.5 py-2 text-xs text-ink placeholder:text-ash focus:border-ink focus:outline-none"
            />
            <PrimaryButton type="submit" size="sm" disabled={searchingProducts}>
              {searchingProducts ? '…' : 'Search'}
            </PrimaryButton>
          </form>
          <div className="divide-y divide-rule p-3">
            {searchingProducts ? (
              <p className="p-4 text-center text-xs text-umber">
                Searching {selectedStore?.name}…
              </p>
            ) : productResults.length === 0 ? (
              <p className="p-4 text-center text-xs text-umber">
                No products found. Try a broader search term.
              </p>
            ) : (
              productResults.map((prod) => (
                <button
                  key={prod.sku}
                  type="button"
                  disabled={linkingSku !== null}
                  onClick={() => handleLinkStoreProduct(prod.sku)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 hover:bg-ivory disabled:opacity-50"
                >
                  {safeExternalUrl(prod.imageUrl) && (
                    <img
                      src={safeExternalUrl(prod.imageUrl)!}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-10 w-10 shrink-0 rounded-lg border border-rule bg-white object-contain p-0.5"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-ink">{prod.name}</div>
                    <div className="text-xs text-umber">
                      <span className="font-medium text-ink">{prod.brand}</span>
                      {prod.rawSizeLabel ? ` · ${prod.rawSizeLabel}` : ''}
                      {prod.pricePerUnit ? ` · ${prod.pricePerUnit}` : ''}
                    </div>
                  </div>
                  <div className="shrink-0 rounded-md bg-copper-soft px-2.5 py-1 text-right text-xs font-semibold tabular-nums text-copper">
                    {linkingSku === prod.sku ? 'Linking…' : formatEur(prod.priceEur)}
                  </div>
                </button>
              ))
            )}
          </div>
        </BottomSheet>
      )}

      {showImportSheet && (
        <ImportRecipeSheet
          importing={importing}
          savingDraft={savingImportDraft}
          error={importError}
          draft={importDraft}
          catalog={data.ingredients}
          onImport={handleImportUrl}
          onSaveDraft={handleSaveImportDraft}
          onDiscardDraft={() => {
            setImportDraft(null);
            setImportError(null);
          }}
          onOpenManual={() => {
            setShowImportSheet(false);
            setImportDraft(null);
            setShowNewRecipe(true);
          }}
          onClose={() => {
            setShowImportSheet(false);
            setImportDraft(null);
          }}
        />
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

      {showWeeklyQuiz && selectedWeek && (
        <WeeklyQuizFlow
          weekStart={selectedWeek}
          weekRangeLabel={formatWeekRangeLabel(selectedWeek)}
          settings={data.settings}
          recipes={data.recipes}
          metricsByRecipeId={data.metricsByRecipeId}
          existingPlan={currentPlan}
          onUpdateSettings={handleUpdateSettings}
          onSavePlan={handleSaveQuizPlan}
          onClose={() => setShowWeeklyQuiz(false)}
        />
      )}
    </div>
  );
}
