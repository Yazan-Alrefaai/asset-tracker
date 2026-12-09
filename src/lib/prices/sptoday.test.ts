import { describe, expect, it } from 'vitest';
import { makeQuote } from './sources';
import { parseSpToday, readJsonAt, splitJumps } from './sptoday';

/** Builds a page shaped like sp-today's: data inside Next.js flight chunks, split mid-JSON. */
function fakePage(usdBuy: number, usdSell: number): string {
  const payload =
    '1:["$","div",null,{}]\n' +
    '2:{"cities":[{"slug":"damascus","name_en":"Syria - General","name_ar":"سوريا - عام"},{"slug":"alhasakah","name_en":"Al-Hasakah","name_ar":"الحسكة"}],' +
    `"rates":[{"code":"USD","slug":"us-dollar","name":"US Dollar","name_ar":"دولار أمريكي","symbol":"USD","flag":"🇺🇸","cities":{"damascus":{"buy":${usdBuy},"sell":${usdSell},"change":0},"alhasakah":{"buy":15150,"sell":15225,"change":0}},"updated_at":"2026-11-26T00:11:47+03:00"},` +
    '{"code":"EUR","cities":{"damascus":{"buy":16560,"sell":16750,"change":0.1}},"updated_at":"2026-11-26T00:11:47+03:00"}],' +
    '"gold":{"karats":[{"karat":"24K","cities":{"damascus":{"buy":1795000,"sell":1825000,"change":2.57}},"updated_at":"2026-11-26T10:16:03+03:00"},' +
    '{"karat":"21K","cities":{"damascus":{"buy":1555000,"sell":1585000,"change":2.3}},"updated_at":"2026-11-26T11:34:02+03:00"}],"ounce":{"price_usd":3561}}}';
  const cut = Math.floor(payload.length / 2);
  const chunk = (s: string) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`;
  return `<!doctype html><html><body><div>152.25</div>${chunk(payload.slice(0, cut))}${chunk(payload.slice(cut))}</body></html>`;
}

describe('sp-today parser', () => {
  it('reads old-pound numbers and converts them to new pounds', () => {
    const r = parseSpToday(fakePage(15225, 15275));
    expect(r.divisor).toBe(100);
    const usd = r.quotes.find((q) => q.key === 'syp:USD')!;
    expect(usd.bid).toBeCloseTo(152.25, 6);
    expect(usd.ask).toBeCloseTo(152.75, 6);
    expect(usd.asOf).toBe('2026-11-26T00:11:47+03:00');
    expect(r.quotes.find((q) => q.key === 'syp:EUR')!.bid).toBeCloseTo(165.6, 6);
    expect(r.quotes.find((q) => q.key === 'sygold:21K')!.bid).toBeCloseTo(15_550, 6);
  });

  it('keeps numbers that are already in new pounds', () => {
    const r = parseSpToday(fakePage(152.25, 152.75));
    expect(r.divisor).toBe(1);
    expect(r.quotes.find((q) => q.key === 'syp:USD')!.bid).toBeCloseTo(152.25, 6);
  });

  it('uses the chosen city, and falls back to the general rate', () => {
    expect(parseSpToday(fakePage(15225, 15275), 'alhasakah').quotes.find((q) => q.key === 'syp:USD')!.bid).toBeCloseTo(151.5, 6);
    expect(parseSpToday(fakePage(15225, 15275), 'nowhere').city).toBe('damascus');
  });

  it('lists the cities with their names', () => {
    const r = parseSpToday(fakePage(15225, 15275));
    expect(r.cities).toEqual([
      { slug: 'damascus', en: 'Syria - General', ar: 'سوريا - عام' },
      { slug: 'alhasakah', en: 'Al-Hasakah', ar: 'الحسكة' },
    ]);
  });

  it('fails clearly when the page has no rates', () => {
    expect(() => parseSpToday('<html>maintenance</html>')).toThrow(/rates not found/);
  });

  it('reads JSON that contains brackets inside strings', () => {
    const text = 'x:[{"a":"[not] {real}","b":[1,2]}] tail';
    expect(readJsonAt(text, 2)).toEqual([{ a: '[not] {real}', b: [1, 2] }]);
  });

  it('reads a page whose data is only escaped JSON, without flight chunks', () => {
    const data = '{"rates":[{"code":"USD","cities":{"damascus":{"buy":15225,"sell":15275,"change":0}}}]}';
    const r = parseSpToday(`<html><script>var d = ${JSON.stringify(data)};</script></html>`);
    expect(r.quotes.map((q) => [q.key, q.bid, q.ask])).toEqual([['syp:USD', 152.25, 152.75]]);
    expect(r.cities).toEqual([{ slug: 'damascus', en: 'damascus', ar: 'damascus' }]);
  });

  it('uses the first gold list when the page has two', () => {
    const karats = (buy: number) => `"karats":[{"karat":"21K","cities":{"damascus":{"buy":${buy},"sell":${buy + 30000}}}}]`;
    const payload = `{"rates":[{"code":"USD","cities":{"damascus":{"buy":15225,"sell":15275}}}],"gold":{${karats(1555000)}},"news":{${karats(9)}}}`;
    const page = `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;
    expect(parseSpToday(page).quotes.find((q) => q.key === 'sygold:21K')!.bid).toBe(15_550);
  });

  it('fails clearly when the data is not where it should be', () => {
    expect(() => parseSpToday('')).toThrow(/rates not found/);
    // The same data with its keys in another order is not read as rates.
    const reordered = '{"rates":[{"slug":"us-dollar","code":"USD","cities":{"damascus":{"buy":15225,"sell":15275}}}]}';
    expect(() => parseSpToday(`<script>self.__next_f.push([1,${JSON.stringify(reordered)}])</script>`)).toThrow(/rates not found/);
    // The chosen city has no dollar rate today: an error, not the rate of another city.
    const noRate = '{"rates":[{"code":"USD","cities":{"damascus":{"buy":15225,"sell":15275},"alhasakah":{"buy":null,"sell":null}}}]}';
    expect(() => parseSpToday(`<script>self.__next_f.push([1,${JSON.stringify(noRate)}])</script>`, 'alhasakah')).toThrow(/USD rate missing/);
  });
});

describe('sp-today prices that cannot be right', () => {
  const sp = (key: string, price: number) => makeQuote(key, price, 'SYP', 'sp-today.com', { bid: price });
  const saved = { 'syp:USD': sp('syp:USD', 152.5), 'syp:EUR': sp('syp:EUR', 165.9), 'sygold:21K': sp('sygold:21K', 15_550) };
  /** World prices, which no sp-today page can change: $3,600 an ounce of gold, 0.92 euros and 50 Egyptian pounds a dollar. */
  const world = {
    'metal:XAU': makeQuote('metal:XAU', 3600, 'USD', 'gold-api.com'),
    'fx:EUR': makeQuote('fx:EUR', 0.92, 'EUR', 'exchangerate-api.com'),
    'fx:EGP': makeQuote('fx:EGP', 50, 'EGP', 'exchangerate-api.com'),
  };
  const keys = (qs: { key: string }[]) => qs.map((q) => q.key);

  it('refuses a price 50 times higher or lower than the saved one (old and new pounds mixed up)', () => {
    const fresh = [sp('syp:USD', 153), sp('sygold:21K', 1_555_000), sp('syp:EUR', 1.66)];
    const r = splitJumps(fresh, saved, Date.now());
    expect(r.ok.map((q) => q.key)).toEqual(['syp:USD']);
    expect(r.refused.map((q) => q.key)).toEqual(['sygold:21K', 'syp:EUR']);
  });

  it('keeps a price seen for the first time, and real moves, even big ones', () => {
    const fresh = [sp('syp:USD', 305), sp('sygold:21K', 7_000), sp('sygold:18K', 13_300), sp('syp:TRY', 4.4)];
    expect(splitJumps(fresh, saved, Date.now())).toEqual({ ok: fresh, refused: [] });
    expect(splitJumps(fresh, {}, Date.now())).toEqual({ ok: fresh, refused: [] });
  });

  it('judges gold by the world gold price once it is known, so a wrong saved gold price cannot keep the right one out', () => {
    // 21K at 153 pounds a dollar: $3,600 ÷ 31.1 g × 21/24 × 153 ≈ 15,500 new pounds a gram.
    const right = [sp('syp:USD', 153), sp('sygold:21K', 15_550)];
    const wrongSaved = { ...world, 'syp:USD': sp('syp:USD', 153), 'sygold:21K': sp('sygold:21K', 1_555_000) };
    expect(splitJumps(right, wrongSaved, Date.now())).toEqual({ ok: right, refused: [] });
    // Half the page in old pounds is refused even the first time it is seen.
    expect(keys(splitJumps([sp('syp:USD', 153), sp('sygold:21K', 1_555_000)], world, Date.now()).refused)).toEqual(['sygold:21K']);
  });

  it('takes a currency back from a wrong saved price when world rates agree with the page, but never refuses one on world rates alone', () => {
    // 153 ÷ 0.92 ≈ 166 new pounds a euro.
    const wrongSaved = { ...world, 'syp:USD': sp('syp:USD', 153), 'syp:EUR': sp('syp:EUR', 16_630) };
    expect(splitJumps([sp('syp:USD', 153), sp('syp:EUR', 166)], wrongSaved, Date.now()).refused).toEqual([]);
    // Egyptian pounds quoted per 100 (153 ÷ 50 × 100 = 306) are kept, the first time and after.
    const per100 = [sp('syp:USD', 153), sp('syp:EGP', 306)];
    expect(splitJumps(per100, world, Date.now()).refused).toEqual([]);
    expect(splitJumps(per100, { ...world, 'syp:EGP': sp('syp:EGP', 300) }, Date.now()).refused).toEqual([]);
  });

  it('trusts a saved price for 12 hours only, so a wrong one cannot keep the page out for good', () => {
    const hoursOld = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    const wrongSaved = (h: number) => ({
      'syp:USD': { ...sp('syp:USD', 1.53), fetchedAt: hoursOld(h) },
      'sygold:21K': { ...sp('sygold:21K', 1_555_000), fetchedAt: hoursOld(h) },
    });
    const right = [sp('syp:USD', 153), sp('sygold:21K', 15_550)];
    expect(keys(splitJumps(right, wrongSaved(11), Date.now()).refused)).toEqual(['syp:USD', 'sygold:21K']);
    expect(splitJumps(right, wrongSaved(13), Date.now())).toEqual({ ok: right, refused: [] });
  });
});
