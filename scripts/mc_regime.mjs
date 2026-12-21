// 몬테카를로 검증 2: 실제 QQQ(= 실제 모드 순서)는 그대로 두고, USD 일간 수익률만
// "같은 모드인 날"에서 블록으로 다시 뽑는다. 거시 국면은 실제와 같고, USD 가격의 순서만 바뀐다.
// node scripts/mc_regime.mjs [경로 수=1000] [평균 블록=20]
import { readFileSync, writeFileSync } from 'fs';
import * as E from '../docs/engine.js';

const N = +(process.argv[2] || 1000), BLOCK = +(process.argv[3] || 20);
const P0 = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const n = P0.dates.length;
const { modes } = E.weeklyModes(P0.dates, P0.qqq);
const md = modes.map(m => m || 'top');
const r = []; for (let i = 1; i < n; i++) r.push(P0.usd[i] / P0.usd[i - 1]); // r[i-1] = i일 수익률
const pool = { bottom: [], middle: [], top: [] };
for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);

let s = 777; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = a => a[Math.floor(rnd() * a.length)];
function path() {
  const usd = [P0.usd[0]]; let j = -1;
  for (let i = 1; i < n; i++) {
    const m = md[i];
    if (j < 0 || rnd() < 1 / BLOCK || j + 1 >= r.length || md[j + 2] !== m) j = pick(pool[m]); else j++;
    usd.push(usd[i - 1] * r[j]);
  }
  return { dates: P0.dates, usd, qqq: P0.qqq };
}
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const out = [];
for (let k = 0; k < N; k++) {
  const P = path();
  out.push({ f: E.metrics(E.run(P, { variant: 'final' })), t: E.metrics(E.run(P, { variant: 'trend' })), p: E.metrics(E.run(P, { variant: 'prev' })), o: E.metrics(E.run(P, { variant: 'original' })), h: E.metrics(E.buyHold(P, '2007-03-01')) });
}
const row = (lab, xs) => console.log(lab.padEnd(14), [.05, .25, .5, .75, .95].map(p => (q(xs, p) * 100).toFixed(1).padStart(7)).join(''));
console.log(`USD 국면 조건부 부트스트랩 ${N}경로, 블록 ${BLOCK}일\n                   5%    25%    50%    75%    95%`);
for (const [k, l] of [['f', '최종안'], ['t', '추세판'], ['p', '이전안'], ['o', '원안'], ['h', 'USD보유']]) { row(l + ' CAGR', out.map(x => x[k].cagr)); row(l + ' MDD', out.map(x => x[k].mdd)); }
row('최종안 Calmar', out.map(x => x.f.calmar / 100)); row('원안 Calmar', out.map(x => x.o.calmar / 100));
const fr = f => (out.filter(f).length / N * 100).toFixed(1) + '%';
console.log('최종안이 덜 빠짐:', fr(x => x.f.mdd > x.o.mdd), '| Calmar 우위:', fr(x => x.f.calmar > x.o.calmar), '| CAGR 우위:', fr(x => x.f.cagr > x.o.cagr), '| 보유보다 CAGR 높음:', fr(x => x.f.cagr > x.h.cagr));
console.log('최종안 MDD < -40%:', fr(x => x.f.mdd < -.4), ' < -50%:', fr(x => x.f.mdd < -.5), '| 원안 < -40%:', fr(x => x.o.mdd < -.4), ' < -50%:', fr(x => x.o.mdd < -.5));
console.log('실제 최종안 MDD -29.1% 이상 나빠질 확률:', fr(x => x.f.mdd < -.291), '| 실제 CAGR 39.7% 이상:', fr(x => x.f.cagr >= .397));
writeFileSync(`/tmp/mcr_${BLOCK}.json`, JSON.stringify(out.map(x => [x.f.cagr, x.f.mdd, x.o.cagr, x.o.mdd, x.h.cagr, x.h.mdd])));
