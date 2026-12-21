import * as E from './engine.js?v=202612220606';

const $ = id => document.getElementById(id);
const css = n => getComputedStyle(document.querySelector('.viz-root')).getPropertyValue(n).trim();
const pct = (x, d = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';
const pctU = (x, d = 1) => (x * 100).toFixed(d) + '%';
const usd = (x, d = 0) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const sgn = x => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
const store = {
  get(k, d) { try { const v = localStorage.getItem('usdc-' + k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('usdc-' + k, v); } catch { /* 저장 불가 환경 */ } },
};

let P, charts = {}, tickLen = 4;
const SYN_START = '2001-08-01', REAL_START = '2007-02-01';

async function main() {
  // 2001-07 ~ 2007-01: 합성 USD (원문서 엑셀). 2007-02 이후: 실제 USD
  const [syn, real] = await Promise.all(['data/prices_synth.csv', 'data/prices.csv'].map(f => fetch(f + '?v=' + Date.now()).then(r => r.text())));
  P = E.parsePrices(syn.trim() + '\n' + real.trim().split(/\r?\n/).slice(1).join('\n'));
  P._wm = E.weeklyModes(P.dates, P.qqq);
  $('asof').innerHTML = `데이터 2001-07~ (2007-01까지 USD 합성) · 마지막 종가 <b>${P.dates.at(-1)}</b> · USD $${P.usd.at(-1).toFixed(2)} · QQQ $${P.qqq.at(-1).toFixed(2)}`;
  const first = SYN_START, lastD = P.dates.at(-1);
  for (const id of ['start', 'end']) { $(id).min = first; $(id).max = lastD; }
  const applyPreset = v => {
    if (v === 'custom') return;
    let [st, en] = v.split('|');
    const back = y => { const d = new Date(lastD + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() - y); return d.toISOString().slice(0, 10); };
    if (/^y\d+$/.test(st)) st = back(+st.slice(1));
    $('start').value = st; $('end').value = en || lastD;
  };
  const btns = [...$('preset').querySelectorAll('button')];
  const ysel = $('yearsel'), yvals = [...ysel.options].map(o => o.value).filter(Boolean);
  const mark = v => { btns.forEach(b => b.classList.toggle('on', b.dataset.v === v)); ysel.value = yvals.includes(v) ? v : ''; ysel.classList.toggle('on', yvals.includes(v)); };
  let cur = store.get('preset', '2007-03-01|');
  if (cur === 'custom' || !(btns.some(b => b.dataset.v === cur) || yvals.includes(cur))) { $('start').value = store.get('start', first); $('end').value = store.get('end', lastD); cur = 'custom'; }
  else applyPreset(cur);
  mark(cur);
  btns.forEach(b => b.addEventListener('click', () => { store.set('preset', b.dataset.v); applyPreset(b.dataset.v); mark(b.dataset.v); render(); }));
  ysel.addEventListener('change', () => { const v = ysel.value; if (!v) return; store.set('preset', v); applyPreset(v); mark(v); render(); });
  for (const id of ['start', 'end']) $(id).addEventListener('change', () => {
    if ($('start').value < first) $('start').value = first;
    if (!$('end').value || $('end').value > lastD) $('end').value = lastD;
    if ($('end').value <= $('start').value) $('end').value = lastD;
    mark('custom'); store.set('preset', 'custom'); store.set('start', $('start').value); store.set('end', $('end').value); render();
  });
  for (const id of ['fee', 'botdays', 'middays', 'topdays', 'scale', 'cashrate', 'seedevery']) {
    const v = store.get(id, null); if (v != null && [...$(id).options].some(o => o.value === v)) $(id).value = v;
    $(id).addEventListener('change', () => { store.set(id, $(id).value); render(); });
  }
  render();
}

function advSummary() {
  const t = id => $(id).options[$(id).selectedIndex].text.replace(/\s*\(.*\)/, '');
  $('adv-sum').textContent = `수수료 ${t('fee')} · 기한 ${$('botdays').value}/${$('middays').value}/${$('topdays').value} · ${t('scale')} · 이자 ${t('cashrate')} · 시드 ${t('seedevery')}`;
}

function settings() {
  advSummary();
  const cr = $('cashrate').value;
  const end = $('end').value && $('end').value < P.dates.at(-1) ? $('end').value : null;
  return { start: $('start').value || '2007-03-01', end, fee: +$('fee').value,
           days: { bottom: +$('botdays').value, middle: +$('middays').value, top: +$('topdays').value },
           scale: $('scale').value === 'dd' ? 'dd' : +$('scale').value, cashRate: cr === 'hist' ? 'hist' : +cr, seedEvery: $('seedevery').value };
}

let last; // 최근 계산 결과 (내 주문 계산용)
function render() {
  const s = settings();
  const fin = E.run(P, { variant: 'final', ...s });
  const org = E.run(P, { variant: 'trend', start: s.start, end: s.end, fee: s.fee });
  const bh = E.buyHold(P, s.start, 10000, s.end);
  const mF = E.metrics(fin), mO = E.metrics(org), mB = E.metrics(bh);
  last = { fin, s };
  tickLen = (new Date(fin.end) - new Date(fin.start)) / 864e5 > 4 * 365 ? 4 : 7;
  renderKpis(fin, mF, mO, mB);
  renderEquity(fin, org, bh);
  renderDD(fin, org);
  renderYearly(fin, org, bh);
  renderPeriods(s);
  renderTopDays(s);
  renderQQQ(s.start, s.end);
  renderDisp(s.start, s.end);
  renderStats(fin);
  renderLots(s.end ? E.run(P, { variant: 'final', ...s, end: null }) : fin);
  renderTrades(fin);
}

// ── KPI ──────────────────────────────────────────────────────
function renderKpis(fin, m, mO, mB) {
  const n = fin.trades.length + fin.buys.length;
  const tiles = [
    ['CAGR', pctU(m.cagr), `추세판 ${pctU(mO.cagr)} · 보유 ${pctU(mB.cagr)}`],
    ['최대 낙폭', pctU(m.mdd), `${m.mddD} · 추세판 ${pctU(mO.mdd)}`],
    ['Calmar', m.calmar.toFixed(2), `추세판 ${mO.calmar.toFixed(2)} · 보유 ${mB.calmar.toFixed(2)}`],
    ['최종 자산', usd(m.final), `원금 ${usd(fin.capital)} · ${m.years.toFixed(1)}년`],
    [last.s.end ? '종료일 낙폭' : '현재 낙폭', pctU(m.curDD), `전고점 ${m.curPeakD}`],
    ['연평균 체결', (n / m.years).toFixed(0) + '회', `매수 ${fin.buys.length} · 청산 ${fin.trades.length}`],
  ];
  $('kpis').innerHTML = tiles.map(([l, v, c]) => `<div class="kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="cmp">${c}</div></div>`).join('');
}

// ── 차트 공통 ─────────────────────────────────────────────────
const crosshair = {
  id: 'crosshair',
  afterDraw(chart) {
    const a = chart.tooltip?.getActiveElements?.();
    if (!a || !a.length) return;
    const x = a[0].element.x, { top, bottom } = chart.chartArea, ctx = chart.ctx;
    ctx.save(); ctx.strokeStyle = css('--text-secondary'); ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.restore();
  },
};
function baseOpts(yOpts = {}) {
  const tc = css('--text-secondary'), gc = css('--grid');
  return {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: { backgroundColor: css('--surface-1'), titleColor: css('--text-primary'), bodyColor: css('--text-primary'),
                 borderColor: css('--border'), borderWidth: 1, padding: 10, boxPadding: 4, usePointStyle: true },
    },
    scales: {
      x: { ticks: { color: tc, maxTicksLimit: 8, maxRotation: 0, autoSkip: true, callback(v) { return String(this.getLabelForValue(v)).slice(0, tickLen); } }, grid: { display: false }, border: { color: gc } },
      y: { ticks: { color: tc }, grid: { color: gc }, border: { display: false }, ...yOpts },
    },
  };
}
function line(label, data, color, extra = {}) {
  return { label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0, ...extra };
}
function draw(id, cfg) {
  charts[id]?.destroy();
  charts[id] = new Chart($(id), { ...cfg, plugins: [crosshair] });
}
function legend(id, items) {
  $(id).innerHTML = items.map(([n, c, dash]) => `<span><i class="${dash ? 'dash' : ''}" style="background:${c};border-color:${c}"></i>${n}</span>`).join('');
}
// 주 단위로 줄인 인덱스 (각 주 마지막 거래일 + 마지막 날)
function weeklyIdx(eq) {
  const out = [];
  for (let i = 0; i < eq.length; i++) if (i === eq.length - 1 || E.weekKey(eq[i].d) !== E.weekKey(eq[i + 1].d)) out.push(i);
  return out;
}

function renderEquity(fin, org, bh) {
  const idx = weeklyIdx(fin.equity);
  const lab = idx.map(i => fin.equity[i].d);
  const c1 = css('--series-1'), c2 = css('--series-2'), c3 = css('--series-3');
  legend('leg-eq', [['최종안', c1], ['추세판', c2], ['USD 보유', c3]]);
  const o = baseOpts({ type: 'logarithmic', ticks: { color: css('--text-secondary'), callback: v => {
    const f = v / Math.pow(10, Math.floor(Math.log10(v) + 1e-9)); return [1, 2, 5].some(x => Math.abs(f - x) < 1e-6) ? usd(v) : ''; } } });
  o.plugins.tooltip.callbacks = { label: c => ` ${c.dataset.label}  ${usd(c.parsed.y)}` };
  draw('c-eq', { type: 'line', data: { labels: lab, datasets: [
    line('최종안', idx.map(i => fin.equity[i].eq), c1),
    line('추세판', idx.map(i => org.equity[i].eq), c2, { borderWidth: 1.5 }),
    line('USD 보유', idx.map(i => bh.equity[i].eq), c3, { borderWidth: 1.5 }),
  ] }, options: o });
}

function ddSeries(eq, cap) { let pk = cap; return eq.map(e => { pk = Math.max(pk, e.eq); return e.eq / pk - 1; }); }
function renderDD(fin, org) {
  const idx = weeklyIdx(fin.equity), lab = idx.map(i => fin.equity[i].d);
  const a = ddSeries(fin.equity, fin.capital), b = ddSeries(org.equity, org.capital);
  // 주 단위로 줄일 때 주중 최저점을 살린다
  const wmin = s => { const out = []; let p = 0; for (const i of idx) { out.push(Math.min(...s.slice(p, i + 1)) * 100); p = i + 1; } return out; };
  const c1 = css('--series-1'), c2 = css('--series-2');
  legend('leg-dd', [['최종안', c1], ['추세판', c2]]);
  const o = baseOpts({ max: 0, ticks: { color: css('--text-secondary'), callback: v => v + '%' } });
  o.plugins.tooltip.callbacks = { label: c => ` ${c.dataset.label}  ${c.parsed.y.toFixed(1)}%` };
  draw('c-dd', { type: 'line', data: { labels: lab, datasets: [
    line('최종안', wmin(a), c1, { fill: { target: 'origin', above: 'transparent', below: c1 + '22' } }),
    line('추세판', wmin(b), c2, { borderWidth: 1.5 }),
  ] }, options: o });
}

function renderYearly(fin, org, bh) {
  const d0 = fin.equity[0].d, d1 = fin.equity.at(-1).d;
  // 한 해 안의 기간이면 월별, 아니면 연도별
  const byMonth = d0.slice(0, 4) === d1.slice(0, 4);
  const f = byMonth ? E.monthly : E.yearly;
  const a = f(fin), b = f(org), h = f(bh);
  const lab = p => byMonth ? `${+p.month.slice(5)}월` : String(p.year);
  const c1 = css('--series-1'), c2 = css('--series-2'), c3 = css('--series-3');
  const part = p => byMonth
    ? (d0.slice(0, 7) === p.month && d0.slice(8) > '07') || (d1.slice(0, 7) === p.month && d1.slice(8) < '24')
    : (d0.slice(0, 4) == p.year && d0.slice(5) > '01-07') || (d1.slice(0, 4) == p.year && d1.slice(5) < '12-24');
  $('yr-title').textContent = byMonth ? `${d0.slice(0, 4)}년 월별 수익률` : '연도별 수익률';
  $('yr-sub').textContent = `${d0} ~ ${d1}`;
  legend('leg-yr', [['최종안', c1], ['추세판', c2], ['USD 보유', c3]]);
  const o = baseOpts({ ticks: { color: css('--text-secondary'), callback: v => v + '%' } });
  o.scales.x.ticks.callback = function (v) { return this.getLabelForValue(v); };
  o.plugins.tooltip.callbacks = { label: c => ` ${c.dataset.label}  ${pct(c.parsed.y / 100, byMonth ? 1 : 0)}` };
  const ds = (l, ys, c) => ({ label: l, data: ys.map(y => y.ret * 100), backgroundColor: c, borderRadius: 4, borderSkipped: 'start',
                              categoryPercentage: 0.8, barPercentage: 0.9 });
  draw('c-yr', { type: 'bar', data: { labels: a.map(p => lab(p) + (part(p) ? '*' : '')),
    datasets: [ds('최종안', a, c1), ds('추세판', b, c2), ds('USD 보유', h, c3)] }, options: o });
  const mF = E.metrics(fin), mO = E.metrics(org), mB = E.metrics(bh);
  const dg = byMonth ? 1 : 0;
  const tdR = x => `<td class="${sgn(x)}">${pct(x, dg)}</td>`;
  const tot = byMonth
    ? `<tr class="hl"><td>기간 전체</td>${tdR(fin.equity.at(-1).eq / fin.capital - 1)}<td>${pctU(mF.mdd, dg)}</td>${tdR(org.equity.at(-1).eq / org.capital - 1)}<td>${pctU(mO.mdd, dg)}</td>${tdR(bh.equity.at(-1).eq / bh.capital - 1)}<td>${pctU(mB.mdd, dg)}</td></tr>`
    : `<tr class="hl"><td>연평균 (CAGR) / 전체 MDD</td>${tdR(mF.cagr)}<td>${pctU(mF.mdd, 0)}</td>${tdR(mO.cagr)}<td>${pctU(mO.mdd, 0)}</td>${tdR(mB.cagr)}<td>${pctU(mB.mdd, 0)}</td></tr>`;
  $('t-yr').innerHTML = `<table><thead><tr><th>${byMonth ? '월' : '연도'}</th><th>최종안</th><th>낙폭</th><th>추세판</th><th>낙폭</th><th>USD 보유</th><th>낙폭</th></tr></thead><tbody>${
    a.map((p, i) => `<tr><td>${lab(p)}${part(p) ? '*' : ''}${!byMonth && p.year < 2007 ? ' <span class="syn">합성</span>' : ''}</td>${tdR(p.ret)}<td>${pctU(p.mdd, dg)}</td>${tdR(b[i].ret)}<td>${pctU(b[i].mdd, dg)}</td>${tdR(h[i].ret)}<td>${pctU(h[i].mdd, dg)}</td></tr>`).join('')
  }${tot}
  </tbody></table><p class="note">낙폭은 ${byMonth ? '그달 안의' : '연중'} 최대 낙폭. * 표시는 기간이 ${byMonth ? '한 달' : '1년'}이 안 되는 ${byMonth ? '달' : '해'} (${d0} ~ ${d1}). 추세판 = 직전 최종안 (추세 점수 + 낙폭 비례 × 1.0).${d0 < REAL_START ? ' <b>2007-01 이전 USD는 합성값</b>이고, 이 시기는 중심주가 선이 가격보다 훨씬 아래라 내내 천장 모드다.' : ''}</p>`;
}

function cell(m) { return `${pctU(m.cagr)} / ${pctU(m.mdd)} <span style="color:var(--text-secondary)">(${m.calmar.toFixed(2)})</span>`; }
function renderPeriods(s) {
  const starts = [['2001-08 ~ (합성 포함)', '2001-08-01'], ['2007-03 ~', '2007-03-01'], ['2010-01 ~', '2010-01-01'], ['2016-01 ~', '2016-01-01'], ['2020-01 ~', '2020-01-01']];
  $('t-period').innerHTML = `<table><thead><tr><th>구간</th><th>최종안</th><th>이전안</th><th>원안</th><th>USD 보유</th></tr></thead><tbody>${
    starts.map(([l, st]) => {
      const f = E.metrics(E.run(P, { ...s, start: st, end: null }));
      const p = E.metrics(E.run(P, { start: st, fee: s.fee, variant: 'prev' }));
      const g = E.metrics(E.run(P, { start: st, fee: s.fee, variant: 'original' }));
      const h = E.metrics(E.buyHold(P, st));
      return `<tr class="${st === s.start ? 'hl' : ''}"><td>${l}</td><td>${cell(f)}</td><td>${cell(p)}</td><td>${cell(g)}</td><td>${cell(h)}</td></tr>`;
    }).join('')}</tbody></table>`;
}
function renderTopDays(s) {
  const starts = [['2007~', '2007-03-01'], ['2010~', '2010-01-01'], ['2016~', '2016-01-01']];
  $('t-top').innerHTML = `<table><thead><tr><th>투입 비중</th>${starts.map(x => `<th>${x[0]}</th>`).join('')}</tr></thead><tbody>${
    ['dd', 0.6, 0.7, 0.85, 1].map(sc => `<tr class="${sc === s.scale ? 'hl' : ''}"><td>${sc === 'dd' ? '낙폭 비례 (최종안)' : '고정 ' + sc * 100 + '%'}</td>${
      starts.map(([, st]) => `<td>${cell(E.metrics(E.run(P, { ...s, start: st, end: null, scale: sc })))}</td>`).join('')}</tr>`).join('')
  }</tbody></table><p class="note">몬테카를로 기대 CAGR / MDD (기한 30/3/4): 낙폭 비례 25% / −37%, 고정 70% 21% / −33%, 85% 26% / −39%, 100% 29% / −43%.</p>`;
}

function renderQQQ(start, end) {
  const W = P._wm.weeks, last = W.at(-1), prev = W.at(-2);
  // 현재 위치: 마지막 종가가 속한 주
  const lastD = P.dates.at(-1), done = new Date(lastD + 'T00:00:00Z').getUTCDay() === 5 || E.nextTradingDays(lastD, 1)[0] > last.key;
  const thisMode = P._wm.modes.at(-1) || prev.mode;
  const chip = m => `<span class="chip ${m}">${E.MODE_KO[m]}</span>`;
  const tiles = [
    ['QQQ 종가', usd(P.qqq.at(-1), 2), lastD],
    ['중심주가', usd(last.center, 2), `+5% ${usd(last.center * 1.05, 0)} · +15% ${usd(last.center * 1.15, 0)}`],
    ['이격도', pct(last.disp), done ? '이번 주 마감 기준' : '이번 주 진행 중'],
    ['이번 주 모드', chip(thisMode), `${prev.last} 주 이격도 ${pct(prev.disp)}`],
    [done ? '다음 주 모드' : '다음 주 예상', chip(last.mode), done ? '확정' : '이번 주 마지막 종가로 확정'],
  ];
  $('qpos').innerHTML = tiles.map(([l, v, c]) => `<div class="kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="cmp">${c}</div></div>`).join('');
  const ws = W.filter(w => w.last >= start && (!end || w.last <= end));
  const cq = css('--text-primary'), cm = css('--mode-middle'), cB = css('--mode-bottom'), cT = css('--mode-top');
  legend('leg-qqq', [['QQQ', cq], ['중심주가', cm, true], ['+5% (바닥 경계)', cB, true], ['+15% (천장 경계)', cT, true]]);
  const o = baseOpts({ type: 'logarithmic', ticks: { color: css('--text-secondary'), callback: v => {
    const f = v / Math.pow(10, Math.floor(Math.log10(v) + 1e-9)); return [1, 2, 5].some(x => Math.abs(f - x) < 1e-6) ? usd(v) : ''; } } });
  o.plugins.tooltip.callbacks = {
    label: c => ` ${c.dataset.label}  ${usd(c.parsed.y, 2)}`,
    afterBody: items => { const w = ws[items[0].dataIndex]; return w ? `이격도 ${pct(w.disp)} → 다음 주 ${E.MODE_KO[w.mode]}` : ''; },
  };
  draw('c-qqq', { type: 'line', data: { labels: ws.map(w => w.last), datasets: [
    line('QQQ', ws.map(w => w.close), cq, { borderWidth: 1.8 }),
    line('중심주가', ws.map(w => w.center), cm, { borderWidth: 1.2, borderDash: [6, 4] }),
    line('+5%', ws.map(w => w.center * 1.05), cB, { borderWidth: 1, borderDash: [3, 3] }),
    line('+15%', ws.map(w => w.center * 1.15), cT, { borderWidth: 1, borderDash: [3, 3] }),
  ] }, options: o });
}

function renderDisp(start, end) {
  const ws = P._wm.weeks.filter(w => w.last >= start && (!end || w.last <= end));
  const cB = css('--mode-bottom'), cT = css('--mode-top'), c1 = css('--text-primary');
  legend('leg-disp', [['이격도', c1], ['15% (천장 경계)', cT, true], ['5% (바닥 경계)', cB, true]]);
  const o = baseOpts({ ticks: { color: css('--text-secondary'), callback: v => v + '%' } });
  o.plugins.tooltip.callbacks = { label: c => c.datasetIndex === 0 ? ` 이격도 ${c.parsed.y.toFixed(1)}% → 다음 주 ${E.MODE_KO[ws[c.dataIndex].mode]}` : null };
  o.plugins.tooltip.filter = c => c.datasetIndex === 0;
  draw('c-disp', { type: 'line', data: { labels: ws.map(w => w.last), datasets: [
    line('이격도', ws.map(w => w.disp * 100), c1, { borderWidth: 1.5,
      segment: { borderColor: ctx => { const m = ws[ctx.p1DataIndex].mode; return m === 'top' ? cT : m === 'bottom' ? cB : c1; } } }),
    line('15%', ws.map(() => 15), cT, { borderWidth: 1, borderDash: [5, 4], pointHoverRadius: 0 }),
    line('5%', ws.map(() => 5), cB, { borderWidth: 1, borderDash: [5, 4], pointHoverRadius: 0 }),
  ] }, options: o });
}

function renderStats(fin) {
  const st = E.tradeStats(fin);
  $('t-stats').innerHTML = `<table><thead><tr><th>모드</th><th>익절(LOC)</th><th>평균</th><th>기한 청산(MOC)</th><th>평균</th><th>최악</th></tr></thead><tbody>${
    ['bottom', 'middle', 'top'].map(m => { const a = st[m + 'LOC'], b = st[m + 'MOC'];
      return `<tr><td>${E.MODE_KO[m]}</td><td>${a.n}건</td><td class="pos">${pct(a.avg)}</td><td>${b.n}건</td><td class="neg">${pct(b.avg)}</td><td class="neg">${pct(b.worst)}</td></tr>`; }).join('')
  }</tbody></table>`;
}
function renderLots(fin) {
  const lots = E.openLots(P, fin);
  if (!lots.length) { $('t-lots').innerHTML = '<p class="note">보유 없음 (마지막 종가 기준 전량 청산 상태)</p>'; return; }
  $('t-lots').innerHTML = `<table><thead><tr><th>매수일</th><th>모드·티어</th><th>체결가</th><th>익절가</th><th>현재</th><th>청산 기한</th></tr></thead><tbody>${
    lots.map(l => `<tr><td>${l.d}</td><td>${E.MODE_KO[l.mode]} ${l.tier}</td><td>${usd(l.px, 2)}</td><td>${usd(l.tp, 2)}</td><td class="${sgn(l.now - l.px)}">${pct(l.now / l.px - 1)}</td><td>${l.expDate}</td></tr>`).join('')
  }</tbody></table>`;
}
function renderTrades(fin) {
  const all = fin.trades, by = [...all].sort((x, y) => y.ret - x.ret);
  const tbl = t => t.length ? `<table><thead><tr><th>매도일</th><th>구분</th><th>매수일</th><th>모드·티어</th><th>매수가</th><th>매도가</th><th>수익률</th><th>보유일</th><th>손익</th></tr></thead><tbody>${
    t.map(x => `<tr><td>${x.sell}</td><td>${x.kind}</td><td>${x.buy}</td><td>${E.MODE_KO[x.mode]} ${x.tier}</td><td>${usd(x.px, 2)}</td><td>${usd(x.out, 2)}</td><td class="${sgn(x.ret)}">${pct(x.ret)}</td><td>${x.hold}</td><td class="${sgn(x.pnl)}">${usd(x.pnl)}</td></tr>`).join('')
  }</tbody></table>` : '<p class="note">이 기간에 청산된 거래가 없습니다.</p>';
  const n = all.length, w = all.filter(x => x.ret > 0).length;
  $('tr-sub').textContent = n ? `· 청산 ${n.toLocaleString()}건 · 승률 ${(w / n * 100).toFixed(0)}%` : '';
  $('t-best').innerHTML = tbl(by.slice(0, 5));
  $('t-worst').innerHTML = tbl(by.slice(-5).reverse());
}

main().catch(e => { $('asof').textContent = '데이터를 불러오지 못했다: ' + e.message; console.error(e); });
