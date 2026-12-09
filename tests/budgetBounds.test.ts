import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ProfileTab,
  resolveBudgetCommit,
} from '../src/client/components/ProfileTab.js';
import { resolveInitialOnboardingBudget } from '../src/client/components/OnboardingFlow.js';
import {
  ALL_APPLIANCES,
  MAX_WEEKLY_BUDGET_EUR,
  MIN_WEEKLY_BUDGET_EUR,
  type HouseholdSettings,
} from '../src/shared/types.js';

const BASE_SETTINGS: HouseholdSettings = {
  servings: 4,
  weeklyBudgetEur: 80,
  selectedStoreId: 'tesco-ie',
  dietaryPreferences: [],
  blockedAllergens: [],
  availableAppliances: [...ALL_APPLIANCES],
  onboardingCompleted: true,
};

function renderProfileTab(settings: HouseholdSettings): string {
  return renderToStaticMarkup(
    createElement(ProfileTab, {
      settings,
      stores: [],
      selectedStore: null,
      ingredients: [],
      prices: [],
      refreshingStore: false,
      onUpdateSettings: async () => {},
      onRefreshStore: async () => {},
      onOpenProductPicker: () => {},
      onSavePrice: async () => {},
      onRestartOnboarding: () => {},
    })
  );
}

describe('shared weekly budget bounds', () => {
  it('exposes the server range as €10–€1000', () => {
    expect(MIN_WEEKLY_BUDGET_EUR).toBe(10);
    expect(MAX_WEEKLY_BUDGET_EUR).toBe(1000);
  });
});

describe('ProfileTab budget bounds', () => {
  it.each([10, 1000])(
    'renders the shared €10–€1000 bounds and preserves a saved €%s budget',
    (savedBudget) => {
      const html = renderProfileTab({
        ...BASE_SETTINGS,
        weeklyBudgetEur: savedBudget,
      });

      expect(html).toContain(`min="${MIN_WEEKLY_BUDGET_EUR}"`);
      expect(html).toContain(`max="${MAX_WEEKLY_BUDGET_EUR}"`);
      expect(html).toContain(`value="${savedBudget}"`);
      expect(html).toContain(`€${MIN_WEEKLY_BUDGET_EUR}`);
      expect(html).toContain(`€${MAX_WEEKLY_BUDGET_EUR}`);
    }
  );

  it('issues no settings write when a saved in-range budget is blurred unchanged', () => {
    expect(resolveBudgetCommit(10, 10)).toEqual({ budgetDraft: 10, persist: false });
    expect(resolveBudgetCommit(1000, 1000)).toEqual({ budgetDraft: 1000, persist: false });
    expect(resolveBudgetCommit(12.5, 12.5)).toEqual({ budgetDraft: 12.5, persist: false });
  });

  it('clamps out-of-range edits to the shared bounds and persists only real changes', () => {
    expect(resolveBudgetCommit(5, 80)).toEqual({ budgetDraft: 10, persist: true });
    expect(resolveBudgetCommit(2000, 80)).toEqual({ budgetDraft: 1000, persist: true });
    expect(resolveBudgetCommit(250, 80)).toEqual({ budgetDraft: 250, persist: true });
    expect(resolveBudgetCommit(10.004, 10)).toEqual({ budgetDraft: 10, persist: false });
  });
});

describe('OnboardingFlow budget bounds', () => {
  it.each([10, 1000])(
    'preserves a saved €%s budget when onboarding restarts',
    (savedBudget) => {
      expect(resolveInitialOnboardingBudget(savedBudget)).toBe(savedBudget);
    }
  );

  it('clamps only values the server would reject and never rounds accepted ones', () => {
    expect(resolveInitialOnboardingBudget(5)).toBe(10);
    expect(resolveInitialOnboardingBudget(2000)).toBe(1000);
    expect(resolveInitialOnboardingBudget(12.5)).toBe(12.5);
    expect(resolveInitialOnboardingBudget(998)).toBe(998);
  });
});
