import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, BackupRefused, makeBackup, parseBackup, restoreBackup, summarizeBackup, transactionsCsv } from './backup';
import { parseCsv } from './csv';
import { migrate } from './db/migrations';
import * as repo from './db/repo';
import { createSqlJsDb } from './db/sqljs';
import type { Db } from './db/types';
import type { Portfolio } from './model';
import { DEFAULT_SETTINGS, LANGUAGES, parseSettings, type Settings } from './settings';
import { alert, asset, flow, tx } from './test-fixtures';

async function freshDb(): Promise<Db> {
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  raw.run('PRAGMA foreign_keys = ON');
  const db = createSqlJsDb(raw);
  await migrate(db);
  return db;
}

const portfolios = [{ id: 1, name: '', kind: 'personal' as const, sortOrder: 0 }];

/** A backup file whose settings hold the given values (as a hand-edited file or a newer app could). */
function backupText(settings: Record<string, unknown>): string {
  return JSON.stringify(makeBackup({ portfolios, assets: [], txs: [], snapshots: [], alerts: [], settings: { ...DEFAULT_SETTINGS, ...(settings as Partial<Settings>) } }));
}

/** What the app reads at the next start, after restoring the file. */
async function settingsAfterRestore(text: string): Promise<Settings> {
  const db = await freshDb();
  await restoreBackup(db, parseBackup(text));
  return parseSettings((await repo.loadAll(db)).settingsRows);
}

describe('settings in a JSON backup that this version cannot use', () => {
  it.each(['fr', 'AR', 'constructor'])('language %j is not handed to the running app, and every later start is in English or Arabic', async (language) => {
    const text = backupText({ language });
    // The import merges the backup's settings into the running app.
    expect(parseBackup(text).settings).not.toHaveProperty('language');
    expect(LANGUAGES).toContain((await settingsAfterRestore(text)).language);
  });

  it('zakat portfolios that are not a list come back as all portfolios', async () => {
    expect((await settingsAfterRestore(backupText({ zakatPortfolios: 5 }))).zakatPortfolios).toBeNull();
  });

  it('keeps the settings it can use', async () => {
    const text = backupText({ language: 'ar', theme: 'dark', zakatBasis: 'silver', trayItems: ['btc', 'dogecoin'] });
    expect(parseBackup(text).settings).toMatchObject({ language: 'ar', theme: 'dark', zakatBasis: 'silver', trayItems: ['btc'] });
    expect(await settingsAfterRestore(text)).toMatchObject({ language: 'ar', theme: 'dark', zakatBasis: 'silver', trayItems: ['btc'] });
  });

  it('does not save settings named like built-in object properties', async () => {
    const text = JSON.stringify({ app: 'asset-tracker', format: 5, portfolios, assets: [], transactions: [] }).replace(
      /}$/,
      ',"settings":{"__proto__":{"x":1},"constructor":2,"toString":"y","language":"ar"}}',
    );
    const db = await freshDb();
    await restoreBackup(db, parseBackup(text));
    expect((await repo.loadAll(db)).settingsRows).toEqual([{ key: 'language', value: '"ar"' }]);
  });
});

describe('opening a JSON backup', () => {
  const file = (o: Record<string, unknown>) => JSON.stringify({ app: 'asset-tracker', format: BACKUP_FORMAT, portfolios, assets: [], transactions: [], ...o });
  const reason = (text: string) => {
    try {
      parseBackup(text);
      return 'accepted';
    } catch (e) {
      return e instanceof BackupRefused ? e.reason : `other: ${String(e)}`;
    }
  };

  it('accepts a backup from this version or an older one', () => {
    expect(reason(file({}))).toBe('accepted');
    expect(reason(file({ format: 1 }))).toBe('accepted');
    expect(reason(file({ format: undefined }))).toBe('accepted');
  });

  it('says when a backup was made by a newer version of the app, even if its contents changed shape', () => {
    expect(reason(file({ format: BACKUP_FORMAT + 1 }))).toBe('newer');
    expect(reason(JSON.stringify({ app: 'asset-tracker', format: BACKUP_FORMAT + 1, data: {} }))).toBe('newer');
  });

  it('refuses anything that is not an Asset Tracker backup', () => {
    for (const text of ['not json', '', 'null', '[]', '5', '{"hello":1}', file({ app: 'other-app' }), file({ assets: 'x' }), file({ transactions: undefined })]) {
      expect(reason(text), text).toBe('invalid');
    }
  });

  it('refuses a hand-edited or damaged backup whose portfolios, assets or buys and sells hold something other than rows', () => {
    for (const lists of [{ portfolios: [null] }, { portfolios: [...portfolios, 5] }, { assets: ['x'] }, { transactions: [[]] }]) {
      expect(reason(file(lists)), JSON.stringify(lists)).toBe('invalid');
    }
  });

  it('skips an empty row in the value history, like other broken rows, instead of failing the whole import', async () => {
    const day = { date: '2026-11-01', portfolioId: 0, valueUsd: 10, costUsd: 5, valueSyp: null, costSyp: null, realizedUsd: 0, realizedSyp: null };
    const db = await freshDb();
    await restoreBackup(db, parseBackup(file({ snapshots: [null, day] })));
    expect((await repo.loadAll(db)).snapshots).toEqual([day]);
  });
});

describe('transactions as CSV', () => {
  it('writes asset names, notes and portfolio names that look like a formula as text, and numbers as they are', () => {
    const shop: Portfolio = { id: 1, name: '-Shop', kind: 'business', sortOrder: 0 };
    const ring = asset({ id: 1, portfolioId: 1, type: 'gold', name: '=1+1' });
    const csv = transactionsCsv({ portfolios: [shop], assets: [ring], txs: [tx(ring, { id: 1, notes: '-5 g lost at the jeweller', fees: -2 })] }, (p) => p.name);
    const [header, row] = parseCsv(csv).rows;
    const at = (name: string) => row[header.indexOf(name)];
    expect([at('portfolio'), at('asset'), at('notes')]).toEqual(["'-Shop", "'=1+1", "'-5 g lost at the jeweller"]);
    expect([at('quantity'), at('fees')]).toEqual(['1', '-2']);
  });
});

describe('what a JSON backup holds (shown before it replaces everything)', () => {
  it('counts what the import will bring back, with its date and format', () => {
    const gold = asset({ id: 1, type: 'gold', name: 'Ring', portfolioId: 1 });
    const b = parseBackup(
      JSON.stringify(
        makeBackup({
          portfolios: [...portfolios, { id: 2, name: 'Shop', kind: 'business', sortOrder: 1 }],
          assets: [gold],
          txs: [tx(gold, { id: 1 }), tx(gold, { id: 2, kind: 'sell' })],
          snapshots: [],
          // Broken rows are skipped by the import, so they are not counted either.
          alerts: [alert({ id: 1 }), alert({ id: 2, condition: 'sideways' as never })],
          cashflows: [flow({ id: 1, portfolioId: 1 }), flow({ id: 2, portfolioId: 2 }), flow({ id: 3, portfolioId: 9 }), flow({ id: 4, amount: 0 })],
          settings: DEFAULT_SETTINGS,
        }),
      ),
    );
    const summary = summarizeBackup(b);
    expect(summary).toEqual({
      exportedAt: b.exportedAt,
      format: BACKUP_FORMAT,
      counts: { portfolios: 2, assets: 1, transactions: 2, cashflows: 2, alerts: 1 },
    });
    expect(Date.parse(summary.exportedAt)).toBeGreaterThan(0);
  });

  it('reads an old backup without income & expenses or alerts as having none', () => {
    const v1 = JSON.stringify({ app: 'asset-tracker', format: 1, exportedAt: '2026-11-26T09:00:00Z', portfolios, assets: [], transactions: [] });
    expect(summarizeBackup(parseBackup(v1))).toEqual({
      exportedAt: '2026-11-26T09:00:00Z',
      format: 1,
      counts: { portfolios: 1, assets: 0, transactions: 0, cashflows: 0, alerts: 0 },
    });
  });
});
