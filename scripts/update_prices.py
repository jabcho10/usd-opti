"""docs/data/prices.csv 에 새 거래일 종가(USD, QQQ)를 이어 붙인다.

- 출처: Yahoo Finance (yfinance), 무조정 종가(Close)
  기존 QQQ 열은 2025-06 이후 무조정 종가라서 그대로 이어진다 (README 참고).
- 미국 장이 아직 끝나지 않은 오늘 봉은 버린다.
- 두 종목 모두 값이 있는 날만 붙인다. 기존 행은 고치지 않는다.

  python scripts/update_prices.py
"""
import csv
import sys
from datetime import datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

import yfinance as yf

PATH = Path(__file__).resolve().parent.parent / "docs" / "data" / "prices.csv"


def closes(ticker, start):
    df = yf.download(ticker, start=start, auto_adjust=False, progress=False, multi_level_index=False)
    return {d.strftime("%Y-%m-%d"): float(v) for d, v in df["Close"].dropna().items()}


def main():
    rows = list(csv.reader(PATH.open()))
    last = rows[-1][0]
    u = closes("USD", last)
    q = closes("QQQ", last)
    now = datetime.now(ZoneInfo("America/New_York"))
    today = now.strftime("%Y-%m-%d")
    done = now.time() >= time(16, 20)
    new = []
    for d in sorted(set(u) & set(q)):
        if d <= last or (d == today and not done) or d > today:
            continue
        new.append([d, f"{u[d]:.4f}".rstrip("0").rstrip("."), f"{q[d]:.4f}".rstrip("0").rstrip(".")])
    if not new:
        print("새 거래일 없음 (마지막", last, ")")
        return 0
    with PATH.open("a", newline="") as f:
        csv.writer(f).writerows(new)
    print("추가:", ", ".join(r[0] for r in new))
    return 0


if __name__ == "__main__":
    sys.exit(main())
