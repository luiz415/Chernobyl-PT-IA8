const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
function load(file,mocks={}) {const filename=path.resolve(file),m=new Module(filename,module),orig=m.require.bind(m);m.require=name=>name in mocks?mocks[name]:orig(name);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return m.exports;}
const core=load('functions/src/serverCatalogCore.ts');
const seed=load('functions/src/serverCatalogSeed.ts',{'./serverCatalogCore.js':core});
const projection=load('src/utils/serverCatalogProjection.ts');
const constants=load('src/constants/servers.ts');
const initial=seed.buildInitialServerCatalog();
assert.deepEqual(initial.servers.filter(x=>x.active).map(x=>x.name),[...constants.OFFICIAL_SERVERS]);
for(const server of initial.servers.filter(x=>x.active)) assert.deepEqual({pvpType:server.pvpType,transferOpen:server.transferOpen},constants.SERVER_META[server.name]);
const view=projection.projectServerCatalog(initial.servers);
for(const [name,expected] of [['Spectrum','Bellum'],['Serenian','Eldrian'],['Halorian','Eldrian'],['Etherian','Obsidian'],['Divinian','Obsidian'],['Grimoria 01','Drakaria'],['Grimoria II','Malveria'],['Asterian I','Asterian 1'],['Tormentum','Tenebrium']]) assert.equal(view.resolveName(name).current.name,expected);
assert.equal(view.resolveName('Spectrum').original.id,'historical_spectrum');
assert.equal(view.resolveName('Spectrum').original.pvpType,null);
for(const name of ['Infernum 1','Infernum 01','Infernum I','Infernum 2','Infernum 02','Infernum II','Infernum 3','Infernum 03','Infernum III']) {assert.equal(view.resolveName(name),null);assert.equal(initial.names.find(x=>x.id===core.catalogNameId(name)).reserved,true);}
class HttpsError extends Error {constructor(code,message){super(message);this.code=code;}}
const docs=new Map([['users/boss',{role:'Boss',status:'aprovado'}],['users/normal',{role:'Normal',status:'aprovado'}],['users/blocked',{role:'Boss',status:'recusado'}]]);
const db={doc:path=>({path}),collection:path=>({limit:()=>({query:path})}),runTransaction:async fn=>{let written=false;const writes=[];const tx={get:async ref=>{if(written)throw Error('read after write');if(ref.query)return {empty:![...docs.keys()].some(k=>k.startsWith(ref.query+'/'))};const v=docs.get(ref.path);return {exists:v!==undefined,get:k=>v?.[k]};},create:(ref,value)=>{written=true;writes.push([ref.path,value]);}};const result=await fn(tx);for(const [key] of writes)if(docs.has(key))throw Error('exists');for(const [key,value] of writes)docs.set(key,value);return result;}};
const service=load('functions/src/serverCatalogInitialize.ts',{'firebase-admin/app':{getApps:()=>[{}],initializeApp:()=>{}},'firebase-admin/firestore':{FieldValue:{serverTimestamp:()=> 'SERVER_TIME'},getFirestore:()=>db},'firebase-functions/v2/https':{HttpsError,onCall:fn=>fn},'./serverCatalogSeed.js':seed});
const call=(uid,confirm)=>service.initializeServerCatalog({auth:uid?{uid}:null,data:{confirm}});
(async()=>{
 await assert.rejects(call(null,true),e=>e.code==='unauthenticated');
 await assert.rejects(call('boss',false),e=>e.code==='invalid-argument');
 for(const uid of ['normal','blocked']) await assert.rejects(call(uid,true),e=>e.code==='permission-denied');
 docs.set('serverItemLists/orphan',{revision:1});const old=structuredClone([...docs]);
 await assert.rejects(call('boss',true),e=>e.code==='failed-precondition');assert.deepEqual([...docs],old);docs.delete('serverItemLists/orphan');
 const result=await call('boss',true);assert.equal(result.servers,initial.servers.length);assert.equal(result.names,initial.names.length);
 const metadata=docs.get('serverCatalogMetadata/current');assert.equal(metadata.writeEnabled,false);assert.equal(metadata.mergeEnabled,false);assert.equal(metadata.characterWriteFreeze,false);assert.equal(metadata.characterEpochRequired,false);assert.equal(metadata.characterCatalogEpoch,1);assert.equal(metadata.revision,1);
 assert.equal(docs.get('serverCatalogEvents/bootstrap_v1').actorUid,'boss');
 const after=structuredClone([...docs]);await assert.rejects(call('boss',true),e=>e.code==='failed-precondition');assert.deepEqual([...docs],after);
 console.log('Inicialização simulada: equivalência com lista atual, aliases, origens, reservas, autorização e travas OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
