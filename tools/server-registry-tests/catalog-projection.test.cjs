const assert=require('node:assert/strict'), ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.resolve('src/utils/serverCatalogProjection.ts'),m=new Module(filename,module);
m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);
const project=m.exports.projectServerCatalog;
const row=(id,name,successorId=null,aliases=[])=>({id,name,successorId,aliases,active:successorId===null,pvpType:'Open PVP',transferOpen:true});
const rows=[row('a','Antigo','c',['Mais antigo']),row('b','Outro','c'),row('c','Atual')];
const state=project(rows), resolved=state.resolveName(' mais ANTIGO ');
assert.equal(resolved.original.id,'a');assert.equal(resolved.current.id,'c');assert.deepEqual(state.activeEntries.map(s=>s.id),['c']);assert.equal(state.resolveName('desconhecido'),null);
// Identidade financeira histórica NÃO usa o ID atual.
const historicalRates={a:10,b:20};assert.equal(historicalRates[resolved.original.id],10);assert.equal(historicalRates[resolved.current.id],undefined);
assert.throws(()=>project([row('a','Um','missing')]));
assert.throws(()=>project([row('a','Um','b'),row('b','Dois','a')]));
assert.throws(()=>project([row('a','Um'),row('b',' um ')]));
assert.throws(()=>project([row('a','Um'),row('a','Dois')]));
assert.throws(()=>project([{...row('a','Um'),active:false}]));
assert.throws(()=>project([row('a','／')]));
assert.deepEqual(rows[0].aliases,['Mais antigo']);
console.log('Projeção: identidade histórica e atual separadas, aliases, colisões e ciclos OK');
