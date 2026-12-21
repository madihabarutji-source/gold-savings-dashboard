// Fetches gold prices and exchange rates, checks them, and writes one small JSON file
// that the web page reads. Runs in GitHub Actions every hour (see .github/workflows/pages.yml).
// Usage: node scripts/fetch-data.mjs [output-path]
// No dependencies: Node 20+ only.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const OUT = process.argv[2] || 'site/data/gold.json';
const HEADERS = { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json,text/csv,*/*' };

async function get(url, type = 'json', tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return type === 'json' ? await res.json() : await res.text();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  throw new Error(`${url}: ${last?.message}`);
}

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

// Drops points that are far from the recent median: data errors such as a misplaced decimal point.
// Real moves of gold rarely exceed 10% in a day; 25% from the median of the last 10 points is an error.
function clean(series, maxJump = 0.25) {
  const out = [];
  let dropped = 0;
  for (const p of series) {
    const v = p[1];
    if (!Number.isFinite(v) || v <= 0) { dropped++; continue; }
    const recent = out.slice(-10).map((q) => q[1]).sort((a, b) => a - b);
    const med = recent.length ? recent[Math.floor(recent.length / 2)] : v;
    if (recent.length >= 3 && Math.abs(v / med - 1) > maxJump) { dropped++; continue; }
    out.push(p);
  }
  return { series: out, dropped };
}

async function yahooDaily() {
  const j = await get('https://query1.finance.yahoo.com/v8/finance/chart/GC=F?range=10y&interval=1d');
  const r = j.chart.result[0];
  const close = r.indicators.quote[0].close;
  const raw = r.timestamp.map((t, i) => [new Date(t * 1000).toISOString().slice(0, 10), close[i] == null ? NaN : round(close[i])]);
  const seen = new Set();
  const dedup = raw.filter((p) => (seen.has(p[0]) ? false : seen.add(p[0])));
  const { series, dropped } = clean(dedup);
  if (series.length < 500) throw new Error(`too few daily points: ${series.length}`);
  return { series, dropped };
}

async function yahooIntraday() {
  const j = await get('https://query1.finance.yahoo.com/v8/finance/chart/GC=F?range=1d&interval=5m');
  const r = j.chart.result[0];
  const close = r.indicators.quote[0].close;
  const raw = (r.timestamp || []).map((t, i) => [new Date(t * 1000).toISOString(), close[i] == null ? NaN : round(close[i])]);
  const { series, dropped } = clean(raw, 0.1);
  return {
    series,
    dropped,
    previousClose: r.meta.chartPreviousClose ?? r.meta.previousClose ?? null,
    price: r.meta.regularMarketPrice ?? null,
    time: r.meta.regularMarketTime ? new Date(r.meta.regularMarketTime * 1000).toISOString() : null,
  };
}

async function spot() {
  const j = await get('https://api.gold-api.com/price/XAU');
  if (!(j.price > 0)) throw new Error('no spot price');
  return { price: round(j.price), updatedAt: j.updatedAt };
}

async function fx() {
  const j = await get('https://open.er-api.com/v6/latest/USD');
  if (j.result !== 'success') throw new Error('exchange rates failed');
  return { updated: new Date(j.time_last_update_unix * 1000).toISOString(), rates: j.rates };
}

async function monthly() {
  const text = await get('https://raw.githubusercontent.com/datasets/gold-prices/main/data/monthly.csv', 'text');
  const rows = text.trim().split(/\r?\n/).slice(1).map((l) => l.split(','))
    .filter((p) => p[0] >= '1970-01' && Number(p[1]) > 0)
    .map((p) => [p[0], round(Number(p[1]))]);
  if (rows.length < 100) throw new Error('too few monthly points');
  return { series: rows };
}

async function previous() {
  // Last published copy, used for any part that fails this time.
  const repo = process.env.GITHUB_REPOSITORY;
  const url = process.env.PREVIOUS_DATA_URL || (repo ? `https://${repo.split('/')[0]}.github.io/${repo.split('/')[1]}/data/gold.json` : null);
  try { if (url) return await get(url, 'json', 1); } catch { /* first run or site down */ }
  try { return JSON.parse(await readFile(OUT, 'utf8')); } catch { return null; }
}

const parts = { daily: yahooDaily, intraday: yahooIntraday, spot, fx, monthly };
const results = await Promise.allSettled(Object.values(parts).map((f) => f()));
const prev = await previous();
const data = { generated: new Date().toISOString(), status: {} };
let failed = 0;
Object.keys(parts).forEach((name, i) => {
  const r = results[i];
  if (r.status === 'fulfilled') {
    data[name] = r.value;
    data.status[name] = { ok: true, at: data.generated };
  } else {
    failed++;
    console.error(`! ${name}: ${r.reason?.message}`);
    data[name] = prev?.[name] ?? null;
    data.status[name] = { ok: false, error: String(r.reason?.message || r.reason), at: prev?.status?.[name]?.at ?? null };
  }
});

if (!data.daily && !data.spot) {
  console.error('No gold price at all: not writing.');
  process.exit(1);
}
// If the spot source failed, fall back to the latest futures price.
if (!data.spot && data.intraday?.price) data.spot = { price: data.intraday.price, updatedAt: data.intraday.time, fallback: 'futures' };

data.sources = {
  spot: { name: 'gold-api.com', url: 'https://gold-api.com', what: 'Gold spot price (XAU/USD)' },
  daily: { name: 'Yahoo Finance (GC=F)', url: 'https://finance.yahoo.com/quote/GC=F', what: 'COMEX gold futures, daily close, 10 years' },
  intraday: { name: 'Yahoo Finance (GC=F)', url: 'https://finance.yahoo.com/quote/GC=F', what: 'COMEX gold futures, every 5 minutes, last session' },
  monthly: { name: 'datasets/gold-prices', url: 'https://github.com/datasets/gold-prices', what: 'Monthly average gold price since 1970' },
  fx: { name: 'ExchangeRate-API (open.er-api.com)', url: 'https://www.exchangerate-api.com', what: 'Exchange rates against the US dollar, daily' },
};

await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(data));
console.log(`Wrote ${OUT}: daily ${data.daily?.series?.length ?? 0} (dropped ${data.daily?.dropped ?? 0}), intraday ${data.intraday?.series?.length ?? 0}, monthly ${data.monthly?.series?.length ?? 0}, spot ${data.spot?.price}, ${failed} part(s) failed`);
