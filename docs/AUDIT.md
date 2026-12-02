# Asset Tracker audit

## Update — 2 December 2026 (after v0.4.0)

New since then: **CSV import** of income & expenses (the app's own export, edited or not): preview first, entries already in the app are skipped, broken rows are listed by row number, files not saved as UTF-8 are refused (Arabic would be garbled), one transaction with Undo.

### Where things stand

| Check | Now |
|---|---|
| Unit and screen tests | **218** (`npm test`), including forms, dialogs, the crash screen, Undo, the daily-copy timer and CSV import |
| Rust tests | **8** (`cargo test`): SQL values, all-or-nothing batches, backup names and clean-up |
| End-to-end tests | **17** (`npm run test:e2e`): 11 user flows with fixed prices (incl. CSV export → import), and 6 accessibility sweeps (incl. the import preview) |
| Accessibility | axe (WCAG 2.1 AA): every page in English and Arabic, light and dark, plus the buy/sell, income, alert, asset and budget forms open, in both languages. **0 problems.** |
| CI | Windows, macOS and Linux (typecheck + tests), Rust tests and lints with warnings as errors, `cargo audit`, end-to-end and accessibility in a real browser |
| Rust dependencies | `cargo audit`: **0 vulnerabilities**. A yanked `sha2` (build-time only) was updated. The remaining warnings (unmaintained `chrono`, `proc-macro-error`, `zbus_names`, `zvariant`, `zvariant_derive`; unsound `glib`) are not in the Mac or Windows apps: Linux-only (GTK/DBus) or unused, checked with `cargo tree` for both targets. |
| Releases | Tested on Windows and macOS before tagging (the release workflow is run on the version branch first) |

### Fixed since 27 November

| Area | Finding | Fix |
|---|---|---|
| Accessibility | Warning text (amber `#b47800`) was 3.3:1 on light backgrounds (minimum 4.5:1). | `#8a5a00`, at least 4.76:1 on every light background it is used on. |
| Accessibility | Secondary grey text (`#78766f`) was 4.2:1 on the page background. | `#6b6962`, at least 4.82:1; still clearly lighter than body text. The dark theme already passed (5.6:1 and up). |
| Accessibility | The sidebar price ticker was a button labelled "Live prices" that held a list: the name did not match what is shown, and a list cannot go inside a button. | A link named by the prices it shows. |
| Accessibility | Two Settings checkboxes had no name for screen readers. | Named. |
| Accessibility | The Per g / Total switch sat inside the price field's label. | Moved beside the label. |
| Release | 0.3.0 failed to build on Windows only (a test read files with Unix line endings). | Fixed, and CI now runs on Windows too. |
| Robustness | A page that failed to draw left a blank window. | A crash screen with Reload and Copy details; the sidebar keeps working. |
| Data safety | **The daily copy stopped while the app stayed open.** It only ran when the app started, and the app is meant to stay open in the menu bar for days. Found on a real install: one copy from 27 Nov, none since. | Checked every 10 minutes, independent of prices (works offline); at most one copy a day; a failed copy is retried. Repeating entries use the same timer. |
| Data safety | Database upgrades ran without a copy taken just before. | The desktop app saves a dated copy (e.g. `2026-12-02-before-v6`) before upgrading an existing database. Not yet run on a real desktop: the first run will be the owner's next restart. |

### Still open

- **#10 Widget windows can write to the database** (hardening; needs testing every widget on the desktop).
- **#11 Browser demo with two tabs**: last tab to save wins (demo only).
- **#12 Code signing**: Apple Developer ID + notarization, and a Windows code-signing certificate.
- **#13 Free price sources** can change without notice.

---

## Audit — 27 November 2026 (v0.3.0)

Full review of the app before handing it to customers: code, security, alerts and notifications,
user interface (Arabic and English, light and dark), and the desktop build.

## How it was checked

- Read every part of the app: price engine, alert engine, notifications, database layer (TypeScript
  and Rust), tray, widgets, capabilities, Content Security Policy, all pages and forms.
- Automated: `npm run typecheck`, `npm test` (146 tests), `npm run build`, `cargo clippy --all-targets`,
  `npm audit`.
- By hand in the app: every page in Arabic and English, dark and light, keyboard only, "hide numbers",
  each alert and budget flow, page reloads (data kept), and the desktop app's database upgrade on a copy
  of real data.

## Findings

| # | Severity | Area | Finding | Status |
|---|---|---|---|---|
| 1 | High (daily use) | Forms | While typing in any form (buy, sell, alert, income/expense), a price update re-rendered the page and moved the cursor back to the first field. | **Fixed** — the dialog's setup now runs only when it opens. |
| 2 | Medium | Alerts | An alert check asked for while another check was running was dropped, so a price crossing at that moment could be missed until the next update. | **Fixed** — checks run one at a time and a request during a run triggers one more run. |
| 3 | Medium | Notifications | A fired alert was only a 12-second toast; if you were away you never knew. | **Improved** — notification history, unread badge in the sidebar, kept after restart. |
| 4 | Low | Notifications | Saved notifications would stay in the language they were sent in. | **Fixed** — they are shown in the app's current language. |
| 5 | Low | Accessibility | Keyboard focus could leave an open dialog; focus was not returned afterwards; dialogs had no accessible name; toasts were not announced as alerts. | **Fixed** — focus trap, focus returned to the button that opened it, `aria-labelledby`, `role="status"`/`"alert"`. |
| 6 | Low | Accessibility | No support for the system "Reduce motion" setting. | **Fixed** — all animation is turned off when it is on. |
| 7 | Low | Display | Zero Syrian pounds showed as "SYP 0.00". | **Fixed** — "SYP 0". |
| 8 | Low | Release | `package-lock.json` still said 0.1.0. | **Fixed** in #4, with a test that fails if versions disagree. |
| 9 | Info | Rust | One clippy style warning. | **Fixed** — clippy is clean. |
| 10 | Hardening | Security | Widget windows are described as read-only but can call the database write commands (`db_execute`, `db_batch`). Exploiting it needs injected script first, which the CSP and the code prevent (see below). | **Open** — recommended: declare app commands in `build.rs` and allow only `db_select` for `widget-*` windows. Needs a test of every widget on the desktop. |
| 11 | Known limit | Browser demo | With two browser tabs open, the last tab to save wins. The desktop app is not affected. | **Open** (demo only). |
| 12 | Customers | Distribution | The macOS build is not signed with an Apple Developer ID or notarized, and the Windows build is not code-signed, so downloads show a security warning. | **Open** — needs an Apple Developer account and a Windows code-signing certificate. |
| 13 | Customers | Price data | Some sources are free public endpoints (Yahoo Finance, the sp-today page). They can change without notice. Backup sources and saved prices limit the impact; the app shows a disclaimer. | **Open** — watch for source changes. |

## Security review

- **Network**: the window cannot reach the internet directly (CSP `default-src 'self'`). All price
  requests go through Rust, limited to the 9 price hosts in `capabilities/default.json`.
- **Scripts**: CSP `script-src 'self'`; no `dangerouslySetInnerHTML`, `innerHTML`, `eval` or
  `new Function`; all text is rendered by React (escaped).
- **Files**: read/write only for files the user picks in a system dialog; backup file names are
  validated in Rust.
- **Database**: every query from the app uses `?` parameters; batches run in one transaction;
  constraints reject impossible rows.
- **Data**: stays in one local SQLite file plus 14 daily backups; nothing else is sent anywhere.
- **Dependencies**: `npm audit` reports 0 vulnerabilities. `cargo audit` was not run (not installed);
  recommended before each release.

## What was added in this round

- **Notification history** (schema v4): every price alert and budget warning is kept (newest 200),
  with an unread badge in the sidebar, "mark all as read" and "clear".
- **Monthly budget** for income & expenses: spending limit in USD or SYP, for all portfolios or one,
  progress bar, amount left, days left, and a warning at 80% and when you go over (each once a month).
- **Alert line as a percentage**: "3% above today's price" instead of typing an exact price.
- **Loading and motion**: app-shaped loading screen with a progress line, short page and dialog
  transitions, toasts that slide in, live prices that flash green/red when they change, placeholders
  while the first prices load, and a dark window background before the app loads.

## Tests

146 automated tests (80 at the start of the day), including: budget totals per portfolio and
currency, warnings once per month, alert lines from percentages, notification history limits and
upgrade from schema v3, text shown in the current language, one-at-a-time alert checks, settings
validation, Arabic/English message parity.
