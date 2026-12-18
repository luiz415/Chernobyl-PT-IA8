const assert = require('node:assert/strict'), fs = require('node:fs'), ts = require('typescript'), Module = require('node:module'), path = require('node:path');
const local = new Map(), remote = {serverCoinRates:{a:1,b:2},serverCoinRateHistory:{}}, events=[];
let fail=false, nextId=0;
const storage = {loadUIState:(k,d)=>local.has(k)?local.get(k):d,saveUIState:(k,v)=>local.set(k,v)};
const firestore = {
  doc:(...args)=>args.length===1 ? `event-${++nextId}` : 'global', collection:()=> 'events', serverTimestamp:()=> 'SERVER_TIME', Timestamp:class {},
  runTransaction:async (_db,fn)=>{
    if (fail) throw Error('denied');
    const writes=[];
    const tx={get:async()=>({exists:()=>true,data:()=>structuredClone(remote)}),update:(_ref,data)=>writes.push(['global',data]),set:(ref,data)=>writes.push([ref,data])};
    const result=await fn(tx);
    for (const [ref,data] of writes) if(ref==='global') Object.assign(remote,data); else events.push(data);
    return result;
  },
};
const filename=path.resolve('src/utils/bazaarCoinRates.ts'), mod=new Module(filename,module), orig=mod.require.bind(mod);
mod.require=name=>({'../storage':storage,'../constants/servers':{serverKey:x=>x},'../firebase/config':{db:{},isSimulationMode:false},'firebase/firestore':firestore}[name] ?? orig(name));
mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);
(async()=>{
 const r=mod.exports;
 r.writeLocalCoinRates({a:1,b:2});
 remote.serverCoinRates.b=9; // outra sessão editou outro servidor
 assert.equal((await r.persistCoinRates({a:3,b:2})).remoteOk,true);
 assert.deepEqual(remote.serverCoinRates,{a:3,b:9});
 assert.deepEqual(events,[{at:'SERVER_TIME',rates:{a:3}}]);
 assert.deepEqual(r.readLocalCoinRates(),{a:3,b:9});
 fail=true;
 assert.equal((await r.persistCoinRates({a:4,b:9})).remoteOk,false);
 assert.deepEqual(r.readLocalCoinRates(),{a:3,b:9});
 assert.equal(events.length,1);
 console.log('Transação simulada: alterações concorrentes, evento atômico e falha OK');
})().catch(e=>{console.error(e);process.exitCode=1});
