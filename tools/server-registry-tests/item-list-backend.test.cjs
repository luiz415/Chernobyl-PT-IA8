const assert = require('node:assert/strict'), ts = require('typescript'), fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
function load(file,mocks={}) { const filename=path.resolve(file), m=new Module(filename,module), orig=m.require.bind(m); m.require=name=>name in mocks?mocks[name]:orig(name); m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename); return m.exports; }
const core=load('functions/src/serverItemListCore.ts');
const one={id:'wi_1',name:'Anel',valueKk:1.5,updatedAtMs:123};
assert.deepEqual(core.parseServerListEdit({serverId:'s1',expectedRevision:0,items:[one]}).items,[one]);
for(const raw of [null,{}, {serverId:'../x',expectedRevision:0,items:[]}, {serverId:'s1',expectedRevision:-1,items:[]}, {serverId:'s1',expectedRevision:0,items:[{...one,valueKk:NaN}]}, {serverId:'s1',expectedRevision:0,items:[one,{...one,id:'other',name:'ÁNEL'}]}, {serverId:'s1',expectedRevision:0,items:[{...one,valueKk:1.12}]}]) assert.throws(()=>core.parseServerListEdit(raw));
assert.equal(core.nextServerListRevision(undefined,0),1);assert.equal(core.nextServerListRevision({revision:1},1),2);assert.throws(()=>core.nextServerListRevision({revision:2},1));
class HttpsError extends Error { constructor(code,message){super(message);this.code=code;} }
const docs=new Map([['serverCatalogMetadata/current',{characterWriteFreeze:false}],['users/boss',{role:'Boss',status:'aprovado'}], ['users/normal',{role:'Normal',status:'aprovado'}], ['users/blocked',{role:'Boss',status:'recusado'}], ['serverCatalog/s1',{id:'s1',active:true,successorId:null}], ['serverCatalog/s2',{id:'s2',active:false,successorId:'s1'}], ['appSettings/global',{serverCoinRates:{s1:4}}]]);
const db={doc:path=>({path}),runTransaction:async fn=>{ const writes=[]; const tx={get:async ref=>{const obj=docs.get(ref.path);return {exists:obj!==undefined,get:k=>obj?.[k],data:()=>obj};},set:(ref,v,opts)=>writes.push([ref.path,v,opts])};const result=await fn(tx);for(const [k,v,opts] of writes) docs.set(k,opts?.merge?{...docs.get(k),...v}:v);return result;}};
const mod=load('functions/src/serverItemList.ts',{'firebase-admin/app':{getApps:()=>[{}],initializeApp:()=>{}},'firebase-admin/firestore':{FieldValue:{serverTimestamp:()=> 'SERVER_TIME'},getFirestore:()=>db},'firebase-functions/v2/https':{HttpsError,onCall:fn=>fn},'./serverItemListCore.js':core});
const call=(uid,serverId,expectedRevision,items=[one])=>mod.saveServerItemList({auth:uid?{uid}:null,data:{serverId,expectedRevision,items}});
(async()=>{
 await assert.rejects(call(null,'s1',0),e=>e.code==='unauthenticated');
 for(const uid of ['normal','blocked']) await assert.rejects(call(uid,'s1',0),e=>e.code==='permission-denied');
 await assert.rejects(call('boss','s2',0),e=>e.code==='failed-precondition');
 docs.get('serverCatalogMetadata/current').characterWriteFreeze=true;await assert.rejects(call('boss','s1',0),e=>e.code==='failed-precondition');assert.equal(docs.has('serverItemLists/s1'),false);docs.get('serverCatalogMetadata/current').characterWriteFreeze=false;
 docs.delete('serverCatalogMetadata/current');await assert.rejects(call('boss','s1',0),e=>e.code==='failed-precondition');docs.set('serverCatalogMetadata/current',{characterWriteFreeze:'false'});await assert.rejects(call('boss','s1',0),e=>e.code==='failed-precondition');docs.get('serverCatalogMetadata/current').characterWriteFreeze=false;
 assert.deepEqual(await call('boss','s1',0),{revision:1});
 const saved=structuredClone(docs.get('serverItemLists/s1'));
 await assert.rejects(call('boss','s1',0,[]),e=>e.code==='aborted');assert.deepEqual(docs.get('serverItemLists/s1'),saved);
 assert.deepEqual(await call('boss','s1',1,[]),{revision:2});assert.deepEqual(docs.get('appSettings/global'),{serverCoinRates:{s1:4}});
 console.log('Listas de servidor: validação, autorização, servidor ativo e conflito de revisão simulados OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
