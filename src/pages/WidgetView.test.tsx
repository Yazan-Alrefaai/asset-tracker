// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import capability from '../../src-tauri/capabilities/widgets.json';

type Row = Record<string, unknown>;

/**
 * A pop-out widget window of the desktop app, with the Rust side faked. Like Tauri, the fake refuses
 * every command that capabilities/widgets.json does not allow.
 */
const desk = vi.hoisted(() => ({
  allowed: new Set<string>(),
  calls: [] as string[],
  refused: [] as string[],
  saved: [] as Row[],
  saveFails: false,
  locked: false,
  settings: [] as { key: string; value: string }[],
  listeners: new Map<string, (e: { payload: unknown }) => void>(),
  answer: (() => undefined) as (cmd: string, args: Row) => unknown,
}));
const win = vi.hoisted(() => ({
  label: 'widget-total-0',
  moved: undefined as undefined | (() => void),
  resized: undefined as undefined | (() => void),
  setAlwaysOnTop: vi.fn(async (_on: boolean) => {}),
  close: vi.fn(async () => {}),
}));

vi.mock('../lib/platform', () => ({ isTauri: true, isMac: true }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, args: Row = {}) => {
    desk.calls.push(cmd);
    if (!desk.allowed.has(cmd)) {
      desk.refused.push(cmd);
      throw new Error(`Command ${cmd} not allowed by ACL`);
    }
    return desk.answer(cmd, args);
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (event: string, cb: (e: { payload: unknown }) => void) => {
    desk.listeners.set(event, cb);
    return () => desk.listeners.delete(event);
  },
  emit: async (event: string) => {
    desk.calls.push(`emit:${event}`);
  },
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    label: win.label,
    scaleFactor: async () => 2,
    outerPosition: async () => ({ toLogical: (scale: number) => ({ x: 240.4 / scale, y: 160 / scale }) }),
    innerSize: async () => ({ toLogical: (scale: number) => ({ width: 640 / scale, height: 380 / scale }) }),
    onMoved: async (cb: () => void) => {
      win.moved = cb;
      return () => {};
    },
    onResized: async (cb: () => void) => {
      win.resized = cb;
      return () => {};
    },
    setAlwaysOnTop: win.setAlwaysOnTop,
    close: win.close,
    startDragging: async () => {},
  }),
}));

// Widget windows may call only the app commands granted in widgets.json ("allow-db-select" → "db_select").
for (const id of capability.permissions) {
  if (!id.includes(':')) desk.allowed.add(id.slice('allow-'.length).split('-').join('_'));
}

const TABLES: Record<string, Row[]> = {
  portfolios: [{ id: 1, name: '', kind: 'personal', sort_order: 0 }],
  assets: [{ id: 7, portfolio_id: 1, type: 'cash', name: 'Dollars', symbol: 'USD', unit: 'unit', archived: 0, use_manual_price: 0 }],
  transactions: [{ id: 1, asset_id: 7, kind: 'buy', date: '2026-11-01', quantity: 1250, price: 1, currency: 'USD', fees: 0, usd_rate: 1 }],
};

const ownRow = () => desk.settings.find((r) => r.key === `widget:${win.label}`);

desk.answer = (cmd, args) => {
  switch (cmd) {
    case 'lock_status':
      return { enabled: desk.locked, locked: desk.locked, biometric: false, biometricAvailable: false, waitSeconds: 0, triesLeft: 5 };
    case 'db_select': {
      const sql = String(args.sql);
      if (sql.includes("LIKE 'widget:%'")) return desk.settings.filter((r) => r.key.startsWith('widget:'));
      if (sql.includes('FROM settings')) return desk.settings;
      return TABLES[/FROM (\w+)/.exec(sql)?.[1] ?? ''] ?? [];
    }
    case 'widget_save': {
      // As in widgets.rs: the row is always the calling window's own, its kind and id taken from its label.
      if (desk.saveFails) throw new Error('disk full');
      const place = args.place as Row;
      desk.saved.push(place);
      const value = JSON.stringify({ label: win.label, kind: 'total', ref: 0, ...place });
      const row = ownRow();
      if (row) row.value = value;
      else desk.settings.push({ key: `widget:${win.label}`, value });
      return undefined;
    }
    default:
      return undefined;
  }
};

// Loads the app's modules once, outside any test's time limit. Each test then starts them afresh.
await import('../state/actions');
await import('./WidgetView');

/** Opens the widget the way App.tsx does in a "#/widget/total/0" window: boot, then the view. */
async function openWidget({ locked = false } = {}) {
  vi.resetModules();
  Object.assign(desk, { calls: [], refused: [], saved: [], saveFails: false, locked });
  desk.listeners.clear();
  desk.settings = [
    { key: 'language', value: '"en"' },
    { key: `widget:${win.label}`, value: JSON.stringify({ label: win.label, kind: 'total', ref: 0, open: true, onTop: true, x: 10, y: 20 }) },
  ];
  Object.assign(win, { moved: undefined, resized: undefined });
  win.setAlwaysOnTop.mockClear();
  win.close.mockClear();
  const { bootWidget } = await import('../state/actions');
  const { WidgetView } = await import('./WidgetView');
  await bootWidget();
  render(<WidgetView kind="total" refId={0} />);
  await vi.waitFor(() => expect(win.moved).toBeTypeOf('function'));
}

afterEach(() => cleanup());

describe('widget window in the desktop app', () => {
  it('shows its data with only the commands widget windows may call', async () => {
    await openWidget();
    expect(await screen.findByText('$1,250.00')).toBeTruthy();
    // The lock state was read (a refused read would show the amounts even while locked).
    expect(desk.calls).toContain('lock_status');
    expect(desk.calls).toContain('db_select');
    // The main window announces changes; the widget reloads, still only reading.
    desk.listeners.get('data-changed')?.({ payload: null });
    await vi.waitFor(() => expect(desk.calls.filter((c) => c === 'db_select').length).toBeGreaterThan(12));
    expect(desk.refused).toEqual([]);
    expect(desk.calls.filter((c) => c.startsWith('emit:'))).toEqual([]);
  });

  it('saves where it was moved, whether it stays on top and that it was closed, through its own command', async () => {
    await openWidget();
    win.moved?.();
    win.resized?.();
    await vi.waitFor(() => expect(desk.saved).toHaveLength(1), { timeout: 2000 });
    expect(desk.saved[0]).toEqual({ open: true, onTop: true, x: 120, y: 80, w: 320, h: 190 });

    fireEvent.click(screen.getByRole('button', { name: 'Stop keeping on top' }));
    await vi.waitFor(() => expect(desk.saved).toHaveLength(2));
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(false);
    expect(desk.saved[1]).toEqual({ open: true, onTop: false, x: 120, y: 80, w: 320, h: 190 });

    fireEvent.click(screen.getByRole('button', { name: 'Close widget' }));
    await vi.waitFor(() => expect(win.close).toHaveBeenCalledTimes(1));
    expect(desk.saved[2]).toEqual({ open: false, onTop: false, x: 120, y: 80, w: 320, h: 190 });
    expect(JSON.parse(ownRow()?.value ?? '{}')).toMatchObject({ label: 'widget-total-0', kind: 'total', ref: 0, open: false });
    expect(desk.refused).toEqual([]);
    expect(desk.calls).not.toContain('db_execute');
  });

  it('still closes when its place cannot be saved', async () => {
    await openWidget();
    desk.saveFails = true;
    fireEvent.click(screen.getByRole('button', { name: 'Close widget' }));
    await vi.waitFor(() => expect(win.close).toHaveBeenCalledTimes(1));
  });

  it('hides its amounts while the app is locked, and brings the app forward', async () => {
    await openWidget({ locked: true });
    expect(await screen.findByText('Locked')).toBeTruthy();
    expect(screen.queryByText(/\$/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Asset Tracker' }));
    await vi.waitFor(() => expect(desk.calls).toContain('show_main_window'));
    expect(desk.refused).toEqual([]);
  });
});
