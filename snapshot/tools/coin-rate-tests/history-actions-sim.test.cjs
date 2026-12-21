const assert=require('node:assert/strict'), fs=require('node:fs'), ts=require('typescript'), Module=require('node:module'), path=require('node:path');
function load(file,mocks={}) {const f=path.resolve(file),m=new Module(f,module),orig=m.require.bind(m);m.require=n=>n in mocks?mocks[n]:orig(n);m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,f);return m.exports;}
const data=new Map(); let failWrites=false;
const storage={loadUIState:(k,d)=>data.has(k)?structuredClone(data.get(k)):d,saveUIState:(k,v)=>{if(!failWrites)data.set(k,structuredClone(v));}};
const records=load('src/utils/coinRateHistoryRecords.ts'), timeline=load('src/utils/coinRateTimeline.ts');
const r=load('src/utils/bazaarCoinRates.ts',{ '../services/coinRateTradingSettings':load('src/services/coinRateTradingSettings.ts',{'firebase/firestore':{},'../firebase/config':{db:null,isSimulationMode:true},'../storage':storage,'../constants/servers':{serverKey:x=>x},'../utils/coinRateArbitrage':{DEFAULT_MARKET_FEE_PERCENT:5}}),'../storage':storage,'../constants/servers':{serverKey:x=>x},'../firebase/config':{db:null,isSimulationMode:true},'firebase/firestore':{},'./coinRateHistoryRecords':records});
(async()=>{
 await r.persistCoinRates({a:1,b:2});
 await r.persistCoinRates({a:3,b:2});
 let points=timeline.continuousCoinRates(await r.fetchCoinRateTimeline());
 assert.equal(points.length,3);
 const target=points.find(p=>p.server==='a' && p.rate===1);
 await assert.rejects(r.deleteCoinRateHistoryRecord({...target,rate:100}),/alterado/);
 assert.equal((await r.fetchCoinRateTimeline()).length,3);
 await r.deleteCoinRateHistoryRecord(target);
 points=timeline.continuousCoinRates(await r.fetchCoinRateTimeline());
 assert.deepEqual(points.map(p=>`${p.server}:${p.rate}`).sort(),['a:3','b:2']);
 assert.deepEqual(r.readLocalCoinRates(),{a:3,b:2});
 await assert.rejects(r.deleteCoinRateHistoryRecord(target),/não encontrado/);
 failWrites=true;
 await assert.rejects(r.resetCoinRateHistory(),/armazenamento local/);
 assert.equal((await r.fetchCoinRateTimeline()).length,2);
 failWrites=false;
 await r.resetCoinRateHistory();
 assert.deepEqual(await r.fetchCoinRateTimeline(),[]);
 assert.deepEqual(r.readLocalCoinRates(),{a:3,b:2});
 await r.resetCoinRateHistory();
 console.log('Ações simuladas: exclusão validada, falha local, reset idempotente e cotação preservada OK');
})().catch(e=>{console.error(e);process.exitCode=1});
