// 모드별 MOC 기한 비교: 실제 데이터 + 국면 조건부 부트스트랩(공통 경로 세트)
// node scripts/mc_days.mjs <경로 수> <조합 JSON 파일> [출력 JSON]
// 조합 파일: [{"bottom":50,"middle":10,"top":5,"trend":true}, ...]
import { readFileSync, writeFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +process.argv[2], combos = JSON.parse(readFileSync(process.argv[3], 'utf8')), OUT = process.argv[4];
const P0 = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const n = P0.dates.length, md = E.weeklyModes(P0.dates, P0.qqq).modes.map(m => m || 'top');
const r = []; for (let i = 1; i < n; i++) r.push(P0.usd[i] / P0.usd[i - 1]);
const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
let s = +(process.env.SEED || 4242); const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const paths = [];
for (let k = 0; k < N; k++) {
  const usd = [P0.usd[0]]; let j = -1;
  for (let i = 1; i < n; i++) { const m = md[i];
    if (j < 0 || rnd() < 1 / 20 || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
    usd.push(usd[i - 1] * r[j]); }
  paths.push({ dates: P0.dates, usd, qqq: P0.qqq });
}
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const res = [];
for (const c of combos) {
  const opt = { variant: c.trend === false ? 'original' : 'final', days: { bottom: c.bottom, middle: c.middle, top: c.top } };
  const a = E.metrics(E.run(P0, opt));
  const h1 = E.metrics(E.run(P0, { ...opt, end: '2016-12-31' })), h2 = E.metrics(E.run(P0, { ...opt, start: '2017-01-01' }));
  const b = paths.map(P => E.metrics(E.run(P, opt)));
  res.push({ ...c, cagr: a.cagr, mdd: a.mdd, calmar: a.calmar, h1: h1.calmar, h2: h2.calmar,
    bc: q(b.map(x => x.cagr), .5), bm: q(b.map(x => x.mdd), .5), bm5: q(b.map(x => x.mdd), .05), bk: q(b.map(x => x.calmar), .5),
    bcal: b.map(x => x.calmar) });
}
writeFileSync(OUT, JSON.stringify(res));
