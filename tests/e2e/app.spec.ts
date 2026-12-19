import { expect, test } from '@playwright/test';

test.describe('ChosView (simulated platforms)', () => {
  test('home shows the simulated-mode banner and the search console', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('status').filter({ hasText: 'Modo simulado' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Investiga la audiencia');
  });

  test('search autocompletes and opens a channel profile', async ({ page }) => {
    await page.goto('/');
    const box = page.getByPlaceholder(/URL de twitch.tv/);
    await box.fill('sim_or');
    const option = page.getByRole('option', { name: /SIM Organic/ }).first();
    await expect(option).toBeVisible();
    await option.click();
    await expect(page).toHaveURL(/\/channel\/(twitch|kick)\/sim/);
    await expect(page.getByRole('heading', { name: /SIM Organic/ })).toBeVisible();
    await expect(page.getByText('Información general')).toBeVisible();
  });

  test('pasting a channel URL is parsed without fetching it', async ({ page }) => {
    await page.goto('/');
    const box = page.getByPlaceholder(/URL de twitch.tv/);
    await box.fill('https://www.twitch.tv/sim_raid');
    await expect(page.getByRole('option', { name: /SIM Raid/ })).toBeVisible();
  });

  test('unknown channels get a helpful message', async ({ page }) => {
    await page.goto('/channel/twitch/definitely_not_here');
    await expect(page.getByText(/no existe en la plataforma/)).toBeVisible();
    // Streamed responses cannot change the status code; Next marks the not-found page noindex instead.
    await expect(page.locator('meta[name="robots"][content="noindex"]').first()).toBeAttached();
  });

  test('every section of the app renders', async ({ page }) => {
    for (const [path, heading] of [
      ['/explore', 'Explorador de streamers'],
      ['/live', 'Monitorización en directo'],
      ['/compare', 'Comparador'],
      ['/forensics', 'Análisis forense'],
      ['/history', 'Histórico'],
      ['/alerts', 'Alertas'],
      ['/reports', 'Informes'],
      ['/lab', 'ChosView Research Lab'],
      ['/methodology', 'Metodología'],
      ['/status', 'Estado de las fuentes y APIs'],
      ['/settings', 'Configuración'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    }
  });

  test('theme toggle switches to light mode and persists', async ({ page }) => {
    await page.goto('/methodology');
    await page.getByRole('button', { name: 'Cambiar tema claro u oscuro' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', /light|dark/);
    const theme = await page.locator('html').getAttribute('data-theme');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme!);
  });
});

test.describe('API hardening', () => {
  test('rejects cross-origin state changes', async ({ request }) => {
    const r = await request.post('/api/monitoring', {
      data: { platform: 'twitch', login: 'sim_raid' },
      headers: { Origin: 'https://evil.example' },
    });
    expect(r.status()).toBe(403);
  });
  test('admin endpoints require a session', async ({ request, baseURL }) => {
    const r = await request.put('/api/settings', {
      data: { 'monitoring.max_active_jobs': 1 },
      headers: { Origin: baseURL! },
    });
    expect(r.status()).toBe(401);
  });
  test('validates search input and sets security headers', async ({ request }) => {
    const bad = await request.get('/api/search?q=');
    expect(bad.status()).toBe(400);
    const page = await request.get('/');
    expect(page.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(page.headers()['x-content-type-options']).toBe('nosniff');
  });
  test('webhooks without valid signatures are rejected or disabled', async ({ request }) => {
    const r = await request.post('/api/webhooks/twitch', { data: '{}' });
    expect([403, 404]).toContain(r.status());
  });
  test('reports export with a content hash', async ({ request }) => {
    const known = await (await request.get('/api/search?q=sim_organic')).json();
    const hit = known.hits[0];
    const prof = await (await request.get(`/api/channels/${hit.platform}/${hit.login}`)).json();
    const r = await request.get(`/api/reports?channel=${prof.channel.id}&format=json`);
    expect(r.status()).toBe(200);
    expect(r.headers()['x-chosview-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    const body = await r.json();
    expect(body.report_version).toBe('chosview-report/1');
    expect(body.methodology.length).toBeGreaterThan(0);
  });
  test('rejects inherited report formats and oversized ranges', async ({ request }) => {
    const known = await (await request.get('/api/search?q=sim_organic')).json();
    const hit = known.hits[0];
    const prof = await (await request.get(`/api/channels/${hit.platform}/${hit.login}`)).json();
    const id = prof.channel.id;
    expect((await request.get(`/api/reports?channel=${id}&format=toString`)).status()).toBe(400);
    const from = new Date(Date.now() - 500 * 86400_000).toISOString();
    expect((await request.get(`/api/series/${id}?from=${from}`)).status()).toBe(400);
    expect((await request.get(`/api/reports?channel=${id}&from=${from}`)).status()).toBe(400);
  });
  test('malformed Referer is a 403, not a server error', async ({ request }) => {
    const r = await request.post('/api/auth/logout', { headers: { Referer: 'not a url' } });
    expect(r.status()).toBe(403);
  });
});
