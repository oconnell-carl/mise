import {
  AISLE_ORDER,
  MIN_STORE_PRICE_EUR,
  type Aisle,
  type Allergen,
  type IngredientCatalogItem,
  type MealPlanDay,
  type NutritionProfile,
  type Recipe,
  type RecipeMetrics,
  type ShoppingListItem,
  type ShoppingListSummary,
  type StoreId,
  type StorePrice,
} from './types.js';
import {
  formatQuantity,
  round1,
  round2,
  scaleQuantity,
  toBaseQuantity,
  toGramsEquivalent,
} from './units.js';

export function priceKey(storeId: StoreId, ingredientId: string): string {
  return `${storeId}:${ingredientId}`;
}

export function hasValidStorePrice(price: StorePrice | undefined): price is StorePrice {
  return (
    price !== undefined &&
    Number.isFinite(price.packSize) &&
    price.packSize > 0 &&
    Number.isFinite(price.priceEur) &&
    price.priceEur > 0 &&
    round2(price.priceEur) >= MIN_STORE_PRICE_EUR
  );
}

export function hasEstimatedNutrition(
  catalogItem: IngredientCatalogItem | undefined,
  price?: StorePrice
): boolean {
  return Boolean(catalogItem?.nutritionEstimated) && price?.nutritionPer100 === undefined;
}

export function calculateRecipeMetrics(
  recipe: Recipe,
  targetServings: number,
  storeId: StoreId,
  catalogMap: Map<string, IngredientCatalogItem>,
  priceMap: Map<string, StorePrice>
): RecipeMetrics {
  const safeServings = targetServings > 0 ? targetServings : recipe.servings || 1;
  let totalCostEur = 0;
  const nutritionTotal: NutritionProfile = {
    kcal: 0,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
    fiberG: 0,
  };
  const allergenSet = new Set<Allergen>();
  const missingPriceIngredientIdSet = new Set<string>();
  const unknownIngredientIdSet = new Set<string>();
  const estimatedNutritionIngredientIdSet = new Set<string>();

  for (const ing of recipe.ingredients) {
    const scaledQty = scaleQuantity(ing.quantity, recipe.servings, safeServings);
    const catalogItem = catalogMap.get(ing.ingredientId);

    if (!catalogItem) {
      unknownIngredientIdSet.add(ing.ingredientId);
      continue;
    }

    const base = toBaseQuantity(scaledQty, ing.unit, catalogItem);
    const price = priceMap.get(priceKey(storeId, ing.ingredientId));

    for (const a of catalogItem.allergens) {
      allergenSet.add(a);
    }
    const gramsEq = toGramsEquivalent(base.amount, base.unit, catalogItem.gramsPerPiece);
    const factor = gramsEq / 100;
    const nutr = price?.nutritionPer100 ?? catalogItem.nutritionPer100;
    if (hasEstimatedNutrition(catalogItem, price)) {
      estimatedNutritionIngredientIdSet.add(ing.ingredientId);
    }
    nutritionTotal.kcal += nutr.kcal * factor;
    nutritionTotal.proteinG += nutr.proteinG * factor;
    nutritionTotal.carbsG += nutr.carbsG * factor;
    nutritionTotal.fatG += nutr.fatG * factor;
    nutritionTotal.fiberG += nutr.fiberG * factor;

    if (hasValidStorePrice(price)) {
      const unitCost = price.priceEur / price.packSize;
      totalCostEur += base.amount * unitCost;
    } else {
      missingPriceIngredientIdSet.add(ing.ingredientId);
    }
  }

  const nutritionPerServing: NutritionProfile = {
    kcal: Math.round(nutritionTotal.kcal / safeServings),
    proteinG: round1(nutritionTotal.proteinG / safeServings),
    carbsG: round1(nutritionTotal.carbsG / safeServings),
    fatG: round1(nutritionTotal.fatG / safeServings),
    fiberG: round1(nutritionTotal.fiberG / safeServings),
  };

  return {
    servings: safeServings,
    totalCostEur: round2(totalCostEur),
    costPerServingEur: round2(totalCostEur / safeServings),
    nutritionTotal: {
      kcal: Math.round(nutritionTotal.kcal),
      proteinG: round1(nutritionTotal.proteinG),
      carbsG: round1(nutritionTotal.carbsG),
      fatG: round1(nutritionTotal.fatG),
      fiberG: round1(nutritionTotal.fiberG),
    },
    nutritionPerServing,
    allergens: Array.from(allergenSet).sort(),
    missingPriceIngredientIds: Array.from(missingPriceIngredientIdSet),
    unknownIngredientIds: Array.from(unknownIngredientIdSet),
    estimatedNutritionIngredientIds: Array.from(estimatedNutritionIngredientIdSet),
  };
}

export function aggregateShoppingList(
  weekStart: string,
  days: MealPlanDay[],
  recipesMap: Map<string, Recipe>,
  storeId: StoreId,
  catalogMap: Map<string, IngredientCatalogItem>,
  priceMap: Map<string, StorePrice>,
  checkedKeys: Set<string> = new Set()
): ShoppingListSummary {
  interface Accumulator {
    ingredientId: string;
    name: string;
    aisle: Aisle;
    totalBaseQty: number;
    baseUnit: 'g' | 'ml' | 'pcs';
    sourceRecipes: Set<string>;
  }

  const map = new Map<string, Accumulator>();
  let mealProportionalCostEur = 0;

  for (const day of days) {
    const recipe = recipesMap.get(day.recipeId);
    if (!recipe) continue;

    const metrics = calculateRecipeMetrics(recipe, day.servings, storeId, catalogMap, priceMap);
    mealProportionalCostEur += metrics.totalCostEur;

    for (const ing of recipe.ingredients) {
      const scaledQty = scaleQuantity(ing.quantity, recipe.servings, day.servings);
      const catalogItem = catalogMap.get(ing.ingredientId);
      const base = toBaseQuantity(scaledQty, ing.unit, catalogItem);
      const key = `${ing.ingredientId}::${base.unit}`;

      const existing = map.get(key);
      if (existing) {
        existing.totalBaseQty += base.amount;
        existing.sourceRecipes.add(recipe.title);
      } else {
        map.set(key, {
          ingredientId: ing.ingredientId,
          name: catalogItem?.name ?? ing.name,
          aisle: catalogItem?.aisle ?? 'Other',
          totalBaseQty: base.amount,
          baseUnit: base.unit,
          sourceRecipes: new Set([recipe.title]),
        });
      }
    }
  }

  const items: ShoppingListItem[] = [];
  const missingPriceIngredientIdSet = new Set<string>();
  let totalBasketCostEur = 0;

  for (const [key, acc] of map.entries()) {
    const rawPrice = priceMap.get(priceKey(storeId, acc.ingredientId));
    const price = hasValidStorePrice(rawPrice) ? rawPrice : undefined;
    const priceMissing = price === undefined;
    if (priceMissing) {
      missingPriceIngredientIdSet.add(acc.ingredientId);
    }
    const packSize = price ? price.packSize : acc.totalBaseQty;
    const packUnit = price?.packUnit ?? acc.baseUnit;
    const packPriceEur = price?.priceEur ?? 0;
    const packsNeeded = packSize > 0 ? Math.max(1, Math.ceil(acc.totalBaseQty / packSize)) : 1;
    const estimatedCostEur = round2(packsNeeded * packPriceEur);
    const proportionalCostEur = price
      ? round2((acc.totalBaseQty / price.packSize) * price.priceEur)
      : 0;
    totalBasketCostEur += estimatedCostEur;

    items.push({
      key,
      ingredientId: acc.ingredientId,
      name: acc.name,
      productName: price?.productName,
      brand: price?.brand,
      imageUrl: price?.imageUrl,
      aisle: acc.aisle,
      totalBaseQty: round2(acc.totalBaseQty),
      baseUnit: acc.baseUnit,
      displayQty: formatQuantity(acc.totalBaseQty, acc.baseUnit),
      packsNeeded,
      packSize,
      packUnit,
      packPriceEur: round2(packPriceEur),
      estimatedCostEur,
      proportionalCostEur,
      priceSource: price?.source ?? 'local',
      priceMissing,
      checked: checkedKeys.has(key),
      sourceRecipes: Array.from(acc.sourceRecipes).sort(),
    });
  }

  const aisleRank = new Map(AISLE_ORDER.map((a, i) => [a, i]));
  items.sort((a, b) => {
    const diff = (aisleRank.get(a.aisle) ?? 99) - (aisleRank.get(b.aisle) ?? 99);
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  });

  const byAisle = Object.fromEntries(AISLE_ORDER.map((a) => [a, [] as ShoppingListItem[]])) as Record<
    Aisle,
    ShoppingListItem[]
  >;
  for (const item of items) {
    byAisle[item.aisle].push(item);
  }

  return {
    storeId,
    weekStart,
    items,
    byAisle,
    totalBasketCostEur: round2(totalBasketCostEur),
    mealProportionalCostEur: round2(mealProportionalCostEur),
    checkedCount: items.filter((i) => i.checked).length,
    totalCount: items.length,
    missingPriceIngredientIds: Array.from(missingPriceIngredientIdSet).sort(),
  };
}
