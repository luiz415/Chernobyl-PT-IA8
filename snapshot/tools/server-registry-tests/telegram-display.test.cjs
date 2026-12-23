const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
function load(file,mocks={}) {const filename=path.resolve(file),m=new Module(filename,module),orig=m.require.bind(m);m.require=name=>name in mocks?mocks[name]:orig(name);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);return m.exports;}
const core=load('functions/src/serverDisplayCore.ts'),telegram=load('functions/src/telegramCore.ts');
const display=core.buildDisplayServerResolver([{id:'a',name:'Antigo',aliases:['Antigão'],active:false,successorId:'b'},{id:'b',name:'Atual',aliases:[],active:true,successorId:null}]);
assert.equal(display(' Antigão '),'Atual');assert.equal(display('desconhecido'),'desconhecido');
assert.throws(()=>core.buildDisplayServerResolver([{id:'a',name:'A',aliases:[],active:false,successorId:'b'}]));
assert.throws(()=>core.buildDisplayServerResolver([{id:'a',name:'A',aliases:[],active:false,successorId:'b'},{id:'b',name:'B',aliases:[],active:false,successorId:'a'}]));
assert.throws(()=>core.buildDisplayServerResolver([{id:'a',name:'A',aliases:[],active:true,successorId:null},{id:'b',name:'a',aliases:[],active:true,successorId:null}]));
// O rótulo muda, mas a cotação continua usando o servidor congelado do leilão.
const rates=telegram.sanitizeServerCoinRates({antigo:2,atual:8});const original={id:'123',server:'Antigo'};
const calculated=telegram.serverCoinRateOf(rates,original.server);const shown={...original,server:display(original.server)};
assert.equal(calculated,2);assert.equal(shown.server,'Atual');assert.equal(shown.id,'123');assert.equal(original.server,'Antigo');
const loader=load('functions/src/serverDisplay.ts',{'./serverDisplayCore.js':core});let reads=0, enabled=false, docs=[];
const db={collection:name=>({doc:()=>({get:async()=>{reads++;return {exists:true,get:()=>enabled};}}),get:async()=>{reads++;return {docs};}})};
(async()=>{
 delete process.env.SERVER_CATALOG_TELEGRAM_ENABLED;assert.equal((await loader.loadTelegramServerDisplay(db))('Antigo'),'Antigo');assert.equal(reads,0);
 process.env.SERVER_CATALOG_TELEGRAM_ENABLED='true';assert.equal((await loader.loadTelegramServerDisplay(db))('Antigo'),'Antigo');assert.equal(reads,1);
 enabled=true;docs=[{id:'a',data:()=>({id:'a',name:'Antigo',aliases:[],active:false,successorId:'b'})},{id:'b',data:()=>({id:'b',name:'Atual',aliases:[],active:true,successorId:null})}];
 assert.equal((await loader.loadTelegramServerDisplay(db))('Antigo'),'Atual');
 docs=[{id:'different',data:()=>({id:'a'})}];await assert.rejects(loader.loadTelegramServerDisplay(db));
 delete process.env.SERVER_CATALOG_TELEGRAM_ENABLED;
 console.log('Telegram: rótulo com duas travas, sem alterar ID ou cotação de origem OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
