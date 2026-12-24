const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
function load(file,mocks={}) {const filename=path.resolve(file),m=new Module(filename,module),orig=m.require.bind(m);m.require=name=>name in mocks?mocks[name]:orig(name);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return m.exports;}
const core=load('functions/src/serverItemListCore.ts');
const item={id:'x',name:'Item',valueKk:2}, edit=(serverId,expectedRevision,value=item)=>({serverId,expectedRevision,items:[value]});
assert.throws(()=>core.parseServerListBatch({edits:[]}));assert.throws(()=>core.parseServerListBatch({edits:[edit('a',0),edit('a',0)]}));assert.throws(()=>core.parseServerListBatch({edits:Array.from({length:101},(_,i)=>edit('a'+i,0))}));
class HttpsError extends Error {constructor(code,message){super(message);this.code=code;}}
const docs=new Map([['serverCatalogMetadata/current',{characterWriteFreeze:false}],['users/boss',{role:'Boss',status:'aprovado'}],['users/no',{role:'Normal',status:'aprovado'}],['serverCatalog/a',{id:'a',active:true,successorId:null}],['serverCatalog/b',{id:'b',active:true,successorId:null}],['appSettings/global',{serverCoinRates:{a:3,b:6}}]]);
let chain=Promise.resolve();const db={doc:path=>({path}),runTransaction:fn=>{const job=chain.then(async()=>{let written=false;const writes=[];const tx={get:async ref=>{if(written)throw Error('read after write');const v=docs.get(ref.path);return {exists:v!==undefined,get:k=>v?.[k],data:()=>v};},set:(ref,value,opts)=>{written=true;writes.push([ref.path,value,opts]);}};const result=await fn(tx);for(const [key,value,opts] of writes)docs.set(key,opts?.merge?{...docs.get(key),...value}:value);return result;});chain=job.catch(()=>{});return job;}};
const mod=load('functions/src/serverItemList.ts',{'firebase-admin/app':{getApps:()=>[{}],initializeApp:()=>{}},'firebase-admin/firestore':{FieldValue:{serverTimestamp:()=> 'SERVER_TIME'},getFirestore:()=>db},'firebase-functions/v2/https':{HttpsError,onCall:fn=>fn},'./serverItemListCore.js':core});
const call=(uid,edits)=>mod.saveServerItemLists({auth:uid?{uid}:null,data:{edits}});
(async()=>{
 await assert.rejects(call(null,[edit('a',0)]),e=>e.code==='unauthenticated');await assert.rejects(call('no',[edit('a',0)]),e=>e.code==='permission-denied');
 docs.get('serverCatalogMetadata/current').characterWriteFreeze=true;await assert.rejects(call('boss',[edit('a',0),edit('b',0)]),e=>e.code==='failed-precondition');assert.equal(docs.has('serverItemLists/a'),false);docs.get('serverCatalogMetadata/current').characterWriteFreeze=false;
 assert.deepEqual(await call('boss',[edit('a',0),edit('b',0)]),{revisions:{a:1,b:1}});
 docs.get('serverItemLists/a').importedFromServerId='historical_source';
 const old=structuredClone([...docs]);await assert.rejects(call('boss',[edit('a',1),edit('b',0)]),e=>e.code==='aborted');assert.deepEqual([...docs],old);
 const results=await Promise.allSettled([call('boss',[edit('a',1),edit('b',1)]),call('boss',[edit('a',1),edit('b',1)])]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(results.filter(x=>x.status==='rejected')[0].reason.code,'aborted');
 assert.equal(docs.get('serverItemLists/a').revision,2);assert.equal(docs.get('serverItemLists/a').importedFromServerId,'historical_source');assert.equal(docs.get('serverItemLists/b').revision,2);assert.deepEqual(docs.get('appSettings/global'),{serverCoinRates:{a:3,b:6}});
 console.log('Lote de listas: autorização, revisão, conflito e atomicidade simulada OK');
})().catch(e=>{console.error(e);process.exitCode=1});
