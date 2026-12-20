"""docs/data/prices.csv 에 새 거래일 종가(USD, QQQ)를 이어 붙인다.

여러 출처에서 무조정 종가를 받아 맞춰 본다. 한 곳이 막히거나 늦어도 다른 곳으로 갱신한다.

  1. Yahoo 차트 API (query1 → query2)
  2. Nasdaq 시세 API
  3. yfinance (설치돼 있으면)
  4. Stooq CSV
  5. Tiingo (환경변수 TIINGO_TOKEN 이 있을 때만)

규칙
- 미국 장이 아직 끝나지 않은 오늘 봉은 버린다 (뉴욕 16:20 이후만 인정).
- 날짜·종목마다 출처들의 값을 모아, 서로 0.3% 안에서 가장 많이 맞는 값을 쓴다.
  우선순위는 위 순서. 한 출처만 있으면 그 값을 쓴다.
- 두 종목 모두 값이 있는 날만 붙인다. 기존 행은 고치지 않는다.
- --must : 직전 거래일이 아직 없으면 실패(종료 코드 1) — 마지막 시도에서 알림용.

  python scripts/update_prices.py [--must]
"""
import csv
import json
import os
import sys
import time as _time
import urllib.request
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

PATH = Path(__file__).resolve().parent.parent / "docs" / "data" / "prices.csv"
TICKERS = ("USD", "QQQ")
NY = ZoneInfo("America/New_York")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
HOLIDAYS = {
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
    "2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19", "2028-07-04", "2028-09-04", "2028-11-23", "2028-12-25",
}
TOL = 0.003


def get(url, headers=None, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


# ── 출처별 파서: {날짜: 종가} ───────────────────────────────────
def parse_yahoo(text):
    res = json.loads(text)["chart"]["result"][0]
    off = res["meta"].get("gmtoffset", 0)
    q = res["indicators"]["quote"][0]["close"]
    out = {}
    for ts, c in zip(res.get("timestamp") or [], q):
        if c is not None:
            out[datetime.fromtimestamp(ts + off, tz=timezone.utc).strftime("%Y-%m-%d")] = float(c)
    return out


def parse_nasdaq(text):
    rows = (json.loads(text).get("data") or {}).get("tradesTable", {}).get("rows") or []
    out = {}
    for r in rows:
        m, d, y = r["date"].split("/")
        out[f"{y}-{m}-{d}"] = float(r["close"].replace("$", "").replace(",", ""))
    return out


def parse_stooq(text):
    out = {}
    lines = text.strip().splitlines()
    if not lines or not lines[0].lower().startswith("date"):
        raise ValueError("stooq: " + (lines[0][:60] if lines else "빈 응답"))
    head = [h.strip().lower() for h in lines[0].split(",")]
    ci = head.index("close")
    for ln in lines[1:]:
        p = ln.split(",")
        if len(p) > ci and p[ci] not in ("", "null"):
            out[p[0]] = float(p[ci])
    return out


def parse_tiingo(text):
    return {r["date"][:10]: float(r["close"]) for r in json.loads(text)}


def src_yahoo(t, start):
    p1 = int(datetime.combine(start, time(0), timezone.utc).timestamp())
    p2 = int(_time.time()) + 86400
    err = None
    for host in ("query1", "query2"):
        try:
            return parse_yahoo(get(f"https://{host}.finance.yahoo.com/v8/finance/chart/{t}?period1={p1}&period2={p2}&interval=1d&events=div%2Csplit"))
        except Exception as e:  # noqa: BLE001
            err = e
    raise err


def src_yfinance(t, start):
    import yfinance as yf  # 없으면 ImportError → 건너뜀
    df = yf.download(t, start=start.isoformat(), auto_adjust=False, progress=False, multi_level_index=False)
    return {d.strftime("%Y-%m-%d"): float(v) for d, v in df["Close"].dropna().items()}


def src_nasdaq(t, start):
    url = f"https://api.nasdaq.com/api/quote/{t}/historical?assetclass=etf&fromdate={start}&todate={date.today() + timedelta(days=1)}&limit=60"
    return parse_nasdaq(get(url, {"Accept": "application/json, text/plain, */*", "Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"}))


def src_stooq(t, start):
    url = f"https://stooq.com/q/d/l/?s={t.lower()}.us&i=d&d1={start:%Y%m%d}&d2={date.today() + timedelta(days=1):%Y%m%d}"
    return parse_stooq(get(url))


def src_tiingo(t, start):
    tok = os.environ.get("TIINGO_TOKEN")
    if not tok:
        raise RuntimeError("TIINGO_TOKEN 없음")
    return parse_tiingo(get(f"https://api.tiingo.com/tiingo/daily/{t}/prices?startDate={start}&token={tok}"))


SOURCES = [("yahoo", src_yahoo), ("nasdaq", src_nasdaq), ("yfinance", src_yfinance), ("stooq", src_stooq), ("tiingo", src_tiingo)]


def pick(vals):
    """vals: [(출처, 값)] 우선순위 순. 0.3% 안에서 가장 많이 맞는 값(동률이면 우선순위)."""
    best, n = None, 0
    for _, v in vals:
        k = sum(abs(w / v - 1) <= TOL for _, w in vals)
        if k > n:
            best, n = v, k
    return best, n


def last_session(now):
    """뉴욕 기준으로 이미 끝난 가장 최근 거래일."""
    d = now.date() if now.time() >= time(16, 20) else now.date() - timedelta(days=1)
    while d.weekday() >= 5 or d.isoformat() in HOLIDAYS:
        d -= timedelta(days=1)
    return d.isoformat()


def main(argv):
    rows = list(csv.reader(PATH.open()))
    last = rows[-1][0]
    now = datetime.now(NY)
    want = last_session(now)
    print(f"마지막 행 {last} · 받아야 할 거래일 {want} (뉴욕 {now:%Y-%m-%d %H:%M})")
    if last >= want:
        print("이미 최신")
        return 0
    start = date.fromisoformat(last) - timedelta(days=7)
    got = {t: {} for t in TICKERS}  # t -> 날짜 -> [(출처, 값)]
    for name, fn in SOURCES:
        for t in TICKERS:
            try:
                data = fn(t, start)
                n = 0
                for d, v in data.items():
                    if last < d <= want and v > 0:
                        got[t].setdefault(d, []).append((name, v)); n += 1
                print(f"  {name:8s} {t}: {n}일" + (f" (최근 {max(data)})" if data else ""))
            except Exception as e:  # noqa: BLE001
                print(f"  {name:8s} {t}: 실패 — {type(e).__name__}: {str(e)[:80]}")
        # 우선순위가 높은 두 출처가 이미 맞으면 나머지는 생략
        if all(want in got[t] and pick(got[t][want])[1] >= 2 for t in TICKERS):
            break
    new = []
    for d in sorted(set(got["USD"]) & set(got["QQQ"])):
        u, nu = pick(got["USD"][d])
        q, nq = pick(got["QQQ"][d])
        if len(got["USD"][d]) > 1 and nu < 2 or len(got["QQQ"][d]) > 1 and nq < 2:
            print(f"  ! {d} 출처끼리 0.3% 넘게 다름 — USD {got['USD'][d]} QQQ {got['QQQ'][d]} → 우선순위 값 사용")
        new.append([d, f"{u:.4f}".rstrip("0").rstrip("."), f"{q:.4f}".rstrip("0").rstrip(".")])
        print(f"  {d}: USD {u:.4f} ({nu}곳 일치) · QQQ {q:.4f} ({nq}곳 일치)")
    if new:
        with PATH.open("a", newline="") as f:
            csv.writer(f).writerows(new)
        print("추가:", ", ".join(r[0] for r in new))
    else:
        print("새 거래일 없음")
    if "--must" in argv and (new[-1][0] if new else last) < want:
        print(f"::error::{want} 종가를 아직 어느 출처에서도 받지 못함")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
