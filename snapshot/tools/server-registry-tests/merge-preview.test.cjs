const assert = require('node:assert/strict'), ts = require('typescript'), fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
function load(file,mocks={}) {const filename=path.resolve(file), m=new Module(filename,module), original=m.require.bind(m);m.require=name=>name in mocks?mocks[name]:original(name);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return m.exports;}
const core=load('src/utils/serverRegistryCore.ts'), preview=load('src/utils/serverMergePreview.ts',{'./serverRegistryCore':core});
let registry={revision:0,servers:[],events:[]}; let t=0; const meta=()=>({eventId:`e_${++t}`,actorUid:'boss',atMs:1000+t});
const mk=(id,name,pvpType,transferOpen)=>({id,name,pvpType,transferOpen});
for(const pvp of ['Open PVP','Retro PVP','Non PVP']) for(const transfer of [true,false]) {const n=t+1;registry=core.createRegistryServer(registry,mk('s'+n,'Servidor '+n,pvp,transfer),meta());assert.equal(registry.servers.at(-1).pvpType,pvp);assert.equal(registry.servers.at(-1).transferOpen,transfer);}
assert.throws(()=>core.createRegistryServer(registry,mk('bad','Falha','invalid',true),meta()));
const input=[{id:'a',personagem:'Mesmo nome',servidor:'Servidor 1',itens:[{id:'item-1',value:3}],questHistory:[{valor:8}],auctionId:'42'}, {id:'b',personagem:'Mesmo nome',servidor:'Servidor 2',auctionId:'99'}, {id:'c',servidor:'Servidor 3'}, {id:'d',servidor:'desconhecido'}, {id:'dup',servidor:'Servidor 1'}, {id:'dup',servidor:'Servidor 2'}, {servidor:'Servidor 1'}];
const old=structuredClone(input), target={id:'new',name:'Novo'}, result=preview.previewCharacterMerge(registry,['s1','s2'],target,input);
assert.deepEqual(input,old);assert.equal(result.characters[0].servidor,'Novo');assert.equal(result.characters[1].servidor,'Novo');assert.equal(result.characters[2].servidor,'Servidor 3');
assert.equal(result.characters[0].auctionId,'42');assert.equal(result.characters[1].auctionId,'99');assert.deepEqual(result.characters[0].itens,old[0].itens);assert.deepEqual(result.characters[0].questHistory,old[0].questHistory);
assert.equal(result.receipts.length,2);assert.equal(result.receipts[0].originalServerId,'s1');assert.deepEqual(result.review.map(x=>x.reason),['unknown-server','duplicate-id','duplicate-id','missing-id']);
const repeat=preview.previewCharacterMerge(registry,['s1','s2'],target,result.characters);assert.equal(repeat.receipts.length,0);assert.deepEqual(repeat.characters,result.characters);assert.equal(repeat.review.filter(x=>x.reason==='target-server-unverified').length,2);
assert.throws(()=>preview.previewCharacterMerge(registry,['s1','s1'],target,input));assert.throws(()=>preview.previewCharacterMerge(registry,['s1','s2'],{id:'new',name:'Servidor 3'},input));
const list=[{id:'i1',name:'Um',valueKk:2.5,updatedAtMs:42}];const imported=preview.previewItemListImport('s1','s1',list);assert.deepEqual(imported,list);assert.notEqual(imported[0],list[0]);assert.throws(()=>preview.previewItemListImport('s1','s2',list));assert.throws(()=>preview.previewItemListImport('s1','s1',null));assert.throws(()=>preview.previewItemListImport('s1','s1',[list[0],{...list[0],id:'i2',name:' um '}]))
console.log('Prévia isolada: atributos, personagens, IDs de leilão, revisão, repetição e importação explícita OK');
// Simulador de modelo em memória. Não é o executor Firestore da aplicação.
function simulateMerge(state, expectedRevision, failBeforeCommit=false) {
  if (state.registry.revision !== expectedRevision) throw Error('revision conflict');
  const targetInput=mk('target','Destino','Non PVP',false);
  const copies=preview.previewItemListImport('s1','s1',state.itemLists.s1);
  const chars=preview.previewCharacterMerge(state.registry,['s1','s2'],targetInput,state.characters);
  const nextRegistry=core.mergeRegistryServers(state.registry,['s1','s2'],targetInput,{eventId:'merge_test',actorUid:'boss',atMs:9999});
  const staged={...state,registry:nextRegistry,characters:chars.characters,receipts:chars.receipts,itemLists:{...state.itemLists,target:copies},rates:{...state.rates},histories:{...state.histories}};
  if(failBeforeCommit) throw Error('simulated interruption');
  return staged;
}
const world={registry,characters:input,itemLists:{s1:list,s2:[{id:'i2',name:'Um',valueKk:9}]},rates:{s1:{buy:2,sell:3},s2:{buy:5,sell:6}},histories:{s1:[{sale:3}],s2:[{sale:6}]}};
const oldWorld=structuredClone(world);
assert.throws(()=>simulateMerge(world,registry.revision,true),/interruption/);assert.deepEqual(world,oldWorld);
const merged=simulateMerge(world,registry.revision);assert.deepEqual(world,oldWorld);assert.deepEqual(merged.itemLists.target,list);assert.equal(merged.rates.target,undefined);assert.equal(merged.histories.target,undefined);assert.deepEqual(merged.rates,world.rates);assert.deepEqual(merged.histories,world.histories);assert.equal(merged.characters[0].servidor,'Destino');
assert.throws(()=>simulateMerge(merged,registry.revision),/revision conflict/);
console.log('Simulação em memória: staging, falha antes do commit, conflito de revisão, lista e ausência de cotação herdada OK');
