const assert = require('node:assert/strict');
const fs = require('node:fs'), ts = require('typescript'), Module = require('node:module'), path = require('node:path');
const filename = path.resolve('src/utils/numericDraft.ts'), mod = new Module(filename, module);
mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText, filename);
const {isUnsignedDecimalDraft: valid, acceptDecimalDraft: accept} = mod.exports;
for (const value of ['', '1', '123', '1,', '1.', ',5', '12,3']) assert.equal(valid(value,1), true, value);
for (const value of ['1e3', '-1', '+1', '1,2,3', '1.2,3', '1a', '1,23', ' 1']) assert.equal(valid(value,1), false, value);
assert.equal(valid('1,23', 2), true);
assert.equal(valid('123', 0), true);
assert.equal(valid('1,', 0), false);
function input(value, selectionStart) { return {value, selectionStart, setSelectionRange(a,b) { this.selectionStart=a; this.selectionEnd=b; }}; }
let el = input('12a3', 3); assert.equal(accept(el, '123', 1), false); assert.equal(el.value, '123'); assert.equal(el.selectionStart, 2);
el = input('1xyz3', 4); assert.equal(accept(el, '123', 1), false); assert.equal(el.value, '123'); assert.equal(el.selectionStart, 2);
el = input('12,5', 4); assert.equal(accept(el, '12', 1), true); assert.equal(el.value, '12,5');
console.log('Rascunhos numéricos: digitação, separadores, colagem inválida e cursor OK');
