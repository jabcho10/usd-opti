// 파라미터 주변값 비교: 실제 데이터 vs 국면 조건부 부트스트랩(같은 경로 세트) 중앙값
// node scripts/mc_params.mjs [경로 수=200]
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +(process.argv[2] || 200), BLOCK = 20;
const P0 = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const n = P0.dates.length, md = E.weeklyModes(P0.dates, P0.qqq).modes.map(m => m || 'top');
const r = []; for (let i = 1; i < n; i++) r.push(P0.usd[i] / P0.usd[i - 1]);
const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
let s = 4242; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const paths = [];
for (let k = 0; k < N; k++) {
  const usd = [P0.usd[0]]; let j = -1;
  for (let i = 1; i < n; i++) { const m = md[i];
    if (j < 0 || rnd() < 1 / BLOCK || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
    usd.push(usd[i - 1] * r[j]); }
  paths.push({ dates: P0.dates, usd, qqq: P0.qqq });
}
const med = a => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
const T = process.argv[3] === "trend";
if (T) {
  for (const [lab, o] of [["추세점수 O, 10/5", {}], ["추세점수 X, 10/5", { variant: "original", days: { middle: 10, top: 5 } }], ["원안 50/7", { variant: "original" }]]) {
    const a = E.metrics(E.run(P0, o)), b = paths.map(P => E.metrics(E.run(P, o)));
    console.log(lab.padEnd(16), "실제", (a.cagr*100).toFixed(1), (a.mdd*100).toFixed(1), a.calmar.toFixed(2), "| 중앙값", (med(b.map(x=>x.cagr))*100).toFixed(1), (med(b.map(x=>x.mdd))*100).toFixed(1), med(b.map(x=>x.calmar)).toFixed(2));
  }
  process.exit(0);
}
console.log('중간 천장 | 실제 CAGR  MDD   Calmar | 부트스트랩 중앙값 CAGR  MDD  Calmar');
for (const mid of [5, 10, 20, 50]) for (const top of [3, 5, 7, 10]) {
  const days = { middle: mid, top };
  const a = E.metrics(E.run(P0, { days }));
  const b = paths.map(P => E.metrics(E.run(P, { days })));
  console.log(`${String(mid).padStart(3)} ${String(top).padStart(4)} | ${(a.cagr*100).toFixed(1).padStart(6)} ${(a.mdd*100).toFixed(1).padStart(6)} ${a.calmar.toFixed(2).padStart(6)} | ${(med(b.map(x=>x.cagr))*100).toFixed(1).padStart(14)} ${(med(b.map(x=>x.mdd))*100).toFixed(1).padStart(6)} ${med(b.map(x=>x.calmar)).toFixed(2).padStart(6)}`);
}
