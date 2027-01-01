import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/support/global-setup.ts',
  timeout: 120_000,
  // Every test signs up its own users, and tests that check partners use a district of their own.
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS ?? 2),
  retries: 0, // a flaky E2E is a finding, not noise to retry away
  // On GitHub Actions failures are also annotated on the run and the PR.
  reporter: process.env.CI
    ? [['github'], ['list'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    // Every test pays for recording, also when it passes. Video and the trace's film strip took about 30% of
    // the CPU, which the CI runner lacks. The trace still holds the page at each step.
    trace: { mode: 'retain-on-failure', screenshots: false, snapshots: true, sources: true },
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
