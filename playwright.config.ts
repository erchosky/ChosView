import { defineConfig, devices } from '@playwright/test';

/**
 * E2E tests run against a web server in SIMULATED mode (no real credentials) and a dedicated
 * database. Start the stack first (see docs/testing.md) or let `webServer` start Next.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /responsive\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /responsive\.spec\.ts/ },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'pnpm --filter @chosview/web dev',
        url: 'http://localhost:3000/api/health',
        reuseExistingServer: true,
        timeout: 120_000,
        env: {
          DATABASE_URL:
            process.env.E2E_DATABASE_URL ??
            'postgres://chosview:chosview_dev_only@localhost:5432/chosview_sim',
          CHOSVIEW_SIMULATED_PLATFORMS: 'true',
          CHOSVIEW_HASH_SALT: 'e2e-salt-0123456789abcdef',
          CHOSVIEW_ADMIN_PASSWORD: 'e2e-admin-password-123',
        },
      },
});
