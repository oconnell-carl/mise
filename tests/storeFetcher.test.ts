import { describe, expect, it } from 'vitest';
import {
  extractWynshopNutrition,
  parseAndNormalizePackSize,
} from '../src/server/storeFetcher.js';
import type { IngredientCatalogItem } from '../src/shared/types.js';

const ONION_ING: IngredientCatalogItem = {
  id: 'onion',
  name: 'Brown onions',
  aisle: 'Produce',
  baseUnit: 'pcs',
  gramsPerPiece: 150,
  nutritionPer100: { kcal: 40, proteinG: 1.1, carbsG: 9.3, fatG: 0.1, fiberG: 1.7 },
  allergens: [],
};

const GARLIC_ING: IngredientCatalogItem = {
  id: 'garlic',
  name: 'Garlic bulbs',
  aisle: 'Produce',
  baseUnit: 'pcs',
  gramsPerPiece: 5,
  nutritionPer100: { kcal: 149, proteinG: 6.4, carbsG: 33, fatG: 0.5, fiberG: 2.1 },
  allergens: [],
};

const STOCK_ING: IngredientCatalogItem = {
  id: 'chicken-stock',
  name: 'Chicken stock pots/cubes',
  aisle: 'Pantry & Tins',
  baseUnit: 'ml',
  gramsPerPiece: 500,
  nutritionPer100: { kcal: 8, proteinG: 0.5, carbsG: 1, fatG: 0.2, fiberG: 0 },
  allergens: [],
};

describe('storeFetcher Wynshop helpers', () => {
  it('extracts per-100g nutrition from Dunnes/SuperValu nutritionProfiles', () => {
    const nutr = extractWynshopNutrition({
      'per 100g': {
        Energy: { size: 459, unit: 'kilojoule', abbreviation: 'kJ' },
        Calories: { size: 108, unit: 'kilocalorie', abbreviation: 'kcal' },
        'Total Fat': { size: 1.4, unit: 'gram', abbreviation: 'g' },
        Carbohydrate: { size: 0.5, unit: 'gram', abbreviation: 'g' },
        Fibre: { size: 0.5, unit: 'gram', abbreviation: 'g' },
        Protein: { size: 23, unit: 'gram', abbreviation: 'g' },
      },
    });
    expect(nutr).toEqual({
      kcal: 108,
      proteinG: 23,
      carbsG: 0.5,
      fatG: 1.4,
      fiberG: 0.5,
    });
  });

  it('falls back to per 100g cooked when per 100g is empty', () => {
    const nutr = extractWynshopNutrition({
      'per 100g': {},
      'per 100g cooked': {
        Calories: { size: 142, unit: 'kilocalorie', abbreviation: 'kcal' },
        Protein: { size: 31, unit: 'gram', abbreviation: 'g' },
        Carbohydrate: { size: 0, unit: 'gram', abbreviation: 'g' },
        'Total Fat': { size: 2, unit: 'gram', abbreviation: 'g' },
      },
    });
    expect(nutr).toEqual({
      kcal: 142,
      proteinG: 31,
      carbsG: 0,
      fatG: 2,
      fiberG: 0,
    });
  });

  it('converts 1kg bag of onions into pcs using gramsPerPiece', () => {
    const res = parseAndNormalizePackSize(
      'Dunnes Stores Brown Onions 1kg',
      { abbreviation: 'kg', size: 1 },
      ONION_ING
    );
    expect(res.packUnit).toBe('pcs');
    expect(res.packSize).toBe(7); // round(1000 / 150)
  });

  it('converts garlic 3-pack bulbs into cloves', () => {
    const res = parseAndNormalizePackSize(
      'Dunnes Stores Garlic 3 Pack',
      { abbreviation: 'ea', size: 3 },
      GARLIC_ING
    );
    expect(res.packUnit).toBe('pcs');
    expect(res.packSize).toBe(24);
  });

  it('converts 8-pack stock cubes into ml', () => {
    const res = parseAndNormalizePackSize(
      'Knorr Chicken Stock Cubes 8 Pack',
      { abbreviation: 'g', size: 80 },
      STOCK_ING
    );
    expect(res.packUnit).toBe('ml');
    expect(res.packSize).toBe(4000);
  });
});
