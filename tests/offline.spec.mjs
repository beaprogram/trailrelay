import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test('offline browser save survives reload, uploads JPEG and synchronizes to a second client', async ({page, browser}) => {
  const route = 'http://127.0.0.1:8056/**';
  await page.route(route, request => request.abort());
  await page.goto('/');
  const title = 'Trail washout ' + Date.now();
  await page.getByRole('button', {name:'New observation'}).click();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Field notes').fill('Loose gravel near the water.');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name:'Attach photo'}).click();
  await (await chooser).setFiles(fileURLToPath(new URL('fixtures/observation.jpg', import.meta.url)));
  await expect(page.getByRole('button', {name:'Change photo'})).toBeVisible();
  await page.getByRole('button', {name:'Save to device'}).click();
  await expect(page.getByText('Saved on this device.')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', {name:title})).toBeVisible();
  await expect(page.getByText(/Waiting to sync/)).toBeVisible();
  await page.getByRole('button', {name:'Sync now'}).click();
  await expect(page.getByText(/still on this device/)).toBeVisible();

  await page.unroute(route);
  await page.getByRole('button', {name:'Sync now'}).click();
  await expect(page.getByText('Saved observations synced.')).toBeVisible();

  const context = await browser.newContext();
  try {
    const second = await context.newPage();
    await second.goto('http://127.0.0.1:8057');
    await second.getByRole('button', {name:'Sync now'}).click();
    const observation = second.getByRole('heading', {name:title});
    await expect(observation).toBeVisible();
    await expect(observation.locator('..').getByLabel('Attached trail photo')).toBeVisible();
  } finally { await context.close(); }
});

test('two clients preserve both edits and sync the selected conflict resolution', async ({page, browser}) => {
  const title = 'Conflicting rail ' + Date.now();
  const card = (client, name) => client.getByRole('heading', { name, exact: true }).locator('..');
  const syncNow = client => client.getByRole('button', { name: 'Sync now' }).click();
  const edit = async (client, from, to) => {
    await card(client, from).getByRole('button', { name: 'Edit observation' }).click();
    await client.getByLabel('Title').fill(to);
    await client.getByRole('button', { name: 'Save to device' }).click();
  };
  await page.goto('/');
  await page.getByRole('button', { name: 'New observation' }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Save to device' }).click();
  await syncNow(page);
  await expect(card(page, title).getByText(/Synced/)).toBeVisible();

  const context = await browser.newContext();
  try {
    const second = await context.newPage();
    await second.goto('http://127.0.0.1:8057');
    await syncNow(second);
    await expect(card(second, title)).toBeVisible();
    await edit(page, title, title + ' local');
    await edit(second, title, title + ' shared');
    await syncNow(second);
    await expect(card(second, title + ' shared').getByText(/Synced/)).toBeVisible();
    await syncNow(page);
    const conflicted = card(page, title + ' local');
    await expect(conflicted.getByText(/Needs a decision/)).toBeVisible();
    await expect(conflicted.getByText(new RegExp(title + ' shared'))).toBeVisible();
    await conflicted.getByRole('button', { name: 'Keep mine' }).click();
    await syncNow(page);
    await expect(card(page, title + ' local').getByText(/Synced/)).toBeVisible();
    await syncNow(second);
    await expect(card(second, title + ' local')).toBeVisible();
  } finally { await context.close(); }
});
