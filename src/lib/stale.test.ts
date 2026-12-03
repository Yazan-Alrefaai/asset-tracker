import { describe, expect, it } from 'vitest';
import { sourcesInUse, staleSources } from './stale';

const now = Date.parse('2026-12-03T12:00:00Z');
const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
const ok = { failures: 0 };
const failing = { failures: 2 };
const status = (over: Partial<Record<'metals' | 'syp' | 'crypto' | 'stocks', { failures: number }>>) => ({
  metals: ok,
  syp: ok,
  crypto: ok,
  stocks: ok,
  ...over,
});
const q = (key: string, h: number) => ({ key, fetchedAt: hoursAgo(h) });

describe('out-of-date prices', () => {
  it('warns when a source keeps failing and its prices are older than its limit', () => {
    const quotes = { a: q('metal:XAU', 4), b: q('metal:XAG', 5) };
    expect(staleSources(status({ metals: failing }), quotes, now)).toEqual([{ source: 'metals', fetchedAt: hoursAgo(4) }]);
  });

  it('does not warn on one failed fetch, e.g. right after the computer wakes up, before Wi-Fi is back', () => {
    const quotes = { a: q('metal:XAU', 9) };
    expect(staleSources(status({ metals: { failures: 1 } }), quotes, now)).toEqual([]);
    expect(staleSources(status({ metals: { failures: 2 } }), quotes, now)).toHaveLength(1);
  });

  it('does not warn for a short outage', () => {
    expect(staleSources(status({ metals: failing }), { a: q('metal:XAU', 1) }, now)).toEqual([]);
  });

  it('does not warn when the source answers, however old its own date (sp-today on a Friday)', () => {
    expect(staleSources(status({}), { a: q('syp:USD', 40), b: q('metal:XAU', 40) }, now)).toEqual([]);
  });

  it('gives the Syrian market a day, and counts its gold prices too', () => {
    expect(staleSources(status({ syp: failing }), { a: q('syp:USD', 20) }, now)).toEqual([]);
    expect(staleSources(status({ syp: failing }), { a: q('syp:USD', 30), b: q('sygold:21K', 26) }, now)).toEqual([{ source: 'syp', fetchedAt: hoursAgo(26) }]);
  });

  it('says nothing when there are no saved prices at all (first start offline)', () => {
    expect(staleSources(status({ metals: failing, crypto: failing }), {}, now)).toEqual([]);
  });

  it('lists the oldest first', () => {
    const quotes = { a: q('metal:XAU', 4), b: q('crypto:bitcoin', 9) };
    expect(staleSources(status({ metals: failing, crypto: failing }), quotes, now).map((s) => s.source)).toEqual(['crypto', 'metals']);
  });
});

describe('which sources the values depend on', () => {
  const a = (type: 'gold' | 'silver' | 'crypto' | 'stock' | 'cash' | 'manual', more: { archived?: boolean; useManualPrice?: boolean } = {}) => ({
    type,
    archived: false,
    useManualPrice: false,
    ...more,
  });

  it('always the Syrian market, the others only for assets valued with their live price', () => {
    expect([...sourcesInUse([])]).toEqual(['syp']);
    expect([...sourcesInUse([a('silver'), a('stock'), a('cash'), a('manual')])].sort()).toEqual(['metals', 'stocks', 'syp']);
  });

  it('not for archived assets or ones with a price typed by hand', () => {
    expect([...sourcesInUse([a('crypto', { archived: true }), a('gold', { useManualPrice: true })])]).toEqual(['syp']);
  });
});
