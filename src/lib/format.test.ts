import { describe, expect, it } from 'vitest';
import { karatLabel } from './catalog';
import { fmtMoney, fmtMonth, parseNum, priceAxis, toInput } from './format';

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
});
