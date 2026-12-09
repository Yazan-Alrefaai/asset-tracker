# Asset Tracker audit

## Update — 9 December 2026

A second full audit, on 7 and 8 December. Eight reviews read the whole app in parallel, including a hands-on pass in English and one in Arabic, and reported 71 findings. Each finding was then checked by a separate review that tried to disprove it, 48 of them with a test that reproduces the problem. All 71 held up (26 medium, 45 low after checking); 12 repeat another one, so there were 59 different problems. The fixes and 9 small features were split into 13 packages. Each was built on its own branch, starting from a test that fails without the fix, and reviewed separately before it was merged into `feat/audit-dec-7`. Three packages went back for a fix round after their review (money math, delete and Undo, and prices). After the merge, a final review went over the whole branch again (how the tests run, the tests themselves, everyday use, security, data, Arabic, money math, how the packages fit together, and whether each fix was finished) and re-checked what each package had left for later. It found 43 issues (33 different problems), most of them in this round's own new code or its tests, so they never reached 0.4.0; all 43 were fixed on 6 branches, each fix starting from a test that fails without it, and all six branches passed a separate check. Two short polish rounds (7 more branches, each checked the same way, and two small fixes made directly on the branch) then closed most of what those checks still found. The version is still 0.4.0.

### Where things stand

| Check | Now |
|---|---|
| Unit and screen tests | **893** in 78 files, all passing (`npx vitest run`); 332 before this round |
| Rust tests | **41**, all passing (`cargo test --locked`), and `cargo clippy --all-targets --locked -- -D warnings` is clean; 30 before. New: a widget can save only its own row, `db_select` runs reads only, the backup clean-up spares your own files (also those named with a time or a number), the PIN wait after the clock is set back, and the redirect setting |
| End-to-end tests | **96** in 14 files, in Chromium (`npx playwright test --list`); with WebKit (`PW_WEBKIT=1`), **192** runs. The whole suite was run in both engines on `9d7742c`: 192 passed, 0 failed, in 3.2 minutes. 44 before, Chromium only. New: first start in Arabic, the buy and sell forms (the rate for each side, named switches), the budget pace, backups with a preview, delete and Undo, tile layout, amounts in pounds, an alert on a coin you do not hold, hide numbers in every window, and self-tests for a slow start, errors in widget windows and a widget opened before the demo has saved |
| Accessibility | The axe sweeps (WCAG 2.1 AA) now run in WebKit too, cover the alerts list with each alert's distance, check each page's own heading, and fail when a page has crashed. A new test opens a holding with Tab and Enter, and the buy and sell form is checked for named switches and for the cursor going to the field to fix, in English and Arabic. |
| Typecheck and build | `npm run build` (typecheck, then the web build): clean |
| Desktop app | A debug build of `9d7742c`, with its own identifier and a temporary data folder, was started once: no errors; it created the database (schema 7, 11 tables), made its daily backup, fetched 38 prices from all six sources (crypto, world currencies, metals, stocks, Syrian gold, the Syrian pound) and created no `lock.json` (a new data folder has no PIN). |
| CI | Rust tests and clippy run on **Windows** as well as macOS, with `--locked`, so a `Cargo.lock` that no longer matches `Cargo.toml` fails the pull request (`cargo audit` only on macOS: there is one `Cargo.lock`). End-to-end tests run in **WebKit on macOS**, the Mac app's engine, as well as Chromium on Linux. Any app error or console error fails an end-to-end test, in pop-out widget windows too. Shipped database migrations are pinned by fingerprint, and the code is scanned for built-ins that Safari 15 lacks. |
| Releases | A release tag must match the app version (`v0.4.0` for 0.4.0). On Mac and Windows, the release build runs the typecheck, the unit tests, the web build, and the Rust tests and clippy with `--locked` before it builds installers. |

Measured on `feat/audit-dec-7` at `9d7742c`:

```bash
npm run build                  # the Rust tests need dist/
npx vitest run
npx playwright test --list     # Chromium only; PW_WEBKIT=1 lists both engines
npm run test:e2e:all           # the whole suite in Chromium and WebKit
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
```

The "before" figures come from the same `vitest` and `--list` runs on an export of `main` (`cee7353`), and for Rust from the number of `#[test]` functions in `src-tauri/src` (the same count gives 41 here).

### Fixed in this round

| Area | Finding | Fix |
|---|---|---|
| Money math | **Selling more than you had recorded made later buys vanish from the totals.** | The quantity never goes below zero. A sale bigger than what you held first counts that day's later buys; otherwise the order you typed is kept (a trade-in at the jeweler stays as typed). The oversold warning stays. |
| Money math | **One buy without a pound rate blanked the cost and profit in pounds for good**, even after selling out and buying again. | Selling out starts the next position clean. |
| Money math | **Dashboard "Today" in pounds showed a sale without a pound rate as a daily loss or gain** (e.g. −SYP 750, −50%). | Today is worked out with the same rule as the saved days. |
| Money math | Found in the final review: with that rule, "Today" in pounds showed a made-up gain or loss on the day a buy without a pound rate was added: yesterday's figure used the real pound cost, today's an estimate at today's rate. | On the day a buy or sale without a pound rate is added (or its rate is filled in), "Today" shows the change in dollars instead; the days after show the change in pounds again. |
| Money math | Found in the final review (also in 0.4.0): **"Use live price" on Syrian pounds bought with dollars used the market's sell rate (153.5 at 153 / 153.5), so a pound cost $0.00651466, while an exchange pays only its buy rate (153) for your dollars.** The spread was left out of the cost. | A pound bought with dollars now fills $0.00653595 (1 ÷ 153): 1,000,000 pounds cost $6,535.95, not $6,514.66, and right after the buy the holding shows the spread paid (about −0.33%). Selling pounds ($0.00651466), the value of the pounds you hold and past entries are unchanged. To confirm (see Still open). |
| Money math | Found in the final review (also in 0.4.0): **"Add sell" on dollars (or other cash) received in pounds opened with the market's sell rate (153.5 at 153 / 153.5), so selling $1,000 without touching the price recorded SYP 153,500, SYP 500 more than an exchange pays.** | The form opens with the same price as "Use live price", for the side of the trade: a sale at 153, a buy still at 153.5. Euros work the same way (at 166 / 167.8, a sale opens at 166 and a buy at 167.8). Cash with no Syrian-market rate opens at the cross rate through the dollar instead of empty, and cash valued at a rate you set yourself opens empty. Switching Buy/Sell refills a price the form filled in, for the new side (gold paid in pounds: 15,850 a gram for a buy, 15,550 for a sale); a price you typed, or the price saved with an entry you edit, stays. To confirm, together with the pound buy above (see Still open). |
| Money math | **Zakat left out debts in a currency with no rate yet, so it counted zakat on the whole wealth.** | It waits for that rate ("Waiting for the EUR exchange rate to subtract your debts", heading "Zakat not worked out yet"). |
| Money math | Found in the final review: **zakat debts the app could not read ("1.234,56", "abc") or a negative amount were saved as 0 without a word, which overstates the zakat due.** | The box says "Enter a number" or "Must be 0 or more" and keeps the debts saved before; an empty box still means no debts. |
| Money math | **A budget in pounds re-priced the whole month at today's rate when one expense had no pound rate**, which could send a false "over budget" warning. | Each expense counts at its own pound amount; only one without a rate is converted at today's rate. |
| Money math | **Turning a paused repeating entry back on added every month it was paused.** | The paused months are skipped; a payday on the day it is turned back on is still added. |
| Money math | "This year" divided by 12 months however late recording started ($250 a month instead of $1,000). | It counts from the first month recorded, as "All time" does. |
| Money math | Pound amounts lost the buy/sell spread on a round trip through dollars (the allocation in pounds, zakat debts typed in pounds). | Each type's own pound value is used and the parts add up to the total; debts in pounds come off as typed. |
| Forms and numbers | **"2,5" g was saved as 25 g**: every comma was deleted. | A comma groups thousands only in groups of three ("2,500"); otherwise it is the decimal point. Arabic digits and the Arabic decimal and thousands marks follow the same rule; broken grouping ("1,2,3") is refused, not guessed. |
| Forms and numbers | **Clicking "Per g" or "Total" when it was already selected rescaled the price again** (95 became 9.5; a double-click converted twice). | Clicking the selected option changes nothing, in every switch of the app. |
| Forms and numbers | **With "Paid in" switched to old pounds, the price filled in for new pounds stayed, so dollars were recorded at 1/100 of the rate.** | A price the form filled in itself is filled again for the new currency (15,350, not 153.5); a price you typed is kept. |
| Forms and numbers | Found in the final review: **the same happened to a total. After "Use live price" and then "Total", changing "Paid in" kept the dollar total and saved it as pounds** (1,032.60 dollars became SYP 1,032.60). | A total the form worked out from a price it filled in is filled again for the new currency, old pounds included (×100); a total you typed is kept. |
| Forms and numbers | Found in the final review: **with no amount typed yet, the Per unit / Total switch could turn a price into a total or a total into a price, so an entry could be saved at a tenth of its price or at ten times it** (10 g of 21K at SYP 1,585 a gram instead of 15,850; an entry saved at $100 a gram, edited, saved again at $10). | With no amount, Total empties the box and Save asks for the total. Per unit gives back today's price for the "Paid in" and side picked meanwhile (15,350 in old pounds, 153 for a sale of dollars), or the price saved with the entry you edit. Changing "Paid in" to a currency with no price today keeps Total. A price or total you typed is only relabelled, as before. |
| Forms and numbers | **Changing the currency of an entry or a buy kept the old currency's dollar rate.** | Today's rate for the new currency is filled in. Going back to a currency brings back the rate saved, typed or fetched ("Get rate for this date") for it, in the buy/sell and income/expense forms. |
| Forms and numbers | Found in the final review (also in 0.4.0): **"Get rate for this date" put its answer into whatever currency "Paid in" showed when it arrived.** Asked for euros (0.905) and switched to Turkish lira meanwhile, a buy in lira would have cost 38 times too much in dollars. | The rate goes only to the currency and date it was asked for: if "Paid in" changed meanwhile, it is kept for its own currency and comes back when you pick that again; if the date changed, it is dropped; a rate you typed meanwhile stays. |
| Forms and numbers | **A two-digit year (0026) or a future date could be saved; with Repeat on, 0026 started a catch-up of thousands of monthly entries.** | Years before 1900 and dates after today are refused on save, with a clear message. |
| Forms and numbers | "Use live price" rounded small prices: one Syrian pound became $0.0065 instead of $0.00651466, SHIB became 0, and a 1-satoshi buy could not be edited ("1e-8"). | Small prices keep 6 significant digits and are never 0; edits show plain digits (0.00000001), and big numbers show no float noise (150000000.33, not 150000000.33000001). A pound bought with dollars now fills $0.00653595 (see Money math). |
| Forms and numbers | The buy/sell form accepted negative fees and a pound rate of 0. | Refused, with clear messages. |
| Forms and numbers | Tiny prices (SHIB) showed as $0.00 / SYP 0.00, rounding noise in profit showed as "+$0.000000" in green or red, chart axes repeated labels (120K, 120K, 121K), and the suggested alert line for a tiny coin could be 0 or on the wrong side. | Tiny prices show their digits ($0.0000125); noise reads $0.00 with no sign, arrow or colour; every axis label is different and long ones are not cut; the suggested line is always on the side asked for. |
| Forms and numbers | Found in the final review: showing the digits of tiny amounts also showed the rounding noise of very large sums in pounds ("+SYP 0.000000119" as a realized profit or a monthly net, from about SYP 400 million), and a change that reads "$0.00" (or "0.00%" in the Markets card on Prices) was still green or red in a few places. | Noise smaller than a billionth of the amounts it comes from counts as 0 (realized profit, the income & expenses net, the comparison with the period before, the chart's tooltip); small real gains are kept. The colour and arrow follow the printed digits on the Dashboard ("Today" and the performance card), in the month strip, in price history and in the Markets card, and a month strip in pounds is coloured by the pound net it shows. |
| Forms and numbers | Editing a gold coin worn as jewelry turned it into a coin. | The kind changes only when you pick a coin unit. |
| Forms and numbers | Found in the final review (also in 0.4.0): **ticking "Use my own price" for gold, then Back and Cash, saved the cash with that price**: it was valued at it, and cash has no box to clear it. | An own price is kept only for the types that offer one; going Back to gold brings the tick back. |
| Forms and numbers | Found in the final review: the new "Read as" line pushed the controls beside its box down: the budget's currency switch, the emergency fund's currency, and the other box and Save rate button of your own rates on Prices. | These rows line up on their tops, so the controls stay level. |
| Forms and numbers | Found in the final review (also in 0.4.0): **"Save rate" for your own dollar rate on the Prices page saved the buy rate as the sell rate when the sell box could not be read or held 0 or less**, and did nothing, with no message, when the buy box could not be read. The asset form said "Must be more than 0" for an empty or unreadable weight or value. | Save rate says what is wrong under the box ("Enter a number", "Must be more than 0", or "Required" for an empty buy box), saves nothing and puts the cursor on the box to fix; an empty sell box still means the same rate both ways. The asset form says "Required" or "Enter a number", as the other forms do. |
| Prices | **Holding USDT or USDC made a full crypto outage look like a successful update.** | A stablecoin's fixed $1 no longer counts as an answer from the sources. |
| Prices | **A held stock, coin or silver that kept failing was never reported while the rest of its source still answered.** | The out-of-date banner judges each price your assets are valued with, not the source's newest price. |
| Prices | An alert on Ethereum (offered to everyone) never fired, and an alert on a sold or archived stock stayed frozen: those prices were never fetched. | Coins and stocks that an active alert watches are fetched, held or not. |
| Prices | Gold valued at the Syrian market price raised a "Gold & silver" banner when only world prices were down. | The banner follows how each asset is valued. |
| Prices | A refresh asked for while an update was running (a city change, a new asset) was dropped, for up to 15 minutes. | It runs once more right after. |
| Prices | Found while adding tests: when ExchangeRate-API sent no usable rate, the backup source was never tried; Binance accepted pair names such as `__proto__`. | Both fixed. |
| Prices | Found in the review of this round's price changes: **a stock or coin sold in full still counted as in use, so once it was delisted, "Prices may be out of date" stayed up for good**, and nothing, not even Try again, could clear it. | Assets the dashboard marks "Sold" are left out of the prices the banner and the failure check watch. A stock still partly held warns as before. |
| Prices | Found in the same review: **after switching to a city whose sp-today page has no rate for a currency you hold (the euro, say), two slow updates in a row showed "Syrian market … last update 5 days ago"**, dated by that currency's old rate. | A Syrian-market price saved before sp-today's last good update no longer dates the banner, since sp-today answered without it. Prices it did send, and prices refused as 50× jumps, still count. |
| Prices | Found in the same review: while one price kept failing for good (a stock Yahoo no longer knows, a coin CoinGecko does not know, an sp-today price refused as a 50× jump), its whole source was fetched every 90 seconds instead of at the pace you chose. | The 90-second retry is only for a source that sent nothing (offline, the source down, Wi-Fi not back after waking up). A source that answered keeps your pace; the banner still comes after two failures in a row. |
| Data safety | **A JSON backup (or a hand-edited file) with a setting the app cannot use, such as the language "fr", left a blank window at every start.** | Settings are checked value by value; one the app cannot use falls back to the default, and names such as `__proto__` are ignored. |
| Data safety | Found in the final review: a damaged or hand-edited JSON backup with an empty row ("null") in its portfolios, assets or buys and sells opened the crash screen on Settings while the new preview read it. | It is refused with "This file is not an Asset Tracker backup."; an empty row in the value history is skipped. |
| Data safety | **CSV import misread numbers saved by spreadsheets in other languages, by 10, 100 or 1,000 times.** | The decimal mark is decided once per file, thousands only in groups of three, and Arabic digits are read. A number that can be read two ways (1.500) is listed as a row problem; the hint says to write it without thousands separators or to add a 0 after its decimals (1.5000). Found in the final review: rows of the app's own export in Tunisian or Libyan dinars (81.301 at a rate of 3.127) were listed that way too, so a file in the export's own layout (its header, "," between cells, every number written the way the export writes it) is now read with "." and comes back exactly. Limit: a file that keeps that header but was saved by a spreadsheet that uses a decimal comma, with "," between cells (such spreadsheets normally use ";") and only whole numbers, the grouped ones not ending in 0 (81.301 meaning 81,301), would be read 1,000 times too small. |
| Data safety | **The backup clean-up deleted dated copies you had put in the backups folder yourself.** | Only the names the app gives its own copies are counted and deleted. |
| Data safety | Found in the final review: **a copy you named with a time or a number (asset-tracker-2026-11-01-140509.db, …-1.db) still counted as one of the app's own, so it was deleted after 14 days.** | Only the numbers the app adds itself (2 to 999) count. Such copies are kept, and the restore list calls them "Copy", not "Daily copy". |
| Data safety | **Deleting a portfolio silently deleted its income & expenses and repeating entries.** | The question now lists everything that goes with it, with counts. |
| Data safety | **Undo of a deleted buy failed silently once another buy had been added, and Undo of an import could delete an entry added since.** | The item comes back under a new number when its old one is taken, a failed Undo says so, and import Undo removes only the imported rows. |
| Data safety | **CSV exports had no formula guard: a note starting with = + - @ could run as a formula in Excel.** | Such text starts with `'` in both exports, and import removes it again. |
| Data safety | Deleting a portfolio or asset left references to it: a budget on that portfolio showed $0 spent and never warned, zakat left out portfolios created later, a new asset took over a deleted one's zakat choice, and widgets of deleted items reopened at every start showing $0. | Cleaned up on delete; since the final review, also right after a JSON import, for the portfolios and assets the backup does not have (a budget goes back to all portfolios, pop-out widgets close); and once at start, for data from older versions. A new portfolio is counted in zakat. |
| Data safety | The CSV duplicate check ignored the portfolio, so a re-import could double the wrong entry. | An entry is matched in its own portfolio first. |
| Data safety | After a JSON import, the dashboard could stay on a portfolio the backup does not have. | It shows all portfolios. |
| Data safety | Browser demo: a change made less than 300 ms before a reload was lost, and full storage failed silently. | It saves at once when the page is hidden or left, and a banner says when changes are not being saved. |
| Data safety | Found in the final review: in the browser demo, after a save failed because storage was full, the last change stayed unsaved even once there was room again, unless you made another change. | Hiding or leaving the page tries the save again, and the banner goes away when it works. |
| Data safety | Found in the final review: in the browser demo, a widget popped out right after a change, or before the first save, opened without that change, or with "Something went wrong: no such table: portfolios". | The main window saves what is pending before it opens the widget. The desktop app was not affected: its widgets read the database file, which is written at once. |
| Privacy ("Hide numbers") | **Alerts on your total value showed it on the Alerts page and in the alert form (which also suggested a line next to it), and budget and total-value notices showed their amounts in toasts, system notifications and the history.** | All masked while numbers are hidden, including a toast that was already on screen when you hid them (its amounts come back when you show them); market prices stay visible. |
| Privacy ("Hide numbers") | Found in the final review: the Alerts page, which now hides your total value and budget amounts, had no Hide numbers button of its own. | It has one, next to "New alert". |
| Privacy ("Hide numbers") | Zakat's "in kind" line showed the grams due, which gives away the gold held. | Masked. |
| Privacy ("Hide numbers") | A price you set yourself (a house, a car) showed on its page, in the holdings table, on the price history chart and on the "Use live price" button of its buy and sell forms. | Masked like your other amounts ("Use live price: ••••• / unit"); the button still fills in the real price. |
| Privacy ("Hide numbers") | Pop-out widgets ignored Hide numbers from the main window, and lost their own after a reload. | One switch for every window, and it stays on after a reload or a restart. |
| App lock and desktop | **Widget windows could call the database write commands (#10 from 27 November).** | Tauri now checks every command against the calling window: widgets get read-only commands plus one that saves their own place, size and pin state. |
| App lock and desktop | **The price-host allow-list could be escaped through an HTTP redirect.** | Every redirect is checked against the 9 price hosts (`scopeRedirects`), in the browser demo's proxy too. |
| App lock and desktop | **Found while fixing #10: a read request could still switch some database settings (such as read-only) for the whole app until a restart.** | `db_select` accepts only one plain read, checked before SQLite compiles it. |
| App lock and desktop | With the clock set back during a wrong-PIN wait, the right PIN kept getting "wait". | The wait never goes past 5 minutes from now. |
| App lock and desktop | A forgotten PIN on a Mac without a usable Mac password ended in a bare error. | The lock screen explains `lock.json`, with a Show in folder button (on Windows too). |
| App lock and desktop | Found by the new WebKit tests: on the Mac, auto-lock came late, because WebKit's own pointer moves counted as use. | Only a real pointer move counts. Seen in Playwright's WebKit; not yet confirmed in the Mac app. |
| Arabic | Wrong plural forms in several counts. | Correct forms, e.g. "15 دقيقة", "أصلان", "11 أصلاً", "103 أشهر". |
| Arabic | ⌘L / Ctrl+L did not lock with an Arabic keyboard layout. | It does, on any layout. |
| Arabic | Editing an unnamed default portfolio saved its translated name, freezing it in one language. | The name keeps following the language. |
| Arabic | Profit/loss tiles cut off the sign, the $ and the % at the default window size (found in Arabic; English too). | The percentage moves to the next line; below 1,280 px wide, the total gets its own row. |
| Arabic | Found in the final review: in the holdings table and the buys and sells table, a profit/loss that moved to two lines also jumped to the start edge of its column (in English too). | It stays at the end edge of its column, in both languages. |
| Arabic | Found in the final review: the Arabic "not being saved" notice of the browser demo said to export a backup «من الإعدادات», which can be read as "a backup of the settings". | It says «من صفحة الإعدادات» (from the Settings page). |
| Accessibility | Holdings opened only by mouse: keyboard and screen-reader users could not open an existing asset. | Each asset name is a real link: Tab, then Enter (on the Mac, Option+Tab, as for the sidebar links). |
| Accessibility | Form errors, hints and option groups were not announced by screen readers. | Linked to their fields, and every option switch has a name in both languages (Buy/Sell is "Transaction type", Per g/Total "Price entered as"). A refused save puts the cursor on the field to fix in every form that checks its fields: buy/sell, income/expense, asset, alert, budget, emergency fund and PIN. |
| Accessibility | Found in the final review: the new "Your changes are not being saved" warning, and "Prices may be out of date", were not announced by screen readers when they appeared. | Both are announced when they appear. |
| Tests and CI | The Mac's engine was never tested, and the app already used a built-in that Safari 15.0–15.3 lacks: older Macs got the crash screen on the dashboard and on price history. | Replaced; the code is scanned for such built-ins, and the end-to-end tests run in WebKit. |
| Tests and CI | Three kinds of test could pass when they should fail: the accessibility sweep on a page that had crashed, the upgrade tests after a shipped migration was edited, and date tests run in another time zone. | Any app error fails an end-to-end test; shipped migrations are pinned by fingerprint; test dates follow Damascus time. |
| Tests and CI | Rust was tested only on macOS, and the release workflow built installers from any `v*` tag without the CI checks. | Rust is tested on Windows too; the tag must match the app version, and the typecheck and unit tests run first. |
| Tests and CI | Found in the final review: the release build still made installers without the Rust tests and clippy. | On Mac and Windows it now builds the web files and runs `cargo test` and `cargo clippy` first, both with `--locked`, so a failing Rust check or a `Cargo.lock` that no longer matches `Cargo.toml` stops the release. CI's Rust checks use `--locked` too, so such a `Cargo.lock` already fails the pull request. |
| Tests and CI | Found in the final review: the new WebKit end-to-end job on CI failed on every run, because three tests only worked the Chromium way (plain Tab to reach a link, a two-digit year typed into the date box, Chromium's way of writing a date and time in the backup preview). Some tests also failed now and then on a busy machine (a slow start, after a reload too, or a widget popped out before the demo had saved), an error in a pop-out widget window did not fail a test, a plain `npm run test:e2e` failed on a Mac without WebKit installed while `PW_WEBKIT=true` quietly ran Chromium alone, and nothing tested that `vite.config.ts` wires up the browser demo's redirect check. | The three tests work in both engines (Option+Tab in WebKit on the Mac, the date typed with its slashes, either way of joining date and time). The long accessibility sweeps get more time, the app gets 20 seconds to start (after a reload too), a widget is popped out only after the demo has saved, and the storage-full test no longer races the save made at start; self-tests show the old waits failing. An error in any window fails the test. WebKit runs on CI and with `npm run test:e2e:all` or `PW_WEBKIT=1` (`true` and `yes` work too; see Still open). A new unit test drives the demo's proxy through `vite.config.ts`. |
| Tests and CI | Found in the final review: some promises had no test, so breaking them left the whole suite green: that repeating bills are added at the dollar's sell rate, the rate the budget pace sets them aside at; that the budget card and the 80% and 100% warnings count only the budget's portfolio; and that a JSON import refreshes the language and theme used at start. | Each now has a test that fails when it is broken. |

### New in this round

- **Break-even price** on each asset's page: "The market pays $101.30/g today; you break even at $95.00/g", in dollars and pounds, with the rise still needed. For gold and silver it says that the making charge is not paid back when you sell. Not shown for pound cash or for assets valued at your own price.
- **Budget pace**: the budget card says how much can still be spent each day until the month ends and, from the 7th, where the month lands at this pace. Active repeating expenses the budget covers that are still due later this month (rent on the 25th) are set aside first and counted once in the pace, with a line that says so. On 9 December, with $135.00 spent of $600.00 and $400.00 rent due on the 25th: "You can spend $2.83 a day until Dec 31", "At this pace: $865.00 of $600.00 by the end of the month" (in the warning colour) and "Repeating expenses due later this month: $400.00". Pausing the rule gives the amount back at once, and the pace does not jump on the day the bill is added. Spent, left, the progress bar and the 80% and 100% warnings still count only what was really spent. (Found in the final review: the first version left these bills out and showed $20.22 a day and $465.00.)
- **Compare with the period before** on Income & expenses: "+40.0% vs the same days of November 2026" while the month is running, or "+$490.00 vs October 2026" for the net. Shown only when the period before has entries.
- **"Read as" line** under a number box when the number has separators or Arabic digits: "Read as 2.5" / "يُقرأ على أنه 2.5".
- **Back-dated buy or sell**: when the date is before today and the dollar rate is still today's, the form says so and names the date whose rate to type.
- **Undo for repeating entries the app has just added**: it removes exactly the entries of that run, never older ones, and each repeating entry carries on from its next date (they are not added again).
- **Distance to each alert's line** on the Alerts page: "3.00% away", or "Line reached".
- **Preview before a JSON backup replaces your data**: when the file was made, its format, and its counts next to what is in the app now. A backup from a newer version is refused with a clear message, and so is a damaged one.
- **Syrian-market prices checked before they are saved**: an sp-today price more than 50 times too high or too low is refused and not saved. Gold is checked against the world gold price (through the dollar rate), so gold 100 times off is refused even the first time it is seen, and a right price replaces a wrong one saved earlier. The dollar and the other currencies (and gold, until a world gold price is saved) are checked against their saved price, but only one saved in the last 12 hours; after that the page is believed again. A currency whose world rate agrees with the page is taken even when its saved price is far off.
- Also changed: **Hide numbers is remembered** and shared by every window, so numbers stay hidden after a reload or a restart until you click "Show numbers".

### Still open

Closed in this round:

- **#10 Widget windows can write to the database**: fixed. Widget windows now get read-only commands plus one command that saves their own place. Still to be tried on the desktop (below).
- **Redirects** (security review, 27 November): fixed. Each redirect hop of a price request is checked against the allow-list (`scopeRedirects` in `tauri.conf.json`). How it was checked: the source of `tauri-plugin-http` 2.9.0 was read, to confirm that this setting makes the plugin check every hop against the allowed hosts and give up at the 11th redirect; a Rust test reads the setting the way the plugin does and fails if it is missing or misspelt (a misspelt key would stop the app from opening); the app's real price URLs were requested once without following redirects, and none redirects today; and the browser demo's proxy, which follows the same rule, has unit tests for a redirect off the list, to plain `http`, to another port, and an 11th hop.

Open:

- **#11 Browser demo with two tabs**: unchanged. The demo now saves at once when a tab is hidden or closed and says when it cannot save, but each tab still keeps its own copy, so the last tab to save wins (demo only).
- **#12 Code signing**: Apple Developer ID + notarization, and a Windows code-signing certificate.
- **#13 Free price sources** can change without notice. New since this round: a source that starts redirecting to a host outside the 9 is refused, and the backup source or the saved prices are used. If that happens, add the host to `capabilities/default.json` and `PRICE_HOSTS`.
- **To try on the desktop app** (not possible in the test setup; so far a debug build has only been started once, on a temporary data folder, as in the table above): each widget kind (open, move, resize, pin, close, the locked state, and its place after a restart), and that the main window still does everything (backup and restore, lock and unlock, Touch ID, Show in folder, the tray, price updates). After a JSON import, check that the widgets of portfolios or assets the backup does not have close and do not come back. On the Mac, check that auto-lock works with the pointer resting over the window. The first CI run will also be the first time the Rust tests run on Windows.
- **Hide numbers is now remembered** after a reload or a restart. Confirm that this is wanted; otherwise the main window would clear it at start.
- **Which side of the exchange a trade is priced at** (confirm both together). Two changes follow one rule: the form uses the rate an exchange gives you on your side of the trade.
  - "Use live price" for Syrian pounds bought with dollars fills 1 ÷ the market's buy rate, what an exchange pays for a dollar: $0.00653595 a pound at 153 / 153.5, instead of $0.00651466 (1 ÷ the sell rate). Right after such a buy, the holding shows the spread you paid (about −0.33%) instead of $0.00.
  - "Add sell" on dollars (or other cash) received in pounds opens at the buy rate, 153, instead of 153.5. A buy of dollars at 153.5 and a sale of the same dollars on the same day now show the spread in pounds (SYP 500 per $1,000) instead of zero.

  Selling pounds, the value of what you hold, prices you type yourself and past entries are unchanged. Confirm that this matches how you buy and sell at the exchange; if you would rather see no loss right after a trade, both can go back to the sell rate.
- **End-to-end tests on this computer**: `npm run test:e2e` runs Chromium only, so it works with just that browser installed. `npm run test:e2e:all` (or `PW_WEBKIT=1 npx playwright test`; any value but empty, `0` or `false` counts) adds WebKit, the Mac app's engine, and needs `npx playwright install webkit` once. CI runs both engines on every pull request and push to `main`. This was a choice between two findings of the final review that asked for opposite things: one wanted WebKit kept in the default local run, so the Mac's engine is never skipped by accident; the other wanted a plain local run to work without WebKit installed. The second won, so run `npm run test:e2e:all` before a release.
- **Watch on CI**: in one run of the accessibility and hide-numbers tests in both engines, on a machine heavily loaded by other test runs, all 4 variants of the Chromium "every page" accessibility sweep (English and Arabic, light and dark) failed at the same moment (cause not captured); a re-run of the same command passed 152 of 152, and the sweep alone 4 of 4.
- **Small follow-ups** left by the packages and the final review:
  - Selling more than you recorded still counts all the sale money as profit (the oversold warning stays).
  - Widget windows can still send app events, including the one that says the lock changed. Low risk, since a widget can read all the data anyway.
  - A failed Undo of an alert shows the raw error, without "Could not undo".
  - CI ideas not done yet: the release build does not run `cargo audit` or the end-to-end tests and is not tied to the CI checks (no `needs:` on `ci.yml`), so a release can still be drafted from a commit whose CI failed on those; and there is no end-to-end smoke test of the production build with the desktop app's Content Security Policy.

---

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
| 10 | Hardening | Security | Widget windows are described as read-only but can call the database write commands (`db_execute`, `db_batch`). Exploiting it needs injected script first, which the CSP and the code prevent (see below). | **Fixed** (see the update of 9 December) — app commands are declared in `build.rs`; widget windows get read-only commands plus one that saves their own place. Still to be tried with every widget on the desktop. |
| 11 | Known limit | Browser demo | With two browser tabs open, the last tab to save wins. The desktop app is not affected. | **Open** (demo only). |
| 12 | Customers | Distribution | The macOS build is not signed with an Apple Developer ID or notarized, and the Windows build is not code-signed, so downloads show a security warning. | **Open** — needs an Apple Developer account and a Windows code-signing certificate. |
| 13 | Customers | Price data | Some sources are free public endpoints (Yahoo Finance, the sp-today page). They can change without notice. Backup sources and saved prices limit the impact; the app shows a disclaimer. | **Open** — watch for source changes. |

## Security review

- **Network**: the window cannot reach the internet directly (CSP `default-src 'self'`). All price
  requests go through Rust, limited to the 9 price hosts in `capabilities/default.json`, every
  redirect included (`scopeRedirects` in `tauri.conf.json`).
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
