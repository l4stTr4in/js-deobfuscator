'use strict';
const fs = require('fs');
const path = require('path');
const { deobfuscate } = require('../src/pipeline');

let pass = 0, fail = 0;
const check = (name, cond) => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} - ${name}`);
  cond ? pass++ : fail++;
};

const sample = fs.readFileSync(path.join(__dirname, 'samples', 'sample1.js'), 'utf8');
const { code, passes } = deobfuscate(sample);

console.log('--- output ---\n' + code + '\n--------------');
console.log('passes: ' + passes.join(' -> ') + '\n');

check('hex -> "Hello, world!"', code.includes('Hello, world!'));
check('atob -> "Hello World"', code.includes('Hello World'));
check('no \\x hex escapes remain', !code.includes('\\x'));
check('no atob() call remains', !/\batob\s*\(/.test(code));
check('dead "if(false)" removed', !code.includes('dead branch'));
check('opaque-ish "if(2>1)" -> kept body', code.includes('kept'));
check('unused var removed', !code.includes('never used'));
check('folded 2+3*4 -> 14', /\b14\b/.test(code) && !/3\s*\*\s*4/.test(code));

// ---------------------------------------------------------------------------
// Test các pass nâng cao trên snippet thủ công (mô phỏng output javascript-obfuscator),
// kiểm tra TỪNG kỹ thuật riêng — đúng tinh thần "mỗi kỹ thuật có ít nhất 1 sample"
// (CLAUDE.md §8).
// ---------------------------------------------------------------------------
console.log('\n--- advanced passes ---');

// Chạy snippet test (thủ công, tin cậy — KHÔNG phải mã target) với console giả để bắt
// stdout, kiểm tra ngữ nghĩa được bảo toàn sau deobfuscate.
const runCaptured = (src) => {
  const logs = [];
  new Function('console', src)({ log: (...a) => logs.push(a.join(' ')) });
  return logs.join('\n');
};

// (A) Object-proxy inlining: obj['k'](a,b) -> a OP b, và đọc hằng obj['c'] -> literal.
const proxySrc = `
function f(x) {
  var _p = {
    'mul': function (a, b) { return a * b; },
    'add': function (a, b) { return a + b; },
    'tag': 'hi'
  };
  return _p['add'](_p['mul'](x, 2), 0) + _p['tag'];
}
console.log(f(3));
`;
const proxyOut = deobfuscate(proxySrc).code;
check('proxy: object literal inlined away', !/var\s+_p\s*=/.test(proxyOut));
check('proxy: x * 2 lộ ra', /x\s*\*\s*2/.test(proxyOut));
check('proxy: const prop "hi" inlined', proxyOut.includes('"hi"') || proxyOut.includes("'hi'"));
check('proxy: semantics preserved (f(3)=="6hi")', runCaptured(proxyOut) === '6hi');

// (B) Control-flow un-flattening: switch-dispatcher -> luồng thẳng.
const cffSrc = `
function g(n) {
  var order = '2|0|1'.split('|'), i = 0;
  while (true) {
    switch (order[i++]) {
      case '0': var b = a + 1; continue;
      case '1': return b * 2;
      case '2': var a = n; continue;
    }
    break;
  }
}
console.log(g(5));
`;
const cffOut = deobfuscate(cffSrc).code;
check('cff: switch dispatcher removed', !/switch\s*\(/.test(cffOut));
check('cff: order-array string gone', !cffOut.includes('2|0|1'));
check('cff: semantics preserved (g(5)==12)', runCaptured(cffOut) === '12');

// (C) Dead self-referential function removal + readability normalize.
const deadSrc = `
function used() { return obj['key']; }
function _0xdead() { var z = [1]; _0xdead = function () { return z; }; return _0xdead(); }
var obj = { 'key': 7 };
console.log(used()['toFixed'](0x2));
`;
const deadOut = deobfuscate(deadSrc).code;
check('dead-fn: self-referential _0xdead removed', !deadOut.includes('_0xdead'));
check('normalize: obj["key"] -> obj.key (dot)', !/\[\s*['"]key['"]\s*\]/.test(deadOut));
check('normalize: hex 0x2 -> decimal 2', /toFixed\(2\)/.test(deadOut) && !/0x2/.test(deadOut));

// (D) Self-defending + debug-protection stripping (chữ ký .search('(((.+)+)+)+$') và
// .constructor('debugger')) — guard bị gỡ, logic thật giữ nguyên & chạy đúng.
const guardSrc = `
function compute(x) { return x * 2; }
var _ctrl = function () { var f = true; return function (a, b) { var g = f ? function () { if (b) { var r = b.apply(a, arguments); b = null; return r; } } : function () {}; f = false; return g; }; }();
var _check = _ctrl(this, function () { return _check['toString']()['search']('(((.+)+)+)+$'); });
_check();
function _dbg(c) { function inner(d) { (function () { return true; })['constructor']('debu' + 'gger')['call']('x'); inner(++d); } try { if (c) return inner; else inner(0); } catch (e) {} }
_dbg();
console.log(compute(21));
`;
const guardOut = deobfuscate(guardSrc).code;
check('guard: self-defending .search signature gone', !guardOut.includes('(((.+)+)+)+$'));
check('guard: debug .constructor("debugger") gone', !/constructor\(\s*['"]debugger/.test(guardOut) && !guardOut.includes("'debu'") && !/\bdebugger\b/.test(guardOut));
check('guard: real fn kept', /function compute/.test(guardOut));
check('guard: semantics preserved (compute(21)==42)', runCaptured(guardOut) === '42');

// (E) Eval-packer (Dean Edwards P.A.C.K.E.R) unpacking — bung tĩnh (không eval payload).
const packed = "eval(function(p,a,c,k,e,d){e=function(c){return(c<a?'':e(parseInt(c/a)))+((c=c%a)>35?String.fromCharCode(c+29):c.toString(36))};while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+e(c)+'\\\\b','g'),k[c]);return p}('0(\"1 2\")',62,3,'console_log_marker|hello|world'.split('|'),0,{}))";
const packedOut = deobfuscate(packed).code;
check('packer: unpacked (keyword console_log_marker lộ ra)', packedOut.includes('console_log_marker'));
check('packer: không còn lời gọi eval(', !/\beval\s*\(/.test(packedOut));
check('packer: không còn khung function(p,a,c,k,e,d)', !/p,\s*a,\s*c,\s*k,\s*e,\s*d/.test(packedOut));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
