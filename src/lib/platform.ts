/** True inside the Tauri desktop app; false in a normal browser tab (dev/demo mode). */
export const isTauri: boolean = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** True on a Mac (Touch ID and the Mac login password are offered there). */
export const isMac: boolean = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent);
