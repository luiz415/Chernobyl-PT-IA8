const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
function load(file,mocks={}){const filename=path.resolve(file),m=new Module(filename,module),orig=m.require.bind(m);m.require=name=>name in mocks?mocks[name]:orig(name);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return m.exports;}
const core=load('src/utils/remoteServerListsCore.ts');let starts=0,stops=0,next,fail,saved=[];
const firestore={collection:(_db,name)=>name,onSnapshot:(_ref,_opts,success,error)=>{starts++;next=success;fail=error;return ()=>stops++;}};
const admin={catalogOperationsAvailableInThisBuild:()=>true,saveRemoteItemListBatch:async edits=>saved.push(edits)};
const service=load('src/services/remoteServerLists.ts',{'firebase/firestore':firestore,'../firebase/config':{db:{}},'./serverCatalogAdminService':admin,'../utils/remoteServerListsCore':core});
const received=[], second=[];const off1=service.subscribeRemoteServerLists(x=>received.push(x)),off2=service.subscribeRemoteServerLists(x=>second.push(x));
assert.equal(starts,1);assert.equal(received.at(-1).status,'loading');
const item={id:'x',name:'X',valueKk:1}, snap=(revision,items,fromCache=false)=>({metadata:{fromCache,hasPendingWrites:false},docs:[{id:'a',data:()=>({serverId:'a',revision,items})}]});
next(snap(1,[item],true));assert.equal(received.at(-1).status,'cache');
(async()=>{
 await assert.rejects(service.commitRemoteServerLists({}, {a:[item]},['a']),/confirmada/);
 next(snap(1,[item]));assert.equal(received.at(-1).status,'fresh');
 const base=received.at(-1).lists;const changed={...item,valueKk:2};
 await service.commitRemoteServerLists(base,{a:[changed]});assert.equal(saved.length,1);assert.equal(saved[0][0].expectedRevision,1);
 next(snap(2,[{...item,valueKk:3}]));await assert.rejects(service.commitRemoteServerLists(base,{a:[changed]}),/outro dispositivo/);assert.equal(saved.length,1);
 const latest=received.at(-1).lists;latest.a.items[0].valueKk=99;assert.equal(second.at(-1).lists.a.items[0].valueKk,3);
 fail();assert.equal(received.at(-1).status,'error');await assert.rejects(service.commitRemoteServerLists(base,{a:[changed]}),/confirmada/);
 off1();assert.equal(stops,0);const stale=next;off2();assert.equal(stops,1);stale(snap(3,[item]));
 const third=[];const off3=service.subscribeRemoteServerLists(x=>third.push(x));assert.equal(starts,2);assert.equal(third.at(-1).status,'loading');off3();
 console.log('Serviço remoto simulado: listener compartilhado, cache, conflito, isolamento e limpeza OK');
})().catch(e=>{console.error(e);process.exitCode=1});
