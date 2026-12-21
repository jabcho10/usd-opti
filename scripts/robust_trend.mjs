// 추세 점수 방식 바꿔 보기: 실제 백테스트(2007~, 2016~) + 국면 조건부 부트스트랩
// node scripts/robust_trend.mjs [경로 수=300]
import { readFileSync } from 'fs';
import * as E from '../docs/engine.js';
const N = +(process.argv[2] || 300);
const P0 = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
P0._wm = E.weeklyModes(P0.dates, P0.qqq);
const n = P0.dates.length, md = P0._wm.modes.map(m => m || 'top');
const sgn = x => (x > 0) - (x < 0);
// 일반화 점수: 최근 W일 각각 L일 전 종가와 비교한 부호 합
const score = (c, t, W, L) => { let s = 0; for (let k = 0; k < W; k++) s += sgn(c[t - 1 - k] - c[t - 1 - k - L]); return s; };
// 점수 → 등급(-4,-2,0,2,4)으로 바꾸는 명세식 매핑을 W에 맞게 일반화: |s| ≥ 3/4·W → ±4, ≥ 1/2·W → ±2
const grade = (s, W) => Math.abs(s) >= 0.75 * W ? 4 * sgn(s) : Math.abs(s) >= 0.5 * W ? 2 * sgn(s) : 0;
const table = (mode, g, t = {}) => {
  const T = { b4: 0, b2: 1, m4: 1.5, m2: 0, p2: 1, p4: 1, ...t };
  if (mode === 'bottom') return g === -4 ? T.b4 : g === -2 ? (T.bb2 ?? 1) : 1;
  return g === -4 ? T.m4 : g === -2 ? T.m2 : g === 4 ? T.p4 : g === 2 ? T.p2 : 1;
};
const ma = (c, t, L) => { let s = 0; for (let k = 1; k <= L; k++) s += c[t - k]; return s / L; };
const V = {
  '현행 (4일·5일 전)':        null,
  '추세 필터 없음':            () => 1,
  '창 4일 · 3일 전':           (c, t, m) => table(m, grade(score(c, t, 4, 3), 4)),
  '창 4일 · 10일 전':          (c, t, m) => table(m, grade(score(c, t, 4, 10), 4)),
  '창 4일 · 20일 전':          (c, t, m) => table(m, grade(score(c, t, 4, 20), 4)),
  '창 2일 · 5일 전':           (c, t, m) => table(m, grade(score(c, t, 2, 5), 2)),
  '창 6일 · 5일 전':           (c, t, m) => table(m, grade(score(c, t, 6, 5), 6)),
  '창 8일 · 5일 전':           (c, t, m) => table(m, grade(score(c, t, 8, 5), 8)),
  '배수: −4 1.5배 없앰 (1배)': (c, t, m) => table(m, grade(score(c, t, 4, 5), 4), { m4: 1 }),
  '배수: −4 2배':              (c, t, m) => table(m, grade(score(c, t, 4, 5), 4), { m4: 2 }),
  '배수: −2 매수(1배)':        (c, t, m) => table(m, grade(score(c, t, 4, 5), 4), { m2: 1 }),
  '배수: +4 0.5배':            (c, t, m) => table(m, grade(score(c, t, 4, 5), 4), { p4: 0.5 }),
  '배수: 바닥 −4도 매수':      (c, t, m) => table(m, grade(score(c, t, 4, 5), 4), { b4: 1 }),
  '배수: 바닥 −2도 쉼':        (c, t, m) => table(m, grade(score(c, t, 4, 5), 4), { bb2: 0 }),
  'MA: 종가<MA20이면 1.5배, MA5<MA20 하락 시작 쉼': (c, t, m) => { const p = c[t - 1], a5 = ma(c, t, 5), a20 = ma(c, t, 20);
      if (m === 'bottom') return p < a20 * 0.85 ? 0 : 1; return p < a20 * 0.9 ? 1.5 : (a5 < a20 && p < a5) ? 0 : 1; },
  '5일 수익률: < −10% 1.5배, −10~−3% 쉼': (c, t, m) => { const r = c[t - 1] / c[t - 6] - 1;
      if (m === 'bottom') return r < -0.15 ? 0 : 1; return r < -0.10 ? 1.5 : r < -0.03 ? 0 : 1; },
};
const r = []; for (let i = 1; i < n; i++) r.push(P0.usd[i] / P0.usd[i - 1]);
const pool = { bottom: [], middle: [], top: [] }; for (let i = 1; i < n; i++) pool[md[i]].push(i - 1);
let s = 777; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const paths = []; for (let k = 0; k < N; k++) { const usd = [P0.usd[0]]; let j = -1;
  for (let i = 1; i < n; i++) { const m = md[i];
    if (j < 0 || rnd() < 1 / 20 || j + 1 >= r.length || md[j + 2] !== m) j = pool[m][Math.floor(rnd() * pool[m].length)]; else j++;
    usd.push(usd[i - 1] * r[j]); }
  paths.push({ dates: P0.dates, usd, qqq: P0.qqq, _wm: P0._wm }); }
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const f1 = x => (x * 100).toFixed(1);
console.log('방식 | 07~ CAGR MDD | 16~ CAGR MDD | 부트 CAGR중앙 MDD중앙 MDD5% | MDD<-50%');
for (const [lab, kFn] of Object.entries(V)) {
  const o = kFn ? { kFn } : {};
  const a = E.metrics(E.run(P0, o)), b = E.metrics(E.run(P0, { ...o, start: '2016-01-01' }));
  const bs = paths.map(P => E.metrics(E.run(P, o)));
  console.log(`${lab.padEnd(26)} | ${f1(a.cagr)} ${f1(a.mdd)} | ${f1(b.cagr)} ${f1(b.mdd)} | ${f1(q(bs.map(x => x.cagr), .5))} ${f1(q(bs.map(x => x.mdd), .5))} ${f1(q(bs.map(x => x.mdd), .05))} | ${(bs.filter(x => x.mdd < -.5).length / N * 100).toFixed(0)}%`);
}
