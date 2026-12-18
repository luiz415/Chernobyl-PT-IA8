const assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript'), Module = require('node:module'), path = require('node:path');
const filename = path.resolve('src/utils/coinRateTimeline.ts');
const mod = new Module(filename, module);
mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText, filename);
const {dailyCoinRates} = mod.exports;
const t = Date.parse('2026-09-01T01:00:00Z');
const rows = dailyCoinRates([
  {at:t+3600000,rates:{a:2,b:5}}, {at:t,rates:{a:1}},
  {at:t+86400000,rates:{a:0}}, {at:t+2*86400000,rates:{a:4}},
  {at:NaN,rates:{a:9}}, {at:t,rates:{a:-1,c:'3'}},
]);
assert.deepEqual(rows.map(({day,server,rate})=>({day,server,rate})), [
  {day:'2026-09-01',server:'a',rate:2}, {day:'2026-09-01',server:'b',rate:5},
  {day:'2026-09-02',server:'a',rate:0}, {day:'2026-09-03',server:'a',rate:4},
]);
assert.deepEqual(dailyCoinRates([]), []);
assert.equal(dailyCoinRates([{at:t,rates:{a:1}},{at:t,rates:{a:2}}])[0].rate,2);
console.log('Histórico diário: datas UTC, última alteração, remoções e validação OK');
