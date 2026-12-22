// Gold Savings Dashboard: reads data/gold.json, computes every figure in the browser,
// and renders it in the chosen language and currency. No framework, no tracking.
'use strict';

const OZ = 31.1034768; // grams in a troy ounce
const KARATS = [24, 22, 21, 18];
const POPULAR = ['USD', 'SYP', 'EUR', 'TRY', 'EGP', 'SAR', 'AED', 'JOD', 'IQD', 'LBP', 'KWD', 'QAR', 'MAD', 'DZD', 'TND', 'GBP', 'INR', 'PKR'];
const LOCALES = { ar: 'ar-u-nu-latn', en: 'en', fr: 'fr', tr: 'tr' }, RTL = ['ar', 'fa', 'ur', 'he'];

const store = {
  get(k, d) { try { const v = localStorage.getItem('gsd.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gsd.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

// A ?lang=xx link (shared or from search) wins over the saved choice.
const URL_LANG = new URLSearchParams(location.search).get('lang');
const S = {
  lang: URL_LANG || store.get('lang', (navigator.language || 'ar').slice(0, 2)),
  cur: store.get('cur', 'USD'),
  custom: store.get('custom', {}), // { CUR: units of CUR per USD }
  budget: store.get('budget', {}), // { CUR: amount }
  ledger: store.get('ledger', []),
  range: '1y',
  data: null,
  A: null, // computed analytics
};
if (!I18N[S.lang]) S.lang = 'ar';

const $ = (id) => document.getElementById(id);
const t = (key, p = {}) => {
  const s = (I18N[S.lang] && I18N[S.lang][key]) ?? I18N.en[key] ?? key;
  return typeof s === 'string' ? s.replace(/\{(\w+)\}/g, (_, k) => (p[k] ?? '')) : s;
};
const nf = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : new Intl.NumberFormat(LOCALES[S.lang], { minimumFractionDigits: d, maximumFractionDigits: d }).format(v));
const pct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + nf(Math.abs(v), d) + '%');
const money = (usd, d) => { const r = rate(); const v = usd * r; const dd = d ?? (v >= 1000 ? 0 : 2); return nf(v, dd) + ' ' + S.cur; };
const dfmt = (iso, opts = { year: 'numeric', month: 'short', day: 'numeric' }) => new Intl.DateTimeFormat(LOCALES[S.lang], { ...opts, timeZone: 'UTC' }).format(new Date(iso));
const tone = (el, v) => { el.classList.remove('up', 'down'); if (v > 0) el.classList.add('up'); else if (v < 0) el.classList.add('down'); };
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v); } kids.forEach((c) => e.append(c)); return e; };

function officialRate(cur = S.cur) { return cur === 'USD' ? 1 : S.data?.fx?.rates?.[cur] ?? null; }
function rate(cur = S.cur) { return S.custom[cur] > 0 ? S.custom[cur] : officialRate(cur) ?? 1; }

// ---------- analytics (all in USD per troy ounce) ----------
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
const slope = (ys) => { const n = ys.length, mx = (n - 1) / 2, my = mean(ys); let a = 0, b = 0; ys.forEach((v, i) => { a += (i - mx) * (v - my); b += (i - mx) ** 2; }); return a / b; };
const erf = (z) => { const s = Math.sign(z), x = Math.abs(z), k = 1 / (1 + 0.3275911 * x); return s * (1 - (((((1.061405429 * k - 1.453152027) * k) + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x)); };
const phi = (z) => 0.5 * (1 + erf(z / Math.SQRT2));

const W = 60, DAMP = 0.5, KMIN = 1.4; // window, trend damping, minimum band width (see README)

function fitAt(L, t) {
  const s = L.slice(t - W + 1, t + 1);
  return { drift: DAMP * slope(s), vol: sd(s.slice(1).map((v, i) => v - s[i])) };
}

function analyze(data) {
  const daily = data.daily.series.map(([d, v]) => ({ d, v }));
  const L = daily.map((p) => Math.log(p.v));
  const last = daily[daily.length - 1];
  const spot = data.spot?.price ?? last.v;
  const A = { daily, spot, last };

  // changes: compare today's futures close with the close on or before each date
  const at = (days) => {
    const t0 = new Date(last.d + 'T00:00:00Z'); t0.setUTCDate(t0.getUTCDate() - days);
    const iso = t0.toISOString().slice(0, 10);
    let hit = null; for (const p of daily) { if (p.d <= iso) hit = p; else break; }
    return hit;
  };
  A.changes = [];
  const prev = daily[daily.length - 2];
  if (prev) A.changes.push({ k: 'p.1d', from: prev.v, pct: (last.v / prev.v - 1) * 100 });
  [['p.1w', 7], ['p.1m', 30], ['p.3m', 91], ['p.6m', 182], ['p.1y', 365], ['p.3y', 1095], ['p.5y', 1826], ['p.10y', 3640]].forEach(([k, d]) => {
    const h = at(d); if (h && h.d > daily[0].d) A.changes.push({ k, from: h.v, pct: (last.v / h.v - 1) * 100 });
  });
  const mon = data.monthly?.series || [];
  if (mon.length) {
    const lm = mon[mon.length - 1][0];
    [['p.20y', 20], ['p.30y', 30], ['p.50y', 50]].forEach(([k, y]) => {
      const target = (+lm.slice(0, 4) - y) + lm.slice(4);
      const h = mon.find((r) => r[0] === target);
      if (h) A.changes.push({ k, from: h[1], pct: (spot / h[1] - 1) * 100, monthly: true });
    });
  }

  // signals
  const c = daily.map((p) => p.v);
  const last252 = c.slice(-252);
  A.high52 = Math.max(...last252); A.low52 = Math.min(...last252);
  A.sma20 = mean(c.slice(-20)); A.sma50 = mean(c.slice(-50));
  let up = 0, dn = 0; c.slice(-15).forEach((v, i, a) => { if (i) { const x = v - a[i - 1]; if (x > 0) up += x; else dn -= x; } });
  A.rsi = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
  const f0 = fitAt(L, L.length - 1);
  A.volMonth = f0.vol * Math.sqrt(21) * 100;
  A.trendMonth = (Math.exp((f0.drift / DAMP) * 21) - 1) * 100;

  // forecast with a band calibrated on the model's own past errors (last ~3 years)
  const calib = (h) => {
    const z = [];
    for (let t = Math.max(W - 1, L.length - 1 - 756); t + h < L.length; t++) { const f = fitAt(L, t); z.push(Math.abs(L[t + h] - L[t] - f.drift * h) / (f.vol * Math.sqrt(h))); }
    z.sort((a, b) => a - b);
    return z.length < 30 ? KMIN : Math.max(KMIN, z[Math.floor(0.8 * z.length)]);
  };
  const addBiz = (h) => { const d = new Date(last.d + 'T00:00:00Z'); let k = 0; while (k < h) { d.setUTCDate(d.getUTCDate() + 1); if (d.getUTCDay() % 6) k++; } return d.toISOString().slice(0, 10); };
  A.forecast = [['h.1w', 5], ['h.2w', 10], ['h.1m', 21]].map(([k, h]) => {
    const kk = calib(h), m = f0.drift * h, w = f0.vol * Math.sqrt(h);
    return { k, h, date: addBiz(h), mid: last.v * Math.exp(m), lo: last.v * Math.exp(m - kk * w), hi: last.v * Math.exp(m + kk * w), pUp: phi(m / w) * 100 };
  });

  // backtest: forecast with only what was known at the time, compare with what happened
  const score = (LL, origins, h, pred, k) => {
    let em = 0, ef = 0, hit = 0, hn = 0, cov = 0;
    origins.forEach((t) => { const p = pred(t), a = LL[t + h] - LL[t]; em += (a - p.m) ** 2; ef += a * a; if (a && p.m) { hn++; if ((a > 0) === (p.m > 0)) hit++; } if (Math.abs(a - p.m) <= k * p.s) cov++; });
    const n = origins.length;
    return { n, errModel: Math.sqrt(em / n) * 100, errFlat: Math.sqrt(ef / n) * 100, dir: hn ? (hit / hn) * 100 : null, cov: (cov / n) * 100 };
  };
  A.accuracy = [];
  [['acc.d1w', 5], ['acc.d1m', 21]].forEach(([k, h]) => {
    const o = []; for (let t = W - 1; t + h < L.length; t += 1) o.push(t);
    A.accuracy.push({ k, years: Math.round(daily.length / 252), ...score(L, o, h, (t) => { const f = fitAt(L, t); return { m: f.drift * h, s: f.vol * Math.sqrt(h) }; }, KMIN) });
  });
  if (mon.length > 40) {
    const LM = mon.map((r) => Math.log(r[1]));
    const o = []; for (let t = 25; t + 1 < LM.length; t++) o.push(t);
    A.accuracy.push({ k: 'acc.m1m', since: mon[25][0].slice(0, 4), ...score(LM, o, 1, (t) => { const r = []; for (let i = t - 23; i <= t; i++) r.push(LM[i] - LM[i - 1]); return { m: DAMP * (LM[t] - LM[t - 2]) / 2, s: sd(r) }; }, KMIN) });
  }

  // data-driven buying rules: start at 40% now, adjust by fixed, published rules
  const rules = [];
  const add = (k, val, effect) => rules.push({ k, val, effect });
  add('r.start', null, 40);
  const vs50 = (spot / A.sma50 - 1) * 100;
  add(vs50 < -3 ? 'r.sma.cheap' : vs50 > 5 ? 'r.sma.dear' : 'r.sma.mid', pct(vs50, 1), vs50 < -3 ? 10 : vs50 > 5 ? -10 : 0);
  add(A.rsi < 30 ? 'r.rsi.low' : A.rsi > 70 ? 'r.rsi.high' : 'r.rsi.mid', nf(A.rsi, 1), A.rsi < 30 ? 10 : A.rsi > 70 ? -15 : 0);
  const pos = ((spot - A.low52) / (A.high52 - A.low52)) * 100;
  add(pos < 25 ? 'r.pos.low' : pos > 85 ? 'r.pos.high' : 'r.pos.mid', nf(Math.max(0, Math.min(100, pos)), 0) + '%', pos < 25 ? 10 : pos > 85 ? -10 : 0);
  const m1 = A.changes.find((x) => x.k === 'p.1m');
  if (m1) add(m1.pct > 8 ? 'r.m.up' : m1.pct < -8 ? 'r.m.down' : 'r.m.mid', pct(m1.pct, 1), m1.pct > 8 ? -10 : m1.pct < -8 ? 5 : 0);
  const acc = A.accuracy.find((x) => x.k === 'acc.d1m');
  const f1m = A.forecast[2];
  if (acc && acc.errModel < acc.errFlat * 0.97) add('r.fc.use', nf(f1m.pUp, 0) + '%', f1m.pUp > 60 ? 5 : f1m.pUp < 40 ? -5 : 0);
  else add('r.fc.skip', acc ? nf(acc.errModel, 1) + '% / ' + nf(acc.errFlat, 1) + '%' : '—', 0);
  A.rules = rules;
  A.share = Math.max(25, Math.min(60, rules.reduce((s, r) => s + r.effect, 0)));
  A.tranches = A.volMonth > 6 ? 4 : 3;
  return A;
}

// ---------- chart ----------
function lineChart(box, { pts, fc = [], label, xfmt, tfmt, h = 240 }) {
  box.replaceChildren();
  if (!pts.length) { box.append(el('p', { class: 'muted', text: t('nodata') })); return; }
  const Wd = Math.max(260, box.clientWidth || 600);
  const xs = pts.map((p) => +p.x).concat(fc.map((p) => +p.x));
  const ys = pts.map((p) => p.y).concat(fc.flatMap((p) => [p.lo, p.hi]));
  let y0 = Math.min(...ys), y1 = Math.max(...ys); const pad = (y1 - y0) * 0.06 || 1; y0 -= pad; y1 += pad;
  const ticks = niceTicks(y0, y1, 5);
  const fmtY = (v) => nf(v, v >= 100 ? 0 : 2);
  const ml = Math.max(...ticks.map((v) => fmtY(v).length)) * 7 + 10, mr = 14, mt = 10, mb = 24;
  const X = (v) => ml + ((v - Math.min(...xs)) / (Math.max(...xs) - Math.min(...xs) || 1)) * (Wd - ml - mr);
  const Y = (v) => mt + (1 - (v - y0) / (y1 - y0)) * (h - mt - mb);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', Wd); svg.setAttribute('height', h); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
  const add = (tag, a) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); return e; };
  ticks.forEach((v) => { add('line', { x1: ml, x2: Wd - mr, y1: Y(v), y2: Y(v), class: 'grid' }); add('text', { x: ml - 6, y: Y(v) + 4, 'text-anchor': 'end' }).textContent = fmtY(v); });
  const nx = Math.max(2, Math.min(6, Math.floor((Wd - ml) / 110)));
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  for (let i = 0; i <= nx; i++) { const v = xmin + ((xmax - xmin) * i) / nx; add('text', { x: X(v), y: h - 6, 'text-anchor': i === 0 ? 'start' : i === nx ? 'end' : 'middle' }).textContent = xfmt(new Date(v)); }
  const path = (arr, f) => arr.map((p, i) => (i ? 'L' : 'M') + X(+p.x).toFixed(1) + ',' + Y(f(p)).toFixed(1)).join('');
  if (fc.length) {
    const lastP = pts[pts.length - 1]; const F = [{ x: lastP.x, mid: lastP.y, lo: lastP.y, hi: lastP.y }, ...fc];
    add('path', { d: path(F, (p) => p.hi) + F.slice().reverse().map((p) => 'L' + X(+p.x).toFixed(1) + ',' + Y(p.lo).toFixed(1)).join('') + 'Z', class: 'band' });
    add('path', { d: path(F, (p) => p.mid), class: 'fc' });
  }
  add('path', { d: path(pts, (p) => p.y), class: 'line' });
  const dot = add('circle', { r: 4, fill: 'currentColor', style: 'display:none;color:var(--accent)' });
  const tip = el('div', { class: 'tip' }); tip.hidden = true;
  const all = pts.map((p) => ({ ...p, f: false })).concat(fc.map((p) => ({ x: p.x, y: p.mid, lo: p.lo, hi: p.hi, f: true })));
  const move = (ev) => {
    const r = svg.getBoundingClientRect(); const px = ev.clientX - r.left;
    let best = all[0], bd = Infinity; for (const p of all) { const d = Math.abs(X(+p.x) - px); if (d < bd) { bd = d; best = p; } }
    dot.setAttribute('cx', X(+best.x)); dot.setAttribute('cy', Y(best.y)); dot.style.display = '';
    tip.replaceChildren(el('span', { text: tfmt(best.x) + (best.f ? ' · ' + t('fc.label') : '') }), el('b', { text: '$' + nf(best.y, 2) }));
    if (best.f) tip.append(el('span', { text: '$' + nf(best.lo, 0) + ' – $' + nf(best.hi, 0) }));
    tip.hidden = false; const tw = tip.offsetWidth; let left = X(+best.x) + 10; if (left + tw > Wd) left = X(+best.x) - tw - 10; tip.style.left = Math.max(0, left) + 'px';
  };
  svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; dot.style.display = 'none'; });
  box.append(svg, tip);
}
function niceTicks(a, b, n) {
  const step0 = (b - a) / n, mag = 10 ** Math.floor(Math.log10(step0)), err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const out = []; for (let v = Math.ceil(a / step) * step; v <= b; v += step) out.push(v); return out;
}

// ---------- tables ----------
function table(tableEl, head, rows) {
  tableEl.replaceChildren();
  const th = el('tr'); head.forEach((h) => th.append(el('th', { text: h })));
  const thead = el('thead'); thead.append(th);
  const tb = el('tbody');
  rows.forEach((cells) => { const tr = el('tr'); cells.forEach((c) => { if (c instanceof Node) { const td = el('td'); td.append(c); tr.append(td); } else { const td = el('td', { class: c.cls || '', text: c.text ?? c }); tr.append(td); } }); tb.append(tr); });
  tableEl.append(thead, tb);
}

// ---------- render ----------
function render() {
  const D = S.data, A = S.A;
  document.documentElement.lang = S.lang;
  document.documentElement.dir = RTL.includes(S.lang) ? 'rtl' : 'ltr';
  document.title = t('seo.title');
  document.querySelector('meta[name="description"]')?.setAttribute('content', t('seo.desc'));
  // Keep the address shareable: it always names the language on screen.
  const u = new URL(location.href);
  // Arabic is the default page, so its address stays clean; other languages get ?lang=xx.
  const want = S.lang === 'ar' ? null : S.lang;
  if (u.searchParams.get('lang') !== want) { want ? u.searchParams.set('lang', want) : u.searchParams.delete('lang'); history.replaceState(null, '', u); }
  document.querySelectorAll('[data-i18n]').forEach((e) => { e.textContent = t(e.dataset.i18n); });
  $('lang').value = S.lang;
  $('updated').textContent = D ? dfmt(D.generated, { dateStyle: 'medium', timeStyle: 'short' }) + ' UTC' : '—';
  if (!D) return;

  // currency select
  const curs = POPULAR.filter((c) => c === 'USD' || D.fx?.rates?.[c]).concat(Object.keys(D.fx?.rates || {}).filter((c) => !POPULAR.includes(c)).sort());
  const sel = $('cur');
  if (sel.options.length !== curs.length) sel.replaceChildren(...curs.map((c) => new Option(c, c)));
  if (!curs.includes(S.cur)) S.cur = 'USD';
  sel.value = S.cur;

  const g24 = A.spot / OZ;
  const m1 = A.changes.find((x) => x.k === 'p.1m');
  $('take').textContent = t('take', {
    oz: money(A.spot), g21: money(g24 * 21 / 24), m1: m1 ? pct(m1.pct, 1) : '—',
    off: nf((1 - A.spot / A.high52) * 100, 0), trend: t(Math.abs(A.trendMonth) < 1 ? 'trend.flat' : A.trendMonth > 0 ? 'trend.up' : 'trend.down'),
  });

  // KPIs
  const day = A.changes.find((x) => x.k === 'p.1d');
  const k = $('kpis'); k.replaceChildren();
  const card = (label, value, sub, cls) => { const c = el('div', { class: 'card kpi' }, el('div', { class: 'label', text: label }), el('span', { class: 'value', text: value })); if (sub) { const s = el('div', { class: 'sub ' + (cls || ''), text: sub }); c.append(s); } k.append(c); };
  card(t('kpi.oz'), money(A.spot), day ? t('kpi.day', { v: pct(day.pct) }) : '', day ? (day.pct > 0 ? 'up' : day.pct < 0 ? 'down' : '') : '');
  KARATS.forEach((kt) => card(t('kpi.gram', { k: kt }), money(g24 * kt / 24), t(kt === 24 ? 'kpi.pure' : 'kpi.net')));
  card(t('kpi.range'), '$' + nf(A.low52, 0) + ' – $' + nf(A.high52, 0), t('kpi.rangeSub'));

  // exchange rate
  const off = officialRate();
  $('rate-card').hidden = S.cur === 'USD';
  $('rate-info').textContent = S.cur === 'USD' ? '' : t('rate.info', { cur: S.cur, r: nf(off, off >= 100 ? 0 : 4), date: D.fx ? dfmt(D.fx.updated) : '—' }) + (S.custom[S.cur] > 0 ? ' ' + t('rate.using', { r: nf(S.custom[S.cur], S.custom[S.cur] >= 100 ? 0 : 4) }) : '') + (S.cur === 'SYP' ? ' ' + t('rate.syp') : '');
  $('rate-input').value = S.custom[S.cur] || '';

  // plan
  const budget = S.budget[S.cur] > 0 ? S.budget[S.cur] : 1000 * (S.cur === 'USD' ? 1 : rate());
  $('budget-label').textContent = t('plan.budget', { cur: S.cur });
  $('budget-input').value = S.budget[S.cur] || '';
  const g21usd = g24 * 21 / 24;
  const planRows = [];
  const today = new Date();
  const addDays = (n) => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return d.toISOString(); };
  const mk = (label, date, share) => { const amt = budget * share / 100; const usd = amt / rate(); return [label, { text: dfmt(date), cls: 'n' }, { text: nf(share, 1) + '%', cls: 'n' }, { text: nf(amt, amt >= 1000 ? 0 : 2) + ' ' + S.cur, cls: 'n' }, { text: nf(usd / g21usd, 2), cls: 'n' }]; };
  planRows.push(mk(t('plan.now'), today.toISOString(), A.share));
  for (let i = 1; i <= A.tranches; i++) planRows.push(mk(t('plan.after', { w: 2 * i }), addDays(14 * i), (100 - A.share) / A.tranches));
  table($('plan-table'), [t('plan.step'), t('plan.date'), t('plan.share'), t('plan.amount'), t('plan.g21')], planRows);
  const nowAmt = budget * A.share / 100;
  $('plan-take').textContent = t('plan.take', { p: nf(A.share, 0), amt: nf(nowAmt, nowAmt >= 1000 ? 0 : 2) + ' ' + S.cur, g: nf(nowAmt / rate() / g21usd, 2), n: A.tranches }) + (S.budget[S.cur] > 0 ? '' : ' ' + t('plan.example'));
  table($('rules-table'), [t('rules.rule'), t('rules.now'), t('rules.effect'), t('rules.why')], A.rules.map((r) => {
    const eff = { text: r.k === 'r.start' ? r.effect + '%' : (r.effect > 0 ? '+' : r.effect < 0 ? '−' : '') + Math.abs(r.effect) + '%', cls: 'n ' + (r.k !== 'r.start' && r.effect > 0 ? 'up' : r.effect < 0 ? 'down' : '') };
    return [t(r.k.split('.').slice(0, 2).join('.') + '.name'), { text: r.val ?? '—', cls: 'n' }, eff, { text: t(r.k), cls: 'wrap' }];
  }));

  // today
  const intr = (D.intraday?.series || []).map(([x, y]) => ({ x: new Date(x), y }));
  lineChart($('chart-today'), { pts: intr, label: t('today.title'), xfmt: (d) => d.toISOString().slice(11, 16), tfmt: (d) => d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC', h: 200 });
  if (intr.length && D.intraday.previousClose) {
    const ch = (intr[intr.length - 1].y / D.intraday.previousClose - 1) * 100;
    $('today-stats').textContent = t('today.stats', { lo: '$' + nf(Math.min(...intr.map((p) => p.y)), 2), hi: '$' + nf(Math.max(...intr.map((p) => p.y)), 2), ch: pct(ch) });
  }

  // changes
  table($('changes-table'), [t('changes.period'), t('changes.from'), t('changes.pct')], A.changes.map((c) => [
    t(c.k) + (c.monthly ? ' *' : ''), { text: '$' + nf(c.from, 2), cls: 'n' }, { text: pct(c.pct), cls: 'n ' + (c.pct > 0 ? 'up' : c.pct < 0 ? 'down' : '') },
  ]));

  renderTrend();

  // forecast
  const recent = A.daily.slice(-63).map((p) => ({ x: new Date(p.d + 'T00:00:00Z'), y: p.v }));
  lineChart($('chart-fc'), { pts: recent, fc: A.forecast.map((f) => ({ x: new Date(f.date + 'T00:00:00Z'), mid: f.mid, lo: f.lo, hi: f.hi })), label: t('fc.title'), xfmt: (d) => dfmt(d.toISOString(), { month: 'short', day: 'numeric' }), tfmt: (d) => dfmt(d.toISOString()) });
  table($('fc-table'), [t('fc.after'), t('fc.date'), t('fc.lo'), t('fc.mid'), t('fc.hi'), t('fc.pup')], A.forecast.map((f) => [t(f.k), { text: dfmt(f.date), cls: 'n' }, { text: '$' + nf(f.lo, 0), cls: 'n' }, { text: '$' + nf(f.mid, 0), cls: 'n' }, { text: '$' + nf(f.hi, 0), cls: 'n' }, { text: nf(f.pUp, 0) + '%', cls: 'n' }]));
  const sg = $('signals'); sg.replaceChildren();
  [[t('sig.sma20'), '$' + nf(A.sma20, 0)], [t('sig.sma50'), '$' + nf(A.sma50, 0)], [t('sig.rsi'), nf(A.rsi, 1)], [t('sig.vol'), '±' + nf(A.volMonth, 1) + '%']].forEach(([a, b]) => sg.append(el('div', {}, el('dt', { text: a }), el('dd', { text: b }))));

  // accuracy
  const longest = A.accuracy[A.accuracy.length - 1];
  const q = longest.errModel / longest.errFlat;
  $('acc-take').textContent = t('acc.take', { v: t(q < 0.97 ? 'acc.better' : q <= 1.03 ? 'acc.same' : 'acc.worse'), dir: nf(longest.dir, 0) + '%', cov: nf(longest.cov, 0) + '%' });
  table($('acc-table'), [t('acc.test'), t('acc.n'), t('acc.err'), t('acc.flat'), t('acc.dir'), t('acc.cov')], A.accuracy.map((a) => [
    { text: t(a.k, { y: a.years, since: a.since }), cls: 'wrap' }, { text: nf(a.n, 0), cls: 'n' },
    { text: '±' + nf(a.errModel, 1) + '%', cls: 'n ' + (a.errModel < a.errFlat ? 'up' : a.errModel > a.errFlat ? 'down' : '') },
    { text: '±' + nf(a.errFlat, 1) + '%', cls: 'n' }, { text: nf(a.dir, 0) + '%', cls: 'n' }, { text: nf(a.cov, 0) + '%', cls: 'n' },
  ]));

  renderLedger();

  // lists
  const list = (id, keys) => { const ul = $(id); ul.replaceChildren(...keys.map((k) => el('li', { text: t(k) }))); };
  list('tips-list', ['tip.1', 'tip.2', 'tip.3', 'tip.4', 'tip.5', 'tip.6', 'tip.7']);
  list('method-list', ['m.1', 'm.2', 'm.3', 'm.4', 'm.5', 'm.6', 'm.7']);
  const src = $('sources-list'); src.replaceChildren();
  Object.entries(D.sources || {}).forEach(([key, s]) => {
    const a = el('a', { href: s.url, rel: 'noopener', text: s.name });
    const st = D.status?.[key];
    src.append(el('li', {}, a, ' — ' + s.what + (st && !st.ok ? ' (' + t('stale', { at: st.at ? dfmt(st.at) : '—' }) + ')' : '')));
  });
  const bad = Object.entries(D.status || {}).filter(([, v]) => !v.ok);
  $('error').hidden = !bad.length;
  if (bad.length) $('error').textContent = t('partial');
}

function renderTrend() {
  const A = S.A, D = S.data;
  const ranges = ['1w', '1m', '3m', '6m', '1y', '3y', '10y', '30y', '50y'];
  const box = $('ranges');
  if (!box.children.length) ranges.forEach((r) => { const b = el('button', { type: 'button', class: 'btn', 'data-r': r }); b.addEventListener('click', () => { S.range = r; renderTrend(); }); box.append(b); });
  box.setAttribute('aria-label', t('trend.title'));
  [...box.children].forEach((b) => { b.textContent = t('rg.' + b.dataset.r); b.setAttribute('aria-pressed', String(b.dataset.r === S.range)); });
  const yearsBack = { '1w': 7 / 365, '1m': 1 / 12, '3m': 0.25, '6m': 0.5, '1y': 1, '3y': 3, '10y': 10, '30y': 30, '50y': 50 }[S.range];
  const monthly = yearsBack > 10;
  let pts;
  if (monthly) pts = (D.monthly?.series || []).map(([m, v]) => ({ x: new Date(m + '-01T00:00:00Z'), y: v }));
  else pts = A.daily.map((p) => ({ x: new Date(p.d + 'T00:00:00Z'), y: p.v }));
  const end = pts.length ? +pts[pts.length - 1].x : Date.now();
  const start = end - yearsBack * 365.25 * 864e5;
  pts = pts.filter((p) => +p.x >= start);
  const long = yearsBack >= 3;
  lineChart($('chart-trend'), { pts, label: t('trend.title'), xfmt: (d) => (long ? String(d.getUTCFullYear()) : dfmt(d.toISOString(), { month: 'short', day: yearsBack <= 0.25 ? 'numeric' : undefined, year: yearsBack > 0.25 ? '2-digit' : undefined })), tfmt: (d) => dfmt(d.toISOString(), monthly ? { year: 'numeric', month: 'long' } : undefined) });
}

function renderLedger() {
  const A = S.A;
  $('led-paid-label').textContent = t('led.paid', { cur: S.cur });
  const pureNow = (e) => (e.grams * e.karat / 24) * (A.spot / OZ); // USD
  let totPure = 0, totValue = 0, totPaidUsd = 0;
  const rows = S.ledger.map((e, i) => {
    const valUsd = pureNow(e);
    const valInPaidCur = valUsd * rate(e.cur);
    const ch = (valInPaidCur / e.paid - 1) * 100;
    totPure += e.grams * e.karat / 24; totValue += valUsd; totPaidUsd += e.paidUsd;
    const del = el('button', { type: 'button', class: 'btn', text: t('led.del') });
    del.addEventListener('click', () => { S.ledger.splice(i, 1); store.set('ledger', S.ledger); renderLedger(); });
    return [{ text: dfmt(e.date), cls: 'n' }, { text: nf(e.grams, 2) + ' g · ' + e.karat + 'K', cls: 'n' }, { text: nf(e.paid, e.paid >= 1000 ? 0 : 2) + ' ' + e.cur, cls: 'n' }, { text: nf(valInPaidCur, valInPaidCur >= 1000 ? 0 : 2) + ' ' + e.cur, cls: 'n' }, { text: pct(ch, 1), cls: 'n ' + (ch > 0 ? 'up' : ch < 0 ? 'down' : '') }, del];
  });
  table($('led-table'), [t('led.date'), t('led.weight'), t('led.paidCol'), t('led.valueCol'), t('led.change')], rows);
  $('led-take').textContent = S.ledger.length
    ? t('led.take', { g: nf(totPure, 2), v: money(totValue), ch: pct((totValue / totPaidUsd - 1) * 100, 1) })
    : t('led.empty');
}

// ---------- events ----------
$('lang').addEventListener('change', (e) => { S.lang = e.target.value; store.set('lang', S.lang); render(); });
$('cur').addEventListener('change', (e) => { S.cur = e.target.value; store.set('cur', S.cur); render(); });
$('print').addEventListener('click', () => { document.querySelectorAll('details').forEach((d) => { d.open = true; }); window.print(); });
$('rate-form').addEventListener('submit', (e) => { e.preventDefault(); const v = Number($('rate-input').value); if (v > 0) { S.custom[S.cur] = v; store.set('custom', S.custom); render(); } });
$('rate-clear').addEventListener('click', () => { delete S.custom[S.cur]; store.set('custom', S.custom); render(); });
$('budget-form').addEventListener('submit', (e) => { e.preventDefault(); const v = Number($('budget-input').value); if (v > 0) S.budget[S.cur] = v; else delete S.budget[S.cur]; store.set('budget', S.budget); render(); });
$('led-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const entry = { date: $('led-date').value, grams: Number($('led-grams').value), karat: Number($('led-karat').value), paid: Number($('led-paid').value), cur: S.cur };
  if (!(entry.grams > 0 && entry.paid > 0 && entry.date)) return;
  entry.paidUsd = entry.paid / rate();
  S.ledger.push(entry); S.ledger.sort((a, b) => (a.date < b.date ? -1 : 1)); store.set('ledger', S.ledger);
  e.target.reset(); $('led-karat').value = '21'; renderLedger();
});
let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => S.data && render(), 200); });

// ---------- start ----------
render();
$('led-date').value = new Date().toISOString().slice(0, 10);
fetch('data/gold.json', { cache: 'no-cache' })
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then((d) => { S.data = d; S.A = analyze(d); render(); })
  .catch(() => { $('error').hidden = false; $('error').textContent = t('loadfail'); });
// ---------- install on the home screen ----------
(function install() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const card = $('install');
  if (standalone) { card.hidden = true; return; } // already opened as an app
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const mobile = ios || /Android|Mobi/.test(ua);
  // Show the steps for this phone first, and open the card on phones.
  if (ios) card.insertBefore($('inst-ios'), $('inst-android'));
  if (mobile) card.open = true;
  // Chrome and Edge on Android (and desktop) offer a one-tap install.
  let prompt = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; $('inst-btn').hidden = false; });
  $('inst-btn').addEventListener('click', async () => { if (!prompt) return; prompt.prompt(); await prompt.userChoice; prompt = null; $('inst-btn').hidden = true; });
  addEventListener('appinstalled', () => { card.hidden = true; });
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
