const assert=require('node:assert/strict'), fs=require('node:fs'), ts=require('typescript'), Module=require('node:module'), path=require('node:path');
const file=path.resolve('src/utils/coinRateResetPlan.ts'), mod=new Module(file,module);
mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,file);
const {beginOrResumeCoinRateReset:begin,assertCoinRateResetCanFinish:finish}=mod.exports;
const lock=begin(null,'reset_1',1700000000000);
assert.deepEqual(lock,{operationId:'reset_1',initiatedAt:1700000000000});
assert.strictEqual(begin(lock,'reset_2',1700000000100),lock); // retomada não substitui outro reset
assert.throws(()=>begin(null,'../reset',1),/inválido/);
assert.throws(()=>begin(null,'reset_1',0),/inválida/);
assert.throws(()=>finish(lock,'reset_2',0),/mudou/);
assert.throws(()=>finish(lock,'reset_1',1),/existem/);
assert.throws(()=>finish(lock,'reset_1',-1),/inválida/);
assert.doesNotThrow(()=>finish(lock,'reset_1',0));
console.log('Plano de reset: bloqueio, retomada e proteção contra conclusão prematura OK');
