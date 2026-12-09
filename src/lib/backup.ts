import type { Db, Statement } from './db/types';
import { assetPriceUpsert, snapshotUpsert } from './db/repo';
import { flowSyp, flowUsd } from './cashflow';
import { csvCell } from './csv';
import type { Alert, Asset, AssetPrice, CashFlow, Portfolio, Recurring, Snapshot, Tx } from './model';
import { cleanSettings, type Settings } from './settings';

export const BACKUP_APP = 'asset-tracker';
/**
 * 1 = v0.1 (no alerts), 2 = v0.2 (adds alerts), 3 = v0.3 (adds income & expenses),
 * 4 = v0.4 (adds repeating income & expenses), 5 = v0.4 (adds price history).
 * Older files can always be imported.
 */
export const BACKUP_FORMAT = 5;

export interface BackupFile {
  app: typeof BACKUP_APP;
  format: number;
  exportedAt: string;
  portfolios: Portfolio[];
  assets: Asset[];
  transactions: Tx[];
  snapshots: Snapshot[];
  assetPrices: AssetPrice[];
  alerts: Alert[];
  cashflows: CashFlow[];
  recurring: Recurring[];
  settings: Partial<Settings>;
}

export function makeBackup(data: {
  portfolios: Portfolio[];
  assets: Asset[];
  txs: Tx[];
  snapshots: Snapshot[];
  assetPrices?: AssetPrice[];
  alerts: Alert[];
  cashflows?: CashFlow[];
  recurring?: Recurring[];
  settings: Settings;
}): BackupFile {
  return {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    portfolios: data.portfolios,
    assets: data.assets,
    transactions: data.txs,
    snapshots: data.snapshots,
    assetPrices: data.assetPrices ?? [],
    alerts: data.alerts,
    cashflows: data.cashflows ?? [],
    recurring: data.recurring ?? [],
    settings: data.settings,
  };
}

/** Why a file cannot be imported: it is not a backup from this app, or a newer version of the app made it. */
export class BackupRefused extends Error {
  readonly reason: 'invalid' | 'newer';
  constructor(reason: 'invalid' | 'newer') {
    super(reason === 'newer' ? 'backup from a newer version of the app' : 'not an Asset Tracker backup');
    this.reason = reason;
  }
}

/** A row of a list in the file: an object, not null, a number, text or a list (a hand-edited or damaged file). */
function isRow(x: unknown): boolean {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

/** Throws BackupRefused when the text is not a backup this version can import. */
export function parseBackup(text: string): BackupFile {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new BackupRefused('invalid');
  }
  const b = (j && typeof j === 'object' ? j : {}) as Partial<BackupFile>;
  if (b.app !== BACKUP_APP) throw new BackupRefused('invalid');
  // Checked before the contents, which a newer version may keep in another shape.
  const format = b.format == null ? BACKUP_FORMAT : Number(b.format);
  if (format > BACKUP_FORMAT) throw new BackupRefused('newer');
  if (!Number.isFinite(format) || !Array.isArray(b.portfolios) || !Array.isArray(b.assets) || !Array.isArray(b.transactions)) {
    throw new BackupRefused('invalid');
  }
  // Checked here, before the preview reads them: a null portfolio would crash the page instead of saying why.
  const lists: unknown[][] = [b.portfolios, b.assets, b.transactions];
  if (!lists.every((list) => list.every(isRow))) throw new BackupRefused('invalid');
  return {
    app: BACKUP_APP,
    format,
    exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : '',
    portfolios: b.portfolios,
    assets: b.assets,
    transactions: b.transactions,
    // Only rows that are not objects (null, a number, text, a list) are left out of the value history; unlike
    // the other optional lists, its rows' fields are not checked. A day without its date, portfolio, dollar
    // value or cost still fails the whole import, which then changes nothing.
    snapshots: Array.isArray(b.snapshots) ? b.snapshots.filter(isRow) : [],
    assetPrices: Array.isArray(b.assetPrices) ? b.assetPrices : [],
    alerts: Array.isArray(b.alerts) ? b.alerts : [],
    cashflows: Array.isArray(b.cashflows) ? b.cashflows : [],
    recurring: Array.isArray(b.recurring) ? b.recurring : [],
    // Only settings this version can use: the import hands them straight to the running app.
    settings: cleanSettings(b.settings),
  };
}

/** Alerts the import keeps (broken rows are skipped instead of failing the whole import). */
function restorableAlert(a: Alert): boolean {
  return !!a && !!a.target && (a.condition === 'above' || a.condition === 'below') && a.value > 0;
}

/** Income & expense entries the import keeps (broken rows are skipped instead of failing the whole import). */
function restorableFlow(f: CashFlow, portfolioIds: Set<number>): boolean {
  return !!f && (f.kind === 'income' || f.kind === 'expense') && f.amount > 0 && !!f.date && !!f.currency && portfolioIds.has(f.portfolioId);
}

export interface BackupCounts {
  portfolios: number;
  assets: number;
  transactions: number;
  cashflows: number;
  alerts: number;
}

export interface BackupSummary {
  /** When the backup was made (ISO time; '' when the file does not say). */
  exportedAt: string;
  format: number;
  counts: BackupCounts;
}

/** What a backup brings back, shown before it replaces everything (rows the import would skip are not counted). */
export function summarizeBackup(b: BackupFile): BackupSummary {
  const portfolioIds = new Set(b.portfolios.map((p) => p.id));
  return {
    exportedAt: b.exportedAt,
    format: b.format,
    counts: {
      portfolios: b.portfolios.length,
      assets: b.assets.length,
      transactions: b.transactions.length,
      cashflows: b.cashflows.filter((f) => restorableFlow(f, portfolioIds)).length,
      alerts: b.alerts.filter(restorableAlert).length,
    },
  };
}

/** Replaces all data with the backup, in one transaction (all or nothing). */
export async function restoreBackup(db: Db, b: BackupFile): Promise<void> {
  const st: Statement[] = [
    { sql: 'DELETE FROM transactions' },
    { sql: 'DELETE FROM asset_prices' },
    { sql: 'DELETE FROM assets' },
    { sql: 'DELETE FROM snapshots' },
    { sql: 'DELETE FROM cashflows' },
    { sql: 'DELETE FROM recurring' },
    { sql: 'DELETE FROM portfolios' },
    { sql: 'DELETE FROM alerts' },
  ];
  for (const a of b.alerts) {
    if (!restorableAlert(a)) continue;
    st.push({
      sql: `INSERT INTO alerts (id, target, condition, value, repeat, active, state, note, last_triggered_at, last_value)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        a.id,
        a.target,
        a.condition,
        a.value,
        a.repeat ? 1 : 0,
        a.active === false ? 0 : 1,
        a.state === 'fired' ? 'fired' : 'armed',
        a.note ?? '',
        a.lastTriggeredAt ?? null,
        a.lastValue ?? null,
      ],
    });
  }
  for (const p of b.portfolios) {
    st.push({
      sql: 'INSERT INTO portfolios (id, name, kind, sort_order) VALUES (?, ?, ?, ?)',
      params: [p.id, p.name ?? '', p.kind ?? 'personal', p.sortOrder ?? 0],
    });
  }
  for (const a of b.assets) {
    st.push({
      sql: `INSERT INTO assets (id, portfolio_id, type, name, symbol, unit, unit_grams, purity, form, price_currency,
              manual_price, use_manual_price, location, notes, archived, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        a.id,
        a.portfolioId,
        a.type,
        a.name ?? '',
        a.symbol ?? '',
        a.unit ?? 'unit',
        a.unitGrams ?? null,
        a.purity ?? null,
        a.form ?? '',
        a.priceCurrency ?? null,
        a.manualPrice ?? null,
        a.useManualPrice ? 1 : 0,
        a.location ?? '',
        a.notes ?? '',
        a.archived ? 1 : 0,
        a.createdAt || new Date().toISOString(),
      ],
    });
  }
  for (const t of b.transactions) {
    st.push({
      sql: `INSERT INTO transactions (id, asset_id, kind, date, quantity, price, currency, fees, usd_rate, syp_rate, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        t.id,
        t.assetId,
        t.kind,
        t.date,
        t.quantity,
        t.price,
        t.currency,
        t.fees ?? 0,
        t.usdRate || 1,
        t.sypRate ?? null,
        t.notes ?? '',
        t.createdAt || new Date().toISOString(),
      ],
    });
  }
  const portfolioIds = new Set(b.portfolios.map((p) => p.id));
  for (const r of b.recurring) {
    if (!r || (r.kind !== 'income' && r.kind !== 'expense') || !(r.amount > 0) || !r.currency || !r.startDate) continue;
    if (!portfolioIds.has(r.portfolioId) || !(r.day >= 1 && r.day <= 31)) continue;
    st.push({
      sql: `INSERT INTO recurring (id, portfolio_id, kind, amount, currency, category, note, day, start_date, last_date, active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        r.id,
        r.portfolioId,
        r.kind,
        r.amount,
        r.currency,
        r.category || 'other',
        r.note ?? '',
        Math.round(r.day),
        r.startDate,
        r.lastDate ?? null,
        r.active === false ? 0 : 1,
        r.createdAt || new Date().toISOString(),
      ],
    });
  }
  for (const f of b.cashflows) {
    if (!restorableFlow(f, portfolioIds)) continue;
    st.push({
      sql: `INSERT INTO cashflows (id, portfolio_id, kind, date, amount, currency, category, usd_rate, syp_rate, note, recurring_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        f.id,
        f.portfolioId,
        f.kind,
        f.date,
        f.amount,
        f.currency,
        f.category || 'other',
        f.usdRate > 0 ? f.usdRate : 1,
        f.sypRate ?? null,
        f.note ?? '',
        f.recurringId ?? null,
        f.createdAt || new Date().toISOString(),
      ],
    });
  }
  for (const s of b.snapshots) st.push(snapshotUpsert(s));
  const assetIds = new Set(b.assets.map((a) => a.id));
  for (const p of b.assetPrices) {
    // Skip broken rows instead of failing the whole import.
    if (!p || !assetIds.has(p.assetId) || !/^\d{4}-\d{2}-\d{2}$/.test(String(p.date))) continue;
    const usd = typeof p.usd === 'number' && Number.isFinite(p.usd) ? p.usd : null;
    const syp = typeof p.syp === 'number' && Number.isFinite(p.syp) ? p.syp : null;
    if (usd == null && syp == null) continue;
    st.push(assetPriceUpsert({ assetId: p.assetId, date: p.date, usd, syp }));
  }
  // Only settings this version knows, with values it can use: a bad one would come back at every start.
  for (const [key, value] of Object.entries(cleanSettings(b.settings))) {
    if (key !== 'lastBackupDate') {
      st.push({
        sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        params: [key, JSON.stringify(value)],
      });
    }
  }
  await db.batch(st);
}

/** All transactions as CSV (with a BOM so Excel shows Arabic correctly). */
export function transactionsCsv(data: { portfolios: Portfolio[]; assets: Asset[]; txs: Tx[] }, portfolioLabel: (p: Portfolio) => string): string {
  const header = [
    'date',
    'portfolio',
    'asset',
    'asset_type',
    'symbol',
    'kind',
    'quantity',
    'unit',
    'price',
    'currency',
    'fees',
    'usd_rate',
    'syp_rate',
    'notes',
  ];
  const assets = new Map(data.assets.map((a) => [a.id, a]));
  const portfolios = new Map(data.portfolios.map((p) => [p.id, p]));
  const rows = [...data.txs]
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
    .map((t) => {
      const a = assets.get(t.assetId);
      const p = a ? portfolios.get(a.portfolioId) : undefined;
      return [
        t.date,
        p ? portfolioLabel(p) : '',
        a?.name ?? '',
        a?.type ?? '',
        a?.symbol ?? '',
        t.kind,
        t.quantity,
        a?.unit ?? '',
        t.price,
        t.currency,
        t.fees,
        t.usdRate,
        t.sypRate ?? '',
        t.notes,
      ]
        .map(csvCell)
        .join(',');
    });
  return '﻿' + [header.join(','), ...rows].join('\r\n') + '\r\n';
}

/** The columns of the income & expenses CSV, in order (the import knows the app's own files by them). */
export const FLOW_CSV_HEADER = ['date', 'portfolio', 'kind', 'category', 'amount', 'currency', 'usd_rate', 'syp_rate', 'amount_usd', 'amount_syp', 'note'];

/** Income & expenses as CSV, oldest first, with USD/SYP values at each day's rate. */
export function cashflowsCsv(
  data: { portfolios: Portfolio[]; cashflows: CashFlow[] },
  portfolioLabel: (p: Portfolio) => string,
  categoryLabel: (f: CashFlow) => string = (f) => f.category,
): string {
  const header = FLOW_CSV_HEADER;
  const portfolios = new Map(data.portfolios.map((p) => [p.id, p]));
  const round = (v: number | null, d: number) => (v == null ? '' : Math.round(v * 10 ** d) / 10 ** d);
  const rows = [...data.cashflows]
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
    .map((f) => {
      const p = portfolios.get(f.portfolioId);
      return [
        f.date,
        p ? portfolioLabel(p) : '',
        f.kind,
        categoryLabel(f),
        f.amount,
        f.currency,
        f.usdRate,
        f.sypRate ?? '',
        round(flowUsd(f), 2),
        round(flowSyp(f), 0),
        f.note,
      ]
        .map(csvCell)
        .join(',');
    });
  return '\ufeff' + [header.join(','), ...rows].join('\r\n') + '\r\n';
}
