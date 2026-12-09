import { expect, test } from '@playwright/test';

test('first visit only restores, and a request to start fresh needs confirmation', async ({
  page,
  context,
}) => {
  const restore = page.waitForResponse(
    (response) => response.url().endsWith('/api/session') && response.request().method() === 'GET',
  );
  await page.goto('/');
  expect((await restore).status()).toBe(401);
  expect((await context.cookies()).find((cookie) => cookie.name === 'bb-session')).toBeUndefined();
  await expect(
    page.getByRole('navigation', { name: 'Before creating a guest account' }),
  ).toBeVisible();
  const signup = page.waitForResponse(
    (response) => response.url().endsWith('/api/session') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Create Guest Profile' }).click();
  expect((await signup).status()).toBe(200);
  await expect(
    page.getByRole('navigation', { name: 'Before creating a guest account' }),
  ).toHaveCount(0);

  await context.clearCookies();
  await page.reload();
  const fresh = page.getByRole('button', { name: 'Start Fresh' });
  await expect(fresh).toBeVisible();
  page.once('dialog', (dialog) => dialog.dismiss());
  await fresh.click();
  await expect(fresh).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await fresh.click();
  await expect(page.getByRole('button', { name: 'Create Guest Profile' })).toBeVisible();
  expect((await context.cookies()).find((cookie) => cookie.name === 'bb-session')).toBeUndefined();
});

test('reports a match opponent, blocks them and unblocks them from the profile', async ({
  page,
  context,
  browser,
}) => {
  const opponent = await browser.newContext();
  try {
    const guest = await context.request.post('/api/session');
    const profile = await guest.json();
    await opponent.request.post('http://localhost:3000/api/session');
    const created = await context.request.post('/api/matches', { data: { mode: 'challenge' } });
    const match = await created.json();
    const invite = match.inviteUrl.split('/').at(-1);
    await opponent.request.post(`http://localhost:3000/api/invitations/${invite}/claim`);
    await page.goto(`/match/${match.id}`);
    await page.getByText('Player safety', { exact: true }).click();
    await page.getByLabel('Report Player').selectOption('abuse');
    await page.getByRole('button', { name: 'Submit report' }).click();
    await expect(page.getByText('Report received.')).toBeVisible();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Block Player', exact: true }).click();
    await expect(page.getByText(/Player blocked/)).toBeVisible();
    await page.goto('/');
    await page.getByRole('button', { name: profile.name, exact: true }).click();
    await page.getByText('Blocked Players', { exact: true }).click();
    await page.getByRole('button', { name: 'Unblock' }).click();
    await expect(page.getByText('No blocked players.')).toBeVisible();
  } finally {
    await opponent.close();
  }
});
