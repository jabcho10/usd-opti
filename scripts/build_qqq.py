"""QQQ 열을 원문서(USD_합성_일별데이터 엑셀)와 같은 기준으로 다시 만든다. 한 번만 쓰는 스크립트.

엑셀의 QQQ 종가는 다음 성질을 가진다 (역산으로 확인):
  · 2016-03-01 이후: 2025-03-24 배당까지 반영한 배당 조정가 (그 뒤 배당은 미반영 = 무조정 종가)
  · 2016-03-01 이전: 2016-03-01 의 조정 비율을 그대로 곱한 값 (기간 중 배당 미반영)
이 기준으로 만든 QQQ로 원문서 백테스트 수치가 재현된다 (원안 40.0%/−53.8%, 최종안 39.7%/−29.1%).

  python scripts/build_qqq.py raw.csv   # raw.csv: date,qqq (무조정 종가)
"""
import sys
import pandas as pd

DIV_CUTOFF = "2025-06-23"   # 이 날 이후 배당은 조정하지 않음
JOIN = "2016-03-01"         # 이 날 이전은 고정 비율

def adjusted(raw, div):
    raw = raw.reset_index(drop=True).copy()
    f = pd.Series(1.0, index=raw.index)
    for _, r in div[div.date < DIV_CUTOFF].iterrows():
        before = raw.index[raw.date < r.date]
        if len(before):
            f[raw.date < r.date] *= 1 - r.amount / raw.loc[before[-1], "qqq"]
    f[raw.date < JOIN] = f[raw.date >= JOIN].iloc[0]
    raw["qqq"] = (raw.qqq * f).round(4)
    return raw

if __name__ == "__main__":
    raw = pd.read_csv(sys.argv[1])
    div = pd.read_csv(__file__.replace("build_qqq.py", "qqq_dividends.csv"))
    prices = pd.read_csv("docs/data/prices.csv")[["date", "usd"]]
    out = prices.merge(adjusted(raw, div)[["date", "qqq"]], on="date")
    out.to_csv("docs/data/prices.csv", index=False)
    print(len(out), "행")
