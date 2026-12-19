const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),Module=require('node:module'),path=require('node:path');
function load(file,mocks={}){const f=path.resolve(file),m=new Module(f,module),orig=m.require.bind(m);m.require=n=>n in mocks?mocks[n]:orig(n);m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,f);return m.exports;}
const auth={currentUser:{uid:'alice'}}, writes=[];let release;
const wait=new Promise(resolve=>{release=resolve;});
const api={doc:(_db,collection,uid)=>`${collection}/${uid}`,updateDoc:async (ref,patch)=>{writes.push({ref,patch});if(writes.length===1)await wait;}};
const {persistCoinRateChartPreferences:save}=load('src/services/coinRateChartPreferencesService.ts',{'firebase/firestore':api,'../firebase/config':{auth,db:{},isSimulationMode:false}});
const first={selected:['auroria'],period:'7',view:'wave',updatedAt:100};const second={...first,view:'points',updatedAt:101};
(async()=>{
 const a=save('alice',first),b=save('alice',second);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(writes.length,1);assert.equal(writes[0].ref,'users/alice');assert.deepEqual(Object.keys(writes[0].patch),['rcChartPreferences']);
 release();await Promise.all([a,b]);
 assert.equal(writes.length,2);assert.deepEqual(writes.map(w=>w.patch.rcChartPreferences.updatedAt),[100,101]);
 auth.currentUser={uid:'bob'};
 await assert.rejects(save('alice',second),/Sessão mudou/);assert.equal(writes.length,2);
 await save('bob',first);assert.equal(writes[2].ref,'users/bob');
 console.log('Preferências remotas: gravações ordenadas, campo isolado e validação de identidade OK');
})().catch(e=>{console.error(e);process.exitCode=1});
