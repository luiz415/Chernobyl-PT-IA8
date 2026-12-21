const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),Module=require('node:module'),path=require('node:path');
function load(file,mocks={}) {const f=path.resolve(file),m=new Module(f,module),orig=m.require.bind(m);m.require=n=>n in mocks?mocks[n]:orig(n);m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,f);return m.exports;}
class Timestamp {constructor(ms){this.ms=ms;} toMillis(){return this.ms;} toJSON(){return {ms:this.ms};}}
class FieldPath {constructor(...parts){this.parts=parts;}}
const clone=x=>x instanceof Timestamp?new Timestamp(x.ms):Array.isArray(x)?x.map(clone):x && typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,clone(v)])):x;
const del=Symbol('delete');
const docs=new Map([
 ['appSettings/global',{serverCoinRates:{a:3,b:2},serverCoinRateHistory:{a:{rate:3,updatedAt:1200}},otherSettings:{keep:true}}],
 ['appSettings/global/coinRateHistoryByServer/a',{server:'a',entries:{e1:{at:new Timestamp(1000),rate:1},e2:{at:new Timestamp(1200),rate:3}}}],
 ['appSettings/global/coinRateHistoryArchives/archive1',{server:'b',entries:{e3:{at:new Timestamp(1100),rate:2}}}],
 ['appSettings/global/coinRateChanges/old1',{at:new Timestamp(900),rates:{b:1}}],
]);
const snap=ref=>({ref,id:ref.path.split('/').pop(),exists:()=>docs.has(ref.path),data:()=>clone(docs.get(ref.path))});
const refs=collection=>[...docs.keys()].filter(k=>k.startsWith(collection+'/') && !k.slice(collection.length+1).includes('/')).map(k=>snap({path:k}));
let mutateBeforeTransaction=null, transactionCount=0, failOnTransaction=0;
const firestore={Timestamp,FieldPath,query:x=>x,limit:()=>({}),deleteField:()=>del,serverTimestamp:()=>new Timestamp(Date.now()),
 collection:(parent,...parts)=>[typeof parent==='string'?parent:parent.path,...parts].filter(Boolean).join('/'),
 doc:(parent,...parts)=>({path:[typeof parent==='string'?parent:parent.path,...parts].filter(Boolean).join('/')}),
 getDocs:async collection=>({docs:refs(collection),empty:refs(collection).length===0}),
 getDocsFromServer:async collection=>({docs:refs(collection),empty:refs(collection).length===0}),
 runTransaction:async (_db,fn)=>{
  transactionCount++;
  if (transactionCount === failOnTransaction) throw new Error('rede indisponível');
  if(mutateBeforeTransaction){const m=mutateBeforeTransaction;mutateBeforeTransaction=null;m();}
  const writes=[]; const tx={get:async ref=>snap(ref),delete:ref=>writes.push(['delete',ref]),set:(ref,data,options)=>writes.push(['set',ref,[data,options]]),update:(ref,...args)=>writes.push(['update',ref,args])};
  const result=await fn(tx);
  for(const [op,ref,args] of writes){if(op==='delete'){docs.delete(ref.path);continue;} if(op==='set'){docs.set(ref.path,{...(args[1]?.merge ? docs.get(ref.path) : {}),...args[0]});continue;} const data=clone(docs.get(ref.path));
   if(args[0] instanceof FieldPath){const key=args[0].parts; assert.equal(args[1],del);delete data[key[0]][key[1]];}
   else for(const [k,v] of Object.entries(args[0])){if(v===del)delete data[k];else data[k]=v;}
   docs.set(ref.path,data);
  }
  return result;
 }
};
const mem=new Map(),storage={loadUIState:(k,d)=>mem.has(k)?mem.get(k):d,saveUIState:(k,v)=>mem.set(k,v)};
const records=load('src/utils/coinRateHistoryRecords.ts'),timeline=load('src/utils/coinRateTimeline.ts');
const buyHistory=load('src/utils/coinBuyRateHistory.ts',{'../storage':storage});
const r=load('src/utils/bazaarCoinRates.ts',{ './coinBuyRateHistory':buyHistory,'../services/coinRateTradingSettings':load('src/services/coinRateTradingSettings.ts',{'../utils/coinBuyRateHistory':buyHistory,'firebase/firestore':firestore,'../firebase/config':{db:{},isSimulationMode:false},'../storage':storage,'../constants/servers':{serverKey:x=>x},'../utils/coinRateArbitrage':{DEFAULT_MARKET_FEE_PERCENT:5}}),'../storage':storage,'../constants/servers':{serverKey:x=>x},'../firebase/config':{db:{},isSimulationMode:false},'firebase/firestore':firestore,'./coinRateHistoryRecords':records});
(async()=>{
 const points=timeline.continuousCoinRates(await r.fetchCoinRateTimeline());
 const first=points.find(p=>p.server==='a'&&p.rate===1);
 await assert.rejects(r.deleteCoinRateHistoryRecord({...first,at:999}),/alterado/);
 failOnTransaction=transactionCount+1;
 await assert.rejects(r.deleteCoinRateHistoryRecord(first),/rede indisponível/);
 assert.ok(docs.get('appSettings/global/coinRateHistoryByServer/a').entries.e1);
 failOnTransaction=0;
 await r.deleteCoinRateHistoryRecord(first);
 assert.deepEqual(Object.keys(docs.get('appSettings/global/coinRateHistoryByServer/a').entries),['e2']);
 assert.deepEqual(docs.get('appSettings/global').serverCoinRates,{a:3,b:2});
 const archived=points.find(p=>p.server==='b'&&p.rate===2);
 await r.deleteCoinRateHistoryRecord(archived);
 assert.deepEqual(docs.get('appSettings/global/coinRateHistoryArchives/archive1').entries,{});
 assert.deepEqual(docs.get('appSettings/global').serverCoinRates,{a:3,b:2});
 mutateBeforeTransaction=()=>{docs.get('appSettings/global/coinRateHistoryByServer/a').entries.e4={at:new Timestamp(1300),rate:4};};
 await assert.rejects(r.resetCoinRateHistory(),/novamente/);
 assert.ok(docs.has('appSettings/global/coinRateHistoryByServer/a'));
 assert.equal(docs.has('appSettings/global/coinRateHistoryArchives/archive1'),false);
 assert.equal(docs.has('appSettings/global/coinRateChanges/old1'),false);
 assert.deepEqual(docs.get('appSettings/global').serverCoinRates,{a:3,b:2});
 await r.resetCoinRateHistory();
 assert.equal(docs.has('appSettings/global/coinRateHistoryByServer/a'),false);
 assert.deepEqual(docs.get('appSettings/global').serverCoinRates,{a:3,b:2});
 assert.equal('serverCoinRateHistory' in docs.get('appSettings/global'),false);
 assert.deepEqual(docs.get('appSettings/global').otherSettings,{keep:true});
 await r.resetCoinRateHistory();
 for (let i=0;i<21;i++) docs.set(`appSettings/global/coinRateHistoryArchives/page_${i}`,{server:'a',entries:{[`e${i}`]:{at:new Timestamp(1500+i),rate:i}}});
 failOnTransaction=transactionCount+2;
 await assert.rejects(r.resetCoinRateHistory(),/rede indisponível/);
 assert.equal([...docs.keys()].filter(k=>k.includes('coinRateHistoryArchives/')).length,1);
 assert.deepEqual(docs.get('appSettings/global').serverCoinRates,{a:3,b:2});
 failOnTransaction=0;
 await r.resetCoinRateHistory();
 assert.equal([...docs.keys()].filter(k=>k.includes('coinRateHistoryArchives/')).length,0);
 console.log('Ações transacionais simuladas: validação, exclusão, concorrência, falha parcial, retomada e preservação das cotações OK');
})().catch(e=>{console.error(e);process.exitCode=1});
