'use strict';
// Round-trip test (theo tinh thần evaluator "semantic correctness" của JsDeObsBench):
//   source sạch --[javascript-obfuscator]--> obf --[engine của ta]--> deobf
// Yêu cầu: stdout(obf) == stdout(source) == stdout(deobf). Nếu lệch -> engine làm hỏng ngữ nghĩa.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');
const JavaScriptObfuscator = require('javascript-obfuscator');
const { deobfuscate } = require('../src/pipeline');

const CONFIGS = ['identifier-renaming', 'string-array-encoding', 'control-flow-flattening', 'dead-code-injection', 'combined'];
const SRC = path.join(__dirname, 'sources', 'example.js');

function runNode(code) {
  const tmp = path.join(os.tmpdir(), 'rt_' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, code);
  try { return execSync('node ' + tmp, { encoding: 'utf8' }); }
  finally { fs.unlinkSync(tmp); }
}

const source = fs.readFileSync(SRC, 'utf8');
const expected = runNode(source);
console.log('expected stdout:\n' + expected.trim() + '\n');

let pass = 0, fail = 0;
for (const cfg of CONFIGS) {
  const options = JSON.parse(fs.readFileSync(path.join(__dirname, 'configs', cfg + '.json'), 'utf8'));
  options.seed = 42;
  const obf = JavaScriptObfuscator.obfuscate(source, options).getObfuscatedCode();

  let line = `[${cfg}]`;
  try {
    const obfOut = runNode(obf);
    const okObf = obfOut === expected; // sanity: obfuscation giữ behavior

    const { code: deobf } = deobfuscate(obf);
    const deobfOut = runNode(deobf);
    const okSem = deobfOut === expected; // engine giữ ngữ nghĩa
    const reduction = (((Buffer.byteLength(obf) - Buffer.byteLength(deobf)) / Buffer.byteLength(obf)) * 100).toFixed(1);

    const ok = okObf && okSem;
    ok ? pass++ : fail++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${line} obf-sane=${okObf} semantic=${okSem} size ${Buffer.byteLength(obf)}->${Buffer.byteLength(deobf)} (${reduction}%)`);
  } catch (e) {
    fail++;
    console.log(`FAIL ${line} error: ${e.message.split('\n')[0]}`);
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
