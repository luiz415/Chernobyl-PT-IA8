const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),Module=require('node:module'),path=require('node:path');
function load(file,mocks={}){const f=path.resolve(file),m=new Module(f,module),orig=m.require.bind(m);m.require=n=>n in mocks?mocks[n]:orig(n);m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,f);return m.exports;}
const mem=new Map(),storage={loadUIState:(k,d)=>mem.has(k)?mem.get(k):d,saveUIState:(k,v)=>mem.set(k,v)};
const servers=load('src/constants/servers.ts');
const u=load('src/utils/coinRateChartPreferences.ts',{'../storage':storage,'../constants/servers':servers});
const prefs={selected:['auroria','elysian'],period:'7',view:'wave',updatedAt:100};
assert.equal(u.saveLocalCoinRateChartPreferences('alice',prefs),true);
assert.equal(u.saveLocalCoinRateChartPreferences('',prefs),false);
assert.deepEqual(u.readCoinRateChartPreferences('alice',null),prefs);
assert.deepEqual(u.readCoinRateChartPreferences('bob',null),{selected:[],period:'all',view:'step',updatedAt:0});
u.saveLocalCoinRateChartPreferences('bob',{selected:['bellum'],period:'30',view:'points',updatedAt:101});
assert.deepEqual(u.readCoinRateChartPreferences('alice',null),prefs);
assert.deepEqual(u.readCoinRateChartPreferences('alice',{...prefs,view:'points',updatedAt:101}).view,'points');
assert.deepEqual(u.sanitizeCoinRateChartPreferences({selected:['auroria','auroria','invalido'],period:'bad',view:'area'}),{selected:['auroria'],period:'all',view:'wave',updatedAt:0});
assert.equal(u.sanitizeCoinRateChartPreferences({view:'bar'}).view,'step');
assert.equal(u.sanitizeCoinRateChartPreferences({view:'line'}).view,'step');
const blocked=load('src/utils/coinRateChartPreferences.ts',{'../storage':{loadUIState:(_k,d)=>d,saveUIState:()=>{}},'../constants/servers':servers});
assert.equal(blocked.saveLocalCoinRateChartPreferences('alice',prefs),false);
console.log('Preferências: identidade isolada, sincronização temporal e validação OK');
