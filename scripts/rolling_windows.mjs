// 실제 데이터에서 시작일을 매주 바꿔 3년·5년 구간 성과 분포를 본다: node scripts/rolling_windows.mjs
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const P = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const add = (d, y) => (+d.slice(0, 4) + y) + d.slice(4);
for (const Y of [3, 5]) {
  const res = [];
  for (const w of P._wm ? [] : []) void w;
  const starts = [];
  for (let i = 0; i < P.dates.length; i += 5) if (P.dates[i] >= '2007-03-01' && add(P.dates[i], Y) <= P.dates.at(-1)) starts.push(P.dates[i]);
  for (const st of starts) {
    const end = add(st, Y);
    const f = E.metrics(E.run(P, { start: st, end })), o = E.metrics(E.run(P, { start: st, end, variant: 'original' }));
    const bh = E.buyHold(P, st); bh.equity = bh.equity.filter(e => e.d <= end); const h = E.metrics(bh);
    res.push({ f, o, h });
  }
  const row = (l, xs) => console.log(l.padEnd(14), [.05, .25, .5, .75, .95].map(p => (q(xs, p) * 100).toFixed(1).padStart(7)).join(''));
  console.log(`\n${Y}년 구간 ${res.length}개 (매주 시작)          5%    25%    50%    75%    95%`);
  for (const [k, l] of [['f', '최종안'], ['o', '원안'], ['h', 'USD보유']]) { row(l + ' CAGR', res.map(x => x[k].cagr)); row(l + ' MDD', res.map(x => x[k].mdd)); }
  const fr = f => (res.filter(f).length / res.length * 100).toFixed(0) + '%';
  console.log('최종안 손실 구간:', fr(x => x.f.cagr < 0), '| 원안 손실:', fr(x => x.o.cagr < 0), '| 최종안 덜 빠짐:', fr(x => x.f.mdd > x.o.mdd), '| CAGR 우위:', fr(x => x.f.cagr > x.o.cagr), '| Calmar 우위:', fr(x => x.f.calmar > x.o.calmar));
}
