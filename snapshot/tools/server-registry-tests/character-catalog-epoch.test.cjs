const assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.resolve('src/utils/characterCatalogEpoch.ts'),m=new Module(filename,module);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,filename);
const {parseCharacterCatalogEpoch:parse,stampCharacterCatalogEpoch:stamp}=m.exports;
for(const input of [null,{}, {characterEpochRequired:false,characterCatalogEpoch:1},{characterEpochRequired:true,characterCatalogEpoch:0},{characterEpochRequired:true,characterCatalogEpoch:1.1}])assert.equal(parse('u',input),null);
const epoch=parse('u',{characterEpochRequired:true,characterCatalogEpoch:5});assert.deepEqual(epoch,{uid:'u',generation:5});
const payload={ownerUid:'u',characters:[{id:'c',servidor:'Alpha'}]};const saved=structuredClone(payload);
assert.deepEqual(stamp(payload,epoch,'u','nonce'),{...payload,characterCatalogEpoch:5,catalogWriteNonce:'nonce'});assert.deepEqual(payload,saved);
assert.deepEqual(stamp(payload,epoch,'other','nonce'),payload);assert.deepEqual(stamp(payload,null,'u','nonce'),payload);assert.throws(()=>stamp(payload,epoch,'u',''));
// O rascunho retém a geração capturada, mesmo que o catálogo avance.
assert.equal(stamp(payload,epoch,'u','other').characterCatalogEpoch,5);assert.equal(parse('u',{characterEpochRequired:true,characterCatalogEpoch:6}).generation,6);
console.log('Geração de personagens: sessão fixada, identidade do usuário e preservação de payload OK');
