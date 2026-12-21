import * as E from './engine.js?v=202612220606';

// 최종안 설정
const CFG = E.VARIANTS.final;
const $ = id => document.getElementById(id);
const usd = (x, d = 2) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x, d = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%';
const floor2 = x => Math.floor(x * 100 + 1e-9) / 100;
const ceil2 = x => Math.ceil(x * 100 - 1e-9) / 100;
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const wd = d => WD[new Date(d + 'T00:00:00Z').getUTCDay()];

// ── 저장 (이 기기 localStorage) ───────────────────────────────
const KEY = 'usdc-order-v1';
const blank = () => ({ ver: 2, cash: null, peak: null, seed: null, seedWk: null, seedManual: false, fee: 0.05, lots: [], through: null, log: [], undo: [] });
let S;
function load() { try { S = { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { S = blank(); } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* 저장 불가 */ } }
// 바꾸기 전 상태를 쌓아 두고 '되돌리기'로 복원 (최근 15번)
function checkpoint(label) {
  const { undo, ...rest } = S;
  S.undo = [...(undo || []), { label, at: new Date().toISOString(), s: JSON.stringify(rest) }].slice(-15);
}
function logAdd(d, text) { S.log = [{ d, text, at: new Date().toISOString() }, ...(S.log || [])].slice(0, 60); }
function undoLast() {
  const u = (S.undo || []).at(-1); if (!u) { toast('되돌릴 작업이 없습니다'); return; }
  if (!confirm(`마지막 작업을 되돌릴까요?\n${u.label}`)) return;
  const rest = S.undo.slice(0, -1);
  S = { ...blank(), ...JSON.parse(u.s), undo: rest }; save(); syncInputs(); toast('되돌렸습니다: ' + u.label); render();
}
function syncInputs() { for (const id of ['cash', 'peak', 'seed', 'fee']) $(id).value = S[id] ?? ''; }

let P, last, day, NEXT, ctx;

async function main() {
  load();
  const txt = await fetch('data/prices.csv?v=' + Date.now()).then(r => r.text());
  P = E.parsePrices(txt);
  P._wm = E.weeklyModes(P.dates, P.qqq);
  last = P.dates.at(-1);
  day = NEXT = E.nextTradingDays(last, 1)[0];
  $('asof').innerHTML = `마지막 종가 <b>${last}</b> (${wd(last)}) · USD $${P.usd.at(-1).toFixed(2)} · QQQ $${P.qqq.at(-1).toFixed(2)}`;
  for (const id of ['cash', 'peak', 'seed', 'fee']) {
    if (S[id] != null) $(id).value = S[id];
    // 입력 중간값(6 → 60 → 600…)이 저장되지 않게, 입력을 마쳤을 때(change)만 반영
    $(id).addEventListener('change', () => {
      const v = $(id).value; checkpoint(`${{ cash: '현금', peak: '전고점', seed: '시드', fee: '수수료' }[id]} ${S[id] ?? '빈칸'} → ${v || '빈칸'}`); S[id] = v === '' ? null : +v;
      if (id === 'cash' && !S.through) S.through = last; // 처음 계좌를 넣은 시점부터 체결을 맞춰 본다
      if (id === 'seed') { S.seedManual = S.seed != null; S.seedWk = E.weekKey(day); }
      if (id === 'cash' && !S.seedManual) S.seed = null; // 현금을 고치면 시드도 다시 계산
      if (id === 'cash' && !S.lots.length && !S.peakManual) S.peak = null; // 보유분이 없을 때 고친 현금은 전고점도 새로
      if (id === 'peak') S.peakManual = S.peak != null;
      save(); render();
    });
  }
  $('b-date').value = day;
  $('b-date').addEventListener('input', () => { fillMt(); fillHint(); });
  $('b-close').addEventListener('input', fillHint);
  $('b-add').addEventListener('click', addLot);
  $('undo').addEventListener('click', undoLast);
  $('e-save').addEventListener('click', editSave);
  $('e-cancel').addEventListener('click', () => { $('editlot').hidden = true; });
  $('e-retier').addEventListener('click', retier);
  if (S.cash != null && !S.through) { S.through = last; save(); }
  $('exp').addEventListener('click', async () => { $('bak').value = JSON.stringify(S); try { await navigator.clipboard.writeText($('bak').value); toast('백업을 복사했습니다'); } catch { $('bak').select(); toast('아래 상자의 내용을 복사하세요'); } });
  $('imp').addEventListener('click', () => { try { const o = JSON.parse($('bak').value); if (!Array.isArray(o.lots)) throw 0; S = { ...blank(), ...o }; save(); location.reload(); } catch { toast('백업 형식이 아닙니다'); } });
  $('reset').addEventListener('click', () => { if (confirm('계좌와 보유 건을 모두 지울까요?')) { S = blank(); save(); location.reload(); } });
  render();
}

// ── 주문 계산 ────────────────────────────────────────────────
function compute(tN = P.dates.length) {
  // tN: 주문일의 인덱스 (P.dates.length = 아직 오지 않은 다음 거래일). tN−1 종가까지로 계산
  const { weeks } = P._wm, c0 = P.usd[tN - 1], day = tN < P.dates.length ? P.dates[tN] : NEXT;
  const wk = E.weekKey(day), pw = weeks.filter(w => w.key < wk).at(-1), mode = pw.mode;
  const s = E.trendScore(P.usd, tN), k = E.multiplier(mode, s, CFG.trend);
  const feeR = (S.fee ?? 0.05) / 100;
  const lots = S.lots.slice().sort((a, b) => a.d.localeCompare(b.d));
  const held = lots.reduce((a, l) => a + l.qty * c0, 0);
  const cash = S.cash ?? 0, eq = cash + held;
  // 밀린 체결 확인이 있으면 미래 주문 계산은 미리보기만 하고 저장값(전고점·시드)은 건드리지 않는다
  const commit = !(tN === P.dates.length && pendingIdx() >= 0);
  // 전고점은 평가액이 넘으면 따라 올린다
  let peak = S.peak ?? eq;
  if (S.cash != null && (S.peak == null || eq > S.peak)) { peak = Math.round(eq * 100) / 100; if (commit) { S.peak = peak; save(); $('peak').value = S.peak; } }
  const dd = peak > 0 ? Math.min(0, eq / peak - 1) : 0, sc = E.ddScale(dd, CFG.scaleMul ?? 1);
  // 주간 시드 = 현금 + 보유 매수원가 (실현 손익만 반영), 주가 바뀌면 새로 고정
  const book = cash + lots.reduce((a, l) => a + l.cost, 0);
  // 새 주가 시작됐거나, 직접 넣은 값이 아니면서 비어 있거나 예전 방식(v1)으로 저장된 시드면 다시 고정
  let seed = S.seed ?? book;
  if (S.cash != null && (S.seedWk !== wk || S.seed == null || (!S.seedManual && S.ver !== 2))) {
    seed = Math.round(book * 100) / 100;
    if (commit) { if (S.seedWk !== wk) S.seedManual = false; S.seed = seed; S.seedWk = wk; S.ver = 2; save(); $('seed').value = S.seed; }
  }
  const sells = lots.filter(l => l.d < day).map(l => ({ l, moc: l.exp <= day }));
  const out = { day, mode, pw, s, k, c0, cash, eq, peak, dd, sc, seed, book, lots, sells, order: null, reason: null, feeR, tN };
  const curWk = weeks.at(-1); out.preview = tN === P.dates.length && curWk.key === wk ? curWk : null;
  if (S.cash == null) { out.reason = '내 계좌의 현금을 먼저 넣으세요'; return out; }
  const n = lots.length;
  if (n >= 7) { out.reason = '보유 7건 — 신규 매수 없음'; return out; }
  if (k === 0) { out.reason = `추세 점수 ${s > 0 ? '+' : ''}${s} — ${E.MODE_KO[mode]} 모드에서 매수 안 함`; return out; }
  if (E.NO_BUY_ON_MOC[mode] && sells.some(x => x.moc)) { out.reason = '천장 모드: 오늘 청산 기한(MOC)인 보유분이 있어 매수 안 함'; return out; }
  const tier = n + 1, p = E.TIERS[mode];
  const B = Math.min(seed * sc * p.w[tier - 1] * k, cash / (1 + feeR));
  const base = c0 * (1 + p.buy[tier - 1]);
  let L = base, capped = false;
  if (E.LIMIT_CAP[mode] && n) { const cap = Math.min(...lots.map(l => l.tp)) * E.TICK; if (cap < L) { L = cap; capped = true; } }
  L = floor2(L);
  const q0 = Math.floor(B / L);
  if (q0 < 1) { out.reason = `예산 ${usd(B)}이 1주 가격보다 작음`; return out; }
  const F = L * E.EXTRA_RANGE, ladder = [{ px: L, qty: q0 }];
  if (tier < 7) {
    const dq = Math.floor((B / F - B / L) / E.EXTRA_DIV);
    if (dq > 0) for (let j = 1; j < E.EXTRA_N; j++) { const pj = floor2(B / (q0 + j * dq)); if (pj >= F) ladder.push({ px: pj, qty: dq }); }
  }
  const days = CFG.days[mode];
  out.order = { tier, w: p.w[tier - 1], B, base, L, capped, F, ladder, tpRate: p.tp[tier - 1], days, expiry: E.nextTradingDays(day, days)[days - 1], buy: p.buy[tier - 1] };
  return out;
}

// ── 화면 ────────────────────────────────────────────────────
function render() {
  renderRecon(); renderLog();
  const o = ctx = compute();
  $('o-orders-h').textContent = `${day.slice(5).replace('-', '/')} (${wd(day)}) 주문`;
  $('o-mode').className = 'chip ' + o.mode; $('o-mode').textContent = E.MODE_KO[o.mode] + ' 모드';
  $('o-why').innerHTML = [
    ['모드 근거', `${o.pw.last} QQQ ${o.pw.close.toFixed(2)} ÷ 중심주가 ${o.pw.center.toFixed(2)} → 이격도 <b>${pct(o.pw.disp)}</b>`],
    ['전일 종가', usd(o.c0)],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('o-preview').innerHTML = o.preview ? `다음 주 모드는 이번 주 마지막 QQQ 종가로 정해집니다. ${o.preview.last} 기준 이격도 ${pct(o.preview.disp)} — 이대로면 다음 주는 <b>${E.MODE_KO[o.preview.mode]} 모드</b>${o.preview.mode !== o.mode ? '로 바뀝니다' : '가 유지됩니다'}.` : '';

  // 주문 줄 (핵심)
  const lines = [];
  for (const { l, moc } of o.sells) lines.push(moc
    ? { side: 'sell', tag: 'MOC 매도', qty: l.qty, px: '시장가(종가)', sub: `${l.d} ${E.MODE_KO[l.mode]} ${l.tier}티어 · 청산 기한` }
    : { side: 'sell', tag: 'LOC 매도', qty: l.qty, cp: l.tp.toFixed(2), px: `${usd(l.tp)} <small>이상</small>`, sub: `${l.d} ${E.MODE_KO[l.mode]} ${l.tier}티어 · 익절` });
  if (o.order) {
    const r = o.order;
    r.ladder.forEach((x, i) => lines.push({ side: 'buy', tag: 'LOC 매수', qty: x.qty, cp: x.px.toFixed(2), px: `${usd(x.px)} <small>이하</small>`, sub: i ? '추가' : `${r.tier}티어 기본`, extra: i > 0 }));
  }
  const extras = lines.filter(x => x.extra).length;
  const row = x => `<div class="oline ${x.side}"><span class="otag">${x.tag}</span><span class="oqty">${x.qty}주</span><span class="opx">${x.px}</span>${
    x.cp ? `<button type="button" class="cpbtn" data-cp="${x.cp}" aria-label="가격 ${x.cp} 복사">복사</button>` : '<span class="cpbtn none"></span>'}<span class="osub">${x.sub}</span></div>`;
  let h = lines.filter(x => !x.extra).map(row).join('');
  if (extras) h += `<details class="oextra"><summary>추가 LOC 매수 ${extras}개 더 보기 (하단 ${usd(o.order.F)})</summary>${lines.filter(x => x.extra).map(row).join('')}</details>`;
  if (!o.order) h += `<div class="oline none"><span class="otag">매수 없음</span><span class="osub">${o.reason}</span></div>`;
  if (!lines.length && !o.order) h = `<div class="oline none"><span class="otag">주문 없음</span><span class="osub">${o.reason}</span></div>`;
  $('o-lines').innerHTML = h;
  for (const b of $('o-lines').querySelectorAll('[data-cp]')) b.onclick = () => copyText(b.dataset.cp, b);

  // 근거: 매수
  if (o.order) {
    const r = o.order;
    $('o-buy').innerHTML = `<h3 class="sub">매수 근거</h3><dl class="kv">
      <dt>티어</dt><dd>${r.tier}티어 · 시드의 ${(r.w * o.k * o.sc * 100).toFixed(1)}% (티어 ${(r.w * 100).toFixed(0)}% × 투입 ${(o.sc * 100).toFixed(0)}%${o.k !== 1 ? ' × ' + o.k : ''})</dd>
      <dt>예산</dt><dd>${usd(r.B)} (시드 ${usd(o.seed, 0)})</dd>
      <dt>지정가</dt><dd>전일 종가 ${pct(r.buy, 1)}${r.capped ? ' → 보유분 최저 익절가 아래로 제한' : ''} · 추가 LOC는 하단 ${usd(r.F)}까지</dd>
      <dt>체결되면</dt><dd>익절 체결가 ${pct(r.tpRate, 1)} LOC · 기한 ${r.expiry} (${wd(r.expiry)}) MOC</dd></dl>`;
  } else $('o-buy').innerHTML = '';
  $('o-sell').innerHTML = o.sells.length ? `<h3 class="sub">매도 근거</h3><p class="note" style="margin-top:0">보유분마다 익절가 이상이면 LOC로 팔고, 청산 기한일에는 MOC로 판다.</p>` : '';

  // 알림
  const warn = [];
  if (pendingIdx() >= 0) warn.push('위의 체결 확인을 먼저 처리하면 이 주문이 그 결과에 맞게 바뀝니다.');
  if (o.preview && o.preview.mode !== o.mode) warn.push(`다음 주는 ${E.MODE_KO[o.preview.mode]} 모드로 바뀔 예정입니다 (이번 주 마지막 종가로 확정).`);
  if (o.order && !E.LIMIT_CAP[o.mode] && o.lots.some(l => l.tp <= o.order.L)) warn.push('중간 모드: 매수 지정가가 일부 보유분 익절가 이상입니다. 증권사가 같은 종가에 사고파는 주문을 막으면 매수 수량을 매도 수량만큼 줄여 넣으세요.');
  if ((Date.now() - Date.parse(last + 'T21:00:00Z')) / 864e5 > 4) warn.push(`시세가 오래됐습니다 (마지막 종가 ${last}). 자동 갱신이 멈췄는지 확인하세요.`);
  $('o-warn').textContent = warn.join(' ');

  // 계좌 요약
  $('seed-hint').textContent = `새 주 첫 접속 때 현금 + 보유 매수원가(지금 ${usd(o.book, 0)})로 자동 고정`;
  $('acct-sum').innerHTML = S.cash == null ? '<dt>안내</dt><dd>현금을 넣으면 주문이 계산됩니다. 처음이면 계좌 전체 금액을 현금으로 넣으세요.</dd>' : [
    ['평가액', `${usd(o.eq, 0)} (현금 ${usd(o.cash, 0)} + 보유 ${usd(o.eq - o.cash, 0)})`],
    ['계좌 낙폭', `${(o.dd * 100).toFixed(1)}% (전고점 ${usd(o.peak, 0)})`],
    ['투입 비중', `<b>${(o.sc * 100).toFixed(0)}%</b> = 0.9 × max(40%, 1 + 2 × 낙폭)`],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

  // 보유 건
  $('lots-sub').textContent = `${o.lots.length}/7건`;
  $('lots').innerHTML = o.lots.length ? `<table><thead><tr><th>매수일</th><th>모드·티어</th><th>수량</th><th>체결가</th><th>익절가</th><th>기한</th><th>현재</th><th></th></tr></thead><tbody>${
    o.lots.map((l, i) => `<tr><td>${l.d}</td><td>${E.MODE_KO[l.mode]} ${l.tier}</td><td>${l.qty}</td><td>${usd(l.px)}</td><td>${usd(l.tp)}</td><td>${l.exp}</td><td class="${o.c0 >= l.px ? 'pos' : 'neg'}">${pct(o.c0 / l.px - 1)}</td><td><button type="button" class="btn sm" data-sell="${l.id}">매도됨</button> <button type="button" class="btn sm" data-edit="${l.id}">수정</button> <button type="button" class="btn sm ghost" data-del="${l.id}" aria-label="삭제">✕</button></td></tr>`).join('')
  }</tbody></table>` : '<p class="note" style="margin-top:0">기록된 보유분이 없습니다.</p>';
  for (const b of document.querySelectorAll('[data-sell]')) b.onclick = () => sellLot(b.dataset.sell);
  for (const b of document.querySelectorAll('[data-edit]')) b.onclick = () => editOpen(b.dataset.edit);
  for (const b of document.querySelectorAll('[data-del]')) b.onclick = () => { if (confirm('이 보유 건을 지울까요? (현금은 그대로)')) { const l = S.lots.find(x => x.id === b.dataset.del); checkpoint(`보유 건 삭제 ${l.d} ${l.qty}주`); logAdd(NEXT, `보유 건 삭제 ${l.d} ${E.MODE_KO[l.mode]} ${l.tier}티어 ${l.qty}주`); S.lots = S.lots.filter(x => x.id !== l.id); save(); render(); } };
  fillMt(); fillHint();
}

// ── 체결 기록 ───────────────────────────────────────────────
function fillMt() {
  const d = $('b-date').value, i = P.dates.indexOf(d), sn = { mode: i > 0 ? P._wm.modes[i] : ctx.mode }, n = S.lots.length;
  const opts = [];
  for (const m of ['bottom', 'middle', 'top']) opts.push(`<option value="${m}|${n + 1}"${sn.mode === m ? ' selected' : ''}>${E.MODE_KO[m]} ${n + 1}티어</option>`);
  $('b-mt').innerHTML = opts.join('');
}
function fillHint() {
  const d = $('b-date').value, c = +$('b-close').value, o = ctx.order;
  if (!c || !o || d !== day) { $('b-hint').textContent = d === day ? '넣으면 체결 수량을 계산' : '오늘 주문일이 아니면 수량을 직접 넣으세요'; return; }
  const q = o.ladder.filter(x => x.px >= c).reduce((a, x) => a + x.qty, 0);
  $('b-hint').textContent = q ? `지정가 ≥ 종가인 주문 ${q}주 체결` : '체결 없음 (종가가 지정가보다 높음)';
  if (q) $('b-qty').value = q;
}
function addLot() {
  const d = $('b-date').value, px = +$('b-close').value, qty = Math.floor(+$('b-qty').value);
  if (!d || !(px > 0) || !(qty > 0)) { toast('체결일, 종가, 수량을 넣으세요'); return; }
  if (S.lots.length >= 7) { toast('보유는 최대 7건입니다'); return; }
  const [mode, tier] = $('b-mt').value.split('|'), p = E.TIERS[mode], days = CFG.days[mode];
  const feeR = (S.fee ?? 0.05) / 100, cost = qty * px * (1 + feeR);
  const lot = { id: Date.now().toString(36), d, mode, tier: +tier, qty, px, cost, tp: ceil2(px * (1 + p.tp[tier - 1])), exp: E.nextTradingDays(d, days)[days - 1] };
  checkpoint(`매수 기록 ${d} ${qty}주`); logAdd(d, `매수 ${E.MODE_KO[mode]} ${tier}티어 ${qty}주 @ ${usd(px)} (직접 기록)`);
  S.lots.push(lot); S.cash = Math.round(((S.cash ?? 0) - cost) * 100) / 100; $('cash').value = S.cash;
  save(); $('b-close').value = ''; $('b-qty').value = ''; $('addlot').open = false;
  toast(`${E.MODE_KO[mode]} ${tier}티어 ${qty}주 기록 · 익절 ${usd(lot.tp)} · 기한 ${lot.exp}`);
  render();
}
function sellLot(id) {
  const l = S.lots.find(x => x.id === id); if (!l) return;
  const def = l.exp <= day ? P.usd.at(-1) : l.tp;
  const v = prompt(`${l.d} ${E.MODE_KO[l.mode]} ${l.tier}티어 ${l.qty}주 매도 체결가`, def.toFixed(2));
  if (v == null) return; const px = +v; if (!(px > 0)) { toast('체결가를 확인하세요'); return; }
  const feeR = (S.fee ?? 0.05) / 100, proceeds = l.qty * px * (1 - feeR);
  checkpoint(`매도 기록 ${l.d} ${l.qty}주`); logAdd(NEXT, `매도 ${l.d} ${E.MODE_KO[l.mode]} ${l.tier}티어 ${l.qty}주 @ ${usd(px)} · ${pct(px / l.px - 1)} (직접 기록)`);
  S.lots = S.lots.filter(x => x.id !== id); S.cash = Math.round(((S.cash ?? 0) + proceeds) * 100) / 100; $('cash').value = S.cash;
  save(); toast(`매도 기록 · 손익 ${usd(proceeds - l.cost)} (${pct(px / l.px - 1)})`); render();
}

// ── 종가로 체결 추정 → 확인 후 반영 ───────────────────────────
function pendingIdx() {
  if (S.cash == null || !S.through) return -1;
  return P.dates.findIndex(d => d > S.through);
}
function estimate(i) {
  const o = compute(i), c = P.usd[i], feeR = o.feeR;
  const sells = o.sells.filter(x => x.moc || c >= x.l.tp).map(x => ({ ...x, px: c }));
  let cash = o.cash + sells.reduce((a, x) => a + x.l.qty * c * (1 - feeR), 0);
  let qty = o.order ? o.order.ladder.filter(x => x.px >= c).reduce((a, x) => a + x.qty, 0) : 0;
  while (qty > 0 && qty * c * (1 + feeR) > cash + 1e-9) qty--;
  return { o, c, sells, qty };
}
function renderRecon() {
  const i = pendingIdx(), el = $('recon');
  if (i < 0) { el.hidden = true; return; }
  const d = P.dates[i], e = estimate(i), more = P.dates.length - 1 - i;
  const rows = [];
  for (const x of e.sells) rows.push(`<div class="oline sell"><span class="otag">${x.moc ? 'MOC 매도' : 'LOC 매도'}</span><span class="oqty">${x.l.qty}주</span><span class="opx">${usd(e.c)}</span><span class="osub">${x.l.d} ${E.MODE_KO[x.l.mode]} ${x.l.tier}티어 · ${pct(e.c / x.l.px - 1)}</span></div>`);
  if (e.qty) rows.push(`<div class="oline buy"><span class="otag">LOC 매수</span><span class="oqty">${e.qty}주</span><span class="opx">${usd(e.c)}</span><span class="osub">${E.MODE_KO[e.o.mode]} ${e.o.order.tier}티어 · 익절 ${usd(ceil2(e.c * (1 + e.o.order.tpRate)))} · 기한 ${e.o.order.expiry}</span></div>`);
  const why = e.o.order ? (e.qty ? '' : `매수: 종가 ${usd(e.c)}가 지정가 ${usd(e.o.order.L)}보다 높아 체결 없음`) : `매수 없음 (${e.o.reason})`;
  $('recon-h').textContent = `${d.slice(5).replace('-', '/')} (${wd(d)}) 체결 확인`;
  $('recon-body').innerHTML = `<p class="note" style="margin-top:0">종가 ${usd(e.c)} 기준으로 그날 주문을 맞춰 본 결과입니다${more ? ` · 뒤에 ${more}일 더 남음` : ''}.</p>`
    + (rows.length ? rows.join('') : '<div class="oline none"><span class="otag">체결 없음</span><span class="osub">팔거나 산 것이 없습니다</span></div>')
    + (why && rows.length ? `<p class="note">${why}</p>` : (why ? `<p class="note">${why}</p>` : ''));
  el.hidden = false;
  $('recon-ok').onclick = () => applyEstimate(i);
  $('recon-skip').onclick = () => { checkpoint(`${d} 체결 건너뜀`); logAdd(d, '체결 확인 건너뜀 (직접 처리)'); S.through = d; save(); render(); };
}
function applyEstimate(i) {
  const d = P.dates[i], e = estimate(i), feeR = e.o.feeR;
  checkpoint(`${d} 체결 반영`);
  for (const x of e.sells) {
    S.lots = S.lots.filter(l => l.id !== x.l.id); S.cash += x.l.qty * e.c * (1 - feeR);
    logAdd(d, `${x.moc ? 'MOC' : 'LOC'} 매도 ${x.l.d} ${E.MODE_KO[x.l.mode]} ${x.l.tier}티어 ${x.l.qty}주 @ ${usd(e.c)} · ${pct(e.c / x.l.px - 1)}`);
  }
  if (e.qty) {
    const r = e.o.order, cost = e.qty * e.c * (1 + feeR);
    S.lots.push({ id: Date.now().toString(36) + i, d, mode: e.o.mode, tier: r.tier, qty: e.qty, px: e.c, cost, tp: ceil2(e.c * (1 + r.tpRate)), exp: r.expiry });
    S.cash -= cost;
    logAdd(d, `LOC 매수 ${E.MODE_KO[e.o.mode]} ${r.tier}티어 ${e.qty}주 @ ${usd(e.c)}`);
  }
  if (!e.sells.length && !e.qty) logAdd(d, '체결 없음');
  S.cash = Math.round(S.cash * 100) / 100; S.through = d; save(); syncInputs();
  toast(`${d} 반영 완료`); render();
}

// ── 보유 건 수정 ────────────────────────────────────────────
function editOpen(id) {
  const l = S.lots.find(x => x.id === id); if (!l) return;
  $('e-id').value = id; $('e-d').value = l.d; $('e-mode').value = l.mode; $('e-tier').value = l.tier;
  $('e-qty').value = l.qty; $('e-px').value = l.px; $('e-tp').value = l.tp; $('e-exp').value = l.exp;
  $('editlot').hidden = false; $('editlot').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function editSave() {
  const l = S.lots.find(x => x.id === $('e-id').value); if (!l) return;
  const v = { d: $('e-d').value, mode: $('e-mode').value, tier: +$('e-tier').value, qty: Math.floor(+$('e-qty').value), px: +$('e-px').value, tp: +$('e-tp').value, exp: $('e-exp').value };
  if (!v.d || !v.exp || !(v.qty > 0) || !(v.px > 0) || !(v.tp > 0)) { toast('값을 확인하세요'); return; }
  checkpoint(`보유 건 수정 ${l.d} ${l.qty}주`);
  const ch = Object.keys(v).filter(k => String(v[k]) !== String(l[k])).map(k => `${{ d: '매수일', mode: '모드', tier: '티어', qty: '수량', px: '체결가', tp: '익절가', exp: '기한' }[k]} ${k === 'mode' ? E.MODE_KO[l[k]] + '→' + E.MODE_KO[v[k]] : l[k] + '→' + v[k]}`);
  Object.assign(l, v, { cost: v.qty * v.px * (1 + (S.fee ?? 0.05) / 100) });
  logAdd(NEXT, `보유 건 수정 · ${ch.join(', ') || '변경 없음'}`);
  save(); $('editlot').hidden = true; toast('수정했습니다 (현금은 그대로)'); render();
}
function retier() {
  // 모드·티어를 바꿀 때 익절가·기한을 규칙대로 다시 채워 주는 도우미
  const m = $('e-mode').value, t = +$('e-tier').value, px = +$('e-px').value, d = $('e-d').value;
  if (px > 0) $('e-tp').value = ceil2(px * (1 + E.TIERS[m].tp[t - 1]));
  if (d) $('e-exp').value = E.nextTradingDays(d, CFG.days[m])[CFG.days[m] - 1];
}

// ── 기록 ────────────────────────────────────────────────────
function renderLog() {
  const L = S.log || [];
  $('log').innerHTML = L.length ? `<ul class="loglist">${L.slice(0, 20).map(x => `<li><span>${x.d}</span>${x.text}</li>`).join('')}</ul>` : '<p class="note" style="margin-top:0">아직 기록이 없습니다.</p>';
  const u = (S.undo || []).at(-1);
  $('undo').disabled = !u; $('undo').textContent = u ? `되돌리기: ${u.label}` : '되돌릴 작업 없음';
}

// ── 주문 복사 ───────────────────────────────────────────────
async function copyText(t, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(t); ok = true; } catch {
    // 클립보드 API가 막힌 브라우저: 임시 입력칸으로 복사
    const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } ta.remove();
  }
  if (ok) { toast(`${t} 복사됨`); if (btn) { btn.textContent = '✓'; btn.classList.add('done'); setTimeout(() => { btn.textContent = '복사'; btn.classList.remove('done'); }, 1500); } }
  else toast('복사하지 못했습니다');
}

let tt;
function toast(m) {
  let el = $('toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = m; el.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('on'), 2600);
}

main().catch(e => { $('asof').textContent = '데이터를 불러오지 못했습니다: ' + e.message; console.error(e); });
