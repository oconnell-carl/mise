export type StoreId = 'tesco-ie' | 'dunnes' | 'supervalu' | 'aldi-ie' | 'lidl-ie';

export type Aisle =
  | 'Produce'
  | 'Meat & Fish'
  | 'Dairy & Eggs'
  | 'Bakery'
  | 'Pantry & Tins'
  | 'Frozen'
  | 'Spices & Oils'
  | 'Other';

export const AISLE_ORDER: Aisle[] = [
  'Produce',
  'Bakery',
  'Meat & Fish',
  'Dairy & Eggs',
  'Pantry & Tins',
  'Spices & Oils',
  'Frozen',
  'Other',
];

export type BaseUnit = 'g' | 'ml' | 'pcs';

export const ALL_BASE_UNITS: BaseUnit[] = ['g', 'ml', 'pcs'];

export type Unit =
  | 'g'
  | 'kg'
  | 'ml'
  | 'l'
  | 'pcs'
  | 'tbsp'
  | 'tsp'
  | 'clove'
  | 'slice'
  | 'can'
  | 'bunch';

export type Allergen =
  | 'gluten'
  | 'dairy'
  | 'eggs'
  | 'fish'
  | 'shellfish'
  | 'nuts'
  | 'peanuts'
  | 'soy'
  | 'sesame';

export const ALL_ALLERGENS: Allergen[] = [
  'gluten',
  'dairy',
  'eggs',
  'fish',
  'shellfish',
  'nuts',
  'peanuts',
  'soy',
  'sesame',
];

export type DietaryTag =
  | 'vegetarian'
  | 'vegan'
  | 'pescatarian'
  | 'gluten-free'
  | 'dairy-free'
  | 'high-protein'
  | 'budget';

export const ALL_DIETARY_TAGS: DietaryTag[] = [
  'vegetarian',
  'vegan',
  'pescatarian',
  'gluten-free',
  'dairy-free',
  'high-protein',
  'budget',
];

export type Appliance =
  | 'hob'
  | 'oven'
  | 'air-fryer'
  | 'slow-cooker'
  | 'microwave'
  | 'blender';

export const ALL_APPLIANCES: Appliance[] = [
  'hob',
  'oven',
  'air-fryer',
  'slow-cooker',
  'microwave',
  'blender',
];

export interface StoreInfo {
  id: StoreId;
  name: string;
  supportsLiveFetch: boolean;
  website: string;
}

export const IRISH_STORES: StoreInfo[] = [
  { id: 'tesco-ie', name: 'Tesco Ireland', supportsLiveFetch: true, website: 'https://www.tesco.ie' },
  { id: 'dunnes', name: 'Dunnes Stores', supportsLiveFetch: true, website: 'https://www.dunnesstoresgrocery.com' },
  { id: 'supervalu', name: 'SuperValu', supportsLiveFetch: true, website: 'https://shop.supervalu.ie' },
  { id: 'aldi-ie', name: 'Aldi Ireland', supportsLiveFetch: false, website: 'https://www.aldi.ie' },
  { id: 'lidl-ie', name: 'Lidl Ireland', supportsLiveFetch: false, website: 'https://www.lidl.ie' },
];

export interface NutritionProfile {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

export const FALLBACK_PLACEHOLDER_NUTRITION: Readonly<NutritionProfile> = {
  kcal: 100,
  proteinG: 4,
  carbsG: 12,
  fatG: 3,
  fiberG: 2,
};

export interface IngredientCatalogItem {
  id: string;
  name: string;
  aisle: Aisle;
  baseUnit: BaseUnit;
  gramsPerPiece: number;
  nutritionPer100: NutritionProfile;
  allergens: Allergen[];
  nutritionEstimated?: boolean;
}

export type PriceSource = 'live' | 'cached' | 'local';

export interface StorePrice {
  storeId: StoreId;
  ingredientId: string;
  packSize: number;
  packUnit: BaseUnit;
  priceEur: number;
  productName: string;
  brand?: string;
  sku?: string;
  imageUrl?: string;
  pricePerUnit?: string;
  nutritionPer100?: NutritionProfile;
  productUrl?: string;
  source: PriceSource;
  updatedAt: string;
}

export interface StoreProductCandidate {
  storeId: StoreId;
  sku: string;
  name: string;
  brand: string;
  priceEur: number;
  pricePerUnit?: string;
  packSize: number;
  packUnit: BaseUnit;
  rawSizeLabel?: string;
  imageUrl?: string;
  productUrl: string;
  nutritionPer100?: NutritionProfile;
}

export interface RecipeIngredient {
  id: string;
  ingredientId: string;
  name: string;
  quantity: number;
  unit: Unit;
  prepNote?: string;
  orderIndex: number;
}

export interface RecipeStep {
  id: string;
  stageIndex: number;
  stageLabel: string;
  instruction: string;
  ingredientIds: string[];
  durationMin?: number;
  videoTimestampSec?: number;
}

export interface Recipe {
  id: string;
  title: string;
  description: string;
  servings: number;
  prepMin: number;
  cookMin: number;
  cuisine?: string;
  inspiredBy?: string;
  imageUrl?: string;
  sourceUrl?: string;
  isFavorite: boolean;
  dietaryTags: DietaryTag[];
  appliances: Appliance[];
  ingredients: RecipeIngredient[];
  steps: RecipeStep[];
  createdAt: string;
  updatedAt: string;
}

export interface RecipeMetrics {
  servings: number;
  totalCostEur: number;
  costPerServingEur: number;
  nutritionTotal: NutritionProfile;
  nutritionPerServing: NutritionProfile;
  allergens: Allergen[];
  missingPriceIngredientIds: string[];
  unknownIngredientIds: string[];
  estimatedNutritionIngredientIds: string[];
}

export interface NutritionTargets {
  dailyKcal?: number;
  perMealKcal?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
}

export type FoodPriority =
  | 'high-protein'
  | 'healthy'
  | 'low-carb'
  | 'low-fat'
  | 'low-calorie'
  | 'lower-sugar'
  | 'high-fiber'
  | 'anti-inflammatory'
  | 'plant-forward'
  | 'meat-lover'
  | 'quick-prep'
  | 'family-favorites'
  | 'comfort-food'
  | 'batch-cook'
  | 'budget'
  | 'macro-targets';

export interface FoodPriorityOption {
  id: FoodPriority;
  label: string;
  emoji: string;
}

export const FOOD_PRIORITY_OPTIONS: FoodPriorityOption[] = [
  { id: 'high-protein', label: 'High protein', emoji: '💪' },
  { id: 'healthy', label: 'Healthy', emoji: '🥗' },
  { id: 'low-carb', label: 'Low carb', emoji: '🥦' },
  { id: 'low-fat', label: 'Low fat', emoji: '🍋' },
  { id: 'low-calorie', label: 'Low calorie', emoji: '🪶' },
  { id: 'lower-sugar', label: 'Lower sugar', emoji: '🫐' },
  { id: 'high-fiber', label: 'High fiber', emoji: '🫘' },
  { id: 'anti-inflammatory', label: 'Anti-inflammatory', emoji: '🫒' },
  { id: 'plant-forward', label: 'Plant-forward', emoji: '🌿' },
  { id: 'meat-lover', label: 'Meat lover', emoji: '🥩' },
  { id: 'quick-prep', label: 'Quick prep', emoji: '⚡' },
  { id: 'family-favorites', label: 'Family favorites', emoji: '🍝' },
  { id: 'comfort-food', label: 'Comfort food', emoji: '🍲' },
  { id: 'batch-cook', label: 'Batch cook', emoji: '🍱' },
  { id: 'budget', label: 'Budget', emoji: '💶' },
  { id: 'macro-targets', label: 'Macro targets', emoji: '🎯' },
];

export const MIN_WEEKLY_BUDGET_EUR = 10;
export const MAX_WEEKLY_BUDGET_EUR = 1000;
export const MIN_STORE_PRICE_EUR = 0.01;

export interface HouseholdSettings {
  servings: number;
  weeklyBudgetEur: number;
  selectedStoreId: StoreId;
  dietaryPreferences: DietaryTag[];
  blockedAllergens: Allergen[];
  availableAppliances: Appliance[];
  onboardingCompleted: boolean;
  nutritionTargets?: NutritionTargets;
  foodPriorities?: string[];
  kidFriendly?: boolean;
}

export interface MealPlanDay {
  dayIndex: number;
  recipeId: string;
  servings: number;
  locked: boolean;
}

export interface MealPlan {
  id: string;
  weekStart: string;
  storeId: StoreId;
  budgetCapEur: number;
  days: MealPlanDay[];
  createdAt: string;
}

export interface ShoppingListItem {
  key: string;
  ingredientId: string;
  name: string;
  productName?: string;
  brand?: string;
  imageUrl?: string;
  aisle: Aisle;
  totalBaseQty: number;
  baseUnit: BaseUnit;
  displayQty: string;
  packsNeeded: number;
  packSize: number;
  packUnit: BaseUnit;
  packPriceEur: number;
  estimatedCostEur: number;
  proportionalCostEur: number;
  priceSource: PriceSource;
  priceMissing: boolean;
  checked: boolean;
  sourceRecipes: string[];
}

export interface ShoppingListSummary {
  storeId: StoreId;
  weekStart: string;
  items: ShoppingListItem[];
  byAisle: Record<Aisle, ShoppingListItem[]>;
  totalBasketCostEur: number;
  mealProportionalCostEur: number;
  checkedCount: number;
  totalCount: number;
  missingPriceIngredientIds: string[];
}

export interface StoreRefreshResult {
  storeId: StoreId;
  storeName: string;
  attempted: number;
  updatedLive: number;
  nutritionUpdated: number;
  fallbackLocal: number;
  status: 'live_updated' | 'fallback_local' | 'local_only_store';
  message: string;
}

export type UserRole = 'admin' | 'member';

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface UserSessionInfo {
  userId: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
}

export interface AuthStatusPayload {
  user: PublicUser | null;
  authRequired: boolean;
  inviteCodeRequired: boolean;
}

export interface AuthUserPayload {
  user: PublicUser;
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName: string;
  inviteCode?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}
