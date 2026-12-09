import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '../i18n';
import { cleanSettings, DEFAULT_SETTINGS, LANGUAGES, parseSettings, readUiCache } from './settings';

const row = (key: string, value: unknown) => ({ key, value: JSON.stringify(value) });

describe('parseSettings', () => {
  it('uses defaults for anything not saved', () => {
    const s = parseSettings([]);
    expect(s.trayItems).toEqual(DEFAULT_SETTINGS.trayItems);
    expect(s.keepInTray).toBe(true);
    expect(s.zakatBasis).toBe('gold');
    expect(s.zakatOverrides).toEqual({});
  });

  it('reads saved values of the right shape', () => {
    const s = parseSettings([
      row('language', 'ar'),
      row('trayItems', ['btc', 'total']),
      row('zakatPortfolios', [1]),
      row('zakatOverrides', { '5': false }),
      row('sypManualBuy', 150),
      row('keepInTray', false),
    ]);
    expect(s).toMatchObject({ language: 'ar', trayItems: ['btc', 'total'], zakatPortfolios: [1], zakatOverrides: { '5': false }, sypManualBuy: 150, keepInTray: false });
  });

  it('ignores broken, wrongly-shaped or unknown values', () => {
    const s = parseSettings([
      { key: 'theme', value: '{broken' },
      row('trayItems', 'btc'),
      row('zakatOverrides', [1, 2]),
      row('keepInTray', 'yes'),
      row('somethingElse', 1),
      row('widget:widget-prices', { label: 'widget-prices' }),
    ]);
    expect(s.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(s.trayItems).toEqual(DEFAULT_SETTINGS.trayItems);
    expect(s.zakatOverrides).toEqual({});
    expect(s.keepInTray).toBe(true);
    expect('somethingElse' in s).toBe(false);
  });

  it('drops menu-bar items it does not know', () => {
    expect(parseSettings([row('trayItems', ['btc', 'dogecoin'])]).trayItems).toEqual(['btc']);
  });
});

describe('budget settings', () => {
  it('defaults to no budget, in USD, for all portfolios, with warnings on', () => {
    const s = parseSettings([]);
    expect(s).toMatchObject({ budgetMonthly: null, budgetCurrency: 'USD', budgetPortfolio: null, budgetAlerts: true, budgetNotified: '' });
  });

  it('reads saved values and drops broken ones', () => {
    const ok = parseSettings([
      { key: 'budgetMonthly', value: '1200' },
      { key: 'budgetCurrency', value: '"SYP"' },
      { key: 'budgetPortfolio', value: '2' },
    ]);
    expect(ok).toMatchObject({ budgetMonthly: 1200, budgetCurrency: 'SYP', budgetPortfolio: 2 });
    const bad = parseSettings([
      { key: 'budgetMonthly', value: '-5' },
      { key: 'budgetCurrency', value: '"EUR"' },
      { key: 'budgetPortfolio', value: '"x"' },
    ]);
    expect(bad).toMatchObject({ budgetMonthly: null, budgetCurrency: 'USD', budgetPortfolio: null });
  });
});

describe('emergency fund settings', () => {
  it('defaults to a 6-month goal from recorded expenses', () => {
    expect(parseSettings([])).toMatchObject({ emergencyMonths: 6, emergencyMonthly: null, emergencyCurrency: 'USD' });
  });

  it('reads saved values and drops broken ones', () => {
    const ok = parseSettings([
      { key: 'emergencyMonths', value: '12' },
      { key: 'emergencyMonthly', value: '250000' },
      { key: 'emergencyCurrency', value: '"SYP"' },
    ]);
    expect(ok).toMatchObject({ emergencyMonths: 12, emergencyMonthly: 250000, emergencyCurrency: 'SYP' });
    for (const [months, monthly, currency] of [
      ['7', '0', '"EUR"'],
      ['"6"', '"500"', '5'],
      ['-3', '-100', 'null'],
      ['null', '[500]', '"usd"'],
    ]) {
      const bad = parseSettings([
        { key: 'emergencyMonths', value: months },
        { key: 'emergencyMonthly', value: monthly },
        { key: 'emergencyCurrency', value: currency },
      ]);
      expect(bad).toMatchObject({ emergencyMonths: 6, emergencyMonthly: null, emergencyCurrency: 'USD' });
    }
  });
});

describe('settings this version cannot use (a hand-edited backup, or one from a newer app)', () => {
  it('drops a language the app has no text for, so the window cannot go blank', () => {
    for (const language of ['fr', 'AR', 'constructor', 'toString', '', 5, null]) {
      expect(LANGUAGES, JSON.stringify(language)).toContain(parseSettings([row('language', language)]).language);
    }
  });

  it('drops words it does not know and numbers it cannot use, and keeps the defaults', () => {
    const s = parseSettings([
      row('theme', 'blue'),
      row('mainCurrency', 'EUR'),
      row('sypSource', 'telegram'),
      row('metalPricing', 'moon'),
      row('zakatBasis', 'platinum'),
      row('refreshSeconds', 0),
      { key: 'zakatDebts', value: '-1e999' },
      row('sypManualBuy', '150'),
      row('sypManualSell', -150),
      row('budgetPortfolio', 1.5),
      row('lastBackupDate', 20261203),
    ]);
    const { language: _language, ...rest } = DEFAULT_SETTINGS;
    expect(s).toMatchObject(rest);
  });

  it('reads the zakat portfolios as all (null) or a list of ids, never anything else', () => {
    for (const bad of [5, 'x', ['1'], [1, null], { 0: 1 }]) {
      expect(parseSettings([row('zakatPortfolios', bad)]).zakatPortfolios, JSON.stringify(bad)).toBeNull();
    }
    expect(parseSettings([row('zakatPortfolios', [2, 3])]).zakatPortfolios).toEqual([2, 3]);
  });

  it('keeps an empty list as a choice: no prices in the menu bar, or zakat on no portfolio', () => {
    const s = parseSettings([row('trayItems', []), row('zakatPortfolios', [])]);
    expect(s.trayItems).toEqual([]);
    expect(s.zakatPortfolios).toEqual([]);
  });

  it('keeps only yes/no choices per asset in the zakat overrides', () => {
    const s = parseSettings([row('zakatOverrides', { '5': false, '6': 'yes', '7': 1, '8': true, abc: true })]);
    expect(s.zakatOverrides).toEqual({ '5': false, '8': true });
  });

  it('ignores rows named like built-in object properties', () => {
    const s = parseSettings([row('__proto__', { x: 1 }), row('constructor', 2), row('toString', 'y'), row('hasOwnProperty', 'z')]);
    expect((s as unknown as Record<string, unknown>).x).toBeUndefined();
    expect(s.constructor).toBe(Object);
    expect(typeof s.toString).toBe('function');
    expect(Object.keys(s).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
  });

  it('cleanSettings keeps only known settings with values this version can use', () => {
    const raw = JSON.parse(
      '{"language":"fr","theme":"dark","__proto__":{"x":1},"constructor":"y","zakatBasis":"silver","trayItems":["btc","dogecoin"],"somethingNew":1}',
    );
    expect(cleanSettings(raw)).toEqual({ theme: 'dark', zakatBasis: 'silver', trayItems: ['btc'] });
    for (const notSettings of [null, 5, 'x', [1, 2], undefined]) expect(cleanSettings(notSettings)).toEqual({});
  });

  it('accepts exactly the languages the app has text for', () => {
    expect([...LANGUAGES].sort()).toEqual(Object.keys(MESSAGES).sort());
  });
});

describe('start-up cache (language and theme before the database loads)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const cache = (text: string | null) => vi.stubGlobal('localStorage', { getItem: () => text, setItem: () => {} });

  it('gives back the cached language and theme', () => {
    cache('{"language":"ar","theme":"dark"}');
    expect(readUiCache()).toEqual({ language: 'ar', theme: 'dark' });
  });

  it('leaves out a language or theme it does not know, and anything that is not a cache', () => {
    cache('{"language":"fr","theme":"dark"}');
    expect(readUiCache()).toEqual({ theme: 'dark' });
    for (const text of ['null', '5', '"ar"', '[1]', '{broken', '{"language":"constructor","theme":"toString"}', null]) {
      cache(text);
      expect(readUiCache(), String(text)).toEqual({});
    }
  });
});
