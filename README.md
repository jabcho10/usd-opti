# USD 중심주가 + 단기 추세 점수 매매법 — 백테스트 페이지

USD(ProShares Ultra Semiconductors, 반도체 2배)를 QQQ 주간 중심주가 모드 + 단기 추세 점수로 매매하는 전략의 백테스트와 다음 거래일 주문 계산 페이지.

매매 규칙: [RULES.md](RULES.md) — 최종안은 기한 30/3/4 · 계좌 낙폭 비례 투입 · 시드 매주 갱신.

## 구성

| 경로 | 내용 |
|---|---|
| `docs/index.html` | 페이지 (GitHub Pages가 `docs/`를 서비스) |
| `docs/engine.js` | 매매 엔진. 브라우저에서 계산한다 |
| `docs/app.js`, `docs/style.css` | 화면 (차트는 cdnjs의 Chart.js 4) |
| `docs/data/prices.csv` | 일별 종가 `date,usd,qqq` (2007-02-01~, 실제 USD) |
| `docs/data/prices_synth.csv` | 2001-07-13~2007-01-31 합성 USD + QQQ (원문서 엑셀). 페이지에서만 이어 붙여 쓴다 |
| `backtest.py` | Python 기준 구현. `engine.js`와 결과가 같다 |
| `scripts/check_parity.mjs` | JS·Python 결과 비교 (`node scripts/check_parity.mjs`) |
| `scripts/mc_*.mjs`, `scripts/monte_carlo.mjs`, `scripts/rolling_windows.mjs` | 몬테카를로·구간 검증 (기한, 투입 비중, 시드 갱신 주기) |
| `scripts/update_prices.py` | 새 거래일 종가를 여러 출처(Yahoo·Nasdaq·yfinance·Stooq·Tiingo)에서 받아 맞춰 본 뒤 이어 붙인다. 한국 시간 05시~17시 50분 사이 20~30분마다 시도, 17시 50분에도 없으면 실패 알림 |
| `scripts/build_qqq.py`, `scripts/qqq_dividends.csv` | QQQ 열을 원문서 기준으로 만든 방법 (한 번만 씀) |
| `.github/workflows/update-prices.yml` | 평일 장 마감 뒤 시세 자동 갱신 |

## 이전 문서와의 일치

엔진의 `prev`(50/10/5 · 100%)와 `original` 변형으로 이전 문서 수치를 재현한다 (수수료 0.05%):

| 구간 | 원문서 최종안 | 이 코드(prev) | 원문서 원안 | 이 코드 |
|---|---|---|---|---|
| 2007-03~ | 39.5 / −29.1 | 39.7 / −29.1 | 40.1 / −53.8 | 40.0 / −53.8 |
| 2010-01~ | 37.9 / −29.1 | 38.1 / −29.1 | 41.1 / −40.6 | 41.0 / −40.6 |
| 2016-01~ | 46.2 / −29.0 | 47.0 / −29.1 | 52.1 / −40.6 | 51.6 / −40.6 |

MDD 날짜(2018-12-24), 현재 낙폭(−9.0%, 전고점 2026-10-02), 연평균 체결 235회, 2026-12-18 주문(중간 1티어, $47.04 이하, 14주, 기한 2027-01-05)도 같다.
남은 차이는 2016년 이전 QQQ 원자료의 미세한 차이 때문이다.

**QQQ 열 기준**: 원문서 엑셀의 QQQ는 2016-03 이후 배당 조정가(2025-03 배당까지 반영), 2016-03 이전은 고정 비율 연결이었다. `scripts/build_qqq.py`가 무조정 종가와 배당 내역으로 같은 값을 만든다. 2025-06 이후는 무조정 종가라서, 갱신 스크립트는 Yahoo 무조정 종가를 그대로 이어 붙인다.

## 실행

```bash
python backtest.py                         # 최종안 (30/3/4 · 낙폭 비례 · 주간 시드), 2007-03~
python backtest.py --variant prev          # 이전안 (50/10/5 · 100%)
python backtest.py --variant original      # 원안
python backtest.py --start 2016-01-01 --top-days 6 --yearly
node scripts/check_parity.mjs              # JS 엔진과 결과 비교

cd docs && python -m http.server 8000      # http://localhost:8000
```

## GitHub Pages 올리기

1. 이 폴더를 새 저장소로 푸시한다.
2. 저장소 Settings → Pages → Source: *Deploy from a branch*, Branch: `main` / `/docs`.
3. Settings → Actions → General → Workflow permissions: *Read and write* (시세 자동 커밋용).
4. Actions 탭에서 "시세 갱신"을 한 번 수동 실행해 확인한다.

## 구현 메모

- USD 수정주가가 과거엔 $1 미만이라 센트 반올림·−$0.01 제한을 비율(×0.9999)로 대신한다 (원문서와 같음). 페이지의 "내 주문" 계산은 실전용이라 센트 단위로 한다.
- 시작 첫 주 모드는 천장으로 둔다 (원문서와 같음).
- 휴장일 목록(`engine.js`의 `HOLIDAYS`)은 2028년까지 들어 있다. 다음 거래일·청산 기한 계산에만 쓴다.

## 배포 시 주의

브라우저가 예전 스크립트를 캐시하지 않도록 `docs/index.html`의 `style.css?v=…`, `app.js?v=…`와 `docs/app.js`의 `engine.js?v=…`에 같은 버전 번호를 붙인다. 페이지 코드를 고칠 때마다 이 번호를 바꾼다.

## 주문 페이지

`docs/order.html` — 다음 거래일 주문 계산기 (최종안). 내 현금·보유 건을 이 기기 브라우저에 저장하고, 매도(LOC 익절·MOC 기한)와 매수(기본 + 추가 LOC)를 계산한다. `node scripts/check_parity.mjs` 기준 엔진(`nextOrder`)과 같은 예산·지정가를 낸다.
