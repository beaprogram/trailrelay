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
