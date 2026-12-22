import { describe, it, expect } from 'vitest';
import {
  addDaysIso,
  buildWeekDays,
  deriveRecipePills,
  formatWeekRangeLabel,
} from '../src/client/components/WeeklyPlanView.js';
import type { Recipe, RecipeMetrics } from '../src/shared/types.js';

describe('WeeklyPlanView date and pill helpers', () => {
  it('builds 7 UTC-safe week days and formats same-month and cross-month ranges', () => {
    const days = buildWeekDays('2026-12-07');
    expect(days).toHaveLength(7);
    expect(days[0]).toMatchObject({
      dayIndex: 0,
      isoDate: '2026-12-07',
      letter: 'M',
      fullName: 'Monday',
      dayNumber: 7,
      shortDate: 'Dec 7',
    });
    expect(days[6]).toMatchObject({
      dayIndex: 6,
      isoDate: '2026-12-13',
      letter: 'S',
      fullName: 'Sunday',
      dayNumber: 13,
      shortDate: 'Dec 13',
    });
    expect(formatWeekRangeLabel('2026-12-07')).toBe('DEC 7 – 13');
    expect(formatWeekRangeLabel('2026-11-30')).toBe('NOV 30 – DEC 6');
    expect(addDaysIso('2026-12-07', 7)).toBe('2026-12-14');
    expect(addDaysIso('2026-12-07', -7)).toBe('2026-11-30');
  });

  it('derives at most 2 concise pills per recipe', () => {
    const baseRecipe: Recipe = {
      id: 'r1',
      title: 'Test Dish',
      description: 'Desc',
      servings: 4,
      prepMin: 10,
      cookMin: 10,
      isFavorite: false,
      dietaryTags: ['high-protein', 'budget'],
      appliances: ['hob'],
      ingredients: [],
      steps: [],
      createdAt: '2026-12-07T00:00:00Z',
      updatedAt: '2026-12-07T00:00:00Z',
    };
    const baseMetrics: RecipeMetrics = {
      servings: 4,
      totalCostEur: 12,
      costPerServingEur: 3,
      nutritionTotal: { kcal: 2000, proteinG: 140, carbsG: 180, fatG: 60, fiberG: 20 },
      nutritionPerServing: { kcal: 500, proteinG: 35, carbsG: 45, fatG: 15, fiberG: 5 },
      allergens: [],
      missingPriceIngredientIds: [],
      unknownIngredientIds: [],
      estimatedNutritionIngredientIds: [],
    };
    expect(deriveRecipePills(baseRecipe, baseMetrics)).toEqual(['Quick prep', 'High protein']);

    const slowComfort: Recipe = {
      ...baseRecipe,
      prepMin: 20,
      cookMin: 40,
      dietaryTags: [],
    };
    const lowProtein: RecipeMetrics = {
      ...baseMetrics,
      nutritionPerServing: { ...baseMetrics.nutritionPerServing, proteinG: 15 },
    };
    expect(deriveRecipePills(slowComfort, lowProtein)).toEqual(['Comfort']);
  });
});
