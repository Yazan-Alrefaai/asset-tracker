import { create } from 'zustand';
import type { LockStatus } from '../lib/lock';
import type { Alert, Asset, AssetPrice, CashFlow, Notice, Portfolio, Quote, Recurring, Snapshot, Tx } from '../lib/model';
import type { SpCity } from '../lib/prices/sptoday';
import { DEFAULT_SETTINGS, initialLanguage, readUiCache, type Settings } from '../lib/settings';

export type PriceGroup = 'metals' | 'syp' | 'crypto' | 'stocks' | 'fx';
export const PRICE_GROUPS: PriceGroup[] = ['metals', 'syp', 'crypto', 'stocks', 'fx'];

export interface GroupStatus {
  running: boolean;
  /** ms timestamp of the last attempt */
  lastAttempt: number;
  lastOk: string | null;
  lastError: string | null;
  /** Failed attempts in a row (0 after a success). */
  failures: number;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error';
  /** One button on the toast, e.g. "Undo". */
  action?: { label: string; run: () => void | Promise<void> };
  /** The same message without your own amounts, shown instead while numbers are hidden. */
  hidden?: string;
}

export interface AppState {
  ready: boolean;
  bootError: string | null;
  settings: Settings;
  portfolios: Portfolio[];
  assets: Asset[];
  txs: Tx[];
  snapshots: Snapshot[];
  /** Price history: one price per asset per day, oldest first for each asset. */
  assetPrices: AssetPrice[];
  alerts: Alert[];
  cashflows: CashFlow[];
  /** Notification history, newest first. */
  notices: Notice[];
  recurring: Recurring[];
  quotes: Record<string, Quote>;
  status: Record<PriceGroup, GroupStatus>;
  spCities: SpCity[];
  privacy: boolean;
  /** App lock; null until known (treated as locked, so nothing shows before it is known). */
  lock: LockStatus | null;
  portfolioFilter: number | 'all';
  toasts: Toast[];
}

const cachedUi = readUiCache();
const idle = (): GroupStatus => ({ running: false, lastAttempt: 0, lastOk: null, lastError: null, failures: 0 });

export const useStore = create<AppState>(() => ({
  ready: false,
  bootError: null,
  settings: {
    ...DEFAULT_SETTINGS,
    language: cachedUi.language ?? initialLanguage(),
    theme: cachedUi.theme ?? 'system',
  },
  portfolios: [],
  assets: [],
  txs: [],
  snapshots: [],
  assetPrices: [],
  alerts: [],
  cashflows: [],
  notices: [],
  recurring: [],
  quotes: {},
  status: { metals: idle(), syp: idle(), crypto: idle(), stocks: idle(), fx: idle() },
  spCities: [],
  privacy: false,
  lock: null,
  portfolioFilter: 'all',
  toasts: [],
}));

let toastSeq = 0;

export function dismissToast(id: number): void {
  useStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export function toast(text: string, kind: Toast['kind'] = 'ok', ms = 4500, action?: Toast['action'], hidden?: string): void {
  const id = ++toastSeq;
  useStore.setState((s) => ({ toasts: [...s.toasts, { id, text, kind, action, hidden }] }));
  setTimeout(() => dismissToast(id), ms);
}

/**
 * "Deleted" with an Undo button for 8 seconds. An Undo that fails says so in an error message (`failed`, then
 * the reason): the toast is gone by then, and nobody else would ever hear about it.
 */
export function toastUndo(text: string, undoLabel: string, undo: () => Promise<void>, failed?: string): void {
  toast(text, 'ok', 8000, {
    label: undoLabel,
    run: async () => {
      try {
        await undo();
      } catch (e) {
        toast(failed ? `${failed}: ${errorText(e)}` : errorText(e), 'error', 8000);
      }
    },
  });
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}
