/**
 * Pop-out widgets: small frameless windows (always on top by default) that show a live card.
 * Each widget keeps its own settings row ("widget:<label>") with position, size and pin state,
 * so several windows never overwrite each other's data. The main window opens widgets; a widget
 * window only reads, and saves its own row through a command made for that (saveOwnWidget).
 */
import { getDb, saveBrowserDbNow } from '../lib/db';
import { deleteSetting, loadWidgetRows, setSetting, WIDGET_KEY_PREFIX } from '../lib/db/repo';
import { isTauri } from '../lib/platform';

export type WidgetKind = 'total' | 'prices' | 'asset';

export interface WidgetConfig {
  label: string;
  kind: WidgetKind;
  /** portfolio id for "total" (0 = all), asset id for "asset", 0 for "prices" */
  ref: number;
  open: boolean;
  onTop: boolean;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

const SIZES: Record<WidgetKind, [number, number]> = {
  total: [300, 176],
  prices: [300, 236],
  asset: [300, 176],
};

export function widgetLabel(kind: WidgetKind, ref = 0): string {
  return kind === 'prices' ? 'widget-prices' : `widget-${kind}-${ref}`;
}

export function widgetHash(kind: WidgetKind, ref = 0): string {
  return kind === 'prices' ? '#/widget/prices' : `#/widget/${kind}/${ref}`;
}

export function parseWidgetConfig(value: string): WidgetConfig | null {
  try {
    const c = JSON.parse(value) as Partial<WidgetConfig>;
    if (!c || typeof c.label !== 'string' || !c.label.startsWith('widget-')) return null;
    if (c.kind !== 'total' && c.kind !== 'prices' && c.kind !== 'asset') return null;
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    return {
      label: c.label,
      kind: c.kind,
      ref: n(c.ref) ?? 0,
      open: c.open !== false,
      onTop: c.onTop !== false,
      x: n(c.x),
      y: n(c.y),
      w: n(c.w),
      h: n(c.h),
    };
  } catch {
    return null;
  }
}

export async function readWidgetConfigs(): Promise<WidgetConfig[]> {
  const rows = await loadWidgetRows(await getDb());
  return rows.map((r) => parseWidgetConfig(r.value)).filter((c): c is WidgetConfig => c != null);
}

export async function readWidgetConfig(label: string): Promise<WidgetConfig | null> {
  return (await readWidgetConfigs()).find((c) => c.label === label) ?? null;
}

export async function saveWidgetConfig(c: WidgetConfig): Promise<void> {
  await setSetting(await getDb(), `${WIDGET_KEY_PREFIX}${c.label}`, c);
}

/** What a widget window saves about itself (which widget it is follows from the window). */
export type WidgetPlace = Pick<WidgetConfig, 'open' | 'onTop' | 'x' | 'y' | 'w' | 'h'>;

/**
 * Inside a widget window (desktop app): saves where it is, its size, whether it stays on top and
 * whether it is open. Widget windows may not write to the database; this command changes only the
 * calling window's own row (src-tauri/src/widgets.rs).
 */
export async function saveOwnWidget(c: WidgetPlace): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  const { open, onTop, x, y, w, h } = c;
  await invoke('widget_save', { place: { open, onTop, x, y, w, h } });
}

export async function forgetWidget(label: string): Promise<void> {
  await deleteSetting(await getDb(), `${WIDGET_KEY_PREFIX}${label}`);
}

/** The portfolios and assets there are now (every row, archived assets too). */
interface Existing {
  portfolios: { id: number }[];
  assets: { id: number }[];
}

/** False once the portfolio or asset a widget shows was deleted (the prices and the all-portfolios total always exist). */
export function widgetTargetExists(c: Pick<WidgetConfig, 'kind' | 'ref'>, now: Existing): boolean {
  if (c.kind === 'asset') return now.assets.some((a) => a.id === c.ref);
  if (c.kind === 'total' && c.ref !== 0) return now.portfolios.some((p) => p.id === c.ref);
  return true;
}

/**
 * Closes and forgets the widgets of deleted portfolios and assets: none stays on top showing $0, comes back
 * at the next start, or turns into the widget of a new portfolio or asset that gets the same id.
 */
export async function forgetDeletedWidgets(now: Existing): Promise<void> {
  for (const c of await readWidgetConfigs()) {
    if (widgetTargetExists(c, now)) continue;
    if (isTauri) {
      try {
        const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
        await (await WebviewWindow.getByLabel(c.label))?.close();
      } catch {
        /* the window is already gone */
      }
    }
    await forgetWidget(c.label);
  }
}

/** Saved position is only reused when it is still on one of the screens. */
async function onScreen(x: number, y: number): Promise<boolean> {
  try {
    const { availableMonitors } = await import('@tauri-apps/api/window');
    for (const mon of await availableMonitors()) {
      const pos = mon.position.toLogical(mon.scaleFactor);
      const size = mon.size.toLogical(mon.scaleFactor);
      if (x >= pos.x - 40 && y >= pos.y - 10 && x < pos.x + size.width - 60 && y < pos.y + size.height - 60) return true;
    }
  } catch {
    /* fall through */
  }
  return false;
}

async function createWindow(c: WidgetConfig): Promise<void> {
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  if (await WebviewWindow.getByLabel(c.label)) return;
  const [w, h] = SIZES[c.kind];
  const place = c.x != null && c.y != null && (await onScreen(c.x, c.y)) ? { x: c.x, y: c.y } : { center: true };
  new WebviewWindow(c.label, {
    url: `index.html${widgetHash(c.kind, c.ref)}`,
    title: 'Asset Tracker',
    width: c.w ?? w,
    height: c.h ?? h,
    minWidth: 220,
    minHeight: 120,
    ...place,
    decorations: false,
    resizable: true,
    alwaysOnTop: c.onTop,
    skipTaskbar: true,
    shadow: true,
    focus: true,
  });
}

export async function openWidget(kind: WidgetKind, ref = 0): Promise<void> {
  const label = widgetLabel(kind, ref);
  if (!isTauri) {
    // Browser demo: the widget opens with the database this window has saved, so save what is still pending.
    saveBrowserDbNow();
    const [w, h] = SIZES[kind];
    window.open(widgetHash(kind, ref), label, `popup,width=${w},height=${h}`);
    return;
  }
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const existing = await WebviewWindow.getByLabel(label);
  if (existing) {
    await existing.setFocus();
    return;
  }
  const saved = await readWidgetConfig(label);
  const c: WidgetConfig = saved ? { ...saved, open: true } : { label, kind, ref, open: true, onTop: true };
  await saveWidgetConfig(c);
  await createWindow(c);
}

/**
 * Desktop app start: bring back the widgets that were open last time. Those of portfolios or assets deleted
 * by an older version are forgotten instead, before a new one gets the same id.
 */
export async function reopenWidgets(now: Existing): Promise<void> {
  if (!isTauri) return;
  for (const c of await readWidgetConfigs()) {
    if (!widgetTargetExists(c, now)) await forgetWidget(c.label).catch(() => {});
    else if (c.open) await createWindow(c).catch(() => {});
  }
}
