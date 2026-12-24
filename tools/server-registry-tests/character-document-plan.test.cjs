const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
function load(file,mocks={}){const filename=path.resolve(file),m=new Module(filename,module),orig=m.require.bind(m);m.require=name=>name in mocks?mocks[name]:orig(name);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return m.exports;}
const registry=load('src/utils/serverRegistryCore.ts');
const preview=load('src/utils/serverMergePreview.ts',{'./serverRegistryCore':registry});
const {planCharacterDocuments}=load('src/utils/serverCharacterMigrationPlan.ts',{'./serverMergePreview':preview});
let state={revision:0,servers:[],events:[]};for(const [i,name] of ['Alpha','Beta','Terceiro'].entries())state=registry.createRegistryServer(state,{id:`s${i+1}`,name,pvpType:'Open PVP',transferOpen:true},{eventId:`e${i}`,actorUid:'boss',atMs:i+1});
state=registry.editRegistryServer(state,'s1',{name:'Alpha Novo',pvpType:'Retro PVP',transferOpen:false},{eventId:'rename',actorUid:'boss',atMs:4});
const target={id:'result',name:'Destino'}, sources=['s1','s2'];
const input=[{collection:'userCharacters',documentId:'a',versionToken:'v1',data:{ownerName:'X',characters:[{id:'1',personagem:'Mesmo',servidor:'Alpha',auctionId:'42',items:[1],questStatusHistory:[{x:1}]},{id:'2',personagem:'Mesmo',servidor:'Beta',auctionId:'99'}]}},{collection:'sharedCharacters',documentId:'a',versionToken:'v2',data:{probableMarkers:{'1':true},characters:[{id:'1',servidor:'Alpha Novo'},{id:'3',servidor:'Desconhecido'}]}},{collection:'userCharacters',documentId:'b',versionToken:'v3',data:{other:'preservar'}}];
const original=structuredClone(input),plan=planCharacterDocuments(state,sources,target,input);
assert.deepEqual(input,original);assert.equal(plan.documents.length,2);assert.equal(plan.invalidDocuments.length,1);
assert.deepEqual(plan.documents[0].characters.map(c=>c.servidor),['Destino','Destino']);assert.equal(plan.documents[0].characters[0].auctionId,'42');assert.equal(plan.documents[0].characters[1].auctionId,'99');assert.deepEqual(plan.documents[0].characters[0].questStatusHistory,[{x:1}]);assert.equal(plan.documents[0].receipts[0].oldServer,'Alpha');assert.equal(plan.documents[0].receipts[0].originalServerId,'s1');
assert.equal(plan.documents[1].characters[1].servidor,'Desconhecido');assert.equal(plan.documents[1].review[0].reason,'unknown-server');
assert.throws(()=>planCharacterDocuments(state,sources,target,[input[0],input[0]]),/duplicado/);assert.throws(()=>planCharacterDocuments(state,sources,target,[{...input[0],versionToken:''}]),/versão/);
const collision=structuredClone(state);collision.servers[1].aliases.push('ALPHA');assert.throws(()=>planCharacterDocuments(collision,sources,target,[]),/ambíguo/);
const cycle=structuredClone(state);cycle.servers[0].successorId='s2';cycle.servers[1].successorId='s1';assert.throws(()=>planCharacterDocuments(cycle,sources,target,[]),/Ciclo/);
const missing=structuredClone(state);missing.servers[0].successorId='absent';assert.throws(()=>planCharacterDocuments(missing,sources,target,[]),/Sucessor/);
console.log('Planejamento em memória: documentos privados e compartilhados, recibos, ambiguidade e integridade do catálogo OK');
