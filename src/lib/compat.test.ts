import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { perfSeries, rangeView, todayChange } from './calc/performance';
import type { Snapshot } from './model';
import { priceSeries } from './priceHistory';

/**
 * On a Mac the app runs in the system's WebKit, and vite.config.ts builds for `safari15`: Macs on
 * Safari 15.0–15.3 are still supported. Vite rewrites newer syntax for them, but it cannot add a
 * missing built-in function: calling one throws there, and the page shows its crash screen.
 * Each entry is what to look for, and why it is not allowed.
 */
const TOO_NEW: [RegExp, string][] = [
  [/\.at\(/, 'Array/String .at() needs Safari 15.4; use xs[xs.length - 1]'],
  [/\bObject\.hasOwn\(/, 'Object.hasOwn needs Safari 15.4; use Object.prototype.hasOwnProperty.call'],
  [/\.findLast(Index)?\(/, 'findLast / findLastIndex need Safari 15.4'],
  [/\bstructuredClone\(/, 'structuredClone needs Safari 15.4'],
  [/\.(toSorted|toReversed|toSpliced|with)\(/, 'toSorted / toReversed / toSpliced / with need Safari 16; copy the array first'],
  [/\brandomUUID\(/, 'crypto.randomUUID needs Safari 15.4'],
  [/\bAbortSignal\.(timeout|any)\(/, 'AbortSignal.timeout / any need Safari 16'],
  [/\b(Object|Map)\.groupBy\(|\bPromise\.withResolvers\(|\bArray\.fromAsync\(/, 'needs Safari 16.4 or newer'],
  // Not a function but just as bad: older Safari cannot even read the file, so the whole app stays blank.
  [/\(\?<[=!]/, 'a regular expression lookbehind needs Safari 16.4'],
];

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** Every file under src/ that ends up in the app (tests run in Node, so they may use anything). */
function appFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return appFiles(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

describe('code the Mac app runs', () => {
  it('uses only what Safari 15 has, the oldest WebKit the app supports', () => {
    const files = appFiles(SRC);
    expect(files.length).toBeGreaterThan(50);
    const found: string[] = [];
    for (const file of files) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          for (const [pattern, why] of TOO_NEW) {
            if (pattern.test(line)) found.push(`src/${relative(SRC, file).split('\\').join('/')}:${i + 1}: ${why}`);
          }
        });
    }
    expect(found).toEqual([]);
  });
});

/** Runs `fn` as on WebKit before Safari 15.4, which has no Array.prototype.at, then puts it back. */
function withoutArrayAt<T>(fn: () => T): T {
  const at = Object.getOwnPropertyDescriptor(Array.prototype, 'at')!;
  // @ts-expect-error: removed to act like that WebKit
  delete Array.prototype.at;
  try {
    return fn();
  } finally {
    // Before any expect(): the test runner itself needs it.
    Object.defineProperty(Array.prototype, 'at', at);
  }
}

describe('on a Mac whose WebKit has no Array.prototype.at (Safari 15.0–15.3)', () => {
  const snap = (date: string, valueUsd: number): Snapshot => ({
    date,
    portfolioId: 0,
    valueUsd,
    costUsd: 90,
    valueSyp: null,
    costSyp: null,
    realizedUsd: 0,
    realizedSyp: null,
  });

  it('still shows the dashboard’s changes and an asset’s price history', () => {
    const pts = perfSeries([snap('2026-11-01', 95), snap('2026-12-05', 100)], 0, 'USD');
    const rows = [
      { assetId: 1, date: '2026-12-06', usd: 101, syp: null },
      { assetId: 1, date: '2026-12-05', usd: 100, syp: null },
    ];
    const seen = withoutArrayAt(() => ({
      range: rangeView(pts, '1M', '2026-12-07').change,
      today: todayChange(pts, { date: '2026-12-07', value: 110, invested: 90 }, '2026-12-07'),
      history: priceSeries({ type: 'gold', symbol: 'XAU' }, rows, 'USD'),
    }));
    expect(seen.range).toMatchObject({ from: '2026-11-01', to: '2026-12-05', amount: 5 });
    expect(seen.today).toMatchObject({ from: '2026-12-05', amount: 10 });
    expect(seen.history).toMatchObject({ first: '2026-12-05', last: '2026-12-06', days: 2 });
  });
});
