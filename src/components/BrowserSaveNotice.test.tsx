// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { useStore } from '../state/store';

/** Stands in for the browser database's "saving failed" state (lib/db/browser.test.ts covers the real one). */
const saving = vi.hoisted(() => {
  let failed = false;
  const listeners = new Set<() => void>();
  return {
    browserSaveFailed: () => failed,
    onBrowserSaveFailedChange: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(value: boolean) {
      failed = value;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock('../lib/db', () => ({ browserSaveFailed: saving.browserSaveFailed, onBrowserSaveFailedChange: saving.onBrowserSaveFailedChange }));

const { BrowserSaveNotice } = await import('./BrowserSaveNotice');

function setup(language: 'en' | 'ar' = 'en') {
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language } });
  render(<BrowserSaveNotice />);
}

afterEach(() => {
  cleanup();
  saving.set(false);
});

describe('notice when the browser demo cannot save', () => {
  it('says nothing while changes are saved', () => {
    setup();
    expect(screen.queryByText('Your changes are not being saved')).toBeNull();
  });

  it('warns while changes cannot be saved, points to Settings for a backup, and goes away once saving works again', () => {
    setup();
    act(() => saving.set(true));
    expect(screen.getByText('Your changes are not being saved')).toBeTruthy();
    expect(screen.getByText(/will be gone after a reload\. Export a backup in Settings/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Settings' }).getAttribute('href')).toBe('#/settings');

    act(() => saving.set(false));
    expect(screen.queryByText('Your changes are not being saved')).toBeNull();
  });

  it('shows the warning in Arabic', () => {
    saving.set(true);
    setup('ar');
    expect(screen.getByText('لا تُحفظ تغييراتك')).toBeTruthy();
    // "From the Settings page", not "a backup of the settings": the backup holds everything.
    expect(screen.getByText(/صدّر نسخة احتياطية من صفحة الإعدادات للاحتفاظ بها\.$/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'فتح الإعدادات' }).getAttribute('href')).toBe('#/settings');
  });
});
