import type {
  Aisle,
  Allergen,
  AuthStatusPayload,
  AuthUserPayload,
  BaseUnit,
  ChangePasswordRequest,
  HouseholdSettings,
  IngredientCatalogItem,
  LoginRequest,
  MealPlan,
  MealPlanDay,
  NutritionProfile,
  NutritionTargets,
  Recipe,
  RecipeMetrics,
  RegisterRequest,
  ShoppingListSummary,
  StoreId,
  StoreInfo,
  StorePrice,
  StoreProductCandidate,
  StoreRefreshResult,
} from '../shared/types.js';
import type { EligibleRecipe } from '../shared/planner.js';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function isUnauthorizedError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 401;
}

export function isForbiddenError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 403;
}

function fallbackErrorMessageForStatus(status: number): string {
  if (status === 401) return 'Please sign in to continue.';
  if (status === 403) return 'You do not have permission to make that change.';
  if (status === 404) return 'We could not find what you requested.';
  if (status === 409) return 'That conflicts with existing saved data. Please refresh and try again.';
  if (status >= 500) return 'Something went wrong on the server. Please try again.';
  return 'Could not complete that request. Please try again.';
}

export interface BootstrapPayload {
  stores: StoreInfo[];
  settings: HouseholdSettings;
  ingredients: IngredientCatalogItem[];
  prices: StorePrice[];
  recipes: Recipe[];
  metricsByRecipeId: Record<string, RecipeMetrics>;
  plans: MealPlan[];
  currentWeek: string;
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new ApiError(
        res.status,
        `mise server is unreachable (${res.status}). Check that the mise server is running.`
      );
    }
    const msg =
      (data as { error?: string; reason?: string }).error ||
      (data as { reason?: string }).reason ||
      fallbackErrorMessageForStatus(res.status);
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export type SettingsPatch = Partial<Omit<HouseholdSettings, 'nutritionTargets'>> & {
  nutritionTargets?: NutritionTargets | null;
};

export interface CreateIngredientPayload {
  id?: string;
  name: string;
  aisle: Aisle;
  baseUnit: BaseUnit;
  gramsPerPiece?: number;
  nutritionPer100?: NutritionProfile;
  allergens: Allergen[];
  initialPrice?: {
    storeId: StoreId;
    priceEur: number;
    packSize: number;
    packUnit?: BaseUnit;
    productName?: string;
    brand?: string;
    sku?: string;
    imageUrl?: string;
    pricePerUnit?: string;
    productUrl?: string;
    source?: 'live' | 'local';
  };
}

export interface ImportRecipeResponse {
  recipe: Recipe;
  newIngredientsAdded: number;
  sourceType?: 'recipe-page' | 'youtube';
  isPartialDraft?: boolean;
  importNotice?: string;
}

export const api = {
  getAuthStatus: () => jsonFetch<AuthStatusPayload>('/api/auth/me'),
  register: (payload: RegisterRequest) =>
    jsonFetch<AuthUserPayload>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: LoginRequest) =>
    jsonFetch<AuthUserPayload>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => jsonFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  changePassword: (payload: ChangePasswordRequest) =>
    jsonFetch<{ ok: boolean }>('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  bootstrap: () => jsonFetch<BootstrapPayload>('/api/bootstrap'),
  updateSettings: (patch: SettingsPatch) =>
    jsonFetch<HouseholdSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  createRecipe: (
    recipe: Partial<Recipe>,
    options?: { autoCreateCustomIngredients?: boolean }
  ) =>
    jsonFetch<Recipe>('/api/recipes', {
      method: 'POST',
      body: JSON.stringify({
        ...recipe,
        ...(options?.autoCreateCustomIngredients ? { autoCreateCustomIngredients: true } : {}),
      }),
    }),
  updateRecipe: (id: string, patch: Partial<Recipe>) =>
    jsonFetch<Recipe>(`/api/recipes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  toggleFavorite: (id: string) =>
    jsonFetch<Recipe>(`/api/recipes/${encodeURIComponent(id)}/favorite`, { method: 'POST' }),
  deleteRecipe: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/recipes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  importRecipeUrl: (url: string, options?: { draft?: boolean }) =>
    jsonFetch<ImportRecipeResponse>('/api/recipes/import', {
      method: 'POST',
      body: JSON.stringify({ url, ...(options?.draft ? { draft: true } : {}) }),
    }),
  generatePlan: (weekStart: string, keepLocked = true) =>
    jsonFetch<{
      plan: MealPlan;
      totalCostEur: number;
      remainingBudgetEur: number;
      shoppingList?: ShoppingListSummary;
    }>('/api/plans/generate', { method: 'POST', body: JSON.stringify({ weekStart, keepLocked }) }),
  savePlan: (weekStart: string, days: MealPlanDay[]) =>
    jsonFetch<{
      plan: MealPlan;
      totalCostEur: number;
      remainingBudgetEur: number;
      shoppingList?: ShoppingListSummary;
    }>(`/api/plans/${encodeURIComponent(weekStart)}`, {
      method: 'PUT',
      body: JSON.stringify({ days }),
    }),
  getSwapCandidates: (weekStart: string, dayIndex: number) =>
    jsonFetch<{ candidates: EligibleRecipe[] }>(
      `/api/plans/${encodeURIComponent(weekStart)}/swap-candidates/${dayIndex}`
    ),
  swapDay: (weekStart: string, dayIndex: number, recipeId?: string) =>
    jsonFetch<{ plan: MealPlan; shoppingList?: ShoppingListSummary }>(
      `/api/plans/${encodeURIComponent(weekStart)}/swap`,
      {
        method: 'POST',
        body: JSON.stringify({ dayIndex, recipeId }),
      }
    ),
  toggleLockDay: (weekStart: string, dayIndex: number) =>
    jsonFetch<{ plan: MealPlan }>(`/api/plans/${encodeURIComponent(weekStart)}/lock`, {
      method: 'POST',
      body: JSON.stringify({ dayIndex }),
    }),
  getShoppingList: (weekStart: string) =>
    jsonFetch<ShoppingListSummary>(`/api/shopping-list/${encodeURIComponent(weekStart)}`),
  toggleShopCheck: (weekStart: string, itemKey: string, checked: boolean) =>
    jsonFetch<{ ok: boolean }>(`/api/shopping-list/${encodeURIComponent(weekStart)}/check`, {
      method: 'POST',
      body: JSON.stringify({ itemKey, checked }),
    }),
  createIngredient: (payload: CreateIngredientPayload) =>
    jsonFetch<{ ingredient: IngredientCatalogItem; storePrice: StorePrice | null }>(
      '/api/ingredients',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  updateStorePrice: (
    storeId: StoreId,
    ingredientId: string,
    payload: { priceEur: number; packSize: number; packUnit?: string; productName?: string }
  ) =>
    jsonFetch<StorePrice>(
      `/api/stores/${encodeURIComponent(storeId)}/prices/${encodeURIComponent(ingredientId)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),
  refreshStorePrices: (storeId: StoreId) =>
    jsonFetch<StoreRefreshResult>(`/api/stores/${encodeURIComponent(storeId)}/refresh`, {
      method: 'POST',
    }),
  searchStoreProducts: (storeId: StoreId, query: string, ingredientId?: string) => {
    const params = new URLSearchParams({ q: query });
    if (ingredientId) params.set('ingredientId', ingredientId);
    return jsonFetch<{ storeId: StoreId; query: string; products: StoreProductCandidate[] }>(
      `/api/stores/${encodeURIComponent(storeId)}/search?${params.toString()}`
    );
  },
  linkStoreProduct: (storeId: StoreId, ingredientId: string, sku: string) =>
    jsonFetch<StorePrice>(
      `/api/stores/${encodeURIComponent(storeId)}/prices/${encodeURIComponent(ingredientId)}/link-product`,
      { method: 'POST', body: JSON.stringify({ sku }) }
    ),
};
