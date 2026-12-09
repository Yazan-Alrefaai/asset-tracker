# Asset Tracker · متتبع الأصول

A private, offline-first desktop app to track **gold, silver, crypto, currencies, stocks/ETFs** and anything else you own.
Record what you paid, see **live prices**, and see your **profit/loss in US dollars and Syrian pounds**. Arabic and English.

[العربية ↓](#بالعربية)

## Features

- **Every buy and sell**: price paid, fees, gold making charge, date, notes, and where it is kept.
- **Numbers the way you type them**: "2,5" is 2.5 and "2,500" is two thousand five hundred, and Arabic digits and marks work too. When a number has separators or Arabic digits, a small line under the box shows how it was read ("Read as 2.5") before you save.
- **Average cost and profit/loss** in USD and SYP. Each purchase stores that day's dollar rate, so profit is honest even when the pound moves. A back-dated buy or sell that still has today's rate gets a reminder to type the rate of that day.
- **Break-even price** on each asset's page: the price at which selling gets back what you paid, next to what the market pays today, in USD and SYP. For gold and silver it says plainly that the making charge is not paid back when you sell.
- **Live prices** with automatic refresh and backup sources. The last prices are saved, so the app still works offline or during power cuts; if a source, or a single price you hold, stays down long enough for the saved prices to get old, a banner says so, with a Try again button.
- **Built for Syria**:
  - Market USD→SYP rate (buy/sell) and Syrian gold prices per karat from [sp-today.com](https://sp-today.com).
  - New and old Syrian pounds: old amounts are converted automatically (÷100).
  - Gold by gram, ounce or coin, karats 24/22/21/18/14, with making charge.
  - Your dollars are valued at the rate an exchange office would pay you.
- **Personal and business portfolios**, shown separately or together. Before one is deleted, the app lists everything that goes with it.
- **Repeating every month**: salary, rent, internet or the generator are added automatically on their day. The message that says so has an Undo: those entries go, and each repeating entry carries on from its next date.
- **Undo**: deleting a buy, sell, income, expense or alert can be undone for a few seconds.
- **Monthly budget**: set a spending limit in USD or SYP and get a warning at 80% and when you go over. The card says how much you can still spend each day and, from the 7th, where the month ends at this pace; repeating expenses still due later in the month, such as rent on the 25th, are set aside first.
- **Emergency fund**: how many months of spending your cash would cover, against a goal of 3, 6 or 12 months, and how much more you need. Spending is the average of your last full months of expenses, or your own monthly amount.
- **Notification history**: every alert and budget warning is kept, with an unread badge, so nothing is missed.
- **Income & expenses**: record salary, rent, groceries, bills and your own categories. See monthly income, spending and how much you kept, in USD and SYP at each day's rate, with a 12-month chart and a breakdown by category. Each month or year is compared with the one before (while it is still running, with the same days of the one before).
- **Dashboard**: total value, allocation, value over time, and all holdings.
- **Price history** on each asset's page: one price saved per day (gold by karat, the dollar rate, coins, stocks, your own prices), drawn for the last week, month, 3 months, year or all, with your average cost as a dashed line. Days when the app was closed or offline are left out, not guessed.
- **App lock**: a PIN (4 to 12 digits, Arabic digits work too) and **Touch ID** on a Mac. Do not use the PIN of your bank card or phone. The app asks when it opens, when you close its window, and after the minutes without use you choose (or press ⌘L / Ctrl+L, also with an Arabic keyboard). While locked, the widgets, the menu bar total and the notifications show no amounts. After five wrong PINs, each wrong try makes you wait longer (up to 5 minutes). Windows: PIN only.
- **Your own price** for anything (property, a car, a business share, or the local price of an item).
- **Arabic and English**, right-to-left layout, dark and light themes, and a "hide numbers" button. Hiding numbers also covers alerts on your total value, notifications, zakat and the pop-out widgets, and stays on, even after a restart, until you click "Show numbers".
- **Backups**: an automatic daily copy (also while the app stays open for days), a copy before each database upgrade, JSON export/import (with a preview of the file's date and contents before anything is replaced), and CSV export for Excel (transactions, and income & expenses). **Restore** any copy from Settings (desktop): your current data is saved first, so a restore can itself be undone.
- **Import income & expenses** from the app's own CSV export, even after editing it in Excel: a preview first, entries already in the app are skipped, and Undo. Numbers saved by spreadsheets in other languages (1.234,56, Arabic digits) are read correctly, and one that could be read two ways is listed for you to fix.

New in 0.2:

- **Price alerts**: get a system notification when gold, the dollar rate, a coin, a stock or your total value goes above or below your price. Alerts can fire once or every time the price crosses. Each alert shows how far the price still has to move to reach its line, and an alert works for a coin or stock you do not hold too.
- **Menu bar prices** (Mac) / **tray** (Windows): e.g. `USD 152.5 · 21K 15,550 · BTC 60.9K` at the top of the screen. You choose what it shows. Closing the window keeps the app running there, so alerts keep working.
- **Zakat calculator**: gold (85 g) or silver (595 g) nisab, optional worn jewelry, debts, and per-asset choices. Results are in USD and SYP, plus zakat in kind for gold. It is a calculator, not a fatwa.
- **Pop-out widgets**: small always-on-top windows for your total value, live prices or one asset. They remember where you put them.

## Price sources (all free, no API key)

| What | Source | Backup |
|---|---|---|
| Gold & silver (world) | gold-api.com | Swissquote |
| USD→SYP market rate, Syrian gold per karat | sp-today.com (public page, every 15 min) | your own rate |
| Crypto | CoinGecko | Binance |
| Stocks & ETFs (SPY, VOO…) | Yahoo Finance | — |
| World currencies | ExchangeRate-API | Frankfurter (ECB) |

The app reads only sp-today's public page, never its private API, and shows the source on screen.
Prices can be delayed or wrong. This app is for tracking only and is not financial advice.

## Install

Download the latest build from **Releases** (or from the latest run of **Actions → Build desktop apps**):

- **Mac**: `Asset Tracker_x.y.z_universal.dmg` works on Apple Silicon and Intel Macs.
  The app is not signed with a paid Apple certificate, so the first time you open it:
  1. Drag the app to Applications and open it. macOS says it cannot verify the developer.
  2. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**.
- **Windows**: run the `.exe` installer.

## Your data stays on your computer

All data is in one SQLite file in your user folder, never in this repository:

- macOS: `~/Library/Application Support/com.assettracker.desktop/asset-tracker.db`
- Windows: `%APPDATA%\com.assettracker.desktop\asset-tracker.db`

A copy is made every day in the `backups` folder next to it, and the copies from the last 14 days are kept (a backup never replaces another). **Settings → Restore from a backup** puts any of them back.

The app lock keeps people away from the app, not from the file: the data file is not encrypted, so keep a login password on the computer too. The PIN is never stored, only a slow hash of it (Argon2id) in `lock.json` in the same folder. **Forgot your PIN?** On a Mac, the lock screen can turn the lock off with your Mac's login password. Anywhere else, quit the app and delete `lock.json`; your data is not touched.
Nothing is sent anywhere except the price requests listed above.

## Build from source

You need Node.js 20+ and Rust ([tauri.app prerequisites](https://tauri.app/start/prerequisites/)).

```bash
npm install
npm run tauri dev     # run the desktop app
npm run dev           # browser demo at http://localhost:1420 (data saved in the browser)
npm test              # unit tests
npm run test:e2e      # end-to-end tests on the browser demo, in Chromium
npm run test:e2e:all  # the same, also in WebKit (the Mac app's engine)
npm run tauri build   # installers in src-tauri/target/release/bundle
```

The end-to-end tests need Playwright's Chromium, installed once with `npx playwright install chromium` (add `webkit` for `npm run test:e2e:all`).

The app is **Tauri 2** (small native app), **React + TypeScript**, **Tailwind CSS**, and **SQLite**.
Most of the logic is TypeScript in `src/lib` (calculations, price parsers, database), with unit tests next to it.

## Roadmap

- Real macOS desktop widgets (WidgetKit)
- Fill in price history from before the app was installed (online sources, for coins and stocks)
- Optional sync between your own computers

## License

MIT. Contributions are welcome.

---

## بالعربية

تطبيق مكتبي خاص يعمل دون إنترنت لمتابعة **الذهب والفضة والعملات الرقمية والعملات والأسهم** وأي شيء تملكه.
سجّل السعر الذي دفعته، وتابع **الأسعار المباشرة**، واعرف **ربحك أو خسارتك بالدولار والليرة السورية**.

### المزايا

- **كل عملية شراء وبيع**: السعر المدفوع، الرسوم، أجور الصياغة، التاريخ، الملاحظات، ومكان الحفظ.
- **الأرقام كما تكتبها**: «2,5» تعني 2.5 و«2,500» تعني ألفين وخمسمئة، وتُقرأ الأرقام العربية وفواصلها بالطريقة نفسها. وإذا كان في الرقم فواصل أو أرقام عربية، يظهر تحت الحقل سطر صغير يبيّن كيف قُرئ («يُقرأ على أنه 2.5») قبل الحفظ.
- **متوسط التكلفة والربح/الخسارة** بالدولار والليرة. كل عملية تحفظ سعر الدولار في يومها، فيبقى الربح صحيحاً حتى لو تغيّرت الليرة. وإذا سجّلت عملية بتاريخ سابق وبقي فيها سعر دولار اليوم، ينبّهك التطبيق لتكتب سعر ذلك اليوم.
- **سعر التعادل** في صفحة كل أصل: السعر الذي يعيد إليك البيعُ عنده ما دفعته، إلى جانب ما يدفعه السوق اليوم، بالدولار والليرة. وفي الذهب والفضة يوضّح أن أجور الصياغة لا تُسترد عند البيع.
- **أسعار مباشرة** مع مصادر احتياطية. تُحفظ آخر الأسعار ليعمل التطبيق دون إنترنت أو أثناء انقطاع الكهرباء، وإذا بقي مصدر متوقفاً، أو توقف سعر أصل تملكه وحده، حتى أصبحت الأسعار المحفوظة قديمة، يظهر تنبيه بذلك مع زر لإعادة المحاولة.
- **مصمم لسوريا**:
  - سعر الدولار في السوق (شراء/مبيع) وأسعار الذهب السوري حسب العيار من موقع الليرة اليوم (sp-today.com).
  - الليرة الجديدة والقديمة: تُحوَّل المبالغ القديمة تلقائياً (÷100).
  - الذهب بالغرام أو الأونصة أو بالقطعة، عيار 24/22/21/18/14، مع أجور الصياغة.
- **محفظة شخصية ومحفظة للعمل**، كل واحدة وحدها أو معاً. وعند حذف محفظة يعرض التطبيق أولاً كل ما سيُحذف معها.
- **قيود متكررة كل شهر**: الراتب والإيجار والإنترنت والأمبيرات تُضاف تلقائياً في يومها. وفي رسالة الإضافة زر للتراجع: تُحذف تلك القيود، ويتابع كل قيد متكرر من موعده التالي.
- **التراجع**: يمكن التراجع عن الحذف خلال ثوانٍ.
- **الميزانية الشهرية**: حدّد سقفاً للمصاريف بالدولار أو الليرة، ويصلك تنبيه عند 80% وعند تجاوزه. وتعرض البطاقة كم يمكنك أن تصرف يومياً حتى نهاية الشهر، وابتداءً من اليوم السابع كم ستبلغ مصاريفك بهذه الوتيرة في آخره. وتُقتطع أولاً المصاريف المتكررة المستحقة لاحقاً هذا الشهر، كالإيجار في اليوم 25.
- **صندوق الطوارئ**: كم شهراً من مصاريفك تكفيها نقودك، مقابل هدف 3 أو 6 أو 12 شهراً، وكم ينقصك للوصول إليه. المصاريف هي متوسط آخر أشهرك الكاملة، أو مبلغ شهري تحدده أنت.
- **سجل السعر** في صفحة كل أصل: يُحفظ سعر واحد كل يوم (الذهب حسب العيار، سعر الدولار، العملات الرقمية، الأسهم، والأسعار التي تحددها أنت)، ويُرسم لآخر أسبوع أو شهر أو 3 أشهر أو سنة أو كله، مع متوسط تكلفتك كخط متقطع. الأيام التي كان فيها التطبيق مغلقاً أو دون إنترنت تُترك فارغة ولا تُخمَّن.
- **سجل الإشعارات**: تُحفظ كل التنبيهات وتحذيرات الميزانية مع عدّاد لغير المقروء.
- **الدخل والمصاريف**: سجّل الراتب والإيجار ومصروف البيت والفواتير وفئاتك الخاصة، واعرف كم دخل وكم صرفت وكم وفّرت كل شهر بالدولار والليرة حسب سعر كل يوم، مع رسم لآخر 12 شهراً وتوزيع حسب الفئة. ويُقارَن كل شهر أو سنة بما قبله، وما دامت الفترة جارية فالمقارنة بالأيام نفسها من الفترة السابقة.
- **قفل التطبيق**: رمز سري (من 4 إلى 12 رقماً، والأرقام العربية تعمل أيضاً) و**البصمة (Touch ID)** على الماك. لا تستخدم رمز بطاقتك المصرفية أو هاتفك. يطلبه التطبيق عند فتحه، وعند إغلاق نافذته، وبعد دقائق تختارها دون استخدام (أو اضغط ⌘L أو Ctrl+L، حتى مع لوحة مفاتيح عربية). أثناء القفل لا تظهر المبالغ في النوافذ الصغيرة ولا في شريط القوائم ولا في الإشعارات. بعد خمسة رموز خاطئة، كل محاولة خاطئة تزيد مدة الانتظار (حتى 5 دقائق). على ويندوز: الرمز السري فقط.
- **عربي وإنكليزي**، من اليمين لليسار، وضع داكن وفاتح، وزر لإخفاء الأرقام. ويشمل الإخفاء أيضاً تنبيهات قيمتك الإجمالية والإشعارات وصفحة الزكاة والنوافذ الصغيرة، ويبقى قائماً حتى بعد إعادة تشغيل التطبيق إلى أن تضغط «إظهار الأرقام».
- **نسخ احتياطي**: نسخة تلقائية يومية (حتى لو بقي التطبيق مفتوحاً أياماً)، ونسخة قبل كل تحديث لقاعدة البيانات، وتصدير واستيراد JSON (مع معاينة تاريخ الملف ومحتواه قبل استبدال أي شيء)، وتصدير CSV لبرنامج Excel. **الاستعادة** من أي نسخة من صفحة الإعدادات (نسخة سطح المكتب): تُحفظ بياناتك الحالية أولاً، فيمكن التراجع عن الاستعادة نفسها.
- **استيراد الدخل والمصاريف** من ملف CSV المُصدَّر من التطبيق، حتى بعد تعديله في Excel: معاينة أولاً، وتخطّي ما هو موجود، وإمكانية التراجع. وتُقرأ أرقام جداول البيانات المحفوظة بلغات أخرى (مثل 1.234,56 أو الأرقام العربية) قراءة صحيحة، وأي رقم يحتمل قراءتين يُعرض عليك لتصحّحه.
- **جديد في 0.2**:
  - **تنبيهات الأسعار**: إشعار عندما يتجاوز الذهب أو سعر الدولار أو عملة رقمية أو سهم أو قيمة أصولك سعراً تختاره. ويعرض كل تنبيه كم يبعد السعر عن خط التنبيه، ويعمل التنبيه أيضاً على عملة رقمية أو سهم لا تملكه.
  - **الأسعار في شريط القوائم** على الماك (وقرب الساعة على ويندوز). عند إغلاق النافذة يبقى التطبيق يعمل هناك لتستمر التنبيهات.
  - **حاسبة الزكاة**: نصاب الذهب (85 غ) أو الفضة (595 غ)، مع خيار الحلي والديون. للتقدير فقط وليست فتوى.
  - **نوافذ صغيرة** تبقى فوق النوافذ: القيمة الإجمالية أو الأسعار المباشرة أو أصل واحد.

### التثبيت على الماك

حمّل ملف `.dmg` من صفحة **Releases**، ثم:

1. اسحب التطبيق إلى مجلد Applications وافتحه. سيقول macOS إنه لا يستطيع التحقق من المطوّر.
2. افتح **إعدادات النظام ← الخصوصية والأمن**، وانزل للأسفل، واضغط **فتح على أي حال**.

### بياناتك على جهازك فقط

كل البيانات في ملف واحد على جهازك، وليست في هذا المستودع. لا يُرسل أي شيء إلى أي مكان عدا طلبات الأسعار.

قفل التطبيق يمنع فتح التطبيق، لكنه لا يشفّر ملف البيانات، لذلك ضع كلمة سر لجهازك أيضاً. الرمز السري نفسه لا يُحفظ أبداً، بل بصمة بطيئة منه (Argon2id) في ملف `lock.json` في مجلد البيانات. **نسيت الرمز؟** على الماك تستطيع إلغاء القفل من شاشة القفل بكلمة سر الدخول إلى الماك. وفي غيره، أغلق التطبيق واحذف `lock.json`، وبياناتك لا تتأثر.

الأسعار قد تتأخر أو تكون غير دقيقة. هذا التطبيق للمتابعة فقط وليس نصيحة مالية.

رخصة MIT. المساهمات مرحّب بها.
