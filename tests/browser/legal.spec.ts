import { expect, test } from '@playwright/test';

for (const width of [390, 1280]) {
  test(`legal pages work without a guest at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 820 });
    const apiRequests: string[] = [];
    await page.route('**/api/**', (route) => {
      apiRequests.push(route.request().url());
      return route.abort();
    });
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { name: 'Privacy Policy', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Retention and permanent deletion' })).toBeVisible();
    const navigation = page.getByRole('navigation', { name: 'Privacy and support' });
    await navigation.getByRole('link', { name: 'Support and Contact' }).click();
    await expect(page.getByRole('heading', { name: 'Support and Contact', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Permanently delete your guest account' })).toBeVisible();
    await navigation.getByRole('link', { name: 'Terms of Use' }).click();
    await expect(page.getByRole('heading', { name: 'Terms of Use and Community Guidelines', level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(apiRequests).toEqual([]);
    expect(await context.cookies()).toEqual([]);
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  });
}

test('website footer links to the public privacy policy', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Footer legal links' })
    .getByRole('link', { name: 'Privacy Policy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
});
