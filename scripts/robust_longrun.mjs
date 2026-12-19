// 1990년대부터의 QQQ 장기 추세로 중심주가를 다시 만들 때
// node scripts/robust_longrun.mjs [경로 수=200]
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +(process.argv[2] || 200);
const base = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
const full = readFileSync(new URL('./qqq_full_adj.csv', import.meta.url), 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
const fw = []; for (const [d, q] of full) { const k = E.weekKey(d); if (fw.length && fw.at(-1).key === k) Object.assign(fw.at(-1), { d, q: +q }); else fw.push({ key: k, d, q: +q }); }
const xOf = d => (+d.slice(0, 4) - 2016) * 12 + (+d.slice(5, 7) - 1);
const wIdx = Object.fromEntries(fw.map((w, i) => [w.key, i]));
function fit(from, toIdx) { // [from, toIdx) 주간 로그 회귀
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let j = 0; j < toIdx; j++) { if (fw[j].d < from) continue; const x = xOf(fw[j].d), y = Math.log(fw[j].q); n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n; return { a, b };
}
const n = base.dates.length, i0 = base.dates.findIndex(d => d >= '2007-03-01');
const r = []; for (let i = 1; i < n; i++) r.push(base.usd[i] / base.usd[i - 1]);
let s; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
function evaluate(label, wm) {
  const P0 = { ...base, _wm: wm }, md = wm.modes.map(m => m || 'top');
  const sh = m => (md.slice(i0).filter(x => x === m).length / (n - i0) * 100).toFixed(0);
  const a = E.metrics(E.run(P0, {})), a16 = E.metrics(E.run(P0, { start: '2016-01-01' }));
  const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
  s = 99173; const res = [];
  for (let k = 0; k < N; k++) { const usd = [base.usd[0]]; let j = -1;
    for (let i = 1; i < n; i++) { const m = md[i];
      if (j < 0 || rnd() < 1 / 20 || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
      usd.push(usd[i - 1] * r[j]); }
    res.push(E.metrics(E.run({ dates: base.dates, usd, qqq: base.qqq, _wm: wm }, {}))); }
  console.log(`${label.padEnd(30)} | ${sh('bottom').padStart(2)}/${sh('middle').padStart(2)}/${sh('top').padStart(2)} | ${(a.cagr*100).toFixed(1).padStart(5)} ${(a.mdd*100).toFixed(1).padStart(6)} | ${(a16.cagr*100).toFixed(1).padStart(5)} ${(a16.mdd*100).toFixed(1).padStart(6)} | ${(q(res.map(x=>x.cagr),.5)*100).toFixed(1).padStart(5)} ${(q(res.map(x=>x.mdd),.5)*100).toFixed(1).padStart(6)} ${(q(res.map(x=>x.mdd),.05)*100).toFixed(1).padStart(6)}`);
}
const yr = b => ((Math.exp(b * 12) - 1) * 100).toFixed(1);
console.log('중심주가 | 바닥/중간/천장 % | 실제 CAGR MDD | 16~ CAGR MDD | 부트 CAGR MDD MDD5%');
evaluate('원래 (1.32%/월, 연 17.1%)', E.weeklyModes(base.dates, base.qqq));
const last = fw.length;
for (const from of ['1990-01-01', '1995-01-01', '2000-01-01']) {
  const { a, b } = fit(from, last);
  // 그대로 (오프셋 0) / 원래 선처럼 평균보다 낮게 (2007년 이후 원래 모드 비중과 같아지도록 높이만 맞춤)
  console.log(`  [${from.slice(0, 4)}~2026 회귀] 월 ${(Math.exp(b) * 100 - 100).toFixed(2)}%, 연 ${yr(b)}%, 2016-01 값 ${Math.exp(a).toFixed(1)}`);
  evaluate(`${from.slice(0, 4)}~ 전체 회귀 (사후)`, E.weeklyModes(base.dates, base.qqq, d => Math.exp(a + b * xOf(d))));
  // 높이 보정: 2007년 이후 이격도 분포의 35·66 백분위가 원래 경계(5·15%)에 오도록 하는 대신, 단순히 중앙값을 원래와 같게
  const orig = E.weeklyModes(base.dates, base.qqq).weeks.map(w => Math.log(1 + w.disp)).sort((u, v) => u - v);
  const mine = E.weeklyModes(base.dates, base.qqq, d => Math.exp(a + b * xOf(d))).weeks.map(w => Math.log(1 + w.disp)).sort((u, v) => u - v);
  const shift = mine[mine.length >> 1] - orig[orig.length >> 1];
  evaluate(`${from.slice(0, 4)}~ 기울기 + 높이 맞춤 (사후)`, E.weeklyModes(base.dates, base.qqq, d => Math.exp(a + b * xOf(d) + shift)));
  // 시점별: 그 주 이전 데이터로만 회귀 (미래 정보 없음)
  const cache = {};
  evaluate(`${from.slice(0, 4)}~ 시점별 누적 회귀`, E.weeklyModes(base.dates, base.qqq, (d, i, weeks) => {
    const k = weeks[i].key; if (!(k in cache)) { const f = fit(from, wIdx[k]); cache[k] = Math.exp(f.a + f.b * xOf(d)); } return cache[k]; }));
}
