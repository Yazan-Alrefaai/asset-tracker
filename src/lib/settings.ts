import { DEFAULT_EMERGENCY_TARGET, isEmergencyTarget, type EmergencyTarget } from './emergency';
import { DEFAULT_LOCK_AFTER, isLockAfter, type LockAfter } from './lock';

export type Language = 'en' | 'ar';
export type Theme = 'system' | 'light' | 'dark';

/**
 * Languages the app has text for. Listed here rather than read from the texts, because the texts
 * module imports the store, which imports this file (a test checks that both lists agree).
 */
export const LANGUAGES: Language[] = ['en', 'ar'];
export const THEMES: Theme[] = ['system', 'light', 'dark'];

/** What the menu bar / tray shows. */
export type TrayItem = 'usd' | 'gold21' | 'gold24' | 'xau' | 'xag' | 'btc' | 'spy' | 'total';
export const TRAY_ITEMS: TrayItem[] = ['usd', 'gold21', 'gold24', 'xau', 'xag', 'btc', 'spy', 'total'];

export interface Settings {
  language: Language;
  theme: Theme;
  /** Which currency is shown big; the other is shown small next to it. */
  mainCurrency: 'USD' | 'SYP';
  /** Also show old Syrian pounds (×100) next to new ones. */
  showOldSyp: boolean;
  /** How often to refresh metals, crypto and stocks (seconds). */
  refreshSeconds: number;
  /** Where the USD→SYP market rate comes from. */
  sypSource: 'sptoday' | 'manual';
  sypManualBuy: number | null;
  sypManualSell: number | null;
  /** sp-today city slug ('damascus' = "Syria - general"). */
  sypCity: string;
  /** Value gold with the Syrian market price per karat, or with the world (spot) price. */
  metalPricing: 'local' | 'global';
  lastBackupDate: string | null;

  /** Send system notifications when a price alert fires. */
  notifications: boolean;
  /** Prices shown in the menu bar (macOS) or tray tooltip (Windows). */
  trayItems: TrayItem[];
  /** Closing the window keeps the app running in the menu bar / tray (alerts keep working). */
  keepInTray: boolean;

  /** Zakat: nisab by 85 g of gold or 595 g of silver. */
  zakatBasis: 'gold' | 'silver';
  /** Zakat: count gold/silver jewelry that is worn (scholars differ). */
  zakatIncludeJewelry: boolean;
  /** Zakat: debts due now, deducted before the 2.5%. */
  zakatDebts: number;
  zakatDebtsCurrency: string;
  /** Zakat: portfolio ids to include (null = all). */
  zakatPortfolios: number[] | null;
  /** Zakat: per-asset include/exclude overrides (asset id → include). */
  zakatOverrides: Record<string, boolean>;

  /** Monthly spending limit for income & expenses (null = no budget). */
  budgetMonthly: number | null;
  budgetCurrency: 'USD' | 'SYP';
  /** Portfolio the budget watches (null = all portfolios). */
  budgetPortfolio: number | null;
  /** Notify at 80% and 100% of the budget. */
  budgetAlerts: boolean;
  /** Last budget warning sent, as "YYYY-MM:80" or "YYYY-MM:100" (so each one is sent once a month). */
  budgetNotified: string;

  /** Emergency fund goal, in months of spending (3, 6 or 12). */
  emergencyMonths: EmergencyTarget;
  /** Your own monthly spending for the emergency fund (null = average of recorded expenses). */
  emergencyMonthly: number | null;
  emergencyCurrency: 'USD' | 'SYP';

  /** App lock: minutes without use before the app locks itself (0 = only when the window is closed). */
  lockAfter: LockAfter;
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'en',
  theme: 'system',
  mainCurrency: 'USD',
  showOldSyp: true,
  refreshSeconds: 60,
  sypSource: 'sptoday',
  sypManualBuy: null,
  sypManualSell: null,
  sypCity: 'damascus',
  metalPricing: 'local',
  lastBackupDate: null,
  notifications: true,
  trayItems: ['usd', 'gold21', 'btc'],
  keepInTray: true,
  zakatBasis: 'gold',
  zakatIncludeJewelry: true,
  zakatDebts: 0,
  zakatDebtsCurrency: 'USD',
  zakatPortfolios: null,
  zakatOverrides: {},
  budgetMonthly: null,
  budgetCurrency: 'USD',
  budgetPortfolio: null,
  budgetAlerts: true,
  budgetNotified: '',
  emergencyMonths: DEFAULT_EMERGENCY_TARGET,
  emergencyMonthly: null,
  emergencyCurrency: 'USD',
  lockAfter: DEFAULT_LOCK_AFTER,
};

export function initialLanguage(): Language {
  try {
    return navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
  } catch {
    return 'en';
  }
}

const oneOf = (list: readonly unknown[]) => (v: unknown) => list.includes(v);
const orNull = (check: (v: unknown) => boolean) => (v: unknown) => v === null || check(v);
const isBoolean = (v: unknown): boolean => typeof v === 'boolean';
const isString = (v: unknown): boolean => typeof v === 'string';
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPositive = (v: unknown): boolean => isNumber(v) && v > 0;
const isId = (v: unknown): boolean => isNumber(v) && Number.isInteger(v);
const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The values each setting may hold. Settings come from the database, from JSON backups (maybe edited by
 * hand, or made by a newer app that knows more choices) and from the start-up cache, so the right type is
 * not enough: a language the app has no text for leaves the window blank on every start.
 */
const VALID: { [K in keyof Settings]: (v: unknown) => boolean } = {
  language: oneOf(LANGUAGES),
  theme: oneOf(THEMES),
  mainCurrency: oneOf(['USD', 'SYP']),
  showOldSyp: isBoolean,
  refreshSeconds: isPositive,
  sypSource: oneOf(['sptoday', 'manual']),
  sypManualBuy: orNull(isPositive),
  sypManualSell: orNull(isPositive),
  sypCity: isString,
  metalPricing: oneOf(['local', 'global']),
  lastBackupDate: orNull(isString),
  notifications: isBoolean,
  trayItems: Array.isArray,
  keepInTray: isBoolean,
  zakatBasis: oneOf(['gold', 'silver']),
  zakatIncludeJewelry: isBoolean,
  zakatDebts: (v) => isNumber(v) && v >= 0,
  zakatDebtsCurrency: isString,
  zakatPortfolios: orNull((v) => Array.isArray(v) && v.every(isId)),
  zakatOverrides: isPlainObject,
  budgetMonthly: orNull(isPositive),
  budgetCurrency: oneOf(['USD', 'SYP']),
  budgetPortfolio: orNull(isId),
  budgetAlerts: isBoolean,
  budgetNotified: isString,
  emergencyMonths: isEmergencyTarget,
  emergencyMonthly: orNull(isPositive),
  emergencyCurrency: oneOf(['USD', 'SYP']),
  lockAfter: isLockAfter,
};

/**
 * The value to use for one stored setting, or undefined to keep the default. Own keys only: a row named
 * "__proto__" or "constructor" is not a setting.
 */
function settingValue(key: string, v: unknown): unknown {
  if (!Object.prototype.hasOwnProperty.call(VALID, key) || !VALID[key as keyof Settings](v)) return undefined;
  // Lists keep the items this version knows (a newer app may offer more menu-bar prices).
  if (key === 'trayItems') return (v as unknown[]).filter((x) => (TRAY_ITEMS as unknown[]).includes(x));
  if (key === 'zakatOverrides') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([id, on]) => /^\d+$/.test(id) && typeof on === 'boolean'));
  }
  return v;
}

/** Only the settings this version knows, with values it can use (a backup's settings, the start-up cache). */
export function cleanSettings(raw: unknown): Partial<Settings> {
  const out: Record<string, unknown> = {};
  if (!isPlainObject(raw)) return out;
  for (const [key, v] of Object.entries(raw)) {
    const value = settingValue(key, v);
    if (value !== undefined) out[key] = value;
  }
  return out as Partial<Settings>;
}

/** Merge stored key/value rows (JSON values) over the defaults, ignoring unknown or broken entries. */
export function parseSettings(rows: { key: string; value: string }[]): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, language: initialLanguage() };
  const target = s as unknown as Record<string, unknown>;
  for (const { key, value } of rows) {
    try {
      const v = settingValue(key, JSON.parse(value));
      if (v !== undefined) target[key] = v;
    } catch {
      /* ignore broken value */
    }
  }
  return s;
}

/** Small cache in localStorage so theme and language apply before the database loads. */
const UI_CACHE_KEY = 'asset-tracker:ui';

export function readUiCache(): Partial<Pick<Settings, 'language' | 'theme'>> {
  try {
    const cached = cleanSettings(JSON.parse(localStorage.getItem(UI_CACHE_KEY) ?? '{}'));
    const out: Partial<Pick<Settings, 'language' | 'theme'>> = {};
    if (cached.language) out.language = cached.language;
    if (cached.theme) out.theme = cached.theme;
    return out;
  } catch {
    return {};
  }
}

export function writeUiCache(s: Pick<Settings, 'language' | 'theme'>): void {
  try {
    localStorage.setItem(UI_CACHE_KEY, JSON.stringify({ language: s.language, theme: s.theme }));
  } catch {
    /* storage may be unavailable */
  }
}
