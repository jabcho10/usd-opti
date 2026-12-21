"""USD 중심주가 + 단기 추세 점수 매매법 — 기준 백테스트 (Python).

브라우저 엔진(docs/engine.js)과 같은 로직이다. 결과 일치 확인용 기준 구현.

  python backtest.py                      # 최종안, 2007-03 시작
  python backtest.py --variant original   # 원안 (추세 점수 없음, 중간 50일·천장 7일)
  python backtest.py --start 2016-01-01 --top-days 6 --yearly
"""
import argparse
import csv
import math
from datetime import date, timedelta

# ── 파라미터 ─────────────────────────────────────────────────────────
TIERS = {
    #       시드 비중 (1~7티어)                         매수목표          익절률
    "bottom": dict(w=[.07, .11, .22, .22, .16, .11, .11], buy=[.04] * 7, tp=[.04] * 7),
    "middle": dict(w=[.07, .11, .11, .20, .20, .20, .11], buy=[.02] * 7, tp=[.005] * 7),
    "top":    dict(w=[.07, .11, .22, .22, .16, .11, .11], buy=[-.007] + [.02] * 6, tp=[.008] + [.025] * 6),
}
# 지정가 제한(전일 보유분 최저 익절가 미만) 적용 모드, MOC 기한일 매수 금지 모드
LIMIT_CAP = {"bottom": True, "middle": False, "top": True}
NO_BUY_ON_MOC = {"bottom": False, "middle": False, "top": True}

VARIANTS = {
    # 최종안 (2026-12-22): 추세 점수 없음 + 기한 30/3/4 + 계좌 낙폭 비례 투입 × 0.9 + 주간 시드 갱신 + 현금 이자(과거 단기금리)
    "final":    dict(trend=False, days={"bottom": 30, "middle": 3, "top": 4}, scale="dd", scale_mul=0.9, cash_rate="hist", seed_every="W"),
    # 추세판: 직전 최종안 (추세 점수 + 30/3/4 + 낙폭 비례 × 1.0)
    "trend":    dict(trend=True,  days={"bottom": 30, "middle": 3, "top": 4}, scale="dd", scale_mul=1.0, cash_rate="hist", seed_every="W"),
    # 이전안: 추세 점수 + 50/10/5, 전액 투입
    "prev":     dict(trend=True,  days={"bottom": 50, "middle": 10, "top": 5}, scale=1.0, cash_rate=0.0, seed_every="D"),
    # 원안: 추세 점수 없음, 50/50/7, 전액 투입
    "original": dict(trend=False, days={"bottom": 50, "middle": 50, "top": 7}, scale=1.0, cash_rate=0.0, seed_every="D"),
}
# 연평균 미국 3개월 국채 금리 근사 (현금 RP 이자 대용). 2025~2026은 추정치
HIST_RATE = {2007: .044, 2008: .014, 2009: .0015, 2010: .0014, 2011: .0005, 2012: .0009, 2013: .0006, 2014: .0003,
             2015: .0005, 2016: .0032, 2017: .0093, 2018: .0194, 2019: .0206, 2020: .0036, 2021: .0005, 2022: .0202,
             2023: .0507, 2024: .0497, 2025: .041, 2026: .036}

FEE = 0.0005        # 매수·매도 각 0.05%
SEC = 0.0000278     # 매도 SEC 0.00278%
TICK = 0.9999       # −$0.01 지정가 제한의 비율 대체 (수정주가가 $1 미만인 구간 대응)
EXTRA_RANGE = 0.8   # 추가 주문 하단 −20%
EXTRA_DIV = 5       # FIXODC 설정값
EXTRA_N = 50        # 후보 개수


def load_prices(path="docs/data/prices.csv"):
    rows = []
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            rows.append((date.fromisoformat(r["date"]), float(r["usd"]), float(r["qqq"])))
    return rows


def center_price(d):
    x = (d.year - 2016) * 12 + (d.month - 1)
    return 100.31 * 1.0132 ** x


def mode_of(disp):
    if disp < 0.05:
        return "bottom"
    if disp <= 0.15:
        return "middle"
    return "top"


def week_key(d):
    """금요일에 끝나는 주의 금요일 날짜."""
    return d + timedelta(days=(4 - d.weekday()) % 7)


def weekly_modes(dates, qqq):
    """각 거래일의 모드(직전 완료 주 기준)와 주간 이격도 목록."""
    weeks = []  # (week_key, last_date, close, disparity)
    for d, q in zip(dates, qqq):
        k = week_key(d)
        if weeks and weeks[-1][0] == k:
            weeks[-1] = (k, d, q, None)
        else:
            weeks.append((k, d, q, None))
    weeks = [(k, d, q, q / center_price(d) - 1) for k, d, q, _ in weeks]
    idx = {k: i for i, (k, *_) in enumerate(weeks)}
    modes = []
    for d in dates:
        i = idx[week_key(d)]
        modes.append(mode_of(weeks[i - 1][3]) if i > 0 else None)
    return modes, weeks


def trend_score(c, t):
    """전일까지 최근 4일 종가를 각각 4일 전 종가와 비교한 합."""
    s = 0
    for k in range(4):
        a, b = c[t - 1 - k], c[t - 5 - k]
        s += (a > b) - (a < b)
    if s in (3, -3):
        s = 4 if s > 0 else -4
    elif s in (1, -1):
        s = 0
    return s


def multiplier(mode, s, trend):
    if not trend:
        return 1.0
    if mode == "bottom":
        return 0.0 if s == -4 else 1.0
    if s == -4:
        return 1.5
    if s == -2:
        return 0.0
    return 1.0


def period_key(d, every):
    if every == "W":
        return week_key(d)
    if every == "M":
        return (d.year, d.month)
    if every == "Q":
        return (d.year, (d.month - 1) // 3)
    if every == "Y":
        return d.year
    return d


def run(prices, start="2007-03-01", end=None, variant="final", days=None,
        capital=10000.0, fee=FEE, first_week_top=True, scale=None, cash_rate=None, seed_every=None):
    cfg = dict(VARIANTS[variant])
    cfg["days"] = dict(cfg["days"], **(days or {}))
    for k, v in (("scale", scale), ("cash_rate", cash_rate), ("seed_every", seed_every)):
        if v is not None:
            cfg[k] = v
    scale, cash_rate, every = cfg["scale"], cfg["cash_rate"], cfg["seed_every"]

    def daily_rate(d):
        r = HIST_RATE.get(d.year, .036) if cash_rate == "hist" else cash_rate
        return (1 + r) ** (1 / 252) - 1
    dates = [p[0] for p in prices]
    usd = [p[1] for p in prices]
    qqq = [p[2] for p in prices]
    modes, weeks = weekly_modes(dates, qqq)

    s0 = date.fromisoformat(start)
    i0 = next(i for i, d in enumerate(dates) if d >= s0)
    i1 = len(dates) - 1 if end is None else max(i for i, d in enumerate(dates) if d <= date.fromisoformat(end))
    first_wk = week_key(dates[i0])

    cash = seed = order_seed = capital
    peak_eq = last_eq = capital
    lots = []        # 보유 매수 건
    trades = []      # 청산 기록
    buys = []
    equity = []
    for t in range(i0, i1 + 1):
        d, c = dates[t], usd[t]
        mode = modes[t]
        if mode is None or (first_week_top and week_key(d) == first_wk):
            mode = "top"
        # ── 주문 계산 (전일 마감 상태 기준) ─────────────────
        n_prev = len(lots)
        order = None
        s = trend_score(usd, t) if t >= 8 else 0
        k = multiplier(mode, s, cfg["trend"])
        if n_prev < 7 and k > 0:
            tier = n_prev + 1
            p = TIERS[mode]
            sc = cfg.get("scale_mul", 1.0) * max(0.4, 1 + 2 * (last_eq / peak_eq - 1)) if scale == "dd" else scale
            B = min(order_seed * sc * p["w"][tier - 1] * k, cash)
            L = usd[t - 1] * (1 + p["buy"][tier - 1])
            skip = False
            if LIMIT_CAP[mode] and lots:
                L = min(L, min(l["tp"] for l in lots) * TICK)
            if NO_BUY_ON_MOC[mode] and any(l["exp"] == t for l in lots):
                skip = True
            if not skip and B > 0 and L > 0:
                order = dict(tier=tier, B=B, L=L, k=k, s=s)
        # ── 체결 판정: 기존 보유분 매도 ────────────────────
        realized = 0.0
        keep = []
        for l in lots:
            kind = "MOC" if t == l["exp"] else ("LOC" if c >= l["tp"] else None)
            if kind:
                gross = l["qty"] * c
                proceeds = gross * (1 - fee - SEC)
                pnl = proceeds - l["cost"]
                cash += proceeds
                realized += pnl
                trades.append(dict(buy=l["d"], sell=d, mode=l["mode"], tier=l["tier"], kind=kind,
                                   qty=l["qty"], px=l["px"], out=c, ret=c / l["px"] - 1, pnl=pnl,
                                   hold=t - l["i"]))
            else:
                keep.append(l)
        lots = keep
        # ── 체결 판정: 신규 매수 ─────────────────────────
        if order and c <= order["L"] and order["B"] >= c:
            B, L, tier = order["B"], order["L"], order["tier"]
            F = L * EXTRA_RANGE
            q0 = math.floor(B / L)
            qty = q0
            if tier < 7:
                dq = math.floor((B / F - B / L) / EXTRA_DIV)
                if dq > 0:
                    for j in range(1, EXTRA_N):
                        pj = B / (q0 + j * dq)
                        if pj >= F and pj >= c:
                            qty += dq
            while qty > 0 and qty * c * (1 + fee) > cash + 1e-9:
                qty -= 1
            if qty > 0:
                p = TIERS[mode]
                cost = qty * c * (1 + fee)
                cash -= cost
                lot = dict(i=t, d=d, mode=mode, tier=tier, qty=qty, px=c, cost=cost,
                           tp=c * (1 + p["tp"][tier - 1]), exp=t + cfg["days"][mode],
                           k=order["k"], s=order["s"])
                lots.append(lot)
                buys.append(dict(d=d, mode=mode, tier=tier, qty=qty, px=c, k=order["k"], s=order["s"]))
        if cash_rate and t > i0:
            it = cash * daily_rate(d)
            cash += it
            realized += it
        seed += realized
        if every == "D" or (t + 1 < len(dates) and period_key(dates[t + 1], every) != period_key(d, every)):
            order_seed = seed
        held = sum(l["qty"] for l in lots) * c
        last_eq = cash + held
        peak_eq = max(peak_eq, last_eq)
        equity.append(dict(d=d, eq=cash + held, cash=cash, seed=seed, n=len(lots), mode=mode, usd=c))

    return dict(equity=equity, trades=trades, buys=buys, lots=lots, start=dates[i0], end=dates[i1],
                capital=capital, modes=modes, weeks=weeks, dates=dates, usd=usd, cfg=cfg)


# ── 성과 지표 ─────────────────────────────────────────────────────────
def metrics(res):
    eq = res["equity"]
    cap = res["capital"]
    yrs = ((eq[-1]["d"] - eq[0]["d"]).days + 1) / 365.2425
    cagr = (eq[-1]["eq"] / cap) ** (1 / yrs) - 1
    peak, mdd, mdd_d = cap, 0.0, None
    for e in eq:
        peak = max(peak, e["eq"])
        dd = e["eq"] / peak - 1
        if dd < mdd:
            mdd, mdd_d = dd, e["d"]
    return dict(final=eq[-1]["eq"], cagr=cagr, mdd=mdd, mdd_date=mdd_d,
                calmar=cagr / -mdd if mdd < 0 else None, trades=len(res["trades"]))


def yearly(res):
    out = []
    prev = res["capital"]
    by = {}
    for e in res["equity"]:
        by.setdefault(e["d"].year, []).append(e["eq"])
    for y, vals in by.items():
        peak, mdd = prev, 0.0
        for v in vals:
            peak = max(peak, v)
            mdd = min(mdd, v / peak - 1)
        out.append(dict(year=y, ret=vals[-1] / prev - 1, mdd=mdd))
        prev = vals[-1]
    return out


def buy_hold(prices, start, end=None, capital=10000.0):
    s0 = date.fromisoformat(start)
    pts = [(d, u) for d, u, _ in prices if d >= s0 and (end is None or d <= date.fromisoformat(end))]
    base = pts[0][1]
    eq = [dict(d=d, eq=capital * u / base) for d, u in pts]
    return dict(equity=eq, trades=[], capital=capital)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="docs/data/prices.csv")
    ap.add_argument("--start", default="2007-03-01")
    ap.add_argument("--end")
    ap.add_argument("--variant", default="final", choices=VARIANTS)
    ap.add_argument("--mid-days", type=int)
    ap.add_argument("--top-days", type=int)
    ap.add_argument("--fee", type=float, default=FEE)
    ap.add_argument("--yearly", action="store_true")
    a = ap.parse_args()
    days = {}
    if a.mid_days:
        days["middle"] = a.mid_days
    if a.top_days:
        days["top"] = a.top_days
    prices = load_prices(a.data)
    res = run(prices, a.start, a.end, a.variant, days, fee=a.fee)
    m = metrics(res)
    print(f"{a.variant} {res['start']}~{res['end']}  최종 ${m['final']:,.0f}  CAGR {m['cagr']*100:.1f}%  "
          f"MDD {m['mdd']*100:.1f}% ({m['mdd_date']})  Calmar {m['calmar']:.2f}  청산 {m['trades']}건")
    if a.yearly:
        for y in yearly(res):
            print(f"  {y['year']}  {y['ret']*100:7.1f}%  {y['mdd']*100:6.1f}%")


if __name__ == "__main__":
    main()
