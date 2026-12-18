// 이전안(50/10/5)에 조건부 투입 비중을 붙였을 때: 실제 + 국면 조건부 부트스트랩
// node scripts/mc_dynamic.mjs [경로 수=500] [규칙 이름들(쉼표)]
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +(process.argv[2] || 500);
const P0 = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const n = P0.dates.length, md = E.weeklyModes(P0.dates, P0.qqq).modes.map(m => m || 'top');
const r = []; for (let i = 1; i < n; i++) r.push(P0.usd[i] / P0.usd[i - 1]);
const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
let s = 99173; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const paths = [];
for (let k = 0; k < N; k++) { const usd = [P0.usd[0]]; let j = -1;
  for (let i = 1; i < n; i++) { const m = md[i];
    if (j < 0 || rnd() < 1 / 20 || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
    usd.push(usd[i - 1] * r[j]); }
  paths.push({ dates: P0.dates, usd, qqq: P0.qqq }); }

// 전일까지 데이터만 쓴다
const vol = (u, t, w) => { let a = 0, b = 0; for (let i = t - w; i < t; i++) { const x = Math.log(u[i] / u[i - 1]); a += x; b += x * x; } return Math.sqrt((b - a * a / w) / (w - 1) * 252); };
const ma = (u, t, w) => { let a = 0; for (let i = t - w; i < t; i++) a += u[i]; return a / w; };
export const RULES = {
  '고정 100%': () => 1,
  '고정 70%': () => 0.7,
  '모드 100/80/50': c => ({ bottom: 1, middle: .8, top: .5 })[c.mode],
  '모드 100/70/40': c => ({ bottom: 1, middle: .7, top: .4 })[c.mode],
  '모드 70/100/50': c => ({ bottom: .7, middle: 1, top: .5 })[c.mode],
  '변동성 목표 60%': c => c.t < 25 ? 1 : Math.min(1, .6 / vol(c.usd, c.t, 20)),
  '변동성 목표 50%': c => c.t < 25 ? 1 : Math.min(1, .5 / vol(c.usd, c.t, 20)),
  '200일선 아래 50%': c => c.t < 201 ? 1 : (c.usd[c.t - 1] < ma(c.usd, c.t, 200) ? .5 : 1),
  '낙폭 −15%↓ 50%': c => c.eq / c.peak - 1 < -0.15 ? .5 : 1,
  '낙폭 비례': c => Math.max(.4, 1 + 2 * (c.eq / c.peak - 1)),  // −10%면 80%, −30% 이하 40%
  '고정 85%': () => 0.85,
  '모드 100/80/50+낙폭': c => ({ bottom: 1, middle: .8, top: .5 })[c.mode] * Math.max(.5, 1 + 2 * (c.eq / c.peak - 1)),
  '모드+변동성 60%': c => (c.t < 25 ? 1 : Math.min(1, .6 / vol(c.usd, c.t, 20))) * ({ bottom: 1, middle: .9, top: .7 })[c.mode],
};
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const names = process.argv[3] ? process.argv[3].split(',') : Object.keys(RULES);
const base = process.env.BASE === 'final' ? { variant: 'final' } : { variant: 'prev', cashRate: 'hist' };
const ref = paths.map(P => E.metrics(E.run(P, { ...base, scaleRule: RULES['고정 100%'] })));
for (const nm of names) {
  const o = { ...base, scaleRule: RULES[nm] };
  const a = E.metrics(E.run(P0, o)), a16 = E.metrics(E.run(P0, { ...o, start: '2016-01-01' }));
  const b = paths.map(P => E.metrics(E.run(P, o)));
  const w = b.filter((x, i) => x.calmar > ref[i].calmar).length / N;
  console.log([nm.padEnd(16), (a.cagr*100).toFixed(1), (a.mdd*100).toFixed(1), '|', (a16.cagr*100).toFixed(1), (a16.mdd*100).toFixed(1), '|',
    (q(b.map(x=>x.cagr),.5)*100).toFixed(1), (q(b.map(x=>x.mdd),.5)*100).toFixed(1), (q(b.map(x=>x.mdd),.05)*100).toFixed(1), (q(b.map(x=>x.calmar),.5)).toFixed(2),
    '|', (b.filter(x=>x.mdd<-.5).length/N*100).toFixed(0)+'%', (w*100).toFixed(0)+'%'].join(' '));
}
