# Gold Savings Dashboard · لوحة الادخار بالذهب

A free, fast, multilingual page for people who save small amounts by buying gold.
It shows today's gold price per ounce and per gram (24K, 22K, 21K, 18K) in your currency,
how the price changed over a day, a week, a month and up to 50 years, a short-term forecast
with an honest accuracy record, and a buying plan computed from the data by published rules.

Made by **Madiha Barutji**.

**Live site:** https://madihabarutji-source.github.io/gold-savings-dashboard/

Languages: العربية · English · Français · Türkçe. Works offline once opened, and prints to PDF.

Direct links: [العربية](https://madihabarutji-source.github.io/gold-savings-dashboard/) · [English](https://madihabarutji-source.github.io/gold-savings-dashboard/?lang=en) · [Français](https://madihabarutji-source.github.io/gold-savings-dashboard/?lang=fr) · [Türkçe](https://madihabarutji-source.github.io/gold-savings-dashboard/?lang=tr)

| English | العربية |
|---|---|
| ![Dashboard in English](docs/screenshot-en.png) | ![اللوحة بالعربية](docs/screenshot-ar.png) |

## What it does

| Section | What you get |
|---|---|
| Key figures | Spot ounce, gram by karat in your currency, 52-week range |
| Exchange rate | Reference rate, or your own local market rate (kept on your device) |
| Buying plan | How much to buy now and when to buy the rest, with every rule and the number behind it |
| Last session | Price every 5 minutes |
| Changes | 1 day → 50 years |
| Trend | Interactive chart, 1 week → 50 years |
| Forecast | 1 week, 2 weeks, 1 month, with a calibrated likely range |
| Accuracy | The forecast replayed on the past and compared with “no change” |
| My gold | Record your purchases and see if they kept their value (stays in your browser) |

## How it works

```
GitHub Actions (every hour) ── scripts/fetch-data.mjs ──► site/data/gold.json ──► GitHub Pages
                                                                 │
                                               the browser does all analysis (site/app.js)
```

* No server, no database, no API keys, no tracking. One ~20 KB (gzipped) data file, so it loads on slow mobile networks.
* If a source fails, the last published value for that part is kept and the page says so.
* Bad points (more than 25% away from the recent median) are dropped before anything is computed.

### Methods

* **Gram** = ounce ÷ 31.1035; 21K = 21/24 of the pure gram, etc. Values are gold content only, before the jeweller's margin.
* **Forecast**: least-squares line on log price over the last 60 trading days, slope damped by half.
  Backtests since 1975 showed that extrapolating the full trend is *less* accurate than assuming no change,
  so the forecast stays close to today's price on purpose.
* **Likely range**: daily volatility × √days × k, where k is the 80th percentile of the model's own past
  standardized errors (at least 1.4). The page shows how often the real price actually landed inside it.
* **Buying plan**: start at 40% now; add or subtract for price vs 50-day average, RSI(14), position in the
  52-week range, 1-month change, and the forecast only if it beat “no change” in the backtest.
  The share is clamped to 25–60%; the rest is split into 3 (or 4 when volatile) purchases two weeks apart.
  These rules spread risk over time; they do not predict prices.

## Data sources

| Data | Source | Notes |
|---|---|---|
| Spot price | [gold-api.com](https://gold-api.com) | Free, no key |
| Daily and 5-minute prices | Yahoo Finance chart endpoint (COMEX GC=F) | Unofficial endpoint; for personal, non-commercial use. Replace it if you deploy commercially |
| Monthly since 1970 | [datasets/gold-prices](https://github.com/datasets/gold-prices) | Open data |
| Exchange rates | [ExchangeRate-API open access](https://www.exchangerate-api.com/docs/free) | Attribution required (shown on the page) |

The Syrian pound rate is the **new pound** (two zeros removed in 2025). Many markets trade at a
different rate from the reference, so the page lets each user enter their own rate.

## Run it yourself

```bash
node scripts/fetch-data.mjs site/data/gold.json
```

```bash
npx serve site
```

Node 20+ is needed. To publish your own copy: fork, then in **Settings → Pages** choose **GitHub Actions** as the source.

## Add a language

1. In `site/i18n.js`, copy the `en` block, give it the language code and translate the values (keep `{placeholders}`).
2. Add an `<option>` in the language list in `site/index.html`.
3. Add `'seo.title'` and `'seo.desc'` (what people type in search in that language), an `hreflang` link in `site/index.html` and a URL in `site/sitemap.xml`.
4. Add the locale in `LOCALES` at the top of `site/app.js` (and add it to `RTL` if it is written right to left).

Pull requests for new languages and currencies are welcome.

## Disclaimer

For information and education only. Not financial advice. Prices are indicative and your jeweller's
price will differ. Gold can fall for months or years.

---

## بالعربية

من إعداد **مديحة بارتجي**.

صفحة مجانية وسريعة لمن يدّخر مبالغ صغيرة بشراء الذهب. تعرض سعر الأونصة والغرام (عيار 24 و22 و21 و18) بعملتك،
وتغيّر السعر من يوم حتى 50 سنة، وتوقعاً قريباً مع سجل صادق لدقته، وخطة شراء محسوبة من البيانات بقواعد معلنة.

* بلا خادم ولا قاعدة بيانات ولا مفاتيح ولا تتبّع. البيانات تتحدّث كل ساعة في ملف صغير واحد، فتفتح الصفحة على الشبكات البطيئة وتعمل دون اتصال.
* خطة الشراء لا تتنبأ بالسعر: توزّع الشراء على دفعات، وتعرض كل قاعدة والرقم الذي حرّكها.
* سعر الليرة السورية هو سعر الليرة الجديدة، ويمكن لكل مستخدم إدخال سعر السوق عنده، ويبقى على جهازه فقط.
* للمعلومات فقط، وليست استشارة مالية.

## License

[MIT](LICENSE)
