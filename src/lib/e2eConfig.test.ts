/**
 * The end-to-end tests (playwright.config.ts) run in Chromium on any computer with `npm run test:e2e`.
 * WebKit, the Mac app's engine, is a separate download, so it runs on CI and when asked for.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** The browsers `playwright test` runs with these variables (the config reads them when it loads). */
async function e2eBrowsers(env: { CI?: string; PW_WEBKIT?: string }): Promise<(string | undefined)[]> {
  // GitHub sets CI on every job, this one too, so both are always set here.
  vi.stubEnv('CI', env.CI ?? '');
  vi.stubEnv('PW_WEBKIT', env.PW_WEBKIT ?? '');
  vi.resetModules();
  const { default: config } = await import('../../playwright.config.ts');
  return (config.projects ?? []).map((p) => p.name);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('end-to-end tests', () => {
  it('run in Chromium only by default, so `npm run test:e2e` needs no WebKit download', async () => {
    expect(await e2eBrowsers({})).toEqual(['chromium']);
  });

  it("add WebKit, the Mac app's engine, on CI and with `npm run test:e2e:all`", async () => {
    expect(await e2eBrowsers({ CI: 'true' })).toEqual(['chromium', 'webkit']);
    expect(await e2eBrowsers({ PW_WEBKIT: '1' })).toEqual(['chromium', 'webkit']);
    const scripts = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts;
    expect(scripts['test:e2e:all']).toBe('PW_WEBKIT=1 playwright test');
  });

  it('take any other yes for PW_WEBKIT too: PW_WEBKIT=true must not quietly run Chromium alone', async () => {
    for (const yes of ['true', 'TRUE', 'yes', ' 1 ']) expect(await e2eBrowsers({ PW_WEBKIT: yes }), `PW_WEBKIT=${yes}`).toEqual(['chromium', 'webkit']);
    // Off, as Playwright reads its own switches: empty, 0 or false (in any case).
    for (const no of ['', '0', 'false', 'False', ' FALSE ']) expect(await e2eBrowsers({ PW_WEBKIT: no }), `PW_WEBKIT=${no}`).toEqual(['chromium']);
  });
});
