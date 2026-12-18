import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N=500;
const P0 = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url),'utf8'));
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
console.log('기한  비중 RP | 실제 CAGR MDD | 부트 CAGR중앙 MDD중앙 MDD하위5% | MDD<-50% 확률');
for (const d of (process.env.DAYS ? [process.env.DAYS.split("/").map(Number)] : [[50,10,5],[30,3,4]])) for (const sc of (process.env.SC ? process.env.SC.split(",").map(Number) : [1, .8, .6, .5])) for (const cr of [0, .03]) {
  if (sc === 1 && cr) continue;
  const o = { days: { bottom: d[0], middle: d[1], top: d[2] }, scale: sc, cashRate: cr };
  const a = E.metrics(E.run(P0, o)); const b = paths.map(P => E.metrics(E.run(P, o)));
  const f = b.filter(x => x.mdd < -.5).length / N;
  console.log(`${d.join('/').padEnd(8)} ${String(sc*100).padStart(3)}% ${cr?'3%':' 0'} | ${(a.cagr*100).toFixed(1).padStart(5)} ${(a.mdd*100).toFixed(1).padStart(6)} | ${(q(b.map(x=>x.cagr),.5)*100).toFixed(1).padStart(5)} ${(q(b.map(x=>x.mdd),.5)*100).toFixed(1).padStart(6)} ${(q(b.map(x=>x.mdd),.05)*100).toFixed(1).padStart(6)} | ${(f*100).toFixed(0)}%`);
}
