import { expect, test } from './fixtures.js';

test.describe('Authentication & multi-user session flows', () => {
  test('registers with invite code, persists meal plan across reload, changes password, isolates second user, and recovers from session expiry', async ({
    page,
    context,
    startCustomServer,
  }) => {
    const server = await startCustomServer({
      authRequired: true,
      inviteCode: 'DUBLIN-KITCHEN-2026',
    });

    const failedBootstrapResponses: number[] = [];
    page.on('response', (res) => {
      if (new URL(res.url()).pathname === '/api/bootstrap' && res.status() === 401) {
        failedBootstrapResponses.push(res.status());
      }
    });

    await page.goto(server.baseUrl);

    await expect(
      page.getByRole('heading', { level: 1, name: 'Welcome back to your kitchen' })
    ).toBeVisible();
    expect(failedBootstrapResponses).toEqual([]);

    await page.getByRole('tab', { name: 'Create Account' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Set up your kitchen account' })
    ).toBeVisible();
    await expect(page.getByLabel('Invite code')).toBeVisible();

    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page.getByRole('alert')).toContainText(/Please enter a display name/i);
    await expect(page.locator('#auth-display-name-error')).toBeVisible();

    await page.getByLabel('Display name').fill('Aoife Murphy');
    await page.getByLabel('Email').fill('aoife@example.ie');
    await page.getByLabel('Password').fill('aoife-initial-pass');
    await page.getByLabel('Invite code').fill('WRONG-CODE');
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(page.getByRole('alert')).toContainText('Invalid or missing invite code.');

    await page.getByLabel('Invite code').fill('DUBLIN-KITCHEN-2026');
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(
      page.getByRole('heading', { name: 'Choose your supermarket' })
    ).toBeVisible();
    await page.getByRole('button', { name: /Dunnes Stores/i }).click();
    for (let step = 1; step < 7; step += 1) {
      await page.getByRole('button', { name: 'Continue' }).click();
    }
    await page.getByRole('button', { name: 'Build my 7-day plan' }).click();

    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    await expect(page.getByLabel('Select Irish supermarket')).toHaveValue('dunnes');

    await page.getByRole('button', { name: 'Swap Monday meal' }).click();
    const swapDialog = page.getByRole('dialog', { name: 'Swap Mon dinner' });
    const firstCandidate = swapDialog.locator('button:has(.font-display)').first();
    const aoifeMondayMeal =
      (await firstCandidate.locator('.font-display').textContent())?.trim() ?? '';
    expect(aoifeMondayMeal.length).toBeGreaterThan(0);
    await firstCandidate.click();
    await expect(swapDialog).toBeHidden();
    await expect(
      page.locator('section[aria-label^="Monday "] article button.font-display')
    ).toHaveText(aoifeMondayMeal);

    await page.reload();

    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    await expect(page.getByLabel('Select Irish supermarket')).toHaveValue('dunnes');
    await expect(
      page.locator('section[aria-label^="Monday "] article button.font-display')
    ).toHaveText(aoifeMondayMeal);

    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Profile' })
      .click();
    await expect(page.getByRole('heading', { level: 2, name: 'Account' })).toBeVisible();
    await expect(page.getByText('Aoife Murphy', { exact: true })).toBeVisible();
    await expect(page.getByText('aoife@example.ie', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Change password' }).click();
    await page.getByLabel('Current password').fill('wrong-current-pass');
    await page.getByLabel('New password', { exact: true }).fill('aoife-updated-pass');
    await page.getByLabel('Confirm new password').fill('aoife-updated-pass');
    await page.getByRole('button', { name: 'Update password' }).click();
    await expect(page.getByRole('alert')).toContainText('Current password is incorrect.');

    await page.getByLabel('Current password').fill('aoife-initial-pass');
    await page.getByRole('button', { name: 'Update password' }).click();
    await expect(page.getByRole('status')).toContainText('Password updated');

    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Welcome back to your kitchen' })
    ).toBeVisible();
    await expect(page.getByRole('status')).toContainText('You have been signed out.');

    await page.getByRole('tab', { name: 'Create Account' }).click();
    await page.getByLabel('Display name').fill('Sean Byrne');
    await page.getByLabel('Email').fill('sean@example.ie');
    await page.getByLabel('Password').fill('sean-kitchen-pass');
    await page.getByLabel('Invite code').fill('DUBLIN-KITCHEN-2026');
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(
      page.getByRole('heading', { name: 'Choose your supermarket' })
    ).toBeVisible();
    await page.getByRole('button', { name: /SuperValu/i }).click();
    for (let step = 1; step < 7; step += 1) {
      await page.getByRole('button', { name: 'Continue' }).click();
    }
    await page.getByRole('button', { name: 'Build my 7-day plan' }).click();
    await expect(page.getByLabel('Select Irish supermarket')).toHaveValue('supervalu');

    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Profile' })
      .click();
    await expect(page.getByText('Sean Byrne', { exact: true })).toBeVisible();
    await expect(page.getByText('sean@example.ie', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Sign Out' }).click();

    await page.getByLabel('Email').fill('aoife@example.ie');
    await page.getByLabel('Password').fill('aoife-updated-pass');
    await page.getByRole('button', { name: 'Sign In' }).click();

    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    await expect(page.getByLabel('Select Irish supermarket')).toHaveValue('dunnes');
    await expect(
      page.locator('section[aria-label^="Monday "] article button.font-display')
    ).toHaveText(aoifeMondayMeal);

    await context.clearCookies();
    await page.getByRole('button', { name: 'Swap Monday meal' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Welcome back to your kitchen' })
    ).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(
      'Your session expired — please sign in again.'
    );
  });

  test('renders AuthScreen and Profile Account card cleanly at 390px mobile width without invite code when unconfigured', async ({
    page,
    startCustomServer,
  }) => {
    const server = await startCustomServer({ authRequired: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(server.baseUrl);

    await expect(
      page.getByRole('heading', { level: 1, name: 'Welcome back to your kitchen' })
    ).toBeVisible();
    const authOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(authOverflow).toBe(false);

    const signInFontSizes = await page
      .locator('input')
      .evaluateAll((els) => els.map((el) => Number.parseFloat(getComputedStyle(el).fontSize)));
    expect(signInFontSizes.length).toBeGreaterThanOrEqual(2);
    for (const size of signInFontSizes) {
      expect(size).toBeGreaterThanOrEqual(16);
    }

    await page.getByRole('tab', { name: 'Create Account' }).click();
    await expect(page.getByLabel('Invite code')).toHaveCount(0);

    const signUpFontSizes = await page
      .locator('input')
      .evaluateAll((els) => els.map((el) => Number.parseFloat(getComputedStyle(el).fontSize)));
    expect(signUpFontSizes.length).toBeGreaterThanOrEqual(3);
    for (const size of signUpFontSizes) {
      expect(size).toBeGreaterThanOrEqual(16);
    }

    await page.getByLabel('Display name').fill('Niamh Kelly');
    await page.getByLabel('Email').fill('niamh@example.ie');
    await page.getByLabel('Password').fill('niamh-mobile-pass');
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(
      page.getByRole('heading', { name: 'Choose your supermarket' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Skip' }).click();

    const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(mobileNav).toBeVisible();
    await mobileNav.getByRole('button', { name: 'Profile' }).click();

    await expect(page.getByText('Niamh Kelly', { exact: true })).toBeVisible();
    await expect(page.getByText('niamh@example.ie', { exact: true })).toBeVisible();
    const profileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(profileOverflow).toBe(false);
  });

  test('allows optional sign-in and dismissal from ProfileTab in local household mode', async ({
    page,
    appServer,
  }) => {
    await page.goto(appServer.baseUrl);
    await page.getByRole('button', { name: 'Skip' }).click();

    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Profile' })
      .click();

    await expect(page.getByText(/Local household mode/i)).toBeVisible();
    await page.getByRole('button', { name: 'Sign In / Create Account' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Welcome back to your kitchen' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Back to kitchen' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Preferences & stores' })
    ).toBeVisible();
  });
});
