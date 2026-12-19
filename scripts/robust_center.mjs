// 중심주가 계수의 미래 정보 검증
// ① 계수 흔들기: 월 성장률 × 절편  ② 그 시점까지의 QQQ로만 다시 맞춘 추세선(롤링·확장 회귀)
// 각 설정마다 실제 데이터 + 국면 조건부 부트스트랩(그 설정의 모드 기준) 중앙값
// node scripts/robust_center.mjs [경로 수=200]
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +(process.argv[2] || 200);
const base = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
// 1985~ QQQ (2007-02 이전은 prices.csv와 같은 기준으로 비율 연결)
const full = readFileSync(new URL('./qqq_full_adj.csv', import.meta.url), 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
const fw = []; // 주간 마지막 종가
for (const [d, q] of full) { const k = E.weekKey(d); if (fw.length && fw.at(-1).key === k) Object.assign(fw.at(-1), { d, q: +q }); else fw.push({ key: k, d, q: +q }); }
const xOf = d => (+d.slice(0, 4) - 2016) * 12 + (+d.slice(5, 7) - 1);
const wIdx = Object.fromEntries(fw.map((w, i) => [w.key, i]));
function olsLine(i, years, from) { // i 주 이전 데이터만으로 log(q) = a + b x
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let j = i - 1; j >= 0; j--) {
    const w = fw[j];
    if (years && w.d < String(+fw[i].d.slice(0, 4) - years) + fw[i].d.slice(4)) break;
    if (from && w.d < from) break;
    const x = xOf(w.d), y = Math.log(w.q); n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n;
  return x => Math.exp(a + b * x);
}
const OFFSET = 0.1329; // 원래 선은 2016년 이후 평균적으로 로그 13.3% 아래에 있다
const centers = {
  '원래 (100.31 × 1.0132^x)': null,
};
for (const g of [1.0122, 1.0127, 1.0137, 1.0142]) centers[`성장률 ${((g - 1) * 100).toFixed(2)}%/월`] = d => 100.31 * Math.pow(g, xOf(d));
for (const f of [0.9, 0.95, 1.05, 1.1]) centers[`절편 ×${f}`] = d => 100.31 * f * Math.pow(1.0132, xOf(d));
const pit = (label, years, from) => { const cache = {}; centers[label] = (d, i, weeks) => {
  const k = weeks[i].key; if (!(k in cache)) cache[k] = olsLine(wIdx[k], years, from)(xOf(d)) * Math.exp(-OFFSET); return cache[k]; }; };
pit('시점별 회귀 · 최근 10년', 10);
pit('시점별 회귀 · 최근 15년', 15);
pit('시점별 회귀 · 2003년부터 누적', 0, '2003-01-01');

let s = 99173; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const n = base.dates.length;
const r = []; for (let i = 1; i < n; i++) r.push(base.usd[i] / base.usd[i - 1]);
console.log('중심주가 | 모드 비중 바닥/중간/천장 | 실제 CAGR MDD | 16~ CAGR MDD | 부트 CAGR MDD MDD5%');
for (const [label, fn] of Object.entries(centers)) {
  const wm = E.weeklyModes(base.dates, base.qqq, fn || undefined);
  const P0 = { ...base, _wm: wm };
  const md = wm.modes.map(m => m || 'top');
  const i0 = base.dates.findIndex(d => d >= '2007-03-01');
  const sh = m => (md.slice(i0).filter(x => x === m).length / (n - i0) * 100).toFixed(0);
  const a = E.metrics(E.run(P0, {})), a16 = E.metrics(E.run(P0, { start: '2016-01-01' }));
  const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
  s = 99173; const res = [];
  for (let k = 0; k < N; k++) {
    const usd = [base.usd[0]]; let j = -1;
    for (let i = 1; i < n; i++) { const m = md[i];
      if (j < 0 || rnd() < 1 / 20 || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
      usd.push(usd[i - 1] * r[j]); }
    res.push(E.metrics(E.run({ dates: base.dates, usd, qqq: base.qqq, _wm: wm }, {})));
  }
  console.log(`${label.padEnd(24)} | ${sh('bottom').padStart(2)}/${sh('middle').padStart(2)}/${sh('top').padStart(2)} | ${(a.cagr*100).toFixed(1).padStart(5)} ${(a.mdd*100).toFixed(1).padStart(6)} | ${(a16.cagr*100).toFixed(1).padStart(5)} ${(a16.mdd*100).toFixed(1).padStart(6)} | ${(q(res.map(x=>x.cagr),.5)*100).toFixed(1).padStart(5)} ${(q(res.map(x=>x.mdd),.5)*100).toFixed(1).padStart(6)} ${(q(res.map(x=>x.mdd),.05)*100).toFixed(1).padStart(6)}`);
}

// ③ 시점별 백분위: 직전 N년 회귀선 대비 위치를 그 N년 동안의 잔차 분포에서 백분위로 바꿔
//    하위 35% 바닥 · 상위 34% 천장 (원래 모드 비중과 같게). 미래 정보 없음
function pctModes(years) {
  const wm = E.weeklyModes(base.dates, base.qqq);
  const modeByKey = {};
  for (const w of wm.weeks) {
    const i = wIdx[w.key];
    const lo = String(+fw[i].d.slice(0, 4) - years) + fw[i].d.slice(4);
    const xs = [], ys = [];
    for (let j = i - 1; j >= 0 && fw[j].d >= lo; j--) { xs.push(xOf(fw[j].d)); ys.push(Math.log(fw[j].q)); }
    const m = xs.length, mx = xs.reduce((a, b) => a + b) / m, my = ys.reduce((a, b) => a + b) / m;
    let sxy = 0, sxx = 0; for (let j = 0; j < m; j++) { sxy += (xs[j] - mx) * (ys[j] - my); sxx += (xs[j] - mx) ** 2; }
    const b = sxy / sxx, a = my - b * mx;
    const res = ys.map((y, j) => y - (a + b * xs[j])).sort((u, v) => u - v);
    const cur = Math.log(fw[i].q) - (a + b * xOf(fw[i].d));
    let rank = 0; while (rank < m && res[rank] < cur) rank++;
    const pct = rank / m;
    modeByKey[w.key] = pct < 0.35 ? 'bottom' : pct > 0.66 ? 'top' : 'middle';
  }
  // 직전 완료 주의 모드를 쓴다
  const keys = wm.weeks.map(w => w.key);
  const prev = {}; keys.forEach((k, i) => { prev[k] = i > 0 ? modeByKey[keys[i - 1]] : null; });
  return { modes: base.dates.map(d => prev[E.weekKey(d)]), weeks: wm.weeks };
}
for (const yrs of [5, 10]) {
  const wm = pctModes(yrs), P0 = { ...base, _wm: wm };
  const md = wm.modes.map(m => m || 'top');
  const i0 = base.dates.findIndex(d => d >= '2007-03-01');
  const sh = m => (md.slice(i0).filter(x => x === m).length / (n - i0) * 100).toFixed(0);
  const a = E.metrics(E.run(P0, {})), a16 = E.metrics(E.run(P0, { start: '2016-01-01' }));
  const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
  s = 99173; const res = [];
  for (let k = 0; k < N; k++) {
    const usd = [base.usd[0]]; let j = -1;
    for (let i = 1; i < n; i++) { const m = md[i];
      if (j < 0 || rnd() < 1 / 20 || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
      usd.push(usd[i - 1] * r[j]); }
    res.push(E.metrics(E.run({ dates: base.dates, usd, qqq: base.qqq, _wm: wm }, {})));
  }
  console.log(`${('시점별 백분위 · 최근 ' + yrs + '년').padEnd(24)} | ${sh('bottom').padStart(2)}/${sh('middle').padStart(2)}/${sh('top').padStart(2)} | ${(a.cagr*100).toFixed(1).padStart(5)} ${(a.mdd*100).toFixed(1).padStart(6)} | ${(a16.cagr*100).toFixed(1).padStart(5)} ${(a16.mdd*100).toFixed(1).padStart(6)} | ${(q(res.map(x=>x.cagr),.5)*100).toFixed(1).padStart(5)} ${(q(res.map(x=>x.mdd),.5)*100).toFixed(1).padStart(6)} ${(q(res.map(x=>x.mdd),.05)*100).toFixed(1).padStart(6)}`);
}
