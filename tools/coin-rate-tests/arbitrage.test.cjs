const assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript'), Module = require('node:module'), path = require('node:path');
function load(file, mocks = {}) {
  const filename = path.resolve(file), mod = new Module(filename, module), original = mod.require.bind(mod);
  mod.filename = filename; mod.paths = module.paths; mod.require = name => name in mocks ? mocks[name] : original(name);
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText, filename);
  return mod.exports;
}
const servers = {serverKey: s => String(s).trim().toLowerCase()};
const core = load('src/utils/coinRateArbitrage.ts', {'../constants/servers':servers});
const analyze = core.analyzeCoinArbitrage;
const result = analyze(['A','B','C','D'], {a:100,b:200,c:0,d:100}, {a:120,b:90,c:500,d:100}, 5);
assert.equal(result.averageBuy, (100+200+100)/3);
assert.ok(Math.abs(result.averageSell - (120+90+500+100)/4) < 1e-10);
const ab = result.ranked.find(r => r.server === 'A');
assert.equal(ab.gross,20); assert.equal(ab.fee,6); assert.equal(ab.net,14); assert.ok(Math.abs(ab.returnPercent-14)<1e-10);
assert.deepEqual(result.ranked.map(r=>r.server), ['A','D','B']);
assert.equal(result.profitable.length,1); assert.ok(result.unprofitable.every(r=>r.net<=0));
assert.equal(analyze(['A','B'],{a:100},{b:200},5).ranked.length,0); // não cruza servidores
assert.equal(analyze(['A'],{a:100},{a:100},0).unprofitable[0].net,0);
assert.equal(analyze(['A','B'],{a:0,b:NaN},{a:Infinity,b:50},5).ranked.length,0);
assert.equal(analyze(['A'],{a:100},{a:120},null).ranked.length,0);
assert.equal(analyze(['A'],{a:100},{a:120},101).ranked.length,0);
const memory = new Map(), storage = { loadUIState:(key, d) => memory.has(key) ? memory.get(key) : d, saveUIState:(key,v)=>memory.set(key,v) };
let document = {serverCoinBuyRates:{a:1,b:2},coinMarketFeePercent:5,unrelated:'preserve'}, writes=0;
const firestore = {serverTimestamp:()=>1000,doc:()=>({}),runTransaction:async (_db,fn)=>fn({get:async()=>({exists:()=>true,data:()=>document}),update:(_ref,patch)=>{writes++;document={...document,...patch}},set:()=>{throw Error('unexpected create')}})};
const buyHistory=load('src/utils/coinBuyRateHistory.ts',{'../storage':storage});
const svc=load('src/services/coinRateTradingSettings.ts', {'../utils/coinBuyRateHistory':buyHistory,'firebase/firestore':firestore,'../firebase/config':{db:{},isSimulationMode:false},'../storage':storage,'../constants/servers':servers,'../utils/coinRateArbitrage':core});
(async()=>{
  assert.equal(svc.sanitizeTradingSettings({},undefined).feePercent,5);
  assert.equal(svc.sanitizeTradingSettings({},0).feePercent,0);
  assert.equal(svc.sanitizeTradingSettings({},'invalid').feePercent,null);
  await svc.persistTradingSettings({A:null,C:3},7.5);
  assert.deepEqual(document,{serverCoinBuyRates:{b:2,c:3},serverCoinBuyRateHistory:{a:{rate:0,updatedAt:1000,prevRate:1},c:{rate:3,updatedAt:1000}},coinMarketFeePercent:7.5,unrelated:'preserve'});
  await svc.persistTradingSettings({C:3},7.5);assert.equal(writes,1);
  document.serverCoinBuyRates.d=4; // alteração de outro dispositivo antes da transação
  await svc.persistTradingSettings({B:8},null);
  assert.deepEqual(document.serverCoinBuyRates,{b:8,c:3,d:4});assert.equal(document.coinMarketFeePercent,7.5);
  await assert.rejects(svc.persistTradingSettings({A:-1},null));
  await assert.rejects(svc.persistTradingSettings({},101));
  console.log('Arbitragem: médias, taxas, rotas, validação e transações simuladas OK');
})().catch(e=>{console.error(e);process.exitCode=1});
