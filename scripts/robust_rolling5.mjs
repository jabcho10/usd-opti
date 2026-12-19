// 5년마다 중심주가를 다시 긋는 롤링: 갱신 시점까지의 최근 W년 QQQ로 회귀 → 5년간 고정
// node scripts/robust_rolling5.mjs [경로 수=200]
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +(process.argv[2] || 200);
const base = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const full = readFileSync(new URL('./qqq_full_adj.csv', import.meta.url), 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
const fw = []; for (const [d, q] of full) { const k = E.weekKey(d); if (fw.length && fw.at(-1).key === k) Object.assign(fw.at(-1), { d, q: +q }); else fw.push({ key: k, d, q: +q }); }
const xOf = d => (+d.slice(0, 4) - 2016) * 12 + (+d.slice(5, 7) - 1);
function fitBefore(dateIso, years) {
  const lo = String(+dateIso.slice(0, 4) - years) + dateIso.slice(4);
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const w of fw) { if (w.d < lo || w.d >= dateIso) continue; const x = xOf(w.d), y = Math.log(w.q); n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n; return { a, b };
}
function fitSince(dateIso, from) {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const w of fw) { if (w.d < from || w.d >= dateIso) continue; const x = xOf(w.d), y = Math.log(w.q); n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n; return { a, b };
}
const n = base.dates.length, i0 = base.dates.findIndex(d => d >= '2007-03-01');
const r = []; for (let i = 1; i < n; i++) r.push(base.usd[i] / base.usd[i - 1]);
let s; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
function evaluate(label, wm) {
  const P0 = { ...base, _wm: wm }, md = wm.modes.map(m => m || 'top');
  const sh = m => (md.slice(i0).filter(x => x === m).length / (n - i0) * 100).toFixed(0);
  const a = E.metrics(E.run(P0, {})), a16 = E.metrics(E.run(P0, { start: '2016-01-01' }));
  const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
  s = 99173; const res = [];
  for (let k = 0; k < N; k++) { const usd = [base.usd[0]]; let j = -1;
    for (let i = 1; i < n; i++) { const m = md[i];
      if (j < 0 || rnd() < 1 / 20 || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
      usd.push(usd[i - 1] * r[j]); }
    res.push(E.metrics(E.run({ dates: base.dates, usd, qqq: base.qqq, _wm: wm }, {}))); }
  console.log(`${label.padEnd(34)} | ${sh('bottom').padStart(2)}/${sh('middle').padStart(2)}/${sh('top').padStart(2)} | ${(a.cagr*100).toFixed(1).padStart(5)} ${(a.mdd*100).toFixed(1).padStart(6)} | ${(a16.cagr*100).toFixed(1).padStart(5)} ${(a16.mdd*100).toFixed(1).padStart(6)} | ${(q(res.map(x=>x.cagr),.5)*100).toFixed(1).padStart(5)} ${(q(res.map(x=>x.mdd),.5)*100).toFixed(1).padStart(6)} ${(q(res.map(x=>x.mdd),.05)*100).toFixed(1).padStart(6)}`);
  return a;
}
console.log('방식 | 바닥/중간/천장 % | 실제 CAGR MDD | 16~ CAGR MDD | 부트 CAGR MDD MDD5%');
evaluate('원래 선 (사후)', E.weeklyModes(base.dates, base.qqq));
const detail = [];
const PH = process.env.YEARLY ? [Array.from({ length: 20 }, (_, i) => 2007 + i)] : [[2007, 2012, 2017, 2022], [2005, 2010, 2015, 2020, 2025]];
for (const phase of PH) for (const W of (process.env.YEARLY ? [5, 10, 15, 0] : [5, 10, 15])) for (const off of [0, 0.1329]) {
  const fits = phase.map(y => ({ y, ...(W ? fitBefore(`${y}-01-01`, W) : fitSince(`${y}-01-01`, '2003-01-01')) }));
  const fn = d => { const y = +d.slice(0, 4); let f = fits[0]; for (const g of fits) if (g.y <= y) f = g; return Math.exp(f.a + f.b * xOf(d) - off); };
  const label = `갱신 ${phase.length === 20 ? '매년' : phase[0] === 2007 ? '07·12·17·22' : '10·15·20·25'} · ${W ? '최근 ' + W + '년' : '2003년~누적'} · ${off ? '−13%' : '그대로'}`;
  evaluate(label, E.weeklyModes(base.dates, base.qqq, fn));
  if (off === 0.1329 && W === 10 && !process.env.YEARLY) detail.push([label, fits.map(f => `${f.y}: 연 ${((Math.exp(f.b * 12) - 1) * 100).toFixed(0)}%`).join(', ')]);
}
for (const [l, t] of detail) console.log(l, '→', t);
