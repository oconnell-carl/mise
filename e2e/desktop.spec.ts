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
    await expect(page.getByText('Amounts for 4 servings')).toBeVisible();

    const firstIngredientRow = page.locator('ul li').first();
    const firstIngredientQty = firstIngredientRow.locator('span.font-mono');
    const initialQtyText = (await firstIngredientQty.textContent())?.trim() ?? '';
    expect(initialQtyText.length).toBeGreaterThan(0);

    const increaseServingsButton = page.getByRole('button', { name: 'Increase servings' });
    for (let i = 0; i < 4; i += 1) {
      await increaseServingsButton.click();
    }

    await expect(page.getByText('Amounts for 8 servings')).toBeVisible();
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
    await expect(page.getByText('Amounts for 8 servings')).toBeVisible();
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
});
