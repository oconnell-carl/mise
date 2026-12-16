import { expect, test } from './fixtures.js';

test.describe('Mobile Shop flow (390px viewport)', () => {
  test('switches to Shop tab, toggles Store Packs vs Meal Portions, and persists checked-off items across reload', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(mobileNav).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeHidden();

    const planOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(planOverflow).toBe(false);

    const groceryCta = page.getByRole('button', { name: /Grocery list/i });
    await expect(groceryCta).toBeVisible();
    const initialGroceryBox = await groceryCta.boundingBox();
    const initialNavBox = await mobileNav.boundingBox();
    expect(initialGroceryBox).not.toBeNull();
    expect(initialNavBox).not.toBeNull();
    expect(initialGroceryBox!.y + initialGroceryBox!.height).toBeLessThanOrEqual(
      initialNavBox!.y - 8
    );

    await page.evaluate(() => {
      document.documentElement.style.setProperty('--mobile-nav-bottom', '34px');
    });
    const insetGroceryBox = await groceryCta.boundingBox();
    const insetNavBox = await mobileNav.boundingBox();
    expect(insetGroceryBox).not.toBeNull();
    expect(insetNavBox).not.toBeNull();
    expect(insetGroceryBox!.y + insetGroceryBox!.height).toBeLessThanOrEqual(insetNavBox!.y - 8);
    await page.evaluate(() => {
      document.documentElement.style.removeProperty('--mobile-nav-bottom');
    });

    await mobileNav.getByRole('button', { name: /Shop/i }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Grocery list' })).toBeVisible();

    const shopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(shopOverflow).toBe(false);

    await page.getByRole('button', { name: 'How we price this' }).click();

    const storePacksSwitch = page.getByRole('switch', { name: 'Store packs pricing' });
    await expect(storePacksSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText(/Store packs on — €\d+\.\d{2} basket total/)).toBeVisible();

    const headerTotal = page.locator('h1:has-text("Grocery list") + div .font-display');
    const basketTotalText = (await headerTotal.textContent())?.trim() ?? '';
    expect(basketTotalText).toMatch(/^€\d+\.\d{2}$/);

    await storePacksSwitch.click();

    await expect(storePacksSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(
      page.getByText(/Store packs off — €\d+\.\d{2} meal-portion cost/)
    ).toBeVisible();
    const portionTotalText = (await headerTotal.textContent())?.trim() ?? '';
    expect(portionTotalText).toMatch(/^€\d+\.\d{2}$/);
    expect(portionTotalText).not.toBe(basketTotalText);

    await storePacksSwitch.click();
    await expect(storePacksSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(headerTotal).toHaveText(basketTotalText);

    const copyButton = page.getByRole('button', { name: /Copy grocery list/i });
    await expect(copyButton).toContainText(/^Copy grocery list0\/\d+$/);

    const firstItemButton = page.locator('section ul li button[aria-pressed]').first();
    const firstItemName =
      (await firstItemButton.locator('div.truncate.text-sm').textContent())?.trim() ?? '';
    expect(firstItemName.length).toBeGreaterThan(0);
    await expect(firstItemButton).toHaveAttribute('aria-pressed', 'false');

    await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes('/api/shopping-list/') &&
          res.url().endsWith('/check') &&
          res.request().method() === 'POST' &&
          res.status() === 200
      ),
      firstItemButton.click(),
    ]);

    await expect(firstItemButton).toHaveAttribute('aria-pressed', 'true');
    await expect(copyButton).toContainText(/^Copy grocery list1\/\d+$/);

    await page.reload();

    await page
      .getByRole('navigation', { name: 'Mobile navigation' })
      .getByRole('button', { name: /Shop/i })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Grocery list' })).toBeVisible();

    const reloadedItemButton = page
      .locator('section ul li button[aria-pressed]')
      .filter({ hasText: firstItemName })
      .first();
    await expect(reloadedItemButton).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByRole('button', { name: /Copy grocery list/i })
    ).toContainText(/^Copy grocery list1\/\d+$/);
  });

  test('positions the floating kitchen timer dock cleanly above the mobile navigation bar with no overlap', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    const mondayTitleButton = page.locator(
      'section[aria-label^="Monday "] article button.font-display'
    );
    await mondayTitleButton.click();

    await page.getByRole('tab', { name: 'Engineers Table' }).click();
    const firstTimerPill = page.locator('[data-timer-id]').first();
    await expect(firstTimerPill).toBeVisible();

    await firstTimerPill.getByRole('button').first().click();

    const dock = page.getByRole('complementary', { name: 'Active kitchen timers' });
    const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(dock).toBeVisible();
    await expect(mobileNav).toBeVisible();

    const dockBox = await dock.boundingBox();
    const navBox = await mobileNav.boundingBox();
    expect(dockBox).not.toBeNull();
    expect(navBox).not.toBeNull();
    expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(navBox!.y - 4);
  });

  test('keeps mobile Engineers Table scroll contained inside the card with zero page overflow', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    await page
      .getByRole('navigation', { name: 'Mobile navigation' })
      .getByRole('button', { name: /Recipes/i })
      .click();

    await page.getByPlaceholder(/search/i).fill('Creamy Tuscan Chicken Pasta');
    await page.getByRole('button', { name: /Creamy Tuscan Chicken Pasta/i }).first().click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Creamy Tuscan Chicken Pasta' })
    ).toBeVisible();

    await page.getByRole('tab', { name: 'Engineers Table' }).click();
    await expect(page.locator('table')).toBeVisible();

    const metrics = await page.locator('table').evaluate((tableEl) => {
      const scrollWrap = tableEl.parentElement;
      return {
        scrollWidth: scrollWrap?.scrollWidth ?? 0,
        clientWidth: scrollWrap?.clientWidth ?? 0,
        pageScrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      };
    });

    expect(metrics.pageScrollWidth).toBeLessThanOrEqual(metrics.viewportWidth);
    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
  });
});
