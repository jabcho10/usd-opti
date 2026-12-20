import * as E from './engine.js?v=202612202154';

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
const blank = () => ({ ver: 2, cash: null, peak: null, seed: null, seedWk: null, seedManual: false, fee: 0.05, lots: [], snaps: {} });
let S;
function load() { try { S = { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { S = blank(); } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* 저장 불가 */ } }

let P, last, day, ctx;

async function main() {
  load();
  const txt = await fetch('data/prices.csv?v=' + Date.now()).then(r => r.text());
  P = E.parsePrices(txt);
  P._wm = E.weeklyModes(P.dates, P.qqq);
  last = P.dates.at(-1);
  day = E.nextTradingDays(last, 1)[0];
  $('asof').innerHTML = `마지막 종가 <b>${last}</b> (${wd(last)}) · USD $${P.usd.at(-1).toFixed(2)} · QQQ $${P.qqq.at(-1).toFixed(2)}`;
  for (const id of ['cash', 'peak', 'seed', 'fee']) {
    if (S[id] != null) $(id).value = S[id];
    // 입력 중간값(6 → 60 → 600…)이 저장되지 않게, 입력을 마쳤을 때(change)만 반영
    $(id).addEventListener('change', () => {
      const v = $(id).value; S[id] = v === '' ? null : +v;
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
  $('copy').addEventListener('click', copyOrders);
  $('exp').addEventListener('click', async () => { $('bak').value = JSON.stringify(S); try { await navigator.clipboard.writeText($('bak').value); toast('백업을 복사했습니다'); } catch { $('bak').select(); toast('아래 상자의 내용을 복사하세요'); } });
  $('imp').addEventListener('click', () => { try { const o = JSON.parse($('bak').value); if (!Array.isArray(o.lots)) throw 0; S = { ...blank(), ...o }; save(); location.reload(); } catch { toast('백업 형식이 아닙니다'); } });
  $('reset').addEventListener('click', () => { if (confirm('계좌와 보유 건을 모두 지울까요?')) { S = blank(); save(); location.reload(); } });
  render();
}

// ── 주문 계산 ────────────────────────────────────────────────
function compute() {
  const { weeks } = P._wm, tN = P.dates.length, c0 = P.usd[tN - 1];
  const wk = E.weekKey(day), pw = weeks.filter(w => w.key < wk).at(-1), mode = pw.mode;
  const s = E.trendScore(P.usd, tN), k = E.multiplier(mode, s, CFG.trend);
  const feeR = (S.fee ?? 0.05) / 100;
  const lots = S.lots.slice().sort((a, b) => a.d.localeCompare(b.d));
  const held = lots.reduce((a, l) => a + l.qty * c0, 0);
  const cash = S.cash ?? 0, eq = cash + held;
  // 전고점은 평가액이 넘으면 따라 올린다
  if (S.cash != null && (S.peak == null || eq > S.peak)) { S.peak = Math.round(eq * 100) / 100; save(); $('peak').value = S.peak; }
  const peak = S.peak ?? eq, dd = peak > 0 ? Math.min(0, eq / peak - 1) : 0, sc = E.ddScale(dd);
  // 주간 시드 = 현금 + 보유 매수원가 (실현 손익만 반영), 주가 바뀌면 새로 고정
  const book = cash + lots.reduce((a, l) => a + l.cost, 0);
  // 새 주가 시작됐거나, 직접 넣은 값이 아니면서 비어 있거나 예전 방식(v1)으로 저장된 시드면 다시 고정
  if (S.cash != null && (S.seedWk !== wk || S.seed == null || (!S.seedManual && S.ver !== 2))) {
    if (S.seedWk !== wk) S.seedManual = false;
    S.seed = Math.round(book * 100) / 100; S.seedWk = wk; S.ver = 2; save(); $('seed').value = S.seed;
  }
  const seed = S.seed ?? book;
  const sells = lots.filter(l => l.d < day).map(l => ({ l, moc: l.exp === day }));
  const out = { mode, pw, s, k, c0, cash, eq, peak, dd, sc, seed, book, lots, sells, order: null, reason: null, feeR, tN };
  const curWk = weeks.at(-1); out.preview = curWk.key === wk ? curWk : null;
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
  // 그날 체결 기록에 쓸 모드·티어 스냅숏
  S.snaps[day] = { mode, tier, tpRate: out.order.tpRate, days };
  for (const d of Object.keys(S.snaps)) if (d < P.dates.at(-30)) delete S.snaps[d];
  save();
  return out;
}

// ── 화면 ────────────────────────────────────────────────────
function render() {
  const o = ctx = compute();
  $('o-orders-h').textContent = `${day.slice(5).replace('-', '/')} (${wd(day)}) 주문`;
  $('o-mode').className = 'chip ' + o.mode; $('o-mode').textContent = E.MODE_KO[o.mode] + ' 모드';
  $('o-why').innerHTML = [
    ['모드 근거', `${o.pw.last} QQQ ${o.pw.close.toFixed(2)} ÷ 중심주가 ${o.pw.center.toFixed(2)} → 이격도 <b>${pct(o.pw.disp)}</b>`],
    ['추세 점수', `<b>${o.s > 0 ? '+' : ''}${o.s}</b> (${last} 종가까지) → 배수 <b>${o.k}</b>`],
    ['전일 종가', usd(o.c0)],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('o-preview').innerHTML = o.preview ? `다음 주 모드는 이번 주 마지막 QQQ 종가로 정해집니다. ${o.preview.last} 기준 이격도 ${pct(o.preview.disp)} — 이대로면 다음 주는 <b>${E.MODE_KO[o.preview.mode]} 모드</b>${o.preview.mode !== o.mode ? '로 바뀝니다' : '가 유지됩니다'}.` : '';

  // 주문 줄 (핵심)
  const lines = [];
  for (const { l, moc } of o.sells) lines.push(moc
    ? { side: 'sell', tag: 'MOC 매도', qty: l.qty, px: '시장가(종가)', sub: `${l.d} ${E.MODE_KO[l.mode]} ${l.tier}티어 · 청산 기한` }
    : { side: 'sell', tag: 'LOC 매도', qty: l.qty, px: `${usd(l.tp)} 이상`, sub: `${l.d} ${E.MODE_KO[l.mode]} ${l.tier}티어 · 익절` });
  if (o.order) {
    const r = o.order;
    r.ladder.forEach((x, i) => lines.push({ side: 'buy', tag: 'LOC 매수', qty: x.qty, px: `${usd(x.px)} 이하`, sub: i ? '추가' : `${r.tier}티어 기본`, extra: i > 0 }));
  }
  const extras = lines.filter(x => x.extra).length;
  const row = x => `<div class="oline ${x.side}"><span class="otag">${x.tag}</span><span class="oqty">${x.qty}주</span><span class="opx">${x.px}</span><span class="osub">${x.sub}</span></div>`;
  let h = lines.filter(x => !x.extra).map(row).join('');
  if (extras) h += `<details class="oextra"><summary>추가 LOC 매수 ${extras}개 더 보기 (하단 ${usd(o.order.F)})</summary>${lines.filter(x => x.extra).map(row).join('')}</details>`;
  if (!o.order) h += `<div class="oline none"><span class="otag">매수 없음</span><span class="osub">${o.reason}</span></div>`;
  if (!lines.length && !o.order) h = `<div class="oline none"><span class="otag">주문 없음</span><span class="osub">${o.reason}</span></div>`;
  $('o-lines').innerHTML = h;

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

  // 계좌 요약
  $('seed-hint').textContent = `새 주 첫 접속 때 현금 + 보유 매수원가(지금 ${usd(o.book, 0)})로 자동 고정`;
  $('acct-sum').innerHTML = S.cash == null ? '<dt>안내</dt><dd>현금을 넣으면 주문이 계산됩니다. 처음이면 계좌 전체 금액을 현금으로 넣으세요.</dd>' : [
    ['평가액', `${usd(o.eq, 0)} (현금 ${usd(o.cash, 0)} + 보유 ${usd(o.eq - o.cash, 0)})`],
    ['계좌 낙폭', `${(o.dd * 100).toFixed(1)}% (전고점 ${usd(o.peak, 0)})`],
    ['투입 비중', `<b>${(o.sc * 100).toFixed(0)}%</b> = max(40%, 1 + 2 × 낙폭)`],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

  // 보유 건
  $('lots-sub').textContent = `${o.lots.length}/7건`;
  $('lots').innerHTML = o.lots.length ? `<table><thead><tr><th>매수일</th><th>모드·티어</th><th>수량</th><th>체결가</th><th>익절가</th><th>기한</th><th>현재</th><th></th></tr></thead><tbody>${
    o.lots.map((l, i) => `<tr><td>${l.d}</td><td>${E.MODE_KO[l.mode]} ${l.tier}</td><td>${l.qty}</td><td>${usd(l.px)}</td><td>${usd(l.tp)}</td><td>${l.exp}</td><td class="${o.c0 >= l.px ? 'pos' : 'neg'}">${pct(o.c0 / l.px - 1)}</td><td><button type="button" class="btn sm" data-sell="${l.id}">매도됨</button> <button type="button" class="btn sm ghost" data-del="${l.id}" aria-label="삭제">✕</button></td></tr>`).join('')
  }</tbody></table>` : '<p class="note" style="margin-top:0">기록된 보유분이 없습니다.</p>';
  for (const b of document.querySelectorAll('[data-sell]')) b.onclick = () => sellLot(b.dataset.sell);
  for (const b of document.querySelectorAll('[data-del]')) b.onclick = () => { if (confirm('이 보유 건을 지울까요? (현금은 그대로)')) { S.lots = S.lots.filter(l => l.id !== b.dataset.del); save(); render(); } };
  fillMt(); fillHint();
}

// ── 체결 기록 ───────────────────────────────────────────────
function fillMt() {
  const d = $('b-date').value, sn = S.snaps[d], n = S.lots.length;
  const opts = [];
  for (const m of ['bottom', 'middle', 'top']) opts.push(`<option value="${m}|${n + 1}"${sn ? (sn.mode === m ? ' selected' : '') : (ctx.mode === m ? ' selected' : '')}>${E.MODE_KO[m]} ${n + 1}티어</option>`);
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
  S.lots = S.lots.filter(x => x.id !== id); S.cash = Math.round(((S.cash ?? 0) + proceeds) * 100) / 100; $('cash').value = S.cash;
  save(); toast(`매도 기록 · 손익 ${usd(proceeds - l.cost)} (${pct(px / l.px - 1)})`); render();
}

// ── 주문 복사 ───────────────────────────────────────────────
async function copyOrders() {
  const o = ctx, L = [`[USD ${day}(${wd(day)}) 주문] ${E.MODE_KO[o.mode]} 모드 · 추세 ${o.s > 0 ? '+' : ''}${o.s}`];
  for (const { l, moc } of o.sells) L.push(moc ? `매도 MOC ${l.qty}주 (${l.d} ${E.MODE_KO[l.mode]}${l.tier})` : `매도 LOC ${l.qty}주 @ ${l.tp.toFixed(2)} 이상`);
  if (o.order) for (const x of o.order.ladder) L.push(`매수 LOC ${x.qty}주 @ ${x.px.toFixed(2)} 이하`);
  else L.push(`매수 없음 — ${o.reason}`);
  const t = L.join('\n');
  try { await navigator.clipboard.writeText(t); toast('주문을 복사했습니다'); } catch { $('bak').value = t; toast('아래 백업 상자에 주문을 넣었습니다'); }
}

let tt;
function toast(m) {
  let el = $('toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = m; el.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('on'), 2600);
}

main().catch(e => { $('asof').textContent = '데이터를 불러오지 못했습니다: ' + e.message; console.error(e); });
