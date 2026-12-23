const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
function load(file,mocks={}) {const filename=path.resolve(file),m=new Module(filename,module),orig=m.require.bind(m);m.require=name=>name in mocks?mocks[name]:orig(name);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return m.exports;}
const core=load('src/utils/serverRegistryCore.ts'), preview=load('src/utils/serverMergePreview.ts',{'./serverRegistryCore':core});
const util=load('src/utils/serverCatalogLocalImport.ts',{'./bazaarWatchedItems':{BAZAAR_WATCHED_ITEMS_BY_SERVER_KEY:'items'},'./serverMergePreview':preview});
const value=JSON.stringify({Alpha:[{id:'i1',name:'Item',valueKk:1.5}],Beta:[{id:'i2',name:'Item',valueKk:8}]});let reads=0;
const storage={getItem:key=>{reads++;assert.equal(key,'items');return value;},setItem:()=>{throw Error('must not write');}};
const lists=util.readLocalItemListCandidates(storage);const result=util.previewLocalItemList('Alpha',lists);
assert.deepEqual(result,[{id:'i1',name:'Item',valueKk:1.5}]);assert.notEqual(result,lists.Alpha);assert.equal(reads,1);
assert.throws(()=>util.previewLocalItemList('Other',lists));
assert.throws(()=>util.readLocalItemListCandidates({getItem:()=>'{'}));
assert.deepEqual(util.readLocalItemListCandidates({getItem:()=>null}),{});
assert.throws(()=>util.previewLocalItemList('A',{A:[{id:'a',name:'',valueKk:1}]}));
console.log('Importação local: leitura sem escrita, escolha explícita e prévia validadas');
