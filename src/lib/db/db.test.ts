import initSqlJs from 'sql.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { cashflowsCsv, makeBackup, parseBackup, restoreBackup, transactionsCsv } from '../backup';
import type { NewAsset, NewCashFlow } from '../model';
import { DEFAULT_SETTINGS } from '../settings';
import { MIGRATIONS, migrate } from './migrations';
import * as repo from './repo';
import { createSqlJsDb } from './sqljs';
import type { Db } from './types';

const salary: NewCashFlow = {
  portfolioId: 1,
  kind: 'income',
  date: '2026-11-01',
  amount: 900,
  currency: 'USD',
  category: 'salary',
  usdRate: 1,
  sypRate: 153,
  note: 'November',
};

async function freshDb(): Promise<Db> {
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  raw.run('PRAGMA foreign_keys = ON');
  return createSqlJsDb(raw);
}

describe('database', () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
    await migrate(db);
  });

  it('creates the schema once and seeds personal + business portfolios', async () => {
    await migrate(db); // running again must be a no-op
    const all = await repo.loadAll(db);
    expect(all.portfolios.map((p) => p.kind)).toEqual(['personal', 'business']);
    const [{ user_version }] = await db.select<{ user_version: number }>('PRAGMA user_version');
    expect(user_version).toBe(MIGRATIONS.length);
    expect(all.alerts).toEqual([]);
  });

  it('upgrades a version-1 database to the latest version without losing data', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run('PRAGMA foreign_keys = ON');
    const old = createSqlJsDb(raw);
    // Build exactly what app v0.1 created, then add some data.
    await old.batch([...MIGRATIONS[0].map((sql) => ({ sql })), { sql: 'PRAGMA user_version = 1' }]);
    await old.execute(`INSERT INTO assets (portfolio_id, type, name, symbol) VALUES (1, 'cash', 'Dollars', 'USD')`);
    await old.execute(
      `INSERT INTO transactions (asset_id, kind, date, quantity, price, currency, usd_rate) VALUES (1, 'buy', '2026-11-01', 100, 1, 'USD', 1)`,
    );
    await migrate(old);
    const all = await repo.loadAll(old);
    expect(all.assets).toHaveLength(1);
    expect(all.txs[0].quantity).toBe(100);
    expect(all.alerts).toEqual([]);
    const [{ user_version }] = await old.select<{ user_version: number }>('PRAGMA user_version');
    expect(user_version).toBe(MIGRATIONS.length);
  });

  it('saves, edits, pauses and deletes alerts', async () => {
    const id = await repo.insertAlert(db, { target: 'metal:XAU', condition: 'above', value: 3600, repeat: false, note: 'gold' });
    let [a] = (await repo.loadAll(db)).alerts;
    expect(a).toMatchObject({ id, target: 'metal:XAU', condition: 'above', value: 3600, repeat: false, active: true, state: 'armed', note: 'gold' });

    await db.batch([repo.alertStateUpdate({ id, active: false, state: 'fired', lastTriggeredAt: '2026-11-26T10:00:00Z', lastValue: 3610 })]);
    [a] = (await repo.loadAll(db)).alerts;
    expect(a).toMatchObject({ active: false, state: 'fired', lastTriggeredAt: '2026-11-26T10:00:00Z', lastValue: 3610 });

    await repo.updateAlert(db, id, { target: 'metal:XAU', condition: 'below', value: 3400, repeat: true, note: '' });
    [a] = (await repo.loadAll(db)).alerts;
    expect(a).toMatchObject({ condition: 'below', value: 3400, repeat: true, active: true, state: 'armed' });

    await repo.setAlertActive(db, id, false);
    expect((await repo.loadAll(db)).alerts[0].active).toBe(false);

    await repo.deleteAlert(db, id);
    expect((await repo.loadAll(db)).alerts).toEqual([]);
  });

  it('rejects impossible alerts at the database level', async () => {
    await expect(repo.insertAlert(db, { target: 'metal:XAU', condition: 'above', value: 0, repeat: false, note: '' })).rejects.toThrow();
  });

  it('keeps widget window settings apart from normal settings', async () => {
    await repo.setSetting(db, 'widget:widget-prices', { label: 'widget-prices', kind: 'prices', ref: 0, open: true, onTop: true });
    await repo.setSetting(db, 'language', 'en');
    expect((await repo.loadWidgetRows(db)).map((r) => r.key)).toEqual(['widget:widget-prices']);
    await repo.deleteSetting(db, 'widget:widget-prices');
    expect(await repo.loadWidgetRows(db)).toEqual([]);
  });

  it('saves assets and transactions, and deleting an asset removes its transactions', async () => {
    const id = await repo.insertAsset(db, {
      portfolioId: 1,
      type: 'gold',
      name: 'Bracelet',
      symbol: 'XAU',
      unit: 'g',
      unitGrams: 1,
      purity: 0.875,
      form: 'jewelry',
      priceCurrency: null,
      manualPrice: null,
      useManualPrice: false,
      location: 'home',
      notes: '',
      archived: false,
    });
    await repo.insertTx(db, {
      assetId: id,
      kind: 'buy',
      date: '2026-11-01',
      quantity: 10,
      price: 15000,
      currency: 'SYP',
      fees: 50000,
      usdRate: 150,
      sypRate: 150,
      notes: 'خاتم',
    });
    let all = await repo.loadAll(db);
    expect(all.assets[0]).toMatchObject({ name: 'Bracelet', purity: 0.875, useManualPrice: false, location: 'home' });
    expect(all.txs[0]).toMatchObject({ quantity: 10, fees: 50000, sypRate: 150, notes: 'خاتم' });

    await repo.deleteAsset(db, id);
    all = await repo.loadAll(db);
    expect(all.assets).toHaveLength(0);
    expect(all.txs).toHaveLength(0);
  });

  it('upserts quotes and settings', async () => {
    const q = { key: 'metal:XAU', price: 1, bid: null, ask: null, currency: 'USD', source: 's', asOf: null, fetchedAt: 'now', extra: { a: 1 } };
    await repo.upsertQuotes(db, [q]);
    await repo.upsertQuotes(db, [{ ...q, price: 2 }]);
    await repo.setSetting(db, 'language', 'ar');
    const all = await repo.loadAll(db);
    expect(all.quotes).toEqual([{ ...q, price: 2 }]);
    expect(all.settingsRows).toEqual([{ key: 'language', value: '"ar"' }]);
  });

  it('round-trips a backup into a new database', async () => {
    const assetId = await repo.insertAsset(db, {
      portfolioId: 2,
      type: 'cash',
      name: 'Dollars',
      symbol: 'USD',
      unit: 'unit',
      unitGrams: null,
      purity: null,
      form: '',
      priceCurrency: null,
      manualPrice: null,
      useManualPrice: false,
      location: '',
      notes: '',
      archived: false,
    });
    await repo.insertTx(db, { assetId, kind: 'buy', date: '2026-11-20', quantity: 500, price: 152.75, currency: 'SYP', fees: 0, usdRate: 152.75, sypRate: 152.75, notes: '' });
    await repo.insertAlert(db, { target: 'syp:USD', condition: 'above', value: 160, repeat: true, note: 'sell dollars' });
    await repo.insertCashFlow(db, salary);
    await repo.insertCashFlow(db, {
      ...salary,
      portfolioId: 2,
      kind: 'expense',
      category: 'أمبيرات',
      amount: 25_000,
      currency: 'SYP',
      usdRate: 153,
      note: 'مولدة, "تشرين"',
    });
    const all = await repo.loadAll(db);
    const text = JSON.stringify(
      makeBackup({
        portfolios: all.portfolios,
        assets: all.assets,
        txs: all.txs,
        snapshots: all.snapshots,
        alerts: all.alerts,
        cashflows: all.cashflows,
        settings: { ...DEFAULT_SETTINGS, language: 'ar', zakatBasis: 'silver' },
      }),
    );

    const other = await freshDb();
    await migrate(other);
    await repo.insertAlert(other, { target: 'metal:XAU', condition: 'below', value: 1, repeat: false, note: 'old one' });
    await restoreBackup(other, parseBackup(text));
    const restored = await repo.loadAll(other);
    expect(restored.assets).toEqual(all.assets);
    expect(restored.txs).toEqual(all.txs);
    expect(restored.cashflows).toEqual(all.cashflows);
    expect(restored.cashflows).toHaveLength(2);
    expect(restored.alerts.map(({ createdAt: _c, ...rest }) => rest)).toEqual(all.alerts.map(({ createdAt: _c, ...rest }) => rest));
    expect(restored.settingsRows.find((r) => r.key === 'language')?.value).toBe('"ar"');
    expect(restored.settingsRows.find((r) => r.key === 'zakatBasis')?.value).toBe('"silver"');

    const csv = transactionsCsv({ portfolios: restored.portfolios, assets: restored.assets, txs: restored.txs }, (p) => p.kind);
    expect(csv.startsWith('﻿date,portfolio,asset')).toBe(true);
    expect(csv).toContain('2026-11-20,business,Dollars,cash,USD,buy,500,unit,152.75,SYP');

    const flowsCsv = cashflowsCsv({ portfolios: restored.portfolios, cashflows: restored.cashflows }, (p) => p.kind);
    const lines = flowsCsv.split('\r\n');
    expect(lines[0]).toBe('\ufeffdate,portfolio,kind,category,amount,currency,usd_rate,syp_rate,amount_usd,amount_syp,note');
    expect(lines[1]).toBe('2026-11-01,personal,income,salary,900,USD,1,153,900,137700,November');
    // Commas and quotes in a note are escaped; SYP amounts stay exact.
    expect(lines[2]).toBe('2026-11-01,business,expense,أمبيرات,25000,SYP,153,153,163.4,25000,"مولدة, ""تشرين"""');
  });

  it('rejects files that are not backups, or from a newer app version', () => {
    expect(() => parseBackup('{"hello":1}')).toThrow();
    expect(() => parseBackup('not json')).toThrow();
    expect(() => parseBackup(JSON.stringify({ app: 'asset-tracker', format: 99, portfolios: [], assets: [], transactions: [] }))).toThrow();
  });

  it('imports an old v0.1 backup that has no alerts', async () => {
    const v1 = {
      app: 'asset-tracker',
      format: 1,
      exportedAt: '2026-11-26T00:00:00Z',
      portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
      assets: [],
      transactions: [],
      snapshots: [],
      settings: { language: 'en' },
    };
    const b = parseBackup(JSON.stringify(v1));
    expect(b.alerts).toEqual([]);
    await restoreBackup(db, b);
    const all = await repo.loadAll(db);
    expect(all.portfolios).toHaveLength(1);
    expect(all.alerts).toEqual([]);
  });

  it('upgrades a version-2 database (app 0.2) to income & expenses without losing data', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run('PRAGMA foreign_keys = ON');
    const old = createSqlJsDb(raw);
    await old.batch([
      ...MIGRATIONS[0].map((sql) => ({ sql })),
      ...MIGRATIONS[1].map((sql) => ({ sql })),
      { sql: 'PRAGMA user_version = 2' },
    ]);
    await old.execute(`INSERT INTO alerts (target, condition, value) VALUES ('metal:XAU', 'above', 4000)`);
    await migrate(old);
    const all = await repo.loadAll(old);
    expect(all.alerts).toHaveLength(1);
    expect(all.cashflows).toEqual([]);
    await repo.insertCashFlow(old, salary);
    expect((await repo.loadAll(old)).cashflows).toHaveLength(1);
  });

  it('saves, edits and deletes income and expenses', async () => {
    const id = await repo.insertCashFlow(db, salary);
    let [f] = (await repo.loadAll(db)).cashflows;
    expect(f).toMatchObject({ id, ...salary });
    expect(f.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    await repo.updateCashFlow(db, id, { ...salary, kind: 'expense', category: 'food', amount: 42.5, sypRate: null, note: '' });
    [f] = (await repo.loadAll(db)).cashflows;
    expect(f).toMatchObject({ kind: 'expense', category: 'food', amount: 42.5, sypRate: null, note: '' });

    await repo.deleteCashFlow(db, id);
    expect((await repo.loadAll(db)).cashflows).toEqual([]);
  });

  it('loads income and expenses oldest first', async () => {
    await repo.insertCashFlow(db, { ...salary, date: '2026-11-05' });
    await repo.insertCashFlow(db, { ...salary, date: '2026-10-05' });
    await repo.insertCashFlow(db, { ...salary, date: '2026-11-05', note: 'second' });
    const order = (await repo.loadAll(db)).cashflows.map((f) => `${f.date}/${f.note}`);
    expect(order).toEqual(['2026-10-05/November', '2026-11-05/November', '2026-11-05/second']);
  });

  it('rejects impossible income or expenses at the database level', async () => {
    await expect(repo.insertCashFlow(db, { ...salary, amount: 0 })).rejects.toThrow();
    await expect(repo.insertCashFlow(db, { ...salary, amount: -5 })).rejects.toThrow();
    await expect(repo.insertCashFlow(db, { ...salary, usdRate: 0 })).rejects.toThrow();
    await expect(repo.insertCashFlow(db, { ...salary, kind: 'gift' as never })).rejects.toThrow();
    await expect(repo.insertCashFlow(db, { ...salary, portfolioId: 999 })).rejects.toThrow();
    expect((await repo.loadAll(db)).cashflows).toEqual([]);
  });

  it('deleting a portfolio also deletes its income and expenses', async () => {
    await repo.insertCashFlow(db, salary);
    await repo.insertCashFlow(db, { ...salary, portfolioId: 2 });
    await repo.deletePortfolio(db, 2);
    expect((await repo.loadAll(db)).cashflows.map((f) => f.portfolioId)).toEqual([1]);
  });

  it('imports a v0.2 backup that has no income or expenses, and clears the old ones', async () => {
    await repo.insertCashFlow(db, salary);
    const v2 = {
      app: 'asset-tracker',
      format: 2,
      exportedAt: '2026-11-26T00:00:00Z',
      portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
      assets: [],
      transactions: [],
      snapshots: [],
      alerts: [],
      settings: {},
    };
    const b = parseBackup(JSON.stringify(v2));
    expect(b.cashflows).toEqual([]);
    await restoreBackup(db, b);
    expect((await repo.loadAll(db)).cashflows).toEqual([]);
  });

  it('upgrades a version-3 database and keeps a capped notification history', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run('PRAGMA foreign_keys = ON');
    const old = createSqlJsDb(raw);
    await old.batch([...MIGRATIONS.slice(0, 3).flat().map((sql) => ({ sql })), { sql: 'PRAGMA user_version = 3' }]);
    // Written the way app 0.3 wrote it (no recurring_id column yet).
    await old.execute(`INSERT INTO cashflows (portfolio_id, kind, date, amount, currency, category, usd_rate, syp_rate, note) VALUES (1, 'income', '2026-11-01', 900, 'USD', 'salary', 1, 153, 'November')`);
    await migrate(old);
    let all = await repo.loadAll(old);
    expect(all.cashflows).toHaveLength(1);
    expect(all.notices).toEqual([]);

    const data = { type: 'price' as const, target: 'metal:XAU', condition: 'above' as const, line: 3700, value: 3712, note: '' };
    await repo.insertNotice(old, { kind: 'price', title: 'Gold is above $3,700', body: 'Now $3,712', refId: 4, data });
    await repo.insertNotice(old, { kind: 'budget', title: '80% of your budget', body: '', refId: null, data: null });
    all = await repo.loadAll(old);
    expect(all.notices.map((n) => [n.kind, n.title, n.refId, n.read])).toEqual([
      ['budget', '80% of your budget', null, false],
      ['price', 'Gold is above $3,700', 4, false],
    ]);
    expect(all.notices[1].data).toEqual(data);
    expect(all.notices[0].data).toBeNull();
    expect(all.notices[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    await repo.markNoticesRead(old);
    expect((await repo.loadAll(old)).notices.every((n) => n.read)).toBe(true);
    await repo.clearNotices(old);
    expect((await repo.loadAll(old)).notices).toEqual([]);
  });

  it('upgrades a version-4 database and saves SYP cost and profit taken in daily snapshots', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run('PRAGMA foreign_keys = ON');
    const old = createSqlJsDb(raw);
    await old.batch([...MIGRATIONS.slice(0, 4).flat().map((sql) => ({ sql })), { sql: 'PRAGMA user_version = 4' }]);
    await old.execute(`INSERT INTO snapshots (date, portfolio_id, value_usd, cost_usd, value_syp) VALUES ('2026-11-01', 0, 100, 90, 15000)`);
    await migrate(old);
    let [s] = (await repo.loadAll(old)).snapshots;
    expect(s).toEqual({ date: '2026-11-01', portfolioId: 0, valueUsd: 100, costUsd: 90, valueSyp: 15000, costSyp: null, realizedUsd: null, realizedSyp: null });

    await repo.upsertSnapshots(old, [{ ...s, costSyp: 13_500, realizedUsd: 5, realizedSyp: 750 }]);
    [s] = (await repo.loadAll(old)).snapshots;
    expect(s).toMatchObject({ costSyp: 13_500, realizedUsd: 5, realizedSyp: 750 });

    // A snapshot from an older backup file has none of the new fields.
    const fromOldBackup = { date: '2026-11-02', portfolioId: 0, valueUsd: 1, costUsd: 1, valueSyp: null } as never;
    await old.batch([repo.snapshotUpsert(fromOldBackup)]);
    expect((await repo.loadAll(old)).snapshots[1]).toMatchObject({ costSyp: null, realizedUsd: null, realizedSyp: null });
  });

  it('upgrades a version-5 database to repeating income & expenses', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run('PRAGMA foreign_keys = ON');
    const old = createSqlJsDb(raw);
    await old.batch([...MIGRATIONS.slice(0, 5).flat().map((sql) => ({ sql })), { sql: 'PRAGMA user_version = 5' }]);
    await old.execute(`INSERT INTO cashflows (portfolio_id, kind, date, amount, currency, category, usd_rate, syp_rate, note) VALUES (1, 'income', '2026-11-01', 900, 'USD', 'salary', 1, 153, 'November')`);
    await migrate(old);
    const all = await repo.loadAll(old);
    expect(all.recurring).toEqual([]);
    expect(all.cashflows[0].recurringId).toBeNull();
  });

  it('saves repeating rules, links their entries, and keeps the link when an entry is edited', async () => {
    const ruleId = await repo.insertRecurring(db, {
      portfolioId: 1,
      kind: 'expense',
      amount: 25,
      currency: 'USD',
      category: 'bills',
      note: 'Internet',
      day: 31,
      startDate: '2026-10-31',
      lastDate: '2026-10-31',
      active: true,
    });
    const flowId = await repo.insertCashFlow(db, { ...salary, kind: 'expense', category: 'bills', amount: 25, recurringId: ruleId });
    await repo.updateCashFlow(db, flowId, { ...salary, kind: 'expense', category: 'bills', amount: 27 });
    await db.batch([repo.recurringLastDate(ruleId, '2026-11-30')]);
    await repo.setRecurringActive(db, ruleId, false);
    let all = await repo.loadAll(db);
    expect(all.recurring[0]).toMatchObject({ id: ruleId, day: 31, note: 'Internet', lastDate: '2026-11-30', active: false });
    expect(all.cashflows[0]).toMatchObject({ amount: 27, recurringId: ruleId });

    // Deleting the rule stops it; entries it added stay.
    await repo.deleteRecurring(db, ruleId);
    all = await repo.loadAll(db);
    expect(all.recurring).toEqual([]);
    expect(all.cashflows).toHaveLength(1);
  });

  it('rejects impossible repeating rules', async () => {
    const ok = { portfolioId: 1, kind: 'income' as const, amount: 1, currency: 'USD', category: 'salary', note: '', day: 1, startDate: '2026-11-01', lastDate: null, active: true };
    await expect(repo.insertRecurring(db, { ...ok, day: 0 })).rejects.toThrow();
    await expect(repo.insertRecurring(db, { ...ok, day: 32 })).rejects.toThrow();
    await expect(repo.insertRecurring(db, { ...ok, amount: 0 })).rejects.toThrow();
    await expect(repo.insertRecurring(db, { ...ok, portfolioId: 99 })).rejects.toThrow();
  });

  it('puts deleted rows back exactly as they were (undo)', async () => {
    const assetId = await repo.insertAsset(db, {
      portfolioId: 1, type: 'cash', name: 'Dollars', symbol: 'USD', unit: 'unit', unitGrams: null, purity: null, form: '',
      priceCurrency: null, manualPrice: null, useManualPrice: false, location: '', notes: '', archived: false,
    });
    await repo.insertTx(db, { assetId, kind: 'buy', date: '2026-11-01', quantity: 5, price: 1, currency: 'USD', fees: 0, usdRate: 1, sypRate: 150, notes: 'x' });
    await repo.insertCashFlow(db, { ...salary, recurringId: 7 });
    await repo.insertAlert(db, { target: 'metal:XAU', condition: 'above', value: 4000, repeat: true, note: 'n' });
    const before = await repo.loadAll(db);
    const [tx] = before.txs;
    const [flow] = before.cashflows;
    const [alert] = before.alerts;

    await repo.deleteTx(db, tx.id);
    await repo.deleteCashFlow(db, flow.id);
    await repo.deleteAlert(db, alert.id);
    await repo.reinsertTx(db, tx);
    await repo.reinsertCashFlow(db, flow);
    await repo.reinsertAlert(db, alert);

    const after = await repo.loadAll(db);
    expect(after.txs).toEqual(before.txs);
    expect(after.cashflows).toEqual(before.cashflows);
    expect(after.alerts).toEqual(before.alerts);
  });

  it('puts a deleted row back under a new id when a newer row took its id (undo)', async () => {
    const assetId = await repo.insertAsset(db, {
      portfolioId: 1, type: 'cash', name: 'Dollars', symbol: 'USD', unit: 'unit', unitGrams: null, purity: null, form: '',
      priceCurrency: null, manualPrice: null, useManualPrice: false, location: '', notes: '', archived: false,
    });
    const buy = { assetId, kind: 'buy' as const, date: '2026-11-01', quantity: 5, price: 1, currency: 'USD', fees: 0, usdRate: 1, sypRate: 150, notes: 'x' };
    await repo.insertTx(db, buy);
    await repo.insertCashFlow(db, { ...salary, recurringId: 7 });
    await repo.insertAlert(db, { target: 'metal:XAU', condition: 'above', value: 4000, repeat: true, note: 'n' });
    const before = await repo.loadAll(db);
    const [tx] = before.txs;
    const [flow] = before.cashflows;
    const [alert] = before.alerts;

    await repo.deleteTx(db, tx.id);
    await repo.deleteCashFlow(db, flow.id);
    await repo.deleteAlert(db, alert.id);
    // SQLite gives the freed ids to the next rows.
    expect(await repo.insertTx(db, { ...buy, notes: 'newer' })).toBe(tx.id);
    expect(await repo.insertCashFlow(db, { ...salary, note: 'newer' })).toBe(flow.id);
    expect(await repo.insertAlert(db, { target: 'metal:XAG', condition: 'below', value: 30, repeat: false, note: 'newer' })).toBe(alert.id);
    await repo.reinsertTx(db, tx);
    await repo.reinsertCashFlow(db, flow);
    await repo.reinsertAlert(db, alert);

    // Each one is back as it was, apart from its id; the newer rows keep theirs.
    const after = await repo.loadAll(db);
    const withoutId = <T extends { id: number }>(x: T) => ({ ...x, id: 0 });
    const backTx = after.txs.find((t) => t.notes === 'x')!;
    const backFlow = after.cashflows.find((f) => f.note === 'November')!;
    const backAlert = after.alerts.find((a) => a.note === 'n')!;
    expect(withoutId(backTx)).toEqual(withoutId(tx));
    expect(withoutId(backFlow)).toEqual(withoutId(flow));
    expect(withoutId(backAlert)).toEqual(withoutId(alert));
    expect([backTx.id, backFlow.id, backAlert.id]).toEqual([tx.id + 1, flow.id + 1, alert.id + 1]);
    expect(after.txs.find((t) => t.notes === 'newer')!.id).toBe(tx.id);
    expect(after.cashflows.find((f) => f.note === 'newer')!.id).toBe(flow.id);
    expect(after.alerts.find((a) => a.note === 'newer')!.id).toBe(alert.id);
  });

  it('round-trips repeating rules and entry links through a backup', async () => {
    const ruleId = await repo.insertRecurring(db, {
      portfolioId: 2, kind: 'income', amount: 900, currency: 'USD', category: 'salary', note: '', day: 1,
      startDate: '2026-11-01', lastDate: '2026-11-01', active: true,
    });
    await repo.insertCashFlow(db, { ...salary, portfolioId: 2, recurringId: ruleId });
    const all = await repo.loadAll(db);
    const text = JSON.stringify(makeBackup({ ...all, txs: all.txs, settings: DEFAULT_SETTINGS }));
    const other = await freshDb();
    await migrate(other);
    await restoreBackup(other, parseBackup(text));
    const restored = await repo.loadAll(other);
    expect(restored.recurring).toEqual(all.recurring);
    expect(restored.cashflows).toEqual(all.cashflows);
    expect(parseBackup(JSON.stringify({ app: 'asset-tracker', format: 3, portfolios: [], assets: [], transactions: [] })).recurring).toEqual([]);
  });

  it('keeps only the newest notifications', async () => {
    for (let i = 1; i <= repo.NOTICE_LIMIT + 5; i++) {
      await repo.insertNotice(db, { kind: 'price', title: `n${i}`, body: '', refId: null, data: null });
    }
    const [{ c }] = await db.select<{ c: number }>('SELECT count(*) AS c FROM notifications');
    expect(c).toBe(repo.NOTICE_LIMIT);
    const { notices } = await repo.loadAll(db);
    expect(notices[0].title).toBe(`n${repo.NOTICE_LIMIT + 5}`);
    expect(notices.at(-1)!.title).toBe('n6');
  });

  it('rejects unknown notification kinds', async () => {
    await expect(repo.insertNotice(db, { kind: 'spam' as never, title: 'x', body: '', refId: null, data: null })).rejects.toThrow();
  });

  it('skips broken income/expense rows in a backup instead of failing the import', async () => {
    const good = { id: 7, ...salary, createdAt: '2026-11-01T10:00:00Z' };
    const text = JSON.stringify({
      app: 'asset-tracker',
      format: 3,
      portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
      assets: [],
      transactions: [],
      cashflows: [good, { ...good, id: 8, amount: 0 }, { ...good, id: 9, kind: 'x' }, { ...good, id: 10, portfolioId: 5 }, null],
    });
    await restoreBackup(db, parseBackup(text));
    expect((await repo.loadAll(db)).cashflows).toEqual([{ ...good, recurringId: null }]);
  });

  it('upgrades a version-6 database to price history', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.run('PRAGMA foreign_keys = ON');
    const old = createSqlJsDb(raw);
    await old.batch([...MIGRATIONS.slice(0, 6).flat().map((sql) => ({ sql })), { sql: 'PRAGMA user_version = 6' }]);
    await old.execute(`INSERT INTO assets (portfolio_id, type, name, symbol) VALUES (1, 'cash', 'Dollars', 'USD')`);
    await migrate(old);
    const all = await repo.loadAll(old);
    expect(all.assets).toHaveLength(1);
    expect(all.assetPrices).toEqual([]);
  });

  it('keeps one price per asset per day, and deleting an asset removes its prices', async () => {
    const gold = await repo.insertAsset(db, {
      portfolioId: 1, type: 'gold', name: 'Gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875, form: '',
      priceCurrency: null, manualPrice: null, useManualPrice: false, location: '', notes: '', archived: false,
    });
    const btc = await repo.insertAsset(db, {
      portfolioId: 1, type: 'crypto', name: 'Bitcoin', symbol: 'bitcoin', unit: 'unit', unitGrams: null, purity: null, form: '',
      priceCurrency: null, manualPrice: null, useManualPrice: false, location: '', notes: '', archived: false,
    });
    await repo.upsertAssetPrices(db, [
      { assetId: gold, date: '2026-12-06', usd: 100, syp: 15_300 },
      { assetId: gold, date: '2026-12-05', usd: 99, syp: 15_000 },
      { assetId: btc, date: '2026-12-06', usd: 60_000, syp: null },
    ]);
    // Later the same day: the newer price replaces the earlier one.
    await repo.upsertAssetPrices(db, [{ assetId: gold, date: '2026-12-06', usd: 101, syp: 15_400 }]);
    expect((await repo.loadAll(db)).assetPrices).toEqual([
      { assetId: gold, date: '2026-12-05', usd: 99, syp: 15_000 },
      { assetId: gold, date: '2026-12-06', usd: 101, syp: 15_400 },
      { assetId: btc, date: '2026-12-06', usd: 60_000, syp: null },
    ]);
    // A day with no price at all is refused, and so is a price for an asset that does not exist.
    await expect(repo.upsertAssetPrices(db, [{ assetId: gold, date: '2026-12-07', usd: null, syp: null }])).rejects.toThrow();
    await expect(repo.upsertAssetPrices(db, [{ assetId: 999, date: '2026-12-07', usd: 1, syp: 1 }])).rejects.toThrow();

    await repo.deleteAsset(db, gold);
    expect((await repo.loadAll(db)).assetPrices).toEqual([{ assetId: btc, date: '2026-12-06', usd: 60_000, syp: null }]);
  });

  it('keeps price history through a rename, and clears it when the asset becomes something else', async () => {
    const gold: NewAsset = {
      portfolioId: 1, type: 'gold', name: 'Gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875, form: '',
      priceCurrency: null, manualPrice: null, useManualPrice: false, location: '', notes: '', archived: false,
    };
    const id = await repo.insertAsset(db, gold);
    const history = [{ assetId: id, date: '2026-12-05', usd: 100, syp: 15_300 }];
    const prices = async () => (await repo.loadAll(db)).assetPrices;
    await repo.upsertAssetPrices(db, history);

    // A new name, note, place, own price or portfolio: the same thing, so the history stays.
    await repo.updateAsset(db, id, { ...gold, name: 'Wedding set', notes: 'ring', location: 'home', portfolioId: 2 });
    await repo.updateAsset(db, id, { ...gold, useManualPrice: true, manualPrice: 16_000, priceCurrency: 'SYP' });
    expect(await prices()).toEqual(history);

    // 21K corrected to 18K: the old prices were for 21K.
    await repo.updateAsset(db, id, { ...gold, purity: 0.75 });
    expect(await prices()).toEqual([]);
    expect((await repo.loadAll(db)).assets[0].purity).toBe(0.75);

    // Another weight per piece, too.
    await repo.upsertAssetPrices(db, history);
    await repo.updateAsset(db, id, { ...gold, purity: 0.75, unit: 'piece', unitGrams: 8 });
    expect(await prices()).toEqual([]);

    const coin: NewAsset = { ...gold, type: 'crypto', symbol: 'bitcoin', unit: 'unit', unitGrams: null, purity: null };
    const btc = await repo.insertAsset(db, coin);
    await repo.upsertAssetPrices(db, [{ assetId: btc, date: '2026-12-05', usd: 60_000, syp: null }]);
    await repo.updateAsset(db, btc, { ...coin, symbol: 'polygon-ecosystem-token' });
    expect(await prices()).toEqual([]);
  });

  it('round-trips price history through a backup, and imports older backups without it', async () => {
    const id = await repo.insertAsset(db, {
      portfolioId: 1, type: 'crypto', name: 'Bitcoin', symbol: 'bitcoin', unit: 'unit', unitGrams: null, purity: null, form: '',
      priceCurrency: null, manualPrice: null, useManualPrice: false, location: '', notes: '', archived: false,
    });
    await repo.upsertAssetPrices(db, [
      { assetId: id, date: '2026-12-05', usd: 59_000, syp: 9_000_000 },
      { assetId: id, date: '2026-12-06', usd: 60_000, syp: null },
    ]);
    const all = await repo.loadAll(db);
    const backup = makeBackup({ ...all, txs: all.txs, settings: DEFAULT_SETTINGS });
    expect(backup.format).toBe(5);
    const other = await freshDb();
    await migrate(other);
    await restoreBackup(other, parseBackup(JSON.stringify(backup)));
    expect((await repo.loadAll(other)).assetPrices).toEqual(all.assetPrices);

    // Broken rows are skipped instead of failing the whole import.
    const broken = {
      ...backup,
      assetPrices: [
        ...backup.assetPrices,
        { assetId: 999, date: '2026-12-06', usd: 1, syp: 1 }, // no such asset
        { assetId: id, date: 'yesterday', usd: 1, syp: 1 },
        { assetId: id, date: '2026-12-07', usd: null, syp: 'x' },
        null,
      ],
    };
    await restoreBackup(other, parseBackup(JSON.stringify(broken)));
    expect((await repo.loadAll(other)).assetPrices).toEqual(all.assetPrices);

    // A backup from before price history clears the old prices and imports the rest.
    const v4 = { ...backup, format: 4 } as Partial<typeof backup>;
    delete v4.assetPrices;
    expect(parseBackup(JSON.stringify(v4)).assetPrices).toEqual([]);
    await restoreBackup(other, parseBackup(JSON.stringify(v4)));
    const restored = await repo.loadAll(other);
    expect(restored.assets).toHaveLength(1);
    expect(restored.assetPrices).toEqual([]);
  });
});

describe('safety copy before an upgrade', () => {
  it('is made only when an existing database is behind', async () => {
    const { upgradeBackupStamp } = await import('./migrations');
    expect(upgradeBackupStamp(4, 6, '2026-12-02')).toBe('2026-12-02-before-v6');
    expect(upgradeBackupStamp(6, MIGRATIONS.length, '2026-12-06')).toBe('2026-12-06-before-v7');
    expect(upgradeBackupStamp(0, 6, '2026-12-02')).toBeNull(); // new install: nothing to save
    expect(upgradeBackupStamp(6, 6, '2026-12-02')).toBeNull(); // already up to date
    // The name passes the desktop app's backup-name check: letters, digits, "-" and "_" only.
    expect(upgradeBackupStamp(1, 6, '2026-12-02')).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('reads the version of new, old and current databases', async () => {
    const { schemaVersion } = await import('./migrations');
    const SQL = await initSqlJs();
    const fresh = createSqlJsDb(new SQL.Database());
    expect(await schemaVersion(fresh)).toBe(0);
    await migrate(fresh);
    expect(await schemaVersion(fresh)).toBe(MIGRATIONS.length);
  });
});
