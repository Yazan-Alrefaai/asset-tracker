import { defineConfig } from '@playwright/test';

/**
 * PW_WEBKIT=1 or any other value but 0 and false, as Playwright reads its own switches (here in any case).
 * Only "1" used to count, so PW_WEBKIT=true ran Chromium alone and still looked like a full run.
 */
const webkitAskedFor = !['', '0', 'false'].includes((process.env.PW_WEBKIT ?? '').trim().toLowerCase());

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
  // Windows runs the app in WebView2 (Chromium), the Mac in WKWebView (WebKit). `npm run test:e2e` runs
  // Chromium only, so it works with just that browser installed. WebKit joins on CI (each CI job picks one
  // engine with --project) and with PW_WEBKIT=1, as in `npm run test:e2e:all` (`npx playwright install webkit` once).
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    ...(process.env.CI || webkitAskedFor ? [{ name: 'webkit', use: { browserName: 'webkit' as const } }] : []),
  ],
  webServer: {
    // Its own port, so it never collides with a dev server already running on 1420.
    command: 'npx vite --port 1421 --strictPort',
    url: 'http://localhost:1421',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
