import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_USER_AGENT, MAX_REDIRECTS, PRICE_HOSTS, fetchPriceUrl, isPriceUrl } from './hosts';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('price hosts', () => {
  it('are the same in the browser demo and in the desktop app allow-list', () => {
    const caps = JSON.parse(read('src-tauri/capabilities/default.json'));
    const http = caps.permissions.find((p: { identifier?: string }) => p.identifier === 'http:default');
    const allowed = http.allow.map((a: { url: string }) => a.url).sort();
    expect(allowed).toEqual(PRICE_HOSTS.map((h) => `https://${h}/*`).sort());
  });

  it('are checked on every redirect in the desktop app, not only on the first URL', () => {
    // Without scopeRedirects, tauri-plugin-http checks only the URL that was asked and then follows up to
    // 10 redirects anywhere (localhost, the home network, any server). The plugin refuses a key it does not
    // know, and then the app does not open at all, so the whole block is pinned, not just the flag.
    const tauri = JSON.parse(read('src-tauri/tauri.conf.json'));
    expect(tauri.plugins?.http).toEqual({ scopeRedirects: true });
  });
});

describe('price URLs', () => {
  it('are https addresses on the price hosts', () => {
    expect(isPriceUrl(new URL('https://api.gold-api.com/price/XAU'))).toBe(true);
    expect(isPriceUrl(new URL('https://SP-TODAY.com/en'))).toBe(true); // host names are not case-sensitive
    expect(isPriceUrl(new URL('https://api.coingecko.com:443/api/v3/ping'))).toBe(true); // 443 is https's own port
  });

  it('are never plain http, another port, another host or a look-alike name', () => {
    for (const url of [
      'http://api.gold-api.com/price/XAU',
      'https://api.gold-api.com:8443/price/XAU',
      'https://gold-api.com/price/XAU',
      'https://api.gold-api.com.example.com/price/XAU',
      'https://api.gold-api.com./price/XAU',
      'https://example.com/?url=https://api.gold-api.com/price/XAU',
      'https://192.168.1.1/',
    ]) {
      expect(isPriceUrl(new URL(url)), url).toBe(false);
    }
  });
});

/** Stands in for the network: answers every request with `answer(url)` and keeps a list of what was asked. */
function fakeNetwork(answer: (url: string) => Response) {
  const asked: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      asked.push({ url: String(input), init });
      return answer(String(input));
    }),
  );
  return asked;
}

const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });
const json = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/json' } });

describe('price requests through the browser demo proxy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follow a redirect to another price host, sending the app user agent each time', async () => {
    const asked = fakeNetwork((url) =>
      url.startsWith('https://query1.') ? redirect('https://query2.finance.yahoo.com/v8/finance/chart/SPY') : json('{"chart":{}}'),
    );
    const res = await fetchPriceUrl(new URL('https://query1.finance.yahoo.com/v8/finance/chart/SPY'), 'application/json');
    expect(await res.text()).toBe('{"chart":{}}');
    expect(asked.map((a) => a.url)).toEqual([
      'https://query1.finance.yahoo.com/v8/finance/chart/SPY',
      'https://query2.finance.yahoo.com/v8/finance/chart/SPY',
    ]);
    // 'manual' is what keeps fetch from following a redirect on its own, before it has been checked.
    for (const a of asked) {
      expect(a.init).toMatchObject({ redirect: 'manual', headers: { 'user-agent': APP_USER_AGENT, accept: 'application/json' } });
    }
  });

  it('read a relative redirect against the URL that was asked', async () => {
    const asked = fakeNetwork((url) => (url.endsWith('/v1/latest') ? redirect('/v2/latest', 301) : json('{"rates":{}}')));
    const res = await fetchPriceUrl(new URL('https://api.frankfurter.dev/v1/latest'));
    expect(res.status).toBe(200);
    expect(asked.map((a) => a.url)).toEqual(['https://api.frankfurter.dev/v1/latest', 'https://api.frankfurter.dev/v2/latest']);
  });

  it('never contact an address that a redirect off the price hosts points to', async () => {
    const asked = fakeNetwork(() => redirect('http://192.168.1.1/reboot'));
    await expect(fetchPriceUrl(new URL('https://sp-today.com/en'))).rejects.toThrow('not allowed');
    expect(asked.map((a) => a.url)).toEqual(['https://sp-today.com/en']);
  });

  it('never contact an address off the price hosts, even when it is the one asked for', async () => {
    const asked = fakeNetwork(() => json('{}'));
    await expect(fetchPriceUrl(new URL('http://localhost:1420/'))).rejects.toThrow('not allowed');
    expect(asked).toHaveLength(0);
  });

  it('refuse a redirect to plain http or to another port, even on the same host', async () => {
    for (const location of ['http://api.gold-api.com/price/XAU', 'https://api.gold-api.com:8443/price/XAU']) {
      const asked = fakeNetwork(() => redirect(location, 307));
      await expect(fetchPriceUrl(new URL('https://api.gold-api.com/price/XAU'))).rejects.toThrow('not allowed');
      expect(asked).toHaveLength(1);
    }
  });

  it('follow 10 redirects in a row and give up at the 11th, like the desktop app', async () => {
    const hop = (n: number) => `https://api.binance.com/api/v3/ticker/price?hop=${n}`;
    const hopOf = (url: string) => Number(new URL(url).searchParams.get('hop'));

    let asked = fakeNetwork((url) => (hopOf(url) < MAX_REDIRECTS ? redirect(hop(hopOf(url) + 1)) : json('[]')));
    expect((await fetchPriceUrl(new URL(hop(0)))).status).toBe(200);
    expect(asked).toHaveLength(MAX_REDIRECTS + 1);

    asked = fakeNetwork((url) => redirect(hop(hopOf(url) + 1)));
    await expect(fetchPriceUrl(new URL(hop(0)))).rejects.toThrow('too many redirects');
    expect(asked).toHaveLength(MAX_REDIRECTS + 1);
  });

  it('hand back answers that are not redirects to follow as they are', async () => {
    const answers = [
      json('{"error":"not found"}', 404),
      new Response(null, { status: 304, headers: { location: 'https://api.coingecko.com/elsewhere' } }),
      new Response(null, { status: 302 }), // no Location
      redirect('https://[not a host'), // a Location that is not a URL: kept, as the desktop app's client does
    ];
    for (const answer of answers) {
      const asked = fakeNetwork(() => answer);
      expect(await fetchPriceUrl(new URL('https://api.coingecko.com/api/v3/simple/price'))).toBe(answer);
      expect(asked).toHaveLength(1);
    }
  });
});
