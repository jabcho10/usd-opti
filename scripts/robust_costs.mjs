// 거래 비용 민감도: 수수료 × 체결 오차(슬리피지). 실제 + 국면 조건부 부트스트랩
// node scripts/robust_costs.mjs [경로 수=200]
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +(process.argv[2] || 200);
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
console.log('수수료 슬리피지 | 실제 CAGR MDD | 16~ CAGR | 부트 CAGR MDD MDD5% | USD보유 대비 CAGR↑ 경로');
for (const fee of [0.0005, 0.0007, 0.001, 0.0025]) for (const slip of [0, 0.0005, 0.001, 0.002]) {
  if (fee === 0.0025 && slip > 0.001) continue;
  const o = { fee, slip };
  const a = E.metrics(E.run(P0, o)), a16 = E.metrics(E.run(P0, { ...o, start: '2016-01-01' }));
  const b = paths.map(P => [E.metrics(E.run(P, o)), E.metrics(E.buyHold(P, '2007-03-01'))]);
  const beat = b.filter(([x, h]) => x.cagr > h.cagr).length / N;
  console.log(`${(fee*100).toFixed(2)}% ${(slip*100).toFixed(2)}% | ${(a.cagr*100).toFixed(1).padStart(5)} ${(a.mdd*100).toFixed(1).padStart(6)} | ${(a16.cagr*100).toFixed(1).padStart(5)} | ${(q(b.map(x=>x[0].cagr),.5)*100).toFixed(1).padStart(5)} ${(q(b.map(x=>x[0].mdd),.5)*100).toFixed(1).padStart(6)} ${(q(b.map(x=>x[0].mdd),.05)*100).toFixed(1).padStart(6)} | ${(beat*100).toFixed(0)}%`);
}
