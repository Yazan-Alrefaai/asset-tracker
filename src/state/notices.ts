/** Notification history and the single place that tells the user something (toast + history + system notification). */
import { MESSAGES } from '../i18n';
import { noticeText } from '../lib/alerts';
import { buildMarket } from '../lib/calc/market';
import { getDb } from '../lib/db';
import * as repo from '../lib/db/repo';
import type { NewNotice } from '../lib/model';
import { sendSystemNotification } from './notify';
import { announceChange } from './sync';
import { toast, useStore } from './store';

export async function reloadNotices(): Promise<void> {
  useStore.setState({ notices: await repo.loadNoticeRows(await getDb()) });
}

/** The words for a notice with the user's own amounts (the total value, the budget's spent and limit) masked as on the screens; prices stay. */
function maskedText(n: NewNotice): { title: string; body: string } {
  const st = useStore.getState();
  const lang = st.settings.language;
  return noticeText(n, buildMarket(st.quotes, st.settings), MESSAGES[lang], lang, true);
}

/**
 * The words the user sees for a notice now: masked while numbers are hidden. The history keeps the
 * full text and masks it only when it is shown.
 */
function shownText(n: NewNotice): { title: string; body: string } {
  return useStore.getState().privacy ? maskedText(n) : n;
}

const oneLine = (x: { title: string; body: string }) => (x.body ? `${x.title} — ${x.body}` : x.title);

/** Shows a toast, keeps it in the history, and sends a system notification when they are turned on. */
export async function notifyUser(n: NewNotice): Promise<void> {
  // The toast also keeps the masked words: hiding numbers while it is up (here or in another window) hides its amounts at once.
  toast(oneLine(shownText(n)), 'ok', 12_000, undefined, oneLine(maskedText(n)));
  try {
    await repo.insertNotice(await getDb(), n);
    await reloadNotices();
    announceChange();
  } catch {
    /* the history is best-effort; the toast and system notification still go out */
  }
  const st = useStore.getState();
  if (!st.settings.notifications) return;
  // While locked, the notification only says that something happened (amounts stay hidden).
  if (st.lock?.locked !== false) await sendSystemNotification(MESSAGES[st.settings.language].lock.notificationTitle, MESSAGES[st.settings.language].lock.notificationBody);
  else {
    // Hidden numbers stay hidden here too: the system keeps notifications (Notification Center).
    const text = shownText(n);
    await sendSystemNotification(text.title, text.body);
  }
}

export async function markAllNoticesRead(): Promise<void> {
  if (!useStore.getState().notices.some((n) => !n.read)) return;
  await repo.markNoticesRead(await getDb());
  await reloadNotices();
  announceChange();
}

export async function clearNoticeHistory(): Promise<void> {
  await repo.clearNotices(await getDb());
  useStore.setState({ notices: [] });
  announceChange();
}
