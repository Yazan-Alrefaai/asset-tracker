import { describe, expect, it } from 'vitest';
import { computeHolding } from './calc/portfolio';
import { unitValue } from './calc/valuation';
import { karatLabel } from './catalog';
import { fmtMoney, fmtMonth, fmtNum, fmtPct, moneySign, numberAsRead, parseNum, pctSign, priceAxis, toInput, zeroIfNoise } from './format';
import { asset, market, tx } from './test-fixtures';

const LRI = '⁦';
const PDI = '⁩';

describe('parseNum', () => {
  it('reads normal and grouped numbers', () => {
    expect(parseNum('1234.5')).toBe(1234.5);
    expect(parseNum('1,234.5')).toBe(1234.5);
    expect(parseNum(' 15 225 ')).toBe(15225);
    expect(parseNum('.5')).toBe(0.5);
  });

  it('reads Arabic digits and the Arabic decimal point', () => {
    expect(parseNum('١٥٢٫٧٥')).toBe(152.75);
    expect(parseNum('١٬٢٣٤')).toBe(1234);
    expect(parseNum('۱۲۳')).toBe(123);
  });

  it('rejects text that is not a number', () => {
    expect(parseNum('')).toBeNull();
    expect(parseNum('abc')).toBeNull();
    expect(parseNum('1.2.3')).toBeNull();
  });

  it('reads a comma as a thousands separator only where it really groups thousands, otherwise as the decimal point', () => {
    const table: [typed: string, read: number | null][] = [
      // A decimal comma, as people write by hand and on European keyboards: never 10 to 100 times bigger.
      ['2,5', 2.5],
      ['0,5', 0.5],
      ['1,23', 1.23],
      ['1,5', 1.5],
      ['-2,5', -2.5],
      [',5', 0.5],
      ['5,', 5],
      ['1234,5', 1234.5],
      // Three digits after the comma, but no number is grouped as "0,500" or "1234,567": decimals too.
      ['0,500', 0.5],
      ['1234,567', 1234.567],
      // Real thousands separators.
      ['2,500', 2500],
      ['12,345.6', 12345.6],
      ['1,234,567.89', 1234567.89],
      ['-1,234', -1234],
      ['2,500,000', 2_500_000],
      // The Arabic comma, the Arabic decimal point and the Arabic thousands separator, with Arabic or Persian digits.
      ['٢،٥', 2.5],
      ['2،5', 2.5],
      ['٢٫٥', 2.5],
      ['۲٫۵', 2.5],
      ['١٬٠٥٠٫٥', 1050.5],
      ['٢٬٥', 2.5],
      // Spaces and apostrophes group digits, as before.
      ['1 234,5', 1234.5],
      ["1'234.5", 1234.5],
      // Mixed or broken grouping is refused, so the field asks for a number instead of guessing.
      ['1.234,56', null],
      ['1,2,3', null],
      ['12,34,567', null],
      ['1,234,5', null],
      ['2,5.5', null],
      [',', null],
    ];
    for (const [typed, read] of table) expect(parseNum(typed), typed).toBe(read);
  });
});

describe('numberAsRead', () => {
  it('shows a number typed with separators or Arabic digits as it is read, in plain digits', () => {
    const table: [typed: string, shown: string | null][] = [
      ['٢٫٥', '2.5'],
      ['۲٫۵', '2.5'],
      ['2,5', '2.5'],
      ['2,500', '2500'],
      ['1,234,567.89', '1234567.89'],
      ['١٥٠٠٠٠٠', '1500000'],
      ['15 225', '15225'],
      ['0,500', '0.5'],
      ['٫٥', '0.5'],
      ['٠٠٧', '7'],
      ['-2,5', '-2.5'],
      ['0,00000001', '0.00000001'],
      // Nothing to show: a plain number already says what it is, and text that is not a number gets the field's error.
      ['2.5', null],
      ['2500', null],
      ['-3', null],
      ['.5', null],
      ['  42  ', null],
      ['', null],
      ['1,2,3', null],
      ['١،٢،٣', null],
      ['abc', null],
    ];
    for (const [typed, shown] of table) expect(numberAsRead(typed), typed).toBe(shown);
  });

  it('always shows the very number that is saved', () => {
    for (const typed of ['٢٫٥', '2,5', '2,500', '0,500', '١٬٠٥٠٫٥', '1 234,5', "1'234.5", '٫٥', '5,', '0,00000001', '-٠٫٢٥']) {
      expect(Number(numberAsRead(typed)), typed).toBe(parseNum(typed));
    }
  });
});

describe('formatting', () => {
  it('formats money with sensible decimals', () => {
    expect(fmtMoney(1234.5, 'USD', 'en')).toBe('$1,234.50');
    expect(fmtMoney(152_250, 'SYP', 'en')).toMatch(/152,250/);
    expect(fmtMoney(null, 'USD', 'en')).toBe('—');
  });

  it('keeps Western digits in Arabic', () => {
    expect(fmtMoney(1234.5, 'USD', 'ar')).toMatch(/1,234\.50/);
  });

  it('trims float noise for inputs', () => {
    expect(toInput(0.1 + 0.2)).toBe('0.3');
    expect(toInput(null)).toBe('');
  });

  it('names standard karats only', () => {
    expect(karatLabel(0.875)).toBe('21K');
    expect(karatLabel(1)).toBe('24K');
    expect(karatLabel(0.9999)).toBe('24K');
    expect(karatLabel(0.8)).toBeNull();
  });
});

describe('fmtMonth', () => {
  it('names a month in English and Arabic', () => {
    expect(fmtMonth('2026-11', 'en')).toBe('November 2026');
    expect(fmtMonth('2026-11', 'en', 'short')).toBe('Nov 26');
    expect(fmtMonth('2026-01', 'ar')).toContain('2026');
  });

  it('returns broken keys unchanged', () => {
    expect(fmtMonth('soon', 'en')).toBe('soon');
  });
});

describe('Syrian pound amounts', () => {
  it('shows zero without decimals', () => {
    expect(fmtMoney(0, 'SYP', 'en')).toBe('SYP 0');
    expect(fmtMoney(152.5, 'SYP', 'en')).toBe('SYP 152.50');
    expect(fmtMoney(15_550, 'SYP', 'en')).toBe('SYP 15,550');
  });
});

describe('tiny amounts and float noise', () => {
  it('shows sub-cent prices with three significant digits instead of zero', () => {
    // Shiba Inu (in the coin list) at $0.0000125 is 0.00190625 pounds at 152.5.
    const u = unitValue(asset({ type: 'crypto', symbol: 'shiba-inu' }), market({ crypto: { 'shiba-inu': 0.0000125 } }));
    expect(fmtMoney(u.usd, 'USD', 'en')).toBe('$0.0000125');
    expect(fmtMoney(u.syp, 'SYP', 'en')).toBe('SYP 0.00191');
    expect(fmtMoney(u.syp, 'SYP', 'ar')).toBe(`${LRI}0.00191${PDI} ل.س`);
    // A line 2% above today's price must not read the same as the price.
    expect(fmtMoney(0.0000204, 'USD', 'en')).toBe('$0.0000204');
    expect(fmtMoney(0.00002, 'USD', 'en')).toBe('$0.0000200');
    expect(fmtMoney(0.5, 'SYP', 'en')).toBe('SYP 0.500');
  });

  it('keeps the usual decimals for ordinary amounts', () => {
    expect(fmtMoney(0.5, 'USD', 'en')).toBe('$0.5000');
    expect(fmtMoney(0.004, 'USD', 'en')).toBe('$0.004000');
    expect(fmtMoney(152.5, 'SYP', 'en')).toBe('SYP 152.50');
  });

  it('prints float noise as a plain zero, without a plus or a minus', () => {
    // 250 dollars bought at 131.30 pounds: 250 × 131.3 ÷ 131.3 is not exactly 250.
    const usd = asset({ type: 'cash', symbol: 'USD' });
    const h = computeHolding(usd, [tx(usd, { quantity: 250, price: 131.3, currency: 'SYP', usdRate: 131.3, sypRate: 131.3 })], market());
    expect(h.pnlUsd).not.toBe(0);
    expect(fmtMoney(h.pnlUsd, 'USD', 'en', { sign: true })).toBe('$0.00');
    expect(fmtMoney(-2.8e-14, 'USD', 'en', { sign: true })).toBe('$0.00');
    // Pound amounts are bigger, and so is their noise (1 BTC bought at the live price: about 2e-9 pounds).
    expect(fmtMoney(1.9e-9, 'SYP', 'en', { sign: true })).toBe('SYP 0');
    expect(fmtMoney(-1.9e-9, 'SYP', 'ar', { sign: true })).toBe(`${LRI}0${PDI} ل.س`);
  });

  it('drops the sign of an amount that rounds to zero at the decimals asked for', () => {
    expect(fmtMoney(0.004, 'USD', 'en', { sign: true, decimals: 2 })).toBe('$0.00');
    expect(fmtMoney(0.006, 'USD', 'en', { sign: true, decimals: 2 })).toBe('+$0.01');
    expect(fmtMoney(-0.04, 'USD', 'en', { sign: true, compact: true })).toBe('$0');
  });

  it('reads the sign of an amount the way it prints', () => {
    expect(moneySign(12.4, 'USD')).toBe(1);
    expect(moneySign(-0.0000625, 'USD')).toBe(-1);
    expect(moneySign(2.8e-14, 'USD')).toBe(0);
    expect(moneySign(-1.9e-9, 'SYP')).toBe(0);
    expect(moneySign(0.004, 'USD', { decimals: 2 })).toBe(0);
    expect(moneySign(null, 'USD')).toBe(0);
    expect(moneySign(Number.NaN, 'USD')).toBe(0);
  });

  it('reads the sign of a percentage the way it prints', () => {
    expect(pctSign(0.031)).toBe(1);
    expect(pctSign(-0.0001)).toBe(-1); // -0.01%
    // A price that moved 0.004% in a day reads "0.00%" either way.
    expect(pctSign(0.00004)).toBe(0);
    expect(pctSign(-0.00004)).toBe(0);
    expect(pctSign(null)).toBe(0);
    expect(pctSign(Number.NaN)).toBe(0);
    expect(pctSign(Infinity)).toBe(0);
    // Always the sign fmtPct prints, on both sides of where it starts to round to zero and of where it
    // goes from 2 decimals to 1, in both languages.
    const values = [0, -0, 1e-16, -1e-16, 0.00004, -0.00004, 0.00005, -0.00005, 0.00006, -0.00006, 0.0999, 0.09995, -0.09995, 0.1, 12.5];
    for (const v of values) {
      for (const lang of ['en', 'ar'] as const) {
        const shown = fmtPct(v, lang);
        expect(pctSign(v), `${v} reads ${shown} (${lang})`).toBe(!/[1-9]/.test(shown) ? 0 : /[-−]/.test(shown) ? -1 : 1);
      }
    }
  });

  it('drops a result under a billionth of the amounts it was worked out from, however big they are', () => {
    // Ten lots of 300,000 dollars sold back at the 160.2 pounds they cost: 1.2e-7 pounds of rounding.
    expect(zeroIfNoise(1.1920928955078125e-7, 4.806e8)).toBe(0);
    expect(zeroIfNoise(-1.1920928955078125e-7, 4.806e8)).toBe(0);
    // Real money stays, down to well under a pound on that size.
    expect(zeroIfNoise(3000, 4.806e8)).toBe(3000);
    expect(zeroIfNoise(-0.5, 4.806e8)).toBe(-0.5);
    expect(zeroIfNoise(0.01, 3.75e6)).toBe(0.01);
    expect(zeroIfNoise(0, 0)).toBe(0);
    expect(zeroIfNoise(5, 0)).toBe(5);
  });

  it('picks the decimals for the amount as it reads, so 999.996 pounds look like 1,000', () => {
    expect(fmtMoney(999.996, 'SYP', 'en')).toBe('SYP 1,000');
    expect(fmtMoney(0.99999, 'USD', 'en')).toBe('$1.00');
  });

  it('formats an edge table of tiny, huge and broken values', () => {
    for (const [v, cur, want] of [
      [0, 'USD', '$0.00'],
      [-0, 'USD', '$0.00'],
      [0, 'SYP', 'SYP 0'],
      [-0, 'SYP', 'SYP 0'],
      [1e-300, 'USD', '$0.00'],
      [2e-9, 'USD', '$0.00000000200'],
      [2e-7, 'SYP', 'SYP 0.000000200'],
      [-0.0000625, 'USD', '-$0.0000625'],
      [1e15, 'USD', '$1,000,000,000,000,000.00'],
      [1e21, 'SYP', 'SYP 1,000,000,000,000,000,000,000'],
      [Number.NaN, 'USD', '—'],
      [Infinity, 'USD', '—'],
      [-Infinity, 'SYP', '—'],
    ] as const) {
      expect(fmtMoney(v, cur, 'en'), `fmtMoney(${v}, ${cur})`).toBe(want);
    }
    for (const [v, want] of [
      [-0, '0'],
      [-0.001, '0'],
      [0.004, '0'],
      [-1.5, '-1.5'],
      [1e21, '1,000,000,000,000,000,000,000'],
      [Number.NaN, '—'],
      [-Infinity, '—'],
    ] as const) {
      expect(fmtNum(v, 'en'), `fmtNum(${v})`).toBe(want);
    }
  });

  it('never lets NaN, Infinity, an exponent or a negative zero reach the screen', () => {
    const values = [0, -0, 1e-14, -1e-14, 1e-300, 2e-9, 0.0000125, -0.001, -0.004, 1e15, 1e21, 1.7e308, Number.NaN, Infinity, -Infinity];
    const shown: string[] = [];
    for (const v of values) {
      for (const lang of ['en', 'ar'] as const) {
        for (const cur of ['USD', 'SYP', 'EUR']) {
          shown.push(fmtMoney(v, cur, lang), fmtMoney(v, cur, lang, { sign: true }), fmtMoney(v, cur, lang, { compact: true }));
        }
        shown.push(fmtNum(v, lang), fmtNum(v, lang, 8, 2), fmtPct(v, lang), fmtPct(v, lang, false));
      }
    }
    for (const s of shown) {
      expect(s).not.toMatch(/NaN|Infinity|∞|\de[-+]?\d/);
      // Nothing that reads as zero carries a minus sign ("-0", "-$0.00", "-0.00%").
      if (!/[1-9]/.test(s)) expect(s, s).not.toMatch(/[-−]/);
    }
  });
});

describe('price axis', () => {
  const axis = (lo: number, hi: number, lang: 'en' | 'ar' = 'en') => {
    const a = priceAxis(lo, hi, lang);
    return a.ticks.map(a.format);
  };

  it('uses round, evenly spaced ticks that never read the same', () => {
    expect(axis(100.4, 103.1)).toEqual(['100', '101', '102', '103', '104']);
    expect(axis(153, 154.8)).toEqual(['153', '153.5', '154', '154.5', '155']);
    expect(axis(101.3, 102.1)).toEqual(['101.2', '101.4', '101.6', '101.8', '102', '102.2']);
    expect(axis(153.02, 153.6)).toEqual(['153', '153.2', '153.4', '153.6']);
  });

  it('drops decimals on wide ranges and shortens big numbers', () => {
    expect(axis(60_100, 61_900)).toEqual(['60,000', '60,500', '61,000', '61,500', '62,000']);
    expect(axis(15_550, 16_016)).toEqual(['15,400', '15,600', '15,800', '16,000', '16,200']);
    expect(axis(9_210_000, 9_480_000)).toEqual(['9.2M', '9.3M', '9.4M', '9.5M']);
    expect(axis(9_210_000, 9_380_000)).toEqual(['9.2M', '9.25M', '9.3M', '9.35M', '9.4M']);
    expect(axis(0.0681, 0.0719)).toEqual(['0.068', '0.069', '0.07', '0.071', '0.072']);
  });

  it('copes with a flat line', () => {
    const a = priceAxis(153, 153, 'en');
    expect(a.ticks.length).toBeGreaterThanOrEqual(2);
    expect(a.ticks[0]).toBeLessThanOrEqual(153);
    expect(a.ticks.at(-1)).toBeGreaterThanOrEqual(153);
    expect(new Set(a.ticks.map(a.format)).size).toBe(a.ticks.length);
  });

  it('uses Latin digits in Arabic, like the rest of the app', () => {
    expect(axis(9_210_000, 9_380_000, 'ar')[1]).toMatch(/^9[.,٫]25/);
  });

  it('labels sub-cent prices with the digits their step needs', () => {
    // Shiba Inu moving between $0.0000115 and $0.000013 (steps below 1e-6 used to read "0").
    expect(axis(0.0000115, 0.000013)).toEqual(['0.0000115', '0.000012', '0.0000125', '0.000013']);
    expect(axis(1.15e-9, 1.3e-9)).toEqual(['0.00000000115', '0.0000000012', '0.00000000125', '0.0000000013']);
    const flat = axis(0.0000125, 0.0000125);
    expect(flat.length).toBeGreaterThanOrEqual(2);
    expect(new Set(flat).size).toBe(flat.length);
  });

  it('still draws a usable axis when a value is missing or infinite', () => {
    for (const [lo, hi] of [
      [Number.NaN, Number.NaN],
      [Number.NaN, 5],
      [0, Infinity],
      [-Infinity, Infinity],
    ]) {
      const a = priceAxis(lo, hi, 'en');
      expect(a.ticks.length).toBeGreaterThanOrEqual(2);
      expect(a.ticks.every(Number.isFinite)).toBe(true);
      expect(a.ticks.map(a.format).join(' ')).not.toMatch(/NaN|∞|Infinity/);
    }
  });
});
