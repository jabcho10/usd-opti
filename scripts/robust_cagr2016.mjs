// 2016년 1월 앵커(100.31) 고정, 기울기만 매년 말 "2016년~직전 연말 실현 CAGR"로 다시 구함
// node scripts/robust_cagr2016.mjs [경로 수=300]
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +(process.argv[2] || 300);
const base = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const full = readFileSync(new URL('./qqq_full_adj.csv', import.meta.url), 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
const qOn = d => { let v; for (const [dd, q] of full) { if (dd > d) break; v = +q; } return v; };
const xOf = d => (+d.slice(0, 4) - 2016) * 12 + (+d.slice(5, 7) - 1);
const Y = Array.from({ length: 11 }, (_, i) => 2016 + i);
const q2016 = qOn('2015-12-31');
console.log('2015-12-31 QQQ(조정)', q2016.toFixed(2), '앵커 100.31');
const grow = {}; // 연도 y에 쓸 연 성장률
for (const y of Y) {
  if (y === 2016) { grow[y] = { pt: 1.0132 ** 12 - 1 }; continue; }
  const yrs = y - 2016, qe = qOn(`${y - 1}-12-31`);
  // 점대점: 2015말→직전 연말
  const pt = (qe / q2016) ** (1 / yrs) - 1;
  // 회귀: 2016-01~직전 연말 주간 로그가격 기울기
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [d, q] of full) { if (d < '2016-01-01' || d > `${y - 1}-12-31`) continue; const x = xOf(d) + (+d.slice(8, 10)) / 31, yy = Math.log(+q); n++; sx += x; sy += yy; sxx += x * x; sxy += x * yy; }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  grow[y] = { pt, rg: Math.exp(b * 12) - 1 };
}
console.log('적용 연도: 점대점 CAGR / 회귀 기울기');
for (const y of Y) console.log(y, (grow[y].pt * 100).toFixed(1) + '%', grow[y].rg != null ? (grow[y].rg * 100).toFixed(1) + '%' : '(원래 17.0%)');
const mk = key => d => { const y = +d.slice(0, 4); if (y < 2016) return E.centerPrice(d); const g = (grow[y][key] ?? grow[y].pt); return 100.31 * (1 + g) ** (xOf(d) / 12); };
const n = base.dates.length, r = []; for (let i = 1; i < n; i++) r.push(base.usd[i] / base.usd[i - 1]);
let s; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const ST = '2017-01-01', i0 = base.dates.findIndex(d => d >= ST);
function evaluate(label, wm) {
  const md = wm.modes.map(m => m || 'top'), sh = m => (md.slice(i0).filter(x => x === m).length / (n - i0) * 100).toFixed(0);
  const P0 = { ...base, _wm: wm }, a = E.metrics(E.run(P0, { start: ST })), a20 = E.metrics(E.run(P0, { start: '2020-01-01' }));
  const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
  s = 99173; const res = [];
  for (let k = 0; k < N; k++) { const usd = [base.usd[0]]; let j = -1;
    for (let i = 1; i < n; i++) { const m = md[i];
      if (j < 0 || rnd() < 1 / 20 || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
      usd.push(usd[i - 1] * r[j]); }
    res.push(E.metrics(E.run({ dates: base.dates, usd, qqq: base.qqq, _wm: wm }, { start: ST }))); }
  const yr = E.yearly(E.run(P0, { start: ST })).map(z => `${String(z.year).slice(2)}:${Math.round(z.ret * 100)}`).join(' ');
  console.log(`${label.padEnd(22)} | ${sh('bottom')}/${sh('middle')}/${sh('top')} | ${(a.cagr*100).toFixed(1)} ${(a.mdd*100).toFixed(1)} | ${(a20.cagr*100).toFixed(1)} ${(a20.mdd*100).toFixed(1)} | ${(q(res.map(x=>x.cagr),.5)*100).toFixed(1)} ${(q(res.map(x=>x.mdd),.5)*100).toFixed(1)} ${(q(res.map(x=>x.mdd),.05)*100).toFixed(1)}\n   ${yr}`);
}
console.log('\n방식 | 바닥/중간/천장% (17~) | 17~ CAGR MDD | 20~ CAGR MDD | 부트(17~) CAGR MDD MDD5%');
evaluate('원래 선 (연 17%, 사후)', E.weeklyModes(base.dates, base.qqq));
evaluate('매년 점대점 CAGR', E.weeklyModes(base.dates, base.qqq, mk('pt')));
evaluate('매년 회귀 기울기', E.weeklyModes(base.dates, base.qqq, mk('rg')));
const wmA = E.weeklyModes(base.dates, base.qqq, () => 1e9);
evaluate('항상 바닥(참고)', wmA);
