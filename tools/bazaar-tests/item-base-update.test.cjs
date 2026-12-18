// Teste local do núcleo; sem Firestore nem envio para produção.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript'), Module = require('node:module');
function load(file, mocks = {}) {
  const name = path.resolve(file), mod = new Module(name, module);
  mod.filename = name; mod.paths = module.paths;
  const original = mod.require.bind(mod);
  mod.require = key => key in mocks ? mocks[key] : original(key);
  mod._compile(ts.transpileModule(fs.readFileSync(name, 'utf8'), { compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020} }).outputText, name);
  return mod.exports;
}
const db = new Map(), writes = [];
const storage = { loadUIState: (k, d) => db.has(k) ? db.get(k) : d, saveUIState: (k, v) => { db.set(k, v); writes.push(k); } };
const servers = load('src/constants/servers.ts');
const watched = load('src/utils/bazaarWatchedItems.ts', {'../storage': storage, '../constants/servers': servers, './expectedProfit': {EXPECTED_ALL_ITEMS: [], readLocalExpectedProfitValues: () => ({}), persistExpectedProfitEntryPatches: async () => ({remoteOk: true})}});
db.set(watched.BAZAAR_ITEMS_LAST_QUERY_KEY, {results: [{id:'1',server:'Eldrian',matches:[{watchedName:'Teste',foundName:'Teste',tier:0,amount:1,baseValueKk:5,totalKk:5}],totalKk:5,manualTotalKk:77},{id:'2',server:'Elysian',matches:[{watchedName:'Teste',foundName:'Teste',tier:0,amount:1,baseValueKk:8,totalKk:8}],totalKk:8}]});
db.set(watched.BAZAAR_WATCHED_ITEMS_BY_SERVER_KEY, {Eldrian:[{id:'1',name:'Teste',valueKk:5}],Elysian:[{id:'2',name:'Teste',valueKk:8}]});
const args = {scope:'server', server:'Eldrian', itemName:'Teste', valueKk:10, serverUniverse:['Eldrian','Elysian']};
assert.equal(watched.applyOfficialWatchedItemUpdate(args).ok, true);
assert.equal(watched.loadWatchedItemsByServer().Eldrian[0].valueKk, 10);
assert.equal(watched.loadWatchedItemsByServer().Elysian[0].valueKk, 8);
assert.equal(watched.loadItemsLastQuery().results[0].manualTotalKk, 77);
assert.equal(watched.loadItemsLastQuery().results[1].totalKk, 8);
const count = writes.length;
assert.deepEqual(watched.applyOfficialWatchedItemUpdate(args).changedServers, []);
assert.equal(writes.length, count);
assert.equal(watched.applyOfficialWatchedItemUpdate({...args,scope:'all'}).ok,true);
assert.equal(watched.loadWatchedItemsByServer().Elysian[0].valueKk,10);
console.log('Valor base: servidor isolado, total personalizado, idempotência e Todos OK');
