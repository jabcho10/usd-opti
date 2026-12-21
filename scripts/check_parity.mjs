// 브라우저 엔진(docs/engine.js)과 backtest.py 결과 비교: node scripts/check_parity.mjs
import { readFileSync } from 'fs';
import { execSync } from 'child_process';
import * as E from '../docs/engine.js';
const P = E.parsePrices(readFileSync(new URL('../docs/data/prices.csv', import.meta.url), 'utf8'));
let bad = 0;
for (const [v, s, top] of [['prev', '2007-03-01'], ['final', '2007-03-01'], ['trend', '2007-03-01'], ['original', '2007-03-01'], ['final', '2016-01-01'], ['final', '2010-01-01', 7]]) {
  const r = E.run(P, { variant: v, start: s, days: top ? { top } : {} }); const m = E.metrics(r);
  const js = `${m.final.toFixed(2)} ${r.trades.length}`;
  const py = execSync(`python3 -c "import backtest as b;r=b.run(b.load_prices(),'${s}',None,'${v}',${top ? `{'top':${top}}` : 'None'});m=b.metrics(r);print(f\\"{m['final']:.2f} {len(r['trades'])}\\")"`).toString().trim();
  console.log(v, s, top || '', 'js', js, '| py', py, js === py ? 'OK' : 'MISMATCH'); if (js !== py) bad++;
}
process.exit(bad ? 1 : 0);
