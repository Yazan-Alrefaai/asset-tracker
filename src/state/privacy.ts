/**
 * "Hide numbers": one switch for every window. The choice is kept in local storage (shared by all the
 * windows), so a reload or a restart keeps numbers hidden (a pop-out in the browser demo reloads every
 * minute), and the other windows follow at once: the desktop app tells them with an event, and the
 * browser demo's pop-outs, which are other tabs, see the change in storage (as with the app lock).
 * It is not a setting in the database, so widgets never need to write there.
 */
import { isTauri } from '../lib/platform';
import { useStore } from './store';

const KEY = 'asset-tracker:privacy';
const EVENT = 'privacy-changed';

function saved(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** Hides (or shows) numbers in this window and in every other one. */
export function setPrivacy(on: boolean): void {
  useStore.setState({ privacy: on });
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* storage may be unavailable; this window still follows the switch */
  }
  if (isTauri) void tellOtherWindows(on);
}

async function tellOtherWindows(on: boolean): Promise<void> {
  try {
    const { emit } = await import('@tauri-apps/api/event');
    await emit(EVENT, on);
  } catch {
    /* no other windows to tell */
  }
}

/** Start-up, in every window: takes the kept choice, then follows changes made in the other windows. */
export async function initPrivacy(): Promise<void> {
  useStore.setState({ privacy: saved() });
  try {
    if (isTauri) {
      const { listen } = await import('@tauri-apps/api/event');
      await listen<boolean>(EVENT, (e) => useStore.setState({ privacy: e.payload === true }));
      // A change made in another window while this one was getting ready to listen is in storage already.
      useStore.setState({ privacy: saved() });
    } else {
      window.addEventListener('storage', (e) => {
        if (e.key === KEY) useStore.setState({ privacy: e.newValue === '1' });
      });
    }
  } catch {
    /* this window keeps its own switch */
  }
}
