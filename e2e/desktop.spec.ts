import fs from 'node:fs';
import { expect, test } from './fixtures.js';

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

test.describe('Desktop core flows', () => {
  test('completes first-run onboarding and lands on the 7-day Plan view', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);

    await expect(
      page.getByRole('heading', { name: 'Choose your supermarket' })
    ).toBeVisible();

    await page.getByRole('button', { name: /Dunnes Stores/i }).click();

    for (let step = 1; step < 7; step += 1) {
      await page.getByRole('button', { name: 'Continue' }).click();
    }

    await expect(page.getByRole('heading', { name: 'Ready to cook' })).toBeVisible();
    await expect(page.getByText('Dunnes Stores')).toBeVisible();

    await page.getByRole('button', { name: 'Build my 7-day plan' }).click();

    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    await expect(page.getByLabel('Select Irish supermarket')).toHaveValue('dunnes');
    await expect(page.getByText(/7 dinners/)).toBeVisible();

    for (const day of WEEKDAYS) {
      await expect(page.getByRole('heading', { name: day, exact: true })).toBeVisible();
    }

    await page.reload();

    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Choose your supermarket' })
    ).toHaveCount(0);
    await expect(page.getByLabel('Select Irish supermarket')).toHaveValue('dunnes');
    await expect(page.getByRole('heading', { name: 'Monday', exact: true })).toBeVisible();
  });

  test('skips onboarding, opens a recipe, scales servings, and toggles Standard vs Cooking for Engineers views', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);

    await expect(
      page.getByRole('heading', { name: 'Choose your supermarket' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Skip' }).click();

    const mondaySection = page.locator('section[aria-label^="Monday "]');
    await expect(mondaySection).toBeVisible();

    const mondayTitleButton = mondaySection.locator('article button.font-display');
    const recipeTitle = (await mondayTitleButton.textContent())?.trim() ?? '';
    expect(recipeTitle.length).toBeGreaterThan(0);

    await mondayTitleButton.click();

    await expect(page.getByRole('heading', { level: 1, name: recipeTitle })).toBeVisible();
    const amountsLabel = page.getByText(/^Amounts for \d+ servings?$/);
    await expect(amountsLabel).toBeVisible();
    await expect(amountsLabel).toHaveText('Amounts for 4 servings');

    const ingredientsContainer = amountsLabel.locator('..').locator('..');
    const ingredientsList = ingredientsContainer.getByRole('list');
    await expect(ingredientsList).toBeVisible();

    const firstIngredientRow = ingredientsList.getByRole('listitem').first();
    const firstIngredientQty = firstIngredientRow.locator('span.font-mono');
    const initialQtyText = (await firstIngredientQty.textContent())?.trim() ?? '';
    expect(initialQtyText.length).toBeGreaterThan(0);

    const increaseServingsButton = page.getByRole('button', { name: 'Increase servings' });
    for (let i = 0; i < 4; i += 1) {
      await increaseServingsButton.click();
    }

    await expect(amountsLabel).toBeVisible();
    await expect(amountsLabel).toHaveText('Amounts for 8 servings');
    const scaledQtyText = (await firstIngredientQty.textContent())?.trim() ?? '';
    expect(scaledQtyText.length).toBeGreaterThan(0);
    expect(scaledQtyText).not.toBe(initialQtyText);

    await page.getByRole('tab', { name: 'Preparation' }).click();
    await expect(page.getByRole('tab', { name: 'Preparation' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(page.locator('ol li').first()).toBeVisible();

    await page.getByRole('tab', { name: 'Engineers Table' }).click();
    await expect(page.getByRole('tab', { name: 'Engineers Table' })).toHaveAttribute(
      'aria-selected',
      'true'
    );

    const cfeTable = page.locator('table');
    await expect(cfeTable).toBeVisible();
    await expect(cfeTable.locator('tbody tr td:first-child strong').first()).toHaveText(
      scaledQtyText
    );

    const firstStepButton = cfeTable
      .locator('tbody tr td:nth-child(n+2) button[aria-pressed]')
      .first();
    await expect(firstStepButton).toHaveAttribute('aria-pressed', 'false');
    await firstStepButton.click();
    await expect(firstStepButton).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('tab', { name: 'Ingredients' }).click();
    await expect(amountsLabel).toBeVisible();
    await expect(amountsLabel).toHaveText('Amounts for 8 servings');
    await expect(firstIngredientQty).toHaveText(scaledQtyText);
  });

  test('swaps a meal on the weekly plan and persists the updated recipe across reload', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    const mondaySection = page.locator('section[aria-label^="Monday "]');
    const mondayTitleButton = mondaySection.locator('article button.font-display');
    await expect(mondayTitleButton).toBeVisible();

    const originalTitle = (await mondayTitleButton.textContent())?.trim() ?? '';
    expect(originalTitle.length).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Swap Monday meal' }).click();

    const swapDialog = page.getByRole('dialog', { name: 'Swap Mon dinner' });
    await expect(swapDialog).toBeVisible();

    const firstCandidate = swapDialog.locator('button:has(.font-display)').first();
    await expect(firstCandidate).toBeVisible();

    const swappedTitle =
      (await firstCandidate.locator('.font-display').textContent())?.trim() ?? '';
    expect(swappedTitle.length).toBeGreaterThan(0);
    expect(swappedTitle).not.toBe(originalTitle);

    await firstCandidate.click();

    await expect(swapDialog).toBeHidden();
    await expect(mondayTitleButton).toHaveText(swappedTitle);

    await page.reload();

    await expect(
      page.locator('section[aria-label^="Monday "] article button.font-display')
    ).toHaveText(swappedTitle);
  });

  test('starts, pauses, resets, and syncs kitchen countdown timers across Engineers Table, Preparation, and the floating dock', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    const mondayTitleButton = page.locator('section[aria-label^="Monday "] article button.font-display');
    await mondayTitleButton.click();

    await page.getByRole('tab', { name: 'Engineers Table' }).click();
    const firstTimerPill = page.locator('[data-timer-id]').first();
    await expect(firstTimerPill).toBeVisible();
    await expect(firstTimerPill).toHaveAttribute('data-timer-status', 'idle');

    const timerId = (await firstTimerPill.getAttribute('data-timer-id')) ?? '';
    expect(timerId.length).toBeGreaterThan(0);

    const containingCell = firstTimerPill.locator('xpath=ancestor::td');
    const stepCheckButton = containingCell.locator('button[aria-pressed]');
    await expect(stepCheckButton).toHaveAttribute('aria-pressed', 'false');

    await firstTimerPill.getByRole('button').first().click();

    await expect(firstTimerPill).toHaveAttribute('data-timer-status', 'running');
    await expect(stepCheckButton).toHaveAttribute('aria-pressed', 'false');

    const dock = page.getByRole('complementary', { name: 'Active kitchen timers' });
    await expect(dock).toBeVisible();
    const dockRow = dock.locator(`[data-dock-timer-id="${timerId}"]`);
    await expect(dockRow).toHaveAttribute('data-dock-timer-status', 'running');

    await page.getByRole('tab', { name: 'Preparation' }).click();
    const prepTimerPill = page.locator(`[data-timer-id="${timerId}"]`).first();
    await expect(prepTimerPill).toHaveAttribute('data-timer-status', 'running');
    await expect(dock).toBeVisible();

    await page.getByRole('tab', { name: 'Ingredients' }).click();
    await expect(dock).toBeVisible();

    await dockRow.getByRole('button', { name: /^Pause / }).click();
    await expect(dockRow).toHaveAttribute('data-dock-timer-status', 'paused');

    await dockRow.getByRole('button', { name: /^Restart / }).click();
    await expect(dock).toBeVisible();
    await expect(dockRow).toHaveAttribute('data-dock-timer-status', 'running');

    await dockRow.getByRole('button', { name: /^Dismiss / }).click();
    await expect(dock).toBeHidden();
  });

  test('imports a YouTube video into an editable draft, saves it, and renders clickable timestamp pills on the Engineers Table', async ({
    page,
    appServer,
  }) => {
    await page.route('**/api/recipes/import', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sourceType: 'youtube',
          isPartialDraft: false,
          importNotice:
            'Imported from YouTube with 2 clickable step timestamp links. Review and edit before saving.',
          newIngredientsAdded: 0,
          recipe: {
            id: 'imported-yt-draft',
            title: 'YouTube Garlic Pasta',
            description: 'Imported from Test Kitchen on YouTube.',
            servings: 4,
            prepMin: 5,
            cookMin: 15,
            inspiredBy: 'Test Kitchen',
            sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            isFavorite: false,
            dietaryTags: [],
            appliances: ['hob'],
            ingredients: [
              {
                id: 'ing-1',
                ingredientId: 'spaghetti',
                name: 'Spaghetti',
                quantity: 400,
                unit: 'g',
                orderIndex: 0,
              },
              {
                id: 'ing-2',
                ingredientId: 'garlic',
                name: 'Garlic',
                quantity: 4,
                unit: 'clove',
                orderIndex: 1,
              },
            ],
            steps: [
              {
                id: 'step-1',
                stageIndex: 0,
                stageLabel: 'Boil Pasta',
                instruction: 'Boil spaghetti in salted water.',
                ingredientIds: ['ing-1'],
                videoTimestampSec: 45,
              },
              {
                id: 'step-2',
                stageIndex: 1,
                stageLabel: 'Garlic Toss',
                instruction: 'Saute garlic and toss with spaghetti.',
                ingredientIds: ['ing-1', 'ing-2'],
                videoTimestampSec: 135,
              },
            ],
            createdAt: '2026-12-15T00:00:00.000Z',
            updatedAt: '2026-12-15T00:00:00.000Z',
          },
        }),
      });
    });

    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Recipes' }).click();
    await page.getByRole('button', { name: /Import/i }).first().click();

    const urlInput = page.getByLabel('Recipe link');
    await urlInput.fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    await expect(page.getByText(/YouTube video detected/i)).toBeVisible();

    await page.getByRole('button', { name: 'Build editable draft' }).click();
    await expect(page.getByRole('heading', { name: 'Review recipe draft' })).toBeVisible();
    await expect(page.getByText(/2 clickable step timestamp links/i)).toBeVisible();

    const titleInput = page.getByLabel('Title');
    await titleInput.fill('Weeknight YouTube Garlic Pasta');
    await page.getByRole('button', { name: 'Save recipe' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Weeknight YouTube Garlic Pasta' })
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Engineers Table' })).toHaveAttribute(
      'aria-selected',
      'true'
    );

    const firstTimestampLink = page.getByRole('link', {
      name: 'Watch Boil Pasta at 0:45 on YouTube',
    });
    await expect(firstTimestampLink).toBeVisible();
    await expect(firstTimestampLink).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=45s'
    );
    await expect(firstTimestampLink).toHaveAttribute('target', '_blank');
    await expect(firstTimestampLink).toHaveAttribute('rel', 'noopener noreferrer');

    const secondTimestampLink = page.getByRole('link', {
      name: 'Watch Garlic Toss at 2:15 on YouTube',
    });
    await expect(secondTimestampLink).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=135s'
    );

    const containingCell = firstTimestampLink.locator('xpath=ancestor::td');
    const stepButton = containingCell.locator('button[aria-pressed]');
    await expect(stepButton).toHaveAttribute('aria-pressed', 'false');
  });

  test('fits 3-4 stage Engineers Tables without horizontal overflow at 1440px, preserves non-table reading width and exports, and falls back cleanly on very wide tables', async ({
    page,
    appServer,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Recipes' })
      .click();

    const searchInput = page.getByPlaceholder(/search/i);

    const openRecipeFromLibrary = async (title: string) => {
      await searchInput.fill(title);
      await page.getByRole('button', { name: new RegExp(title, 'i') }).first().click();
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    };

    const measureTableOverflow = () =>
      page.locator('table').evaluate((tableEl) => {
        const scrollWrap = tableEl.parentElement;
        return {
          scrollWidth: scrollWrap?.scrollWidth ?? 0,
          clientWidth: scrollWrap?.clientWidth ?? 0,
          pageScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      });

    await openRecipeFromLibrary('Coconut Red Lentil & Spinach Dahl');
    const headerCard = page.locator('[data-recipe-detail-card="true"]');
    const beforeTabBox = await headerCard.boundingBox();
    expect(beforeTabBox).not.toBeNull();
    expect(beforeTabBox!.width).toBeLessThanOrEqual(770);

    await page.getByRole('tab', { name: 'Engineers Table' }).click();
    await expect(page.locator('table')).toBeVisible();

    const afterTabBox = await headerCard.boundingBox();
    expect(afterTabBox).not.toBeNull();
    expect(Math.abs(afterTabBox!.x - beforeTabBox!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterTabBox!.width - beforeTabBox!.width)).toBeLessThanOrEqual(1);

    const cfeContainerBox = await page
      .locator('[data-cfe-layout-container="true"]')
      .boundingBox();
    expect(cfeContainerBox).not.toBeNull();
    expect(cfeContainerBox!.width).toBeGreaterThan(768);

    const threeStageMetrics = await measureTableOverflow();
    expect(threeStageMetrics.scrollWidth).toBeLessThanOrEqual(threeStageMetrics.clientWidth);
    expect(threeStageMetrics.pageScrollWidth).toBeLessThanOrEqual(threeStageMetrics.viewportWidth);

    await page.getByRole('button', { name: 'Back' }).click();
    await openRecipeFromLibrary('Creamy Tuscan Chicken Pasta');
    await page.getByRole('tab', { name: 'Engineers Table' }).click();
    await expect(page.locator('table')).toBeVisible();

    const fourStageMetrics = await measureTableOverflow();
    expect(fourStageMetrics.scrollWidth).toBeLessThanOrEqual(fourStageMetrics.clientWidth);
    expect(fourStageMetrics.pageScrollWidth).toBeLessThanOrEqual(fourStageMetrics.viewportWidth);

    await page.getByRole('switch', { name: /Show conversions/i }).click();
    const fourStageWithConversions = await measureTableOverflow();
    expect(fourStageWithConversions.scrollWidth).toBeLessThanOrEqual(
      fourStageWithConversions.clientWidth
    );

    const inkSaverButton = page.getByRole('button', { name: /Ink saver/i });
    await inkSaverButton.click();
    await expect(inkSaverButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('article[data-ink-saver="true"]')).toBeVisible();

    await page.getByRole('button', { name: /^Export$/i }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: /Download PNG card/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.png$/);
    const pngPath = await download.path();
    expect(pngPath).not.toBeNull();
    const pngBytes = fs.readFileSync(pngPath!);
    expect(pngBytes.length).toBeGreaterThan(1000);
    expect(pngBytes.subarray(0, 4).toString('hex')).toBe('89504e47');

    await page.setViewportSize({ width: 768, height: 1024 });
    const tabletMetrics = await measureTableOverflow();
    expect(tabletMetrics.pageScrollWidth).toBeLessThanOrEqual(tabletMetrics.viewportWidth);
    expect(tabletMetrics.scrollWidth).toBeGreaterThan(tabletMetrics.clientWidth);

    await page.setViewportSize({ width: 1440, height: 900 });
    const createRes = await page.request.post(`${appServer.baseUrl}/api/recipes`, {
      data: {
        title: 'Eight Stage Banquet Pasta',
        description: 'Multi-stage banquet recipe to exercise horizontal scroll fallback.',
        servings: 4,
        prepMin: 20,
        cookMin: 40,
        cuisine: 'Italian',
        dietaryTags: [],
        appliances: ['hob'],
        ingredients: [
          {
            id: 'ing-1',
            ingredientId: 'spaghetti',
            name: 'Spaghetti',
            quantity: 400,
            unit: 'g',
            orderIndex: 0,
          },
          {
            id: 'ing-2',
            ingredientId: 'garlic',
            name: 'Garlic',
            quantity: 4,
            unit: 'clove',
            orderIndex: 1,
          },
        ],
        steps: Array.from({ length: 8 }, (_, idx) => ({
          id: `stage-${idx + 1}`,
          stageIndex: idx,
          stageLabel: `Stage ${idx + 1}`,
          instruction: `Complete stage ${idx + 1} carefully.`,
          ingredientIds: idx === 0 ? ['ing-1'] : ['ing-1', 'ing-2'],
        })),
      },
    });
    expect(createRes.status()).toBe(201);

    await page.reload();
    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Recipes' })
      .click();
    await openRecipeFromLibrary('Eight Stage Banquet Pasta');
    await page.getByRole('tab', { name: 'Engineers Table' }).click();
    await expect(page.locator('table')).toBeVisible();

    const eightStageMetrics = await measureTableOverflow();
    expect(eightStageMetrics.scrollWidth).toBeGreaterThan(eightStageMetrics.clientWidth);
    expect(eightStageMetrics.pageScrollWidth).toBeLessThanOrEqual(eightStageMetrics.viewportWidth);
  });

  test('commits ProfileTab weekly budget changes on blur and skips settings writes when unchanged', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Profile' })
      .click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Preferences & stores' })
    ).toBeVisible();

    const budgetInput = page.getByLabel('Weekly Budget Cap (EUR)');
    const savedWeeklyCap = page.getByText('Weekly cap', { exact: true }).locator('..');
    await expect(budgetInput).toBeVisible();
    await expect(budgetInput).toHaveValue('80');
    await expect(savedWeeklyCap).toContainText('€80.00');

    const settingsUpdates: Array<Record<string, unknown>> = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/settings') {
        settingsUpdates.push(request.postDataJSON() as Record<string, unknown>);
      }
    });

    await budgetInput.focus();
    await budgetInput.blur();
    await budgetInput.fill('125');
    await budgetInput.fill('80');
    await budgetInput.blur();
    await page.waitForLoadState('networkidle');
    expect(settingsUpdates).toEqual([]);

    const updateTo125 = page.waitForResponse(
      (res) =>
        res.request().method() === 'PUT' &&
        new URL(res.url()).pathname === '/api/settings' &&
        res.status() === 200,
      { timeout: 5_000 }
    );
    await budgetInput.fill('125');
    expect(settingsUpdates).toEqual([]);
    await budgetInput.blur();
    await updateTo125;

    await expect(savedWeeklyCap).toContainText('€125.00');
    await expect(budgetInput).toHaveValue('125');
    expect(settingsUpdates).toEqual([{ weeklyBudgetEur: 125 }]);

    await budgetInput.focus();
    await budgetInput.blur();
    await page.waitForLoadState('networkidle');
    expect(settingsUpdates).toEqual([{ weeklyBudgetEur: 125 }]);

    const clampTo1000 = page.waitForResponse(
      (res) =>
        res.request().method() === 'PUT' &&
        new URL(res.url()).pathname === '/api/settings' &&
        res.status() === 200,
      { timeout: 5_000 }
    );
    await budgetInput.fill('2000');
    await budgetInput.blur();
    await clampTo1000;

    await expect(savedWeeklyCap).toContainText('€1000.00');
    await expect(budgetInput).toHaveValue('1000');
    expect(settingsUpdates).toEqual([{ weeklyBudgetEur: 125 }, { weeklyBudgetEur: 1000 }]);

    await budgetInput.focus();
    await budgetInput.blur();
    await page.waitForLoadState('networkidle');
    expect(settingsUpdates).toEqual([{ weeklyBudgetEur: 125 }, { weeklyBudgetEur: 1000 }]);

    await page.reload();
    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Profile' })
      .click();
    await expect(page.getByLabel('Weekly Budget Cap (EUR)')).toHaveValue('1000');
  });

  test('preserves off-grid weekly budgets in ProfileTab and WeeklyQuizFlow without snapping or stepMismatch', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Profile' })
      .click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Preferences & stores' })
    ).toBeVisible();

    const budgetInput = page.getByLabel('Weekly Budget Cap (EUR)');
    const budgetSlider = page.getByLabel('Weekly budget slider');
    const savedWeeklyCap = page.getByText('Weekly cap', { exact: true }).locator('..');

    const settingsUpdates: Array<Record<string, unknown>> = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/settings') {
        settingsUpdates.push(request.postDataJSON() as Record<string, unknown>);
      }
    });

    const updateTo87 = page.waitForResponse(
      (res) =>
        res.request().method() === 'PUT' &&
        new URL(res.url()).pathname === '/api/settings' &&
        res.status() === 200,
      { timeout: 5_000 }
    );
    await budgetInput.fill('87');
    await budgetInput.press('Enter');
    await updateTo87;

    expect(settingsUpdates).toEqual([{ weeklyBudgetEur: 87 }]);
    await expect(savedWeeklyCap).toContainText('€87.00');
    await expect(budgetInput).toHaveValue('87');
    await expect(budgetSlider).toHaveValue('87');
    expect(
      await budgetInput.evaluate((el: HTMLInputElement) => ({
        value: el.value,
        stepMismatch: el.validity.stepMismatch,
        valid: el.validity.valid,
      }))
    ).toEqual({ value: '87', stepMismatch: false, valid: true });
    expect(
      await budgetSlider.evaluate((el: HTMLInputElement) => ({
        value: el.value,
        stepMismatch: el.validity.stepMismatch,
        valid: el.validity.valid,
      }))
    ).toEqual({ value: '87', stepMismatch: false, valid: true });

    await page.reload();
    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Profile' })
      .click();

    const reloadedInput = page.getByLabel('Weekly Budget Cap (EUR)');
    const reloadedSlider = page.getByLabel('Weekly budget slider');
    await expect(reloadedInput).toHaveValue('87');
    await expect(reloadedSlider).toHaveValue('87');
    expect(
      await reloadedInput.evaluate((el: HTMLInputElement) => ({
        value: el.value,
        stepMismatch: el.validity.stepMismatch,
        valid: el.validity.valid,
      }))
    ).toEqual({ value: '87', stepMismatch: false, valid: true });
    expect(
      await reloadedSlider.evaluate((el: HTMLInputElement) => ({
        value: el.value,
        stepMismatch: el.validity.stepMismatch,
        valid: el.validity.valid,
      }))
    ).toEqual({ value: '87', stepMismatch: false, valid: true });

    await reloadedInput.focus();
    await reloadedInput.blur();
    await page.waitForLoadState('networkidle');
    expect(settingsUpdates).toEqual([{ weeklyBudgetEur: 87 }]);

    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Plan' })
      .click();
    await page.getByRole('button', { name: /Plan My Week/i }).click();

    const quizSlider = page.getByLabel('Weekly budget in euros');
    await expect(quizSlider).toBeVisible();
    await expect(quizSlider).toHaveValue('87');
    expect(
      await quizSlider.evaluate((el: HTMLInputElement) => ({
        value: el.value,
        stepMismatch: el.validity.stepMismatch,
        valid: el.validity.valid,
      }))
    ).toEqual({ value: '87', stepMismatch: false, valid: true });

    await quizSlider.fill('93');
    await expect(quizSlider).toHaveValue('93');

    const updateTo93 = page.waitForResponse(
      (res) =>
        res.request().method() === 'PUT' &&
        new URL(res.url()).pathname === '/api/settings' &&
        res.status() === 200,
      { timeout: 5_000 }
    );
    await page.getByRole('button', { name: /Pick \d+ dinners?/i }).click();
    await updateTo93;
    expect(settingsUpdates).toEqual([
      { weeklyBudgetEur: 87 },
      { weeklyBudgetEur: 93, servings: 4 },
    ]);
  });

  test('excludes ambient host environment variables from the spawned E2E server', async ({
    request,
    startCustomServer,
  }) => {
    const keys = [
      'MISE_AUTH_REQUIRED',
      'MISE_INVITE_CODE',
      'RAILWAY_ENVIRONMENT',
      'MISE_E2E_AMBIENT_SECRET',
    ] as const;
    const saved = new Map<string, string | undefined>(
      keys.map((key) => [key, process.env[key]])
    );

    process.env.MISE_AUTH_REQUIRED = 'true';
    process.env.MISE_INVITE_CODE = 'AMBIENT-HOST-INVITE';
    process.env.RAILWAY_ENVIRONMENT = 'production';
    process.env.MISE_E2E_AMBIENT_SECRET = 'do-not-pass-to-child';

    try {
      const server = await startCustomServer();
      const authRes = await request.get(`${server.baseUrl}/api/auth/me`);
      expect(authRes.status()).toBe(200);
      expect(await authRes.json()).toEqual({
        user: null,
        authRequired: false,
        inviteCodeRequired: false,
      });
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });

  test('blocks outbound store fetches and recipe URL imports deterministically in E2E offline mode', async ({
    request,
    appServer,
  }) => {
    const importRes = await request.post(`${appServer.baseUrl}/api/recipes/import`, {
      data: { url: 'https://recipes.example.com/garlic-pasta' },
    });
    expect(importRes.status()).toBe(503);
    const importBody = (await importRes.json()) as { error: string; code: string };
    expect(importBody.code).toBe('OFFLINE_FETCH_BLOCKED');
    expect(importBody.error).toContain('MISE_E2E_OFFLINE');

    const searchRes = await request.get(`${appServer.baseUrl}/api/stores/dunnes/search?q=chicken`);
    expect(searchRes.status()).toBe(503);
    const searchBody = (await searchRes.json()) as { code: string };
    expect(searchBody.code).toBe('OFFLINE_FETCH_BLOCKED');

    const linkRes = await request.post(
      `${appServer.baseUrl}/api/stores/dunnes/prices/chicken-breast/link-product`,
      { data: { sku: 'sku-999' } }
    );
    expect(linkRes.status()).toBe(503);
    const linkBody = (await linkRes.json()) as { code: string };
    expect(linkBody.code).toBe('OFFLINE_FETCH_BLOCKED');

    const dunnesRefreshRes = await request.post(`${appServer.baseUrl}/api/stores/dunnes/refresh`);
    expect(dunnesRefreshRes.status()).toBe(503);
    const dunnesRefreshBody = (await dunnesRefreshRes.json()) as { code: string };
    expect(dunnesRefreshBody.code).toBe('OFFLINE_FETCH_BLOCKED');

    const tescoRefreshRes = await request.post(`${appServer.baseUrl}/api/stores/tesco-ie/refresh`);
    expect(tescoRefreshRes.status()).toBe(503);
    const tescoRefreshBody = (await tescoRefreshRes.json()) as { code: string };
    expect(tescoRefreshBody.code).toBe('OFFLINE_FETCH_BLOCKED');

    const aldiRefreshRes = await request.post(`${appServer.baseUrl}/api/stores/aldi-ie/refresh`);
    expect(aldiRefreshRes.status()).toBe(200);
    const aldiRefreshBody = (await aldiRefreshRes.json()) as { status: string; attempted: number };
    expect(aldiRefreshBody.status).toBe('local_only_store');
    expect(aldiRefreshBody.attempted).toBe(0);
  });
});
