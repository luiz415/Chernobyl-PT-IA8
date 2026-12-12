// Executar após npm --prefix functions run build. Sem rede nem Firestore.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const path = require('node:path');
function load(file, mocks = {}) {
  const filename = path.resolve(file), mod = new Module(filename, module);
  mod.filename = filename; mod.paths = module.paths;
  const original = mod.require.bind(mod);
  mod.require = key => key in mocks ? mocks[key] : original(key);
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText, filename);
  return mod.exports;
}
const servers = load('src/constants/servers.ts');
const stats = load('src/utils/bazaarHistoryStats.ts', {'../constants/servers': servers});
const core = require('../../functions/lib/telegramCore.js');
const roman = ['I','II','III','IV','V'];
assert.equal(new Set(servers.OFFICIAL_SERVERS).size, 20);
for (let i=0;i<5;i++) {
  const canonical = `Asterian ${i+1}`, external = `Asterian ${roman[i]}`;
  assert.ok(servers.SERVER_OPTIONS.includes(canonical));
  assert.equal(servers.normalizeServerName(external), canonical);
  assert.equal(servers.normalizeServerName(`  ${external.toLowerCase()}  `), canonical);
  assert.equal(servers.serverLabel(external), canonical);
  assert.equal(servers.serverKey(external), canonical.toLowerCase());
  assert.ok(servers.isSameServer(external, canonical));
  assert.deepEqual(servers.getServerMeta(external), {pvpType:'Non PVP', transferOpen:false});
  assert.equal(core.toWatchCharacter({server:external}).server, canonical);
  assert.equal(core.serverCoinRateOf(core.sanitizeServerCoinRates({[canonical]:10}), external),10);
}
assert.equal(servers.normalizeServerName('Grimoria III'),'Drakaria');
assert.equal(servers.getServerMeta('Eldrian').transferOpen,false);
assert.equal(servers.serverKey('Infernum I'),'');
assert.ok(!servers.isSameServer('Asterian I','Asterian II'));
const tuple = {v:'Knight',l:100,b:500,i:0};
const docs = [{ym:'2026-01',server:'Asterian I',auctions:{a:tuple}},{ym:'2026-01',server:'Asterian 1',auctions:{b:tuple}},{ym:'2026-01',server:'Asterian II',auctions:{c:tuple}}];
const filters = stats.defaultHistoryFilters(); filters.servers=['Asterian 1'];
const summary = stats.computeStatsFromMetricDocs(docs, filters, ()=>null);
assert.equal(summary.count,2);
assert.deepEqual(summary.byServer,[{label:'Asterian 1',count:2}]);
console.log('Asterian: 5 aliases, cadastro, classificação, backend e filtros históricos OK');
