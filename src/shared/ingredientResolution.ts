import type {
  BaseUnit,
  IngredientCatalogItem,
  Recipe,
  RecipeIngredient,
  StoreId,
  StorePrice,
  Unit,
} from './types.js';
import { priceKey } from './calculations.js';
import { round2 } from './units.js';

export interface CatalogMatchCandidate {
  item: IngredientCatalogItem;
  storePrice?: StorePrice;
  score: number;
}

export const INGREDIENT_BOUNDS = {
  maxKcalPer100: 1000,
  maxMacroGPer100: 100,
  maxGramsPerPiece: 10000,
  maxStorePriceEur: 500,
  maxPackSize: 100000,
} as const;

export function hasPositiveStorePrice(price: StorePrice | undefined): price is StorePrice {
  return (
    price !== undefined &&
    Number.isFinite(price.priceEur) &&
    price.priceEur > 0 &&
    round2(price.priceEur) >= 0.01 &&
    Number.isFinite(price.packSize) &&
    price.packSize > 0
  );
}

export function slugifyIngredientId(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return slug || 'custom-ingredient';
}

export function inferBaseUnitFromRecipeUnit(unit: Unit): BaseUnit {
  if (unit === 'ml' || unit === 'l' || unit === 'tbsp' || unit === 'tsp') {
    return 'ml';
  }
  if (unit === 'pcs' || unit === 'clove' || unit === 'slice' || unit === 'bunch') {
    return 'pcs';
  }
  return 'g';
}

export function findUnresolvedIngredients(
  recipe: Recipe,
  catalogMap: Map<string, IngredientCatalogItem>
): RecipeIngredient[] {
  const seen = new Set<string>();
  const unresolved: RecipeIngredient[] = [];
  for (const ing of recipe.ingredients) {
    if (catalogMap.has(ing.ingredientId) || seen.has(ing.ingredientId)) continue;
    seen.add(ing.ingredientId);
    unresolved.push(ing);
  }
  return unresolved;
}

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

export function rankCatalogMatches(
  query: string,
  catalog: IngredientCatalogItem[],
  prices: StorePrice[] = [],
  storeId?: StoreId
): CatalogMatchCandidate[] {
  const priceMap = new Map<string, StorePrice>();
  if (storeId) {
    for (const p of prices) {
      if (p.storeId === storeId && hasPositiveStorePrice(p)) {
        priceMap.set(priceKey(storeId, p.ingredientId), p);
      }
    }
  }

  const q = query.trim().toLowerCase();
  const qTokens = tokenize(q);

  if (!q) {
    return [...catalog]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({
        item,
        storePrice: storeId ? priceMap.get(priceKey(storeId, item.id)) : undefined,
        score: 0,
      }));
  }

  const scored: CatalogMatchCandidate[] = [];

  for (const item of catalog) {
    const storePrice = storeId ? priceMap.get(priceKey(storeId, item.id)) : undefined;
    const nameLower = item.name.toLowerCase();
    const idLower = item.id.toLowerCase().replace(/-/g, ' ');
    const aisleLower = item.aisle.toLowerCase();
    const productLower = (storePrice?.productName ?? '').toLowerCase();
    const brandLower = (storePrice?.brand ?? '').toLowerCase();
    const combined = `${nameLower} ${idLower} ${aisleLower} ${productLower} ${brandLower}`;

    let score = 0;
    if (nameLower === q || idLower === q) {
      score += 100;
    } else if (nameLower.startsWith(q) || idLower.startsWith(q)) {
      score += 75;
    } else if (nameLower.includes(q) || idLower.includes(q)) {
      score += 55;
    }

    if (productLower && productLower.includes(q)) {
      score += 40;
    }
    if (brandLower && brandLower.includes(q)) {
      score += 25;
    }
    if (aisleLower.includes(q)) {
      score += 15;
    }

    if (qTokens.length > 0) {
      const candidateTokens = new Set(tokenize(combined));
      let tokenHits = 0;
      for (const tok of qTokens) {
        if (candidateTokens.has(tok) || combined.includes(tok)) {
          tokenHits++;
        }
      }
      if (tokenHits > 0) {
        score += Math.round((tokenHits / qTokens.length) * 45);
      }
    }

    if (score > 0) {
      scored.push({ item, storePrice, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.name.localeCompare(b.item.name);
  });

  return scored;
}

export function replaceUnknownIngredientInRecipe(
  recipe: Recipe,
  targetIngredientId: string,
  resolved: IngredientCatalogItem,
  options: { updateDisplayName?: boolean } = {}
): RecipeIngredient[] {
  const { updateDisplayName = false } = options;
  return recipe.ingredients.map((ing) => {
    if (ing.ingredientId !== targetIngredientId) return ing;
    const isRawIdName = ing.name.trim().toLowerCase() === targetIngredientId.trim().toLowerCase();
    return {
      ...ing,
      ingredientId: resolved.id,
      name: updateDisplayName || isRawIdName ? resolved.name : ing.name,
    };
  });
}
