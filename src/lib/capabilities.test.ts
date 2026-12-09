import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import main from '../../src-tauri/capabilities/default.json';
import widgets from '../../src-tauri/capabilities/widgets.json';
import { PRICE_HOSTS } from './hosts';

/**
 * What each desktop window may ask the Rust side for. Tauri checks every call against
 * src-tauri/capabilities/*.json, but only for commands listed in src-tauri/build.rs.
 */

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/** The commands widget windows may call: read data and the lock state, bring the app forward, save their own place. */
const WIDGET_COMMANDS = ['db_select', 'lock_status', 'show_main_window', 'widget_save'];

/**
 * Where a widget window calls each of them: its view, its own settings row, and what booting it reads
 * (bootWidget in state/actions.ts: the lock state, then the data). lock.ts and lib/db also hold
 * main-window commands; WidgetView.test.tsx boots a widget with all of those refused.
 */
const WIDGET_CALLS: Record<string, string> = {
  db_select: 'src/lib/db/index.ts',
  lock_status: 'src/state/lock.ts',
  show_main_window: 'src/pages/WidgetView.tsx',
  widget_save: 'src/state/widgets.ts',
};

/** Commands registered in lib.rs, without their module ("db::db_select" → "db_select"). Works with \r\n too. */
function registeredCommands(): string[] {
  const list = /generate_handler!\[([^\]]*)\]/.exec(read('src-tauri/src/lib.rs'))?.[1] ?? '';
  return list
    .split(',')
    .map((s) => s.trim().split('::').pop() ?? '')
    .filter(Boolean)
    .sort();
}

/** Commands build.rs lists for Tauri's access checks. */
function declaredCommands(): string[] {
  const list = /const COMMANDS: &\[&str\] = &\[([^\]]*)\]/.exec(read('src-tauri/build.rs'))?.[1] ?? '';
  return Array.from(list.matchAll(/"(\w+)"/g), (m) => m[1]).sort();
}

type Capability = { windows: string[]; permissions: (string | { identifier: string; allow?: { url: string }[] })[] };
const ids = (c: Capability) => c.permissions.map((p) => (typeof p === 'string' ? p : p.identifier));
/** The app's own permissions ("allow-db-select") as command names ("db_select"). Plugins' have a "name:" prefix. */
const appCommands = (c: Capability) =>
  ids(c)
    .filter((id) => !id.includes(':'))
    .map((id) => {
      expect(id).toMatch(/^allow-/);
      return id.slice('allow-'.length).split('-').join('_');
    })
    .sort();

describe('desktop window permissions', () => {
  it('lists every command for the access checks, and lets the main window call each one', () => {
    const registered = registeredCommands();
    expect(registered).toContain('db_execute');
    expect(registered).toContain('widget_save');
    expect(declaredCommands()).toEqual(registered);
    expect(main.windows).toEqual(['main']);
    expect(appCommands(main)).toEqual(registered);
  });

  it('lets widget windows only read data, follow the lock, bring the app forward and save their own place', () => {
    expect(widgets.windows).toEqual(['widget-*']);
    expect(appCommands(widgets)).toEqual(WIDGET_COMMANDS);
    // No network, files, dialogs or notifications: only Tauri's own window permissions.
    expect(ids(widgets).filter((id) => id.includes(':') && !id.startsWith('core:'))).toEqual([]);
  });

  it('names no other command in the code that runs in a widget window', () => {
    const invoked = (path: string) => Array.from(read(path).matchAll(/invoke(?:<[^>]*>)?\(\s*'(\w+)'/g), (m) => m[1]);
    expect(invoked('src/pages/WidgetView.tsx')).toEqual(['show_main_window']);
    // widgets.ts also holds the main window's side (opening widgets), which writes through the database helpers.
    expect(invoked('src/state/widgets.ts')).toEqual(['widget_save']);
    // The widget view itself never writes to the database.
    expect(read('src/pages/WidgetView.tsx')).not.toMatch(/saveWidgetConfig|getDb|lib\/db/);
    for (const cmd of [...invoked('src/pages/WidgetView.tsx'), ...invoked('src/state/widgets.ts')]) expect(WIDGET_COMMANDS).toContain(cmd);
    // Every command widgets are allowed is one the code really calls on a widget's way, and no more.
    for (const [cmd, path] of Object.entries(WIDGET_CALLS)) expect(invoked(path), path).toContain(cmd);
    expect(Object.keys(WIDGET_CALLS).sort()).toEqual(WIDGET_COMMANDS);
  });

  it('allows price requests to exactly the price hosts the app knows', () => {
    const http = (main as Capability).permissions.find((p) => typeof p !== 'string' && p.identifier === 'http:default');
    const urls = typeof http === 'string' ? [] : (http?.allow ?? []).map((a) => a.url);
    expect(urls.sort()).toEqual(PRICE_HOSTS.map((h) => `https://${h}/*`).sort());
  });
});
