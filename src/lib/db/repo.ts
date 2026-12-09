import type { Db, SqlValue, Statement } from './types';
import type {
  AssetPrice,
  Alert,
  AlertCondition,
  Asset,
  AssetType,
  CashFlow,
  MetalForm,
  NewAlert,
  NewAsset,
  NewCashFlow,
  NewRecurring,
  Recurring,
  NewNotice,
  Notice,
  NoticeData,
  NewTx,
  Portfolio,
  PortfolioKind,
  Quote,
  Snapshot,
  Tx,
  TxKind,
} from '../model';

type Row = Record<string, unknown>;

const num = (v: unknown): number => Number(v ?? 0);
const numOrNull = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));
const str = (v: unknown): string => (v == null ? '' : String(v));

export function toPortfolio(r: Row): Portfolio {
  return { id: num(r.id), name: str(r.name), kind: str(r.kind) as PortfolioKind, sortOrder: num(r.sort_order) };
}

export function toAsset(r: Row): Asset {
  return {
    id: num(r.id),
    portfolioId: num(r.portfolio_id),
    type: str(r.type) as AssetType,
    name: str(r.name),
    symbol: str(r.symbol),
    unit: str(r.unit) || 'unit',
    unitGrams: numOrNull(r.unit_grams),
    purity: numOrNull(r.purity),
    form: str(r.form) as MetalForm,
    priceCurrency: r.price_currency == null ? null : str(r.price_currency),
    manualPrice: numOrNull(r.manual_price),
    useManualPrice: num(r.use_manual_price) === 1,
    location: str(r.location),
    notes: str(r.notes),
    archived: num(r.archived) === 1,
    createdAt: str(r.created_at),
  };
}

export function toTx(r: Row): Tx {
  return {
    id: num(r.id),
    assetId: num(r.asset_id),
    kind: str(r.kind) as TxKind,
    date: str(r.date),
    quantity: num(r.quantity),
    price: num(r.price),
    currency: str(r.currency),
    fees: num(r.fees),
    usdRate: num(r.usd_rate) || 1,
    sypRate: numOrNull(r.syp_rate),
    notes: str(r.notes),
    createdAt: str(r.created_at),
  };
}

export function toQuote(r: Row): Quote {
  let extra: Record<string, unknown> | null = null;
  if (r.extra) {
    try {
      extra = JSON.parse(str(r.extra));
    } catch {
      extra = null;
    }
  }
  return {
    key: str(r.key),
    price: num(r.price),
    bid: numOrNull(r.bid),
    ask: numOrNull(r.ask),
    currency: str(r.currency),
    source: str(r.source),
    asOf: r.as_of == null ? null : str(r.as_of),
    fetchedAt: str(r.fetched_at),
    extra,
  };
}

export function toSnapshot(r: Row): Snapshot {
  return {
    date: str(r.date),
    portfolioId: num(r.portfolio_id),
    valueUsd: num(r.value_usd),
    costUsd: num(r.cost_usd),
    valueSyp: numOrNull(r.value_syp),
    costSyp: numOrNull(r.cost_syp),
    realizedUsd: numOrNull(r.realized_usd),
    realizedSyp: numOrNull(r.realized_syp),
  };
}

export function toAssetPrice(r: Row): AssetPrice {
  return { assetId: num(r.asset_id), date: str(r.date), usd: numOrNull(r.usd), syp: numOrNull(r.syp) };
}

export function toAlert(r: Row): Alert {
  return {
    id: num(r.id),
    target: str(r.target),
    condition: str(r.condition) as AlertCondition,
    value: num(r.value),
    repeat: num(r.repeat) === 1,
    active: num(r.active) === 1,
    state: str(r.state) === 'fired' ? 'fired' : 'armed',
    note: str(r.note),
    lastTriggeredAt: r.last_triggered_at == null ? null : str(r.last_triggered_at),
    lastValue: numOrNull(r.last_value),
    createdAt: str(r.created_at),
  };
}

export function toCashFlow(r: Row): CashFlow {
  return {
    id: num(r.id),
    portfolioId: num(r.portfolio_id),
    kind: str(r.kind) === 'income' ? 'income' : 'expense',
    date: str(r.date),
    amount: num(r.amount),
    currency: str(r.currency),
    category: str(r.category) || 'other',
    usdRate: num(r.usd_rate) || 1,
    sypRate: numOrNull(r.syp_rate),
    note: str(r.note),
    recurringId: numOrNull(r.recurring_id),
    createdAt: str(r.created_at),
  };
}

export function toRecurring(r: Row): Recurring {
  return {
    id: num(r.id),
    portfolioId: num(r.portfolio_id),
    kind: str(r.kind) === 'income' ? 'income' : 'expense',
    amount: num(r.amount),
    currency: str(r.currency),
    category: str(r.category) || 'other',
    note: str(r.note),
    day: num(r.day),
    startDate: str(r.start_date),
    lastDate: r.last_date == null ? null : str(r.last_date),
    active: num(r.active) === 1,
    createdAt: str(r.created_at),
  };
}

function parseNoticeData(v: unknown): NoticeData | null {
  if (typeof v !== 'string' || !v) return null;
  try {
    const d = JSON.parse(v) as NoticeData;
    return d && (d.type === 'price' || d.type === 'budget') ? d : null;
  } catch {
    return null;
  }
}

export function toNotice(r: Row): Notice {
  return {
    id: num(r.id),
    kind: str(r.kind) === 'budget' ? 'budget' : 'price',
    title: str(r.title),
    body: str(r.body),
    refId: numOrNull(r.ref_id),
    data: parseNoticeData(r.data),
    read: num(r.read) === 1,
    createdAt: str(r.created_at),
  };
}

/**
 * SQL for the id of a row put back by "Undo": its old id while that is still free, otherwise NULL so SQLite
 * gives it a new one. SQLite hands a deleted row's id to the next insert, so a row added within the Undo
 * time may have it by now. Takes the id twice as parameters.
 */
const oldIdIfFree = (table: string) => `CASE WHEN EXISTS (SELECT 1 FROM ${table} WHERE id = ?) THEN NULL ELSE ? END`;

export interface AllData {
  portfolios: Portfolio[];
  assets: Asset[];
  txs: Tx[];
  quotes: Quote[];
  settingsRows: { key: string; value: string }[];
  snapshots: Snapshot[];
  assetPrices: AssetPrice[];
  alerts: Alert[];
  cashflows: CashFlow[];
  notices: Notice[];
  recurring: Recurring[];
}

export async function loadAll(db: Db): Promise<AllData> {
  const portfolios = await db.select('SELECT * FROM portfolios ORDER BY sort_order, id');
  const assets = await db.select('SELECT * FROM assets ORDER BY id');
  const txs = await db.select('SELECT * FROM transactions ORDER BY date, id');
  const quotes = await db.select('SELECT * FROM quotes');
  const settingsRows = await db.select<{ key: string; value: string }>('SELECT key, value FROM settings');
  const snapshots = await db.select('SELECT * FROM snapshots ORDER BY date');
  const assetPrices = await db.select('SELECT * FROM asset_prices ORDER BY asset_id, date');
  const alerts = await db.select('SELECT * FROM alerts ORDER BY id');
  const cashflows = await db.select('SELECT * FROM cashflows ORDER BY date, id');
  const notices = await loadNoticeRows(db);
  const recurring = await db.select('SELECT * FROM recurring ORDER BY id');
  return {
    portfolios: portfolios.map(toPortfolio),
    assets: assets.map(toAsset),
    txs: txs.map(toTx),
    quotes: quotes.map(toQuote),
    settingsRows,
    snapshots: snapshots.map(toSnapshot),
    assetPrices: assetPrices.map(toAssetPrice),
    alerts: alerts.map(toAlert),
    cashflows: cashflows.map(toCashFlow),
    notices,
    recurring: recurring.map(toRecurring),
  };
}

// ---------- alerts ----------

export async function insertAlert(db: Db, a: NewAlert): Promise<number> {
  const r = await db.execute('INSERT INTO alerts (target, condition, value, repeat, note) VALUES (?, ?, ?, ?, ?)', [
    a.target,
    a.condition,
    a.value,
    a.repeat ? 1 : 0,
    a.note,
  ]);
  return r.lastInsertId;
}

/** Editing an alert re-arms and re-activates it. */
export async function updateAlert(db: Db, id: number, a: NewAlert): Promise<void> {
  await db.execute(
    `UPDATE alerts SET target = ?, condition = ?, value = ?, repeat = ?, note = ?, active = 1, state = 'armed' WHERE id = ?`,
    [a.target, a.condition, a.value, a.repeat ? 1 : 0, a.note, id],
  );
}

export async function setAlertActive(db: Db, id: number, active: boolean): Promise<void> {
  await db.execute(`UPDATE alerts SET active = ?, state = 'armed' WHERE id = ?`, [active ? 1 : 0, id]);
}

/** Puts a deleted alert back exactly as it was (same state, and same id while it is free), for "Undo". */
export async function reinsertAlert(db: Db, a: Alert): Promise<void> {
  await db.execute(
    `INSERT INTO alerts (id, target, condition, value, repeat, active, state, note, last_triggered_at, last_value, created_at)
     VALUES (${oldIdIfFree('alerts')}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [a.id, a.id, a.target, a.condition, a.value, a.repeat ? 1 : 0, a.active ? 1 : 0, a.state, a.note, a.lastTriggeredAt, a.lastValue, a.createdAt],
  );
}

export async function deleteAlert(db: Db, id: number): Promise<void> {
  await db.execute('DELETE FROM alerts WHERE id = ?', [id]);
}

export function alertStateUpdate(a: Pick<Alert, 'id' | 'active' | 'state' | 'lastTriggeredAt' | 'lastValue'>): Statement {
  return {
    sql: 'UPDATE alerts SET active = ?, state = ?, last_triggered_at = ?, last_value = ? WHERE id = ?',
    params: [a.active ? 1 : 0, a.state, a.lastTriggeredAt, a.lastValue, a.id],
  };
}

// ---------- widget windows (one settings row each, so windows never overwrite each other) ----------

export const WIDGET_KEY_PREFIX = 'widget:';

export async function loadWidgetRows(db: Db): Promise<{ key: string; value: string }[]> {
  return db.select<{ key: string; value: string }>(`SELECT key, value FROM settings WHERE key LIKE 'widget:%'`);
}

export async function deleteSetting(db: Db, key: string): Promise<void> {
  await db.execute('DELETE FROM settings WHERE key = ?', [key]);
}

// ---------- portfolios ----------

export async function insertPortfolio(db: Db, p: Omit<Portfolio, 'id'>): Promise<number> {
  const r = await db.execute('INSERT INTO portfolios (name, kind, sort_order) VALUES (?, ?, ?)', [
    p.name,
    p.kind,
    p.sortOrder,
  ]);
  return r.lastInsertId;
}

export async function updatePortfolio(db: Db, p: Portfolio): Promise<void> {
  await db.execute('UPDATE portfolios SET name = ?, kind = ?, sort_order = ? WHERE id = ?', [
    p.name,
    p.kind,
    p.sortOrder,
    p.id,
  ]);
}

export async function deletePortfolio(db: Db, id: number): Promise<void> {
  await db.batch([
    { sql: 'DELETE FROM transactions WHERE asset_id IN (SELECT id FROM assets WHERE portfolio_id = ?)', params: [id] },
    { sql: 'DELETE FROM asset_prices WHERE asset_id IN (SELECT id FROM assets WHERE portfolio_id = ?)', params: [id] },
    { sql: 'DELETE FROM assets WHERE portfolio_id = ?', params: [id] },
    { sql: 'DELETE FROM snapshots WHERE portfolio_id = ?', params: [id] },
    { sql: 'DELETE FROM cashflows WHERE portfolio_id = ?', params: [id] },
    { sql: 'DELETE FROM recurring WHERE portfolio_id = ?', params: [id] },
    { sql: 'DELETE FROM portfolios WHERE id = ?', params: [id] },
  ]);
}

// ---------- assets ----------

const ASSET_COLS = [
  'portfolio_id',
  'type',
  'name',
  'symbol',
  'unit',
  'unit_grams',
  'purity',
  'form',
  'price_currency',
  'manual_price',
  'use_manual_price',
  'location',
  'notes',
  'archived',
] as const;

function assetValues(a: NewAsset): SqlValue[] {
  return [
    a.portfolioId,
    a.type,
    a.name,
    a.symbol,
    a.unit,
    a.unitGrams,
    a.purity,
    a.form,
    a.priceCurrency,
    a.manualPrice,
    a.useManualPrice ? 1 : 0,
    a.location,
    a.notes,
    a.archived ? 1 : 0,
  ];
}

export async function insertAsset(db: Db, a: NewAsset): Promise<number> {
  const r = await db.execute(
    `INSERT INTO assets (${ASSET_COLS.join(', ')}) VALUES (${ASSET_COLS.map(() => '?').join(', ')})`,
    assetValues(a),
  );
  return r.lastInsertId;
}

/**
 * Saves an edited asset. When the edit changes what one unit is (another coin, karat or weight), the
 * saved price history priced something else, so it is cleared: kept, it would draw a jump that never
 * happened. A new name, note or own price keeps it.
 */
export async function updateAsset(db: Db, id: number, a: NewAsset): Promise<void> {
  await db.batch([
    {
      sql: `DELETE FROM asset_prices WHERE asset_id = ? AND EXISTS (
              SELECT 1 FROM assets WHERE id = ? AND (type IS NOT ? OR symbol IS NOT ? OR unit IS NOT ? OR unit_grams IS NOT ? OR purity IS NOT ?))`,
      params: [id, id, a.type, a.symbol, a.unit, a.unitGrams, a.purity],
    },
    { sql: `UPDATE assets SET ${ASSET_COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, params: [...assetValues(a), id] },
  ]);
}

export async function deleteAsset(db: Db, id: number): Promise<void> {
  await db.batch([
    { sql: 'DELETE FROM transactions WHERE asset_id = ?', params: [id] },
    { sql: 'DELETE FROM asset_prices WHERE asset_id = ?', params: [id] },
    { sql: 'DELETE FROM assets WHERE id = ?', params: [id] },
  ]);
}

// ---------- transactions ----------

const TX_COLS = ['asset_id', 'kind', 'date', 'quantity', 'price', 'currency', 'fees', 'usd_rate', 'syp_rate', 'notes'] as const;

function txValues(t: NewTx): SqlValue[] {
  return [t.assetId, t.kind, t.date, t.quantity, t.price, t.currency, t.fees, t.usdRate, t.sypRate, t.notes];
}

export async function insertTx(db: Db, t: NewTx): Promise<number> {
  const r = await db.execute(
    `INSERT INTO transactions (${TX_COLS.join(', ')}) VALUES (${TX_COLS.map(() => '?').join(', ')})`,
    txValues(t),
  );
  return r.lastInsertId;
}

export async function updateTx(db: Db, id: number, t: NewTx): Promise<void> {
  await db.execute(`UPDATE transactions SET ${TX_COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
    ...txValues(t),
    id,
  ]);
}

/** Puts a deleted transaction back exactly as it was (same id while it is free), for "Undo". */
export async function reinsertTx(db: Db, t: Tx): Promise<void> {
  await db.execute(
    `INSERT INTO transactions (id, ${TX_COLS.join(', ')}, created_at)
     VALUES (${oldIdIfFree('transactions')}, ${TX_COLS.map(() => '?').join(', ')}, ?)`,
    [t.id, t.id, ...txValues(t), t.createdAt],
  );
}

export async function deleteTx(db: Db, id: number): Promise<void> {
  await db.execute('DELETE FROM transactions WHERE id = ?', [id]);
}

// ---------- income & expenses ----------

const FLOW_COLS = ['portfolio_id', 'kind', 'date', 'amount', 'currency', 'category', 'usd_rate', 'syp_rate', 'note'] as const;

function flowValues(f: NewCashFlow): SqlValue[] {
  return [f.portfolioId, f.kind, f.date, f.amount, f.currency, f.category, f.usdRate, f.sypRate, f.note];
}

/** The link to a repeating rule is set when an entry is added and never changed by editing it. */
export function cashFlowInsert(f: NewCashFlow): Statement {
  return {
    sql: `INSERT INTO cashflows (${FLOW_COLS.join(', ')}, recurring_id) VALUES (${FLOW_COLS.map(() => '?').join(', ')}, ?)`,
    params: [...flowValues(f), f.recurringId ?? null],
  };
}

export async function insertCashFlow(db: Db, f: NewCashFlow): Promise<number> {
  const s = cashFlowInsert(f);
  const r = await db.execute(s.sql, s.params);
  return r.lastInsertId;
}

/** Puts a deleted entry back exactly as it was (same id while it is free), for "Undo". */
export async function reinsertCashFlow(db: Db, f: CashFlow): Promise<void> {
  await db.execute(
    `INSERT INTO cashflows (id, ${FLOW_COLS.join(', ')}, recurring_id, created_at)
     VALUES (${oldIdIfFree('cashflows')}, ${FLOW_COLS.map(() => '?').join(', ')}, ?, ?)`,
    [f.id, f.id, ...flowValues(f), f.recurringId, f.createdAt],
  );
}

/**
 * Deletes an entry only while it is still the one given (same id, date, amount, note, rule and time added),
 * for "Undo" of entries just added: by then SQLite may have given the id of a deleted one to a new entry.
 */
export function cashFlowDeleteIfSame(f: CashFlow): Statement {
  return {
    sql: 'DELETE FROM cashflows WHERE id = ? AND date = ? AND amount = ? AND note = ? AND recurring_id IS ? AND created_at = ?',
    params: [f.id, f.date, f.amount, f.note, f.recurringId, f.createdAt],
  };
}

// ---------- repeating income & expenses ----------

const REC_COLS = ['portfolio_id', 'kind', 'amount', 'currency', 'category', 'note', 'day', 'start_date', 'last_date', 'active'] as const;

function recValues(r: NewRecurring): SqlValue[] {
  return [r.portfolioId, r.kind, r.amount, r.currency, r.category, r.note, r.day, r.startDate, r.lastDate, r.active ? 1 : 0];
}

export async function insertRecurring(db: Db, r: NewRecurring): Promise<number> {
  const res = await db.execute(
    `INSERT INTO recurring (${REC_COLS.join(', ')}) VALUES (${REC_COLS.map(() => '?').join(', ')})`,
    recValues(r),
  );
  return res.lastInsertId;
}

export async function setRecurringActive(db: Db, id: number, active: boolean): Promise<void> {
  await db.execute('UPDATE recurring SET active = ? WHERE id = ?', [active ? 1 : 0, id]);
}

/**
 * Turns a paused rule back on and, in the same statement, moves its last date up to `skipTo` (never back),
 * so the days that passed while it was paused are not added. A rule that added nothing yet has no last date.
 */
export async function resumeRecurring(db: Db, id: number, skipTo: string): Promise<void> {
  await db.execute(`UPDATE recurring SET active = 1, last_date = MAX(COALESCE(last_date, ''), ?) WHERE id = ?`, [skipTo, id]);
}

/** Stops a rule. Entries it already added stay. */
export async function deleteRecurring(db: Db, id: number): Promise<void> {
  await db.execute('DELETE FROM recurring WHERE id = ?', [id]);
}

export function recurringLastDate(id: number, lastDate: string): Statement {
  return { sql: 'UPDATE recurring SET last_date = ? WHERE id = ?', params: [lastDate, id] };
}

export async function updateCashFlow(db: Db, id: number, f: NewCashFlow): Promise<void> {
  await db.execute(`UPDATE cashflows SET ${FLOW_COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
    ...flowValues(f),
    id,
  ]);
}

export async function deleteCashFlow(db: Db, id: number): Promise<void> {
  await db.execute('DELETE FROM cashflows WHERE id = ?', [id]);
}

// ---------- notification history ----------

/** How many notifications are kept (oldest are removed). */
export const NOTICE_LIMIT = 200;

export async function loadNoticeRows(db: Db): Promise<Notice[]> {
  const rows = await db.select(`SELECT * FROM notifications ORDER BY id DESC LIMIT ${NOTICE_LIMIT}`);
  return rows.map(toNotice);
}

export async function insertNotice(db: Db, n: NewNotice): Promise<void> {
  await db.batch([
    {
      sql: 'INSERT INTO notifications (kind, title, body, ref_id, data) VALUES (?, ?, ?, ?, ?)',
      params: [n.kind, n.title, n.body, n.refId, n.data ? JSON.stringify(n.data) : null],
    },
    {
      sql: `DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY id DESC LIMIT ${NOTICE_LIMIT})`,
    },
  ]);
}

export async function markNoticesRead(db: Db): Promise<void> {
  await db.execute('UPDATE notifications SET read = 1 WHERE read = 0');
}

export async function clearNotices(db: Db): Promise<void> {
  await db.execute('DELETE FROM notifications');
}

// ---------- quotes, settings, snapshots ----------

export function quoteUpsert(q: Quote): Statement {
  return {
    sql: `INSERT INTO quotes (key, price, bid, ask, currency, source, as_of, fetched_at, extra)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET price = excluded.price, bid = excluded.bid, ask = excluded.ask,
            currency = excluded.currency, source = excluded.source, as_of = excluded.as_of,
            fetched_at = excluded.fetched_at, extra = excluded.extra`,
    params: [
      q.key,
      q.price,
      q.bid,
      q.ask,
      q.currency,
      q.source,
      q.asOf,
      q.fetchedAt,
      q.extra ? JSON.stringify(q.extra) : null,
    ],
  };
}

export async function upsertQuotes(db: Db, quotes: Quote[]): Promise<void> {
  if (quotes.length) await db.batch(quotes.map(quoteUpsert));
}

export async function setSetting(db: Db, key: string, value: unknown): Promise<void> {
  await db.execute(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, JSON.stringify(value)],
  );
}

export function snapshotUpsert(s: Snapshot): Statement {
  return {
    sql: `INSERT INTO snapshots (date, portfolio_id, value_usd, cost_usd, value_syp, cost_syp, realized_usd, realized_syp)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(date, portfolio_id) DO UPDATE SET value_usd = excluded.value_usd,
            cost_usd = excluded.cost_usd, value_syp = excluded.value_syp, cost_syp = excluded.cost_syp,
            realized_usd = excluded.realized_usd, realized_syp = excluded.realized_syp`,
    params: [
      s.date,
      s.portfolioId,
      s.valueUsd,
      s.costUsd,
      s.valueSyp ?? null,
      s.costSyp ?? null,
      s.realizedUsd ?? null,
      s.realizedSyp ?? null,
    ],
  };
}

export async function upsertSnapshots(db: Db, snaps: Snapshot[]): Promise<void> {
  if (snaps.length) await db.batch(snaps.map(snapshotUpsert));
}

export function assetPriceUpsert(p: AssetPrice): Statement {
  return {
    sql: `INSERT INTO asset_prices (asset_id, date, usd, syp) VALUES (?, ?, ?, ?)
          ON CONFLICT(asset_id, date) DO UPDATE SET usd = excluded.usd, syp = excluded.syp`,
    params: [p.assetId, p.date, p.usd, p.syp],
  };
}

export async function upsertAssetPrices(db: Db, prices: AssetPrice[]): Promise<void> {
  if (prices.length) await db.batch(prices.map(assetPriceUpsert));
}
