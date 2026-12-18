// 몬테카를로 검증: node scripts/monte_carlo.mjs [경로 수=1000] [평균 블록 길이=20]
// USD·QQQ 일간 수익률을 같은 날짜끼리 묶어 정상 블록 부트스트랩(stationary bootstrap)으로 뽑는다.
// 날짜는 실제 거래일을 그대로 쓴다 (중심주가 공식이 날짜에 묶여 있으므로).
import { readFileSync, writeFileSync } from 'fs';
import * as E from '../docs/engine.js';

const N = +(process.argv[2] || 1000), BLOCK = +(process.argv[3] || 20), SEED = 20261218;
const P0 = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const n = P0.dates.length;
const ru = [], rq = [];
for (let i = 1; i < n; i++) { ru.push(P0.usd[i] / P0.usd[i - 1]); rq.push(P0.qqq[i] / P0.qqq[i - 1]); }

let s = SEED; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function path() {
  const usd = [P0.usd[0]], qqq = [P0.qqq[0]];
  let j = Math.floor(rnd() * ru.length);
  for (let i = 1; i < n; i++) {
    if (rnd() < 1 / BLOCK) j = Math.floor(rnd() * ru.length); else j = (j + 1) % ru.length;
    usd.push(usd[i - 1] * ru[j]); qqq.push(qqq[i - 1] * rq[j]);
  }
  return { dates: P0.dates, usd, qqq };
}
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const out = [];
const t0 = Date.now();
for (let k = 0; k < N; k++) {
  const P = path();
  const f = E.metrics(E.run(P, { variant: 'final' }));
  const o = E.metrics(E.run(P, { variant: 'original' }));
  const h = E.metrics(E.buyHold(P, '2007-03-01'));
  const qq = P.qqq[n - 1] / P.qqq[0];
  const ms = P._wm.modes.slice(P.dates.findIndex(d => d >= '2007-03-01'));
  const share = m => ms.filter(x => x === m).length / ms.length;
  out.push({ f, o, h, qqq: qq, bottom: share('bottom'), middle: share('middle'), top: share('top') });
}
console.error(`${N}경로 ${(Date.now() - t0) / 1000}s`);
const row = (lab, xs) => console.log(lab.padEnd(18), [.05, .25, .5, .75, .95].map(p => (q(xs, p) * 100).toFixed(1).padStart(7)).join(''));
console.log('                     5%    25%    50%    75%    95%');
for (const [k, l] of [['f', '최종안'], ['o', '원안'], ['h', 'USD보유']]) {
  row(l + ' CAGR', out.map(r => r[k].cagr)); row(l + ' MDD', out.map(r => r[k].mdd));
}
const frac = f => (out.filter(f).length / N * 100).toFixed(1) + '%';
console.log('최종안 MDD > 원안 MDD(덜 빠짐):', frac(r => r.f.mdd > r.o.mdd));
console.log('최종안 Calmar > 원안:', frac(r => r.f.calmar > r.o.calmar));
console.log('최종안 CAGR > 원안:', frac(r => r.f.cagr > r.o.cagr));
console.log('최종안 CAGR > USD보유:', frac(r => r.f.cagr > r.h.cagr));
console.log('최종안 CAGR < 0:', frac(r => r.f.cagr < 0), ' MDD < -50%:', frac(r => r.f.mdd < -0.5), ' MDD < -70%:', frac(r => r.f.mdd < -0.7));
console.log('원안 MDD < -50%:', frac(r => r.o.mdd < -0.5), ' -70%:', frac(r => r.o.mdd < -0.7));
// 실제와 모드 비중이 비슷한 경로만 (중간 모드 비중 ±10%p, 바닥 비중 ±10%p)
const real = E.weeklyModes(P0.dates, P0.qqq).modes.slice(P0.dates.findIndex(d => d >= '2007-03-01'));
const rs = m => real.filter(x => x === m).length / real.length;
console.log(`실제 모드 비중: 바닥 ${(rs('bottom')*100).toFixed(0)}% 중간 ${(rs('middle')*100).toFixed(0)}% 천장 ${(rs('top')*100).toFixed(0)}%`);
row('경로 바닥 비중', out.map(r => r.bottom)); row('경로 중간 비중', out.map(r => r.middle)); row('경로 천장 비중', out.map(r => r.top));
const sub = out.filter(r => Math.abs(r.middle - rs('middle')) < .1 && Math.abs(r.bottom - rs('bottom')) < .1);
console.log(`\n실제와 모드 비중이 비슷한 경로 ${sub.length}개`);
for (const [k, l] of [['f', '최종안'], ['o', '원안'], ['h', 'USD보유']]) { row(l + ' CAGR', sub.map(r => r[k].cagr)); row(l + ' MDD', sub.map(r => r[k].mdd)); }
const fr = f => (sub.filter(f).length / sub.length * 100).toFixed(1) + '%';
console.log('최종안 MDD 덜 빠짐:', fr(r => r.f.mdd > r.o.mdd), ' Calmar 우위:', fr(r => r.f.calmar > r.o.calmar), ' CAGR 우위:', fr(r => r.f.cagr > r.o.cagr));
writeFileSync(`/tmp/mc_${BLOCK}.json`, JSON.stringify(out.map(r => [r.f.cagr, r.f.mdd, r.o.cagr, r.o.mdd, r.h.cagr, r.h.mdd, r.qqq, r.bottom, r.middle, r.top])));
