import { expect, test } from '@playwright/test';

test('deletes a browser guest, clears its drafts and waits for deliberate fresh onboarding', async ({
  page,
  context,
}) => {
  const signup = await context.request.post('/api/session');
  const previous = (await signup.json()) as { id: string; name: string };
  expect(previous.id).toBeTruthy();
  await page.goto('/');
  const profile = page.getByRole('button', { name: previous.name, exact: true });
  await expect(profile).toBeEnabled();
  await page.evaluate((id) => {
    localStorage.setItem(`brain.countDraft.${id}.old-match.1`, '8');
    localStorage.setItem('brain.unrelatedPreference', 'keep');
  }, previous.id);
  await profile.click();
  await page.getByRole('button', { name: 'Delete Account', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Permanently Delete Account' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete Account', exact: true }).click();
  await page.getByRole('button', { name: 'Permanently Delete Account' }).click();
  await expect(page.getByText('Your guest account was deleted.')).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === 'bb-session')).toBe(false);
  expect(
    await page.evaluate(
      (id) => localStorage.getItem(`brain.countDraft.${id}.old-match.1`),
      previous.id,
    ),
  ).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('brain.pendingGuestDeletion'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('brain.unrelatedPreference'))).toBe('keep');

  await page.reload();
  await expect(page.getByText('Your guest account was deleted.')).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === 'bb-session')).toBe(false);
  const replacement = page.waitForResponse(
    (response) => response.url().endsWith('/api/session') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Create Guest Profile' }).click();
  expect((await (await replacement).json()).id).not.toBe(previous.id);
  await expect(page.getByText('Your guest account was deleted.')).toHaveCount(0);
});
