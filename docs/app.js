import * as E from './engine.js';

const $ = id => document.getElementById(id);
const css = n => getComputedStyle(document.querySelector('.viz-root')).getPropertyValue(n).trim();
const pct = (x, d = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';
const pctU = (x, d = 1) => (x * 100).toFixed(d) + '%';
const usd = (x, d = 0) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const sgn = x => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
const floor2 = x => Math.floor(x * 100 + 1e-9) / 100;
const ceil2 = x => Math.ceil(x * 100 - 1e-9) / 100;
const store = {
  get(k, d) { try { const v = localStorage.getItem('usdc-' + k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('usdc-' + k, v); } catch { /* 저장 불가 환경 */ } },
};

let P, charts = {}, tickLen = 4;

async function main() {
  const res = await fetch('data/prices.csv?v=' + Date.now());
  P = E.parsePrices(await res.text());
  P._wm = E.weeklyModes(P.dates, P.qqq);
  $('asof').innerHTML = `마지막 종가 <b>${P.dates.at(-1)}</b> · USD $${P.usd.at(-1).toFixed(2)} · QQQ $${P.qqq.at(-1).toFixed(2)}`;
  const first = '2007-03-01', lastD = P.dates.at(-1);
  for (const id of ['start', 'end']) { $(id).min = first; $(id).max = lastD; }
  const applyPreset = v => {
    if (v === 'custom') return;
    let [st, en] = v.split('|');
    const back = y => { const d = new Date(lastD + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() - y); return d.toISOString().slice(0, 10); };
    if (st === 'y3') st = back(3); if (st === 'y1') st = back(1);
    $('start').value = st; $('end').value = en || lastD;
  };
  $('preset').value = store.get('preset', '2007-03-01|');
  if ($('preset').value === 'custom') { $('start').value = store.get('start', first); $('end').value = store.get('end', lastD); }
  else applyPreset($('preset').value);
  $('preset').addEventListener('change', () => { store.set('preset', $('preset').value); applyPreset($('preset').value); render(); });
  for (const id of ['start', 'end']) $(id).addEventListener('change', () => {
    if ($('start').value < first) $('start').value = first;
    if (!$('end').value || $('end').value > lastD) $('end').value = lastD;
    if ($('end').value <= $('start').value) $('end').value = lastD;
    $('preset').value = 'custom'; store.set('preset', 'custom'); store.set('start', $('start').value); store.set('end', $('end').value); render();
  });
  for (const id of ['fee', 'botdays', 'middays', 'topdays', 'scale', 'cashrate', 'seedevery']) {
    const v = store.get(id, null); if (v != null && [...$(id).options].some(o => o.value === v)) $(id).value = v;
    $(id).addEventListener('change', () => { store.set(id, $(id).value); render(); });
  }
  $('myseed').value = store.get('myseed', '10000');
  for (const id of ['myseed', 'myheld', 'mytp', 'mydd']) $(id).addEventListener('input', () => { store.set(id, $(id).value); renderMyOrder(); });
  render();
}

function settings() {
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
  const org = E.run(P, { variant: 'prev', start: s.start, end: s.end, fee: s.fee });
  const bh = E.buyHold(P, s.start, 10000, s.end);
  const mF = E.metrics(fin), mO = E.metrics(org), mB = E.metrics(bh);
  last = { fin, s };
  tickLen = (new Date(fin.end) - new Date(fin.start)) / 864e5 > 4 * 365 ? 4 : 7;
  renderKpis(fin, mF, mO, mB);
  renderOrder(s.end ? E.run(P, { variant: 'final', ...s, end: null }) : fin);
  renderEquity(fin, org, bh);
  renderDD(fin, org);
  renderYearly(fin, org, bh);
  renderPeriods(s);
  renderTopDays(s);
  renderDisp(s.start, s.end);
  renderStats(fin);
  renderLots(s.end ? E.run(P, { variant: 'final', ...s, end: null }) : fin);
  renderTrades(fin);
}

// ── KPI ──────────────────────────────────────────────────────
function renderKpis(fin, m, mO, mB) {
  const n = fin.trades.length + fin.buys.length;
  const tiles = [
    ['CAGR', pctU(m.cagr), `이전안 ${pctU(mO.cagr)} · 보유 ${pctU(mB.cagr)}`],
    ['최대 낙폭', pctU(m.mdd), `${m.mddD} · 이전안 ${pctU(mO.mdd)}`],
    ['Calmar', m.calmar.toFixed(2), `이전안 ${mO.calmar.toFixed(2)} · 보유 ${mB.calmar.toFixed(2)}`],
    ['최종 자산', usd(m.final), `원금 ${usd(fin.capital)} · ${m.years.toFixed(1)}년`],
    ['현재 낙폭', pctU(m.curDD), `전고점 ${m.curPeakD}`],
    ['연평균 체결', (n / m.years).toFixed(0) + '회', `매수 ${fin.buys.length} · 청산 ${fin.trades.length}`],
  ];
  $('kpis').innerHTML = tiles.map(([l, v, c]) => `<div class="kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="cmp">${c}</div></div>`).join('');
}

// ── 다음 거래일 주문 ───────────────────────────────────────────
function renderOrder(fin) {
  const o = E.nextOrder(P, fin);
  last.o = o;
  const mk = E.MODE_KO[o.mode];
  $('order-title').textContent = `${o.day} 주문 (${['일', '월', '화', '수', '목', '금', '토'][new Date(o.day + 'T00:00:00Z').getUTCDay()]})`;
  $('order-mode').className = 'chip ' + o.mode; $('order-mode').textContent = mk + ' 모드';
  const rows = [
    ['모드 근거', `${o.week.last} 주 QQQ ${o.week.close.toFixed(2)} ÷ 중심주가 ${o.week.center.toFixed(2)} → 이격도 <b>${pct(o.week.disp)}</b>`],
    ['추세 점수', `<b>${o.score > 0 ? '+' : ''}${o.score}</b> (${P.dates.at(-1)} 종가까지) → 배수 <b>${o.k}</b>`],
    ['전일 종가', usd(o.prevClose, 2)],
    ['장부 보유', `${o.held}건 · 시드 ${usd(o.seed)}`],
  ];
  let html = `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  if (o.order) {
    const r = o.order;
    html += `<dl class="kv" style="margin-top:12px">
      <dt>매수</dt><dd class="big">${r.tier}티어 · ${usd(floor2(r.L), 2)} 이하 LOC</dd>
      <dt>예산</dt><dd>시드의 ${(r.weight * o.k * o.scale * 100).toFixed(1)}% (티어 ${(r.weight * 100).toFixed(0)}% × 투입 ${(o.scale * 100).toFixed(0)}%${o.k !== 1 ? ' × ' + o.k : ''})${last.fin.cfg.scale === 'dd' ? ` · 장부 낙폭 ${pctU(o.dd)}` : ''}</dd>
      <dt>익절</dt><dd>체결가 ${pct(r.tpRate, 1)} LOC</dd>
      <dt>청산 기한</dt><dd>${r.days}거래일 뒤 <b>${r.expiry}</b> MOC</dd></dl>`;
  } else {
    html += `<p class="skip" style="margin-top:12px"><b>매수 없음</b> — ${o.reason}</p>`;
  }
  $('order-body').innerHTML = html;
  let note = '';
  if (o.preview) {
    const nm = o.preview.mode;
    note = `다음 주 모드는 이번 주 마지막 QQQ 종가로 정해진다. ${o.preview.last} 기준 이격도 ${pct(o.preview.disp)} — 이대로면 다음 주는 <b>${E.MODE_KO[nm]} 모드</b>${nm !== o.mode ? '로 바뀐다' : '가 유지된다'}.`;
  }
  $('order-note').innerHTML = note + ' 백테스트 장부(원금 $10,000, 위 설정) 기준이다. 실제 계좌는 시드와 보유 건수를 넣어 따로 계산한다 (회색 상자).';
  const held = $('myheld'), saved = store.get('myheld', String(o.held));
  held.innerHTML = Array.from({ length: 8 }, (_, i) => `<option value="${i}">${i}건${i === 7 ? ' (매수 없음)' : ''}</option>`).join('');
  held.value = saved;
  $('mytp').value = store.get('mytp', '');
  $('mydd').value = store.get('mydd', '');
  renderMyOrder();
}

function renderMyOrder() {
  const o = last.o; if (!o) return;
  const seed = +$('myseed').value || 0, held = +$('myheld').value, mytp = +$('mytp').value || 0;
  const capMode = o.mode !== 'middle';
  $('mytp-wrap').style.display = capMode ? '' : 'none';
  if (held >= 7) { $('my-order').innerHTML = '<p class="skip">보유 7건 — 신규 매수 없음</p>'; return; }
  if (o.k === 0) { $('my-order').innerHTML = `<p class="skip">추세 점수 ${o.score} — 매수 안 함</p>`; return; }
  const p = E.TIERS[o.mode], tier = held + 1;
  const myDD = Math.min(0, +$('mydd').value || 0) / 100;
  const sc = last.fin.cfg.scale === 'dd' ? E.ddScale(myDD) : last.fin.cfg.scale;
  const B = seed * sc * p.w[tier - 1] * o.k;
  let L = floor2(o.prevClose * (1 + p.buy[tier - 1]));
  if (capMode && held > 0 && mytp > 0) L = Math.min(L, Math.round((mytp - 0.01) * 100) / 100);
  const F = floor2(L * 0.8), q0 = Math.floor(B / L);
  if (q0 < 1) { $('my-order').innerHTML = '<p class="skip">예산이 1주 가격보다 작다</p>'; return; }
  const rows = [[L, q0]];
  if (tier < 7) {
    const dq = Math.floor((B / F - B / L) / 5);
    if (dq > 0) for (let j = 1; j < 50; j++) { const pj = B / (q0 + j * dq); if (pj >= F) rows.push([floor2(pj), dq]); }
  }
  const days = last.fin.cfg.days[o.mode], exp = E.nextTradingDays(P.dates.at(-1), 80)[days];
  const tot = rows.reduce((a, r) => a + r[1], 0);
  $('my-order').innerHTML = `
    <div><b>${tier}티어</b> · 투입 ${(sc * 100).toFixed(0)}% · 예산 ${usd(B, 2)} · 기본 ${q0}주 @ ${usd(L, 2)} 이하 LOC</div>
    <div style="font-size:13px;color:var(--text-secondary)">익절 = 체결가 × ${(1 + p.tp[tier - 1]).toFixed(3)} 올림 · 기한 ${exp} MOC${o.mode === 'top' ? ' · 오늘 기한인 보유분이 있으면 매수 안 함' : ''}</div>
    <details${rows.length > 1 ? '' : ' hidden'}><summary>추가 LOC 주문 ${rows.length - 1}개 (합계 최대 ${tot}주, 하단 ${usd(F, 2)})</summary>
    <table class="ladder"><thead><tr><th>지정가 (이하)</th><th>수량</th><th>누적</th></tr></thead><tbody>
    ${(() => { let c = 0; return rows.map(([px, q]) => `<tr><td>${usd(px, 2)}</td><td>${q}</td><td>${c += q}</td></tr>`).join(''); })()}
    </tbody></table></details>`;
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
  legend('leg-eq', [['최종안', c1], ['이전안', c2], ['USD 보유', c3]]);
  const o = baseOpts({ type: 'logarithmic', ticks: { color: css('--text-secondary'), callback: v => {
    const f = v / Math.pow(10, Math.floor(Math.log10(v) + 1e-9)); return [1, 2, 5].some(x => Math.abs(f - x) < 1e-6) ? usd(v) : ''; } } });
  o.plugins.tooltip.callbacks = { label: c => ` ${c.dataset.label}  ${usd(c.parsed.y)}` };
  draw('c-eq', { type: 'line', data: { labels: lab, datasets: [
    line('최종안', idx.map(i => fin.equity[i].eq), c1),
    line('이전안', idx.map(i => org.equity[i].eq), c2, { borderWidth: 1.5 }),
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
  legend('leg-dd', [['최종안', c1], ['이전안', c2]]);
  const o = baseOpts({ max: 0, ticks: { color: css('--text-secondary'), callback: v => v + '%' } });
  o.plugins.tooltip.callbacks = { label: c => ` ${c.dataset.label}  ${c.parsed.y.toFixed(1)}%` };
  draw('c-dd', { type: 'line', data: { labels: lab, datasets: [
    line('최종안', wmin(a), c1, { fill: { target: 'origin', above: 'transparent', below: c1 + '22' } }),
    line('이전안', wmin(b), c2, { borderWidth: 1.5 }),
  ] }, options: o });
}

function renderYearly(fin, org, bh) {
  const a = E.yearly(fin), b = E.yearly(org), h = E.yearly(bh);
  const c1 = css('--series-1'), c2 = css('--series-2'), c3 = css('--series-3');
  const d0 = fin.equity[0].d, d1 = fin.equity.at(-1).d;
  const part = y => (d0.slice(0, 4) == y && d0.slice(5) > '01-07') || (d1.slice(0, 4) == y && d1.slice(5) < '12-24');
  $('yr-sub').textContent = `${d0} ~ ${d1}`;
  legend('leg-yr', [['최종안', c1], ['이전안', c2], ['USD 보유', c3]]);
  const o = baseOpts({ ticks: { color: css('--text-secondary'), callback: v => v + '%' } });
  o.scales.x.ticks.callback = function (v) { return this.getLabelForValue(v); };
  o.plugins.tooltip.callbacks = { label: c => ` ${c.dataset.label}  ${pct(c.parsed.y / 100, 0)}` };
  const ds = (l, ys, c) => ({ label: l, data: ys.map(y => y.ret * 100), backgroundColor: c, borderRadius: 4, borderSkipped: 'start',
                              categoryPercentage: 0.8, barPercentage: 0.9 });
  draw('c-yr', { type: 'bar', data: { labels: a.map(y => y.year + (part(y.year) ? '*' : '')),
    datasets: [ds('최종안', a, c1), ds('이전안', b, c2), ds('USD 보유', h, c3)] }, options: o });
  const mF = E.metrics(fin), mO = E.metrics(org), mB = E.metrics(bh);
  const tdR = x => `<td class="${sgn(x)}">${pct(x, 0)}</td>`;
  $('t-yr').innerHTML = `<table><thead><tr><th>연도</th><th>최종안</th><th>낙폭</th><th>이전안</th><th>낙폭</th><th>USD 보유</th><th>낙폭</th></tr></thead><tbody>${
    a.map((y, i) => `<tr><td>${y.year}${part(y.year) ? '*' : ''}</td>${tdR(y.ret)}<td>${pctU(y.mdd, 0)}</td>${tdR(b[i].ret)}<td>${pctU(b[i].mdd, 0)}</td>${tdR(h[i].ret)}<td>${pctU(h[i].mdd, 0)}</td></tr>`).join('')
  }<tr class="hl"><td>연평균 (CAGR) / 전체 MDD</td>${tdR(mF.cagr)}<td>${pctU(mF.mdd, 0)}</td>${tdR(mO.cagr)}<td>${pctU(mO.mdd, 0)}</td>${tdR(mB.cagr)}<td>${pctU(mB.mdd, 0)}</td></tr>
  </tbody></table><p class="note">낙폭은 연중 최대 낙폭. * 표시는 기간이 1년이 안 되는 해 (${d0} ~ ${d1}). 이전안 = 50/10/5 · 전액 투입.</p>`;
}

function cell(m) { return `${pctU(m.cagr)} / ${pctU(m.mdd)} <span style="color:var(--text-secondary)">(${m.calmar.toFixed(2)})</span>`; }
function renderPeriods(s) {
  const starts = [['2007-03 ~', '2007-03-01'], ['2010-01 ~', '2010-01-01'], ['2016-01 ~', '2016-01-01'], ['2020-01 ~', '2020-01-01']];
  $('t-period').innerHTML = `<table><thead><tr><th>구간</th><th>최종안</th><th>이전안</th><th>원안</th><th>USD 보유</th></tr></thead><tbody>${
    starts.map(([l, st]) => {
      const f = E.metrics(E.run(P, { ...s, start: st }));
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
      starts.map(([, st]) => `<td>${cell(E.metrics(E.run(P, { ...s, start: st, scale: sc })))}</td>`).join('')}</tr>`).join('')
  }</tbody></table><p class="note">몬테카를로 기대 CAGR / MDD (기한 30/3/4): 낙폭 비례 25% / −37%, 고정 70% 21% / −33%, 85% 26% / −39%, 100% 29% / −43%.</p>`;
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
  const t = fin.trades.slice(-30).reverse();
  $('t-trades').innerHTML = `<table><thead><tr><th>매도일</th><th>구분</th><th>매수일</th><th>모드·티어</th><th>매수가</th><th>매도가</th><th>수익률</th><th>보유일</th><th>손익</th></tr></thead><tbody>${
    t.map(x => `<tr><td>${x.sell}</td><td>${x.kind}</td><td>${x.buy}</td><td>${E.MODE_KO[x.mode]} ${x.tier}</td><td>${usd(x.px, 2)}</td><td>${usd(x.out, 2)}</td><td class="${sgn(x.ret)}">${pct(x.ret)}</td><td>${x.hold}</td><td class="${sgn(x.pnl)}">${usd(x.pnl)}</td></tr>`).join('')
  }</tbody></table>`;
}

main().catch(e => { $('asof').textContent = '데이터를 불러오지 못했다: ' + e.message; console.error(e); });
