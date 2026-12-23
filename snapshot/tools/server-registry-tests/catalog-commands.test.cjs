const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
function load(file){const filename=path.resolve(file),m=new Module(filename,module);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return m.exports;}
const proj=load('src/utils/serverCatalogProjection.ts'),ui=load('src/utils/serverCatalogCommands.ts'),backend=load('functions/src/serverCatalogCore.ts');
const entry=(id,name)=>({id,name,aliases:[],active:true,successorId:null,pvpType:'Open PVP',transferOpen:true});
const catalog=proj.projectServerCatalog([entry('a','Alpha'),entry('b','Beta')]);
const draft={kind:'create',name:'Nova',pvpType:'Non PVP',transfer:'closed',editId:'',sourceIds:[],itemSourceId:'',itemSourceRevision:null};
const build=(d)=>ui.buildCatalogCommand(d,catalog,1,'op_1','srv_new');
assert.deepEqual(backend.parseCatalogCommand(build(draft)).target,{id:'srv_new',name:'Nova',pvpType:'Non PVP',transferOpen:false});
assert.equal(backend.parseCatalogCommand(build({...draft,kind:'edit',editId:'a',name:'Alpha'})).target.id,'a');
assert.throws(()=>build({...draft,name:' alpha '}));assert.throws(()=>build({...draft,pvpType:''}));assert.throws(()=>build({...draft,transfer:''}));
const merge={...draft,kind:'merge',sourceIds:['a','b'],itemSourceId:'a',itemSourceRevision:3};
assert.deepEqual(backend.parseCatalogCommand(build(merge)).sourceIds,['a','b']);
assert.throws(()=>build({...merge,sourceIds:['a','a']}));assert.throws(()=>build({...merge,itemSourceRevision:null}));assert.throws(()=>build({...merge,itemSourceId:'missing'}));
console.log('Formulário de catálogo: campos obrigatórios, colisões e contrato do backend OK');
