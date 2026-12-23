import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ProfileTab,
  resolveBudgetCommit,
} from '../src/client/components/ProfileTab.js';
import {
  OnboardingFlow,
  resolveInitialOnboardingBudget,
} from '../src/client/components/OnboardingFlow.js';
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

function renderOnboardingStep(settings: HouseholdSettings, initialStep = 2): string {
  return renderToStaticMarkup(
    createElement(OnboardingFlow, {
      initialSettings: settings,
      stores: [],
      initialStep,
      onComplete: async () => {},
      onSkip: async () => {},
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

  it('renders an off-grid saved €87 budget on both number and range inputs with step="1"', () => {
    const html = renderProfileTab({
      ...BASE_SETTINGS,
      weeklyBudgetEur: 87,
    });
    const numberMatch = html.match(
      /<input[^>]*aria-label="Weekly Budget Cap \(EUR\)"[^>]*>/
    );
    const sliderMatch = html.match(
      /<input[^>]*aria-label="Weekly budget slider"[^>]*>/
    );

    expect(numberMatch).not.toBeNull();
    expect(sliderMatch).not.toBeNull();

    const numberTag = numberMatch![0];
    expect(numberTag).toContain('type="number"');
    expect(numberTag).toContain(`min="${MIN_WEEKLY_BUDGET_EUR}"`);
    expect(numberTag).toContain(`max="${MAX_WEEKLY_BUDGET_EUR}"`);
    expect(numberTag).toContain('step="1"');
    expect(numberTag).toContain('value="87"');

    const sliderTag = sliderMatch![0];
    expect(sliderTag).toContain('type="range"');
    expect(sliderTag).toContain(`min="${MIN_WEEKLY_BUDGET_EUR}"`);
    expect(sliderTag).toContain(`max="${MAX_WEEKLY_BUDGET_EUR}"`);
    expect(sliderTag).toContain('step="1"');
    expect(sliderTag).toContain('value="87"');
    expect(html).toContain('€87.00');
  });

  it('issues no settings write when a saved in-range budget is blurred unchanged', () => {
    expect(resolveBudgetCommit(10, 10)).toEqual({ budgetDraft: 10, persist: false });
    expect(resolveBudgetCommit(87, 87)).toEqual({ budgetDraft: 87, persist: false });
    expect(resolveBudgetCommit(1000, 1000)).toEqual({ budgetDraft: 1000, persist: false });
    expect(resolveBudgetCommit(12.5, 12.5)).toEqual({ budgetDraft: 12.5, persist: false });
  });

  it('clamps out-of-range edits to the shared bounds and persists only real changes', () => {
    expect(resolveBudgetCommit(5, 80)).toEqual({ budgetDraft: 10, persist: true });
    expect(resolveBudgetCommit(87, 80)).toEqual({ budgetDraft: 87, persist: true });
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

  it('renders an off-grid saved €87 budget on the slider with step="1" and value="87"', () => {
    const html = renderOnboardingStep({
      ...BASE_SETTINGS,
      weeklyBudgetEur: 87,
    });
    const sliderMatch = html.match(
      /<input[^>]*aria-label="Weekly grocery budget in EUR"[^>]*>/
    );

    expect(sliderMatch).not.toBeNull();
    const sliderTag = sliderMatch![0];
    expect(sliderTag).toContain('type="range"');
    expect(sliderTag).toContain(`min="${MIN_WEEKLY_BUDGET_EUR}"`);
    expect(sliderTag).toContain(`max="${MAX_WEEKLY_BUDGET_EUR}"`);
    expect(sliderTag).toContain('step="1"');
    expect(sliderTag).toContain('value="87"');
    expect(html).toContain('>87<');
    expect(html).toContain(`€${MIN_WEEKLY_BUDGET_EUR}`);
    expect(html).toContain(`€${MAX_WEEKLY_BUDGET_EUR}`);
  });

  it('starts on step 1 by default when initialStep is omitted', () => {
    const html = renderToStaticMarkup(
      createElement(OnboardingFlow, {
        initialSettings: BASE_SETTINGS,
        stores: [],
        onComplete: async () => {},
        onSkip: async () => {},
      })
    );

    expect(html).toContain('Choose your supermarket');
  });
});
