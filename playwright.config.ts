import { defineConfig } from '@playwright/test';

/** End-to-end tests: the browser demo (`npm run dev`) driven like a user, with fixed prices. */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:1421',
    viewport: { width: 1280, height: 840 },
    locale: 'en-US',
    timezoneId: 'Asia/Damascus',
    colorScheme: 'dark',
    // No animations: tests (and contrast checks) see the final state, never a fade in progress.
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  webServer: {
    // Its own port, so it never collides with a dev server already running on 1420.
    command: 'npx vite --port 1421 --strictPort',
    url: 'http://localhost:1421',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
