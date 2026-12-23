const assert = require('node:assert/strict'), fs = require('node:fs'), ts = require('typescript'), Module = require('node:module'), path = require('node:path');
function load(file,mocks={}) {const filename=path.resolve(file), mod=new Module(filename,module), orig=mod.require.bind(mod); mod.require=name=>name in mocks?mocks[name]:orig(name); mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename); return mod.exports;}
const local = new Map(), remote = new Map([['appSettings/global',{serverCoinRates:{a:1,b:2},serverCoinRateHistory:{}}]]);
let fail=false, nextId=0;
const storage={loadUIState:(k,d)=>local.has(k)?local.get(k):d,saveUIState:(k,v)=>local.set(k,v)};
const firestore={
  collection:(parent,...rest)=>[typeof parent==='string'?parent:parent.path,...rest].join('/'),
  doc:(parent,...rest)=>{const id=rest.length ? rest[rest.length-1] : `auto_${++nextId}`; return {path:rest.length ? [typeof parent==='string'?parent:parent.path,...rest].filter(Boolean).join('/') : `${parent}/${id}`,id};},
  serverTimestamp:()=> 'SERVER_TIME', Timestamp:class {},
  runTransaction:async (_db,fn)=>{
    if (fail) throw Error('denied');
    const writes=[];
    const tx={get:async ref=>({exists:()=>remote.has(ref.path),data:()=>structuredClone(remote.get(ref.path))}),update:(ref,data)=>writes.push([ref.path,data,true]),set:(ref,data)=>writes.push([ref.path,data,false])};
    const result=await fn(tx);
    for (const [key,data,merge] of writes) remote.set(key,merge?{...remote.get(key),...data}:data);
    return result;
  },
};
const buyHistory=load('src/utils/coinBuyRateHistory.ts',{'../storage':storage});
const r=load('src/utils/bazaarCoinRates.ts',{ './coinBuyRateHistory':buyHistory,'../services/coinRateTradingSettings':load('src/services/coinRateTradingSettings.ts',{'../utils/coinBuyRateHistory':buyHistory,'firebase/firestore':firestore,'../firebase/config':{db:{},isSimulationMode:false},'../storage':storage,'../constants/servers':{serverKey:x=>x},'../utils/coinRateArbitrage':{DEFAULT_MARKET_FEE_PERCENT:5}}),'../storage':storage,'../constants/servers':{serverKey:x=>x},'../firebase/config':{db:{},isSimulationMode:false},'firebase/firestore':firestore,'./coinRateHistoryRecords':load('src/utils/coinRateHistoryRecords.ts')});
(async()=>{
 r.writeLocalCoinRates({a:1,b:2});
 remote.get('appSettings/global').serverCoinRates.b=9;
 assert.equal((await r.persistCoinRates({a:3,b:2})).remoteOk,true);
 assert.deepEqual(remote.get('appSettings/global').serverCoinRates,{a:3,b:9});
 const page=remote.get('appSettings/global/coinRateHistoryByServer/a');
 assert.equal(page.server,'a');
 assert.deepEqual(Object.values(page.entries),[{at:'SERVER_TIME',rate:3}]);
 assert.deepEqual(r.readLocalCoinRates(),{a:3,b:9});
 // Ao atingir o limite, arquiva a página intacta e inicia outra para o mesmo servidor.
 const full=Object.fromEntries(Array.from({length:1000},(_,i)=>[`id_${i}`,{at:i+1,rate:1}]));
 remote.set('appSettings/global/coinRateHistoryByServer/a',{server:'a',entries:full});
 assert.equal((await r.persistCoinRates({a:4,b:9})).remoteOk,true);
 const newPage=remote.get('appSettings/global/coinRateHistoryByServer/a');
 const archive=[...remote.entries()].find(([key])=>key.startsWith('appSettings/global/coinRateHistoryArchives/'));
 assert.ok(archive);
 assert.deepEqual(archive[1],{server:'a',entries:full});
 assert.deepEqual(Object.values(newPage.entries),[{at:'SERVER_TIME',rate:4}]);
 // Uma transação grava venda, histórico, compra e taxa; preserva mudanças remotas não tocadas.
 remote.get('appSettings/global').serverCoinBuyRates={a:10,b:20};
 remote.get('appSettings/global').serverCoinBuyRateHistory={b:{rate:20,updatedAt:'older'}};
 remote.get('appSettings/global').coinMarketFeePercent=5;
 assert.equal((await r.persistCoinRates({a:5,b:9},{buyEdits:{a:11},feeEdit:7})).remoteOk,true);
 const globalAfter = remote.get('appSettings/global');
 assert.deepEqual(globalAfter.serverCoinRates,{a:5,b:9});
 assert.deepEqual(globalAfter.serverCoinBuyRates,{a:11,b:20});
 assert.deepEqual(globalAfter.serverCoinBuyRateHistory,{a:{rate:11,prevRate:10,updatedAt:'SERVER_TIME'},b:{rate:20,updatedAt:'older'}});
 assert.equal((await r.persistCoinRates({a:5,b:9},{buyEdits:{a:11},feeEdit:7})).remoteOk,true);
 assert.deepEqual(remote.get('appSettings/global').serverCoinBuyRateHistory,globalAfter.serverCoinBuyRateHistory);
 assert.equal(globalAfter.coinMarketFeePercent,7);
 assert.equal(Object.values(remote.get('appSettings/global/coinRateHistoryByServer/a').entries).at(-1).rate,5);
 // Escrita automática: CAS por campo detecta concorrência sem alterar histórico.
 const guard={saleEdits:{a:6},expectedSales:{a:5},expectedBuys:{a:11},expectedFee:7};
 remote.get('appSettings/global').serverCoinRates.a=8;
 let beforeConflict=structuredClone([...remote.entries()]);
 assert.deepEqual(await r.persistCoinRates({a:6,b:9},{buyEdits:{a:12},feeEdit:8},guard),{remoteOk:false,conflict:true});
 assert.deepEqual([...remote.entries()],beforeConflict);
 remote.get('appSettings/global').serverCoinRates.a=5;
 remote.get('appSettings/global').serverCoinBuyRates.a=15;
 beforeConflict=structuredClone([...remote.entries()]);
 assert.equal((await r.persistCoinRates({a:6,b:9},{buyEdits:{a:12},feeEdit:8},guard)).conflict,true);
 assert.deepEqual([...remote.entries()],beforeConflict);
 remote.get('appSettings/global').serverCoinBuyRates.a=11;
 remote.get('appSettings/global').coinMarketFeePercent=9;
 assert.equal((await r.persistCoinRates({a:6,b:9},{buyEdits:{a:12},feeEdit:8},guard)).conflict,true);
 remote.get('appSettings/global').coinMarketFeePercent=7;
 // Alterações simultâneas em outros servidores são preservadas.
 remote.get('appSettings/global').serverCoinRates.b=12;
 assert.equal((await r.persistCoinRates({a:6,b:9},{buyEdits:{a:12},feeEdit:8},guard)).remoteOk,true);
 assert.deepEqual(remote.get('appSettings/global').serverCoinRates,{a:6,b:12});
 assert.equal(remote.get('appSettings/global').serverCoinBuyRates.a,12);
 const beforeFailure=structuredClone(remote.get('appSettings/global'));
 fail=true;
 assert.equal((await r.persistCoinRates({a:6,b:9},{buyEdits:{a:12},feeEdit:8})).remoteOk,false);
 assert.deepEqual(remote.get('appSettings/global'),beforeFailure);
 assert.deepEqual(r.readLocalCoinRates(),{a:5,b:9}); // autosave aguarda o listener global
 assert.equal(Object.keys(page.entries).length,1);
 console.log('Transação simulada: servidor independente, horário do servidor e falha OK');
})().catch(e=>{console.error(e);process.exitCode=1});
