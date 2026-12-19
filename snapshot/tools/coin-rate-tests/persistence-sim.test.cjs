const assert = require('node:assert/strict'), fs = require('node:fs'), ts = require('typescript'), Module = require('node:module'), path = require('node:path');
function load(file,mocks={}) {const filename=path.resolve(file), mod=new Module(filename,module), orig=mod.require.bind(mod); mod.require=name=>name in mocks?mocks[name]:orig(name); mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename); return mod.exports;}
const values = new Map();
const storage = {loadUIState:(key, fallback)=>values.has(key)?values.get(key):fallback, saveUIState:(key,value)=>values.set(key,value)};
const r=load('src/utils/bazaarCoinRates.ts',{'../storage':storage,'../constants/servers':{serverKey:x=>x.toLowerCase()},'../firebase/config':{db:null,isSimulationMode:true},'firebase/firestore':{},'./coinRateHistoryRecords':load('src/utils/coinRateHistoryRecords.ts')});
(async()=>{
  assert.equal((await r.persistCoinRates({a:1,b:2})).remoteOk,true);
  assert.equal((await r.fetchCoinRateTimeline()).length,2);
  await r.persistCoinRates({a:1,b:2});
  assert.equal((await r.fetchCoinRateTimeline()).length,2);
  await r.persistCoinRates({a:3,b:2});
  await r.persistCoinRates({a:3});
  const events=await r.fetchCoinRateTimeline();
  assert.equal(events.length,4);
  assert.deepEqual(events.map(x=>x.rates),[{a:1},{a:3},{b:2},{b:0}]);
  assert.deepEqual(r.readLocalCoinRates(),{a:3});
  console.log('Persistência simulada por servidor: alterações, remoções e idempotência OK');
})().catch(e=>{console.error(e);process.exitCode=1});
