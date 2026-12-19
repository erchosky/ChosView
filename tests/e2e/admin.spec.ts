import { expect, test } from '@playwright/test';

const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'e2e-admin-password-123';

test.describe('operator flow', () => {
  test('login, atomic settings update, param validation, logout', async ({ request, baseURL }) => {
    const headers = { Origin: baseURL!, 'Content-Type': 'application/json' };
    const login = await request.post('/api/auth/login', {
      headers,
      data: { username: 'admin', password: PASSWORD },
    });
    expect(login.status(), 'set E2E_ADMIN_PASSWORD to the server operator password').toBe(200);
    const { csrf } = (await login.json()) as { csrf: string };
    const admin = { ...headers, 'x-chosview-csrf': csrf };

    // Missing CSRF token is rejected even with a valid session.
    expect(
      (
        await request.put('/api/settings', { headers, data: { 'analysis.live_interval_minutes': 20 } })
      ).status(),
    ).toBe(403);

    // One invalid key rejects the whole update: nothing is applied.
    const before = await request.put('/api/settings', {
      headers: admin,
      data: { 'analysis.live_interval_minutes': 15 },
    });
    expect(before.status()).toBe(200);
    const bad = await request.put('/api/settings', {
      headers: admin,
      data: { 'analysis.live_interval_minutes': 30, 'monitoring.max_active_jobs': -5 },
    });
    expect(bad.status()).toBe(400);
    const now = (await (await request.put('/api/settings', { headers: admin, data: {} })).json()) as {
      settings: Record<string, number>;
    };
    expect(now.settings['analysis.live_interval_minutes']).toBe(15);

    // Malformed ids are a 400, not a database error.
    expect((await request.delete('/api/watchlist/not-a-uuid', { headers: admin })).status()).toBe(400);
    expect((await request.post('/api/alerts/not-a-uuid', { headers: admin, data: {} })).status()).toBe(400);

    expect((await request.post('/api/auth/logout', { headers, data: {} })).status()).toBe(200);
    expect((await request.put('/api/settings', { headers: admin, data: {} })).status()).toBe(401);
  });
});
