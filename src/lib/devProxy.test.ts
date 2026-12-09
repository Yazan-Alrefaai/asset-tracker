/**
 * The browser demo's dev proxy (the /__proxy middleware in vite.config.ts) must follow the desktop app's
 * rules for price requests. hosts.test.ts tests fetchPriceUrl on its own, and the end-to-end tests answer
 * /__proxy inside the browser, so this is the test that drives the middleware the dev server really uses.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../../vite.config.ts';

type Middleware = (req: unknown, res: unknown, next: (err?: unknown) => void) => unknown;

/** The /__proxy middleware that the dev-price-proxy plugin puts on the dev server. */
async function proxyMiddleware(): Promise<Middleware> {
  const plugins = ((config.plugins ?? []) as unknown[]).flat(Infinity) as { name?: string; configureServer?: unknown }[];
  const plugin = plugins.find((p) => p && p.name === 'dev-price-proxy');
  if (!plugin) throw new Error('vite.config.ts has no dev-price-proxy plugin');
  const hook = plugin.configureServer as Function | { handler: Function } | undefined;
  const configure = typeof hook === 'function' ? hook : hook?.handler;
  const mounted: { path: string; fn: Middleware }[] = [];
  const server = { middlewares: { use: (path: string, fn: Middleware) => mounted.push({ path, fn }) } };
  await configure?.call({}, server);
  expect(mounted.map((m) => m.path)).toEqual(['/__proxy']);
  return mounted[0].fn;
}

/** Asks the proxy for `url` the way the app does (/__proxy?url=…) and resolves with what it answered. */
async function askProxy(url: string, headers: Record<string, string> = {}) {
  const handler = await proxyMiddleware();
  return new Promise<{ status: number; type?: string; body: string }>((resolve, reject) => {
    const sent: Record<string, string> = {};
    const res = {
      statusCode: 200,
      setHeader: (name: string, value: string) => (sent[name.toLowerCase()] = value),
      end: (body?: unknown) => resolve({ status: res.statusCode, type: sent['content-type'], body: body === undefined ? '' : String(body) }),
    };
    // Connect strips the mount path, so the middleware sees "/?url=…".
    const req = { url: `/?url=${encodeURIComponent(url)}`, headers };
    Promise.resolve(handler(req, res, (err) => reject(err ?? new Error('the proxy passed the request on')))).catch(reject);
  });
}

/**
 * Stands in for the internet and lists every address contacted. Like the real fetch, it follows a
 * redirect wherever it points unless asked not to (redirect: 'manual').
 */
function fakeInternet(answer: (url: string) => Response): string[] {
  const contacted: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      let url = String(input);
      for (let hops = 0; hops <= 20; hops++) {
        contacted.push(url);
        const res = answer(url);
        const location = res.headers.get('location');
        if (init?.redirect === 'manual' || ![301, 302, 303, 307, 308].includes(res.status) || location === null) return res;
        url = new URL(location, url).href;
      }
      throw new TypeError('fetch failed: redirect count exceeded');
    }),
  );
  return contacted;
}

describe('the dev proxy in vite.config.ts (browser demo)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('hands a price answer to the browser as it came, and follows a redirect between price hosts', async () => {
    const contacted = fakeInternet((url) =>
      url.startsWith('https://query1.')
        ? new Response(null, { status: 302, headers: { location: 'https://query2.finance.yahoo.com/v8/finance/chart/SPY' } })
        : new Response('{"chart":{}}', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const res = await askProxy('https://query1.finance.yahoo.com/v8/finance/chart/SPY', { accept: 'application/json' });
    expect(res).toEqual({ status: 200, type: 'application/json', body: '{"chart":{}}' });
    expect(contacted).toEqual([
      'https://query1.finance.yahoo.com/v8/finance/chart/SPY',
      'https://query2.finance.yahoo.com/v8/finance/chart/SPY',
    ]);
  });

  it('answers 502 to a redirect off the price hosts and never contacts where it points', async () => {
    const contacted = fakeInternet((url) =>
      url.startsWith('https://sp-today.com/')
        ? new Response(null, { status: 302, headers: { location: 'http://192.168.1.1/' } })
        : new Response('router admin page', { status: 200, headers: { 'content-type': 'text/html' } }),
    );
    const res = await askProxy('https://sp-today.com/en');
    expect.soft(contacted).toEqual(['https://sp-today.com/en']);
    expect.soft(res.status).toBe(502);
  });

  it('answers 403 to an address the desktop app may not contact, without contacting it', async () => {
    const contacted = fakeInternet(() => new Response('{}', { status: 200 }));
    for (const url of ['http://localhost:1420/', 'https://192.168.1.1/', 'https://api.gold-api.com:8443/price/XAU']) {
      expect.soft((await askProxy(url)).status, url).toBe(403);
    }
    expect.soft(contacted).toEqual([]);
  });
});
