import { expect, test } from '@playwright/test';

test('mobile navigation opens and shows sections', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Menú' }).click();
  await expect(page.getByRole('link', { name: 'Research Lab' })).toBeVisible();
  await page.getByRole('link', { name: 'Metodología' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Metodología');
});
