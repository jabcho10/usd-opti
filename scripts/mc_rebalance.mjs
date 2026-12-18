// 시드 갱신 주기 비교 (30/3/4, 투입 70%, RP 3%): node scripts/mc_rebalance.mjs [경로 수=500]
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
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const base = { days: { bottom: 30, middle: 3, top: 4 }, scale: 0.7, cashRate: 0.03 };
const ref = paths.map(P => E.metrics(E.run(P, base)));
console.log('주기 | 실제 CAGR MDD | 부트 CAGR중앙 MDD중앙 MDD하위5% | MDD<-50% | 매일보다 Calmar↑');
for (const [k, l] of [['D', '매일'], ['W', '매주'], ['M', '매월'], ['Q', '분기'], ['Y', '매년']]) {
  const o = { ...base, seedEvery: k };
  const a = E.metrics(E.run(P0, o)), b = k === 'D' ? ref : paths.map(P => E.metrics(E.run(P, o)));
  const w = b.filter((x, i) => x.calmar > ref[i].calmar).length / N;
  console.log(`${l} | ${(a.cagr*100).toFixed(1).padStart(5)} ${(a.mdd*100).toFixed(1).padStart(6)} | ${(q(b.map(x=>x.cagr),.5)*100).toFixed(1).padStart(5)} ${(q(b.map(x=>x.mdd),.5)*100).toFixed(1).padStart(6)} ${(q(b.map(x=>x.mdd),.05)*100).toFixed(1).padStart(6)} | ${(b.filter(x=>x.mdd<-.5).length/N*100).toFixed(0)}% | ${k==='D'?'-':(w*100).toFixed(0)+'%'}`);
}
