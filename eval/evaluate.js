'use strict';
// Chấm điểm engine trên dataset JsDeObsBench (có ground truth = bản gốc).
// 3 trục (3/4 trục của JsDeObsBench; trục "chạy đúng" cần bộ test stdin nên tách riêng):
//   1) syntax: output deobfuscate có parse được không
//   2) simplification: giảm bytes & giảm số node AST (so với bản đã làm rối)
//   3) similarity-to-original: độ giống bản gốc (Jaccard token) — chỉ báo dễ đọc
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const { deobfuscate } = require('../src/pipeline');

const ROOT = process.argv[2] || '/home/claude/jsdeob/build_dataset';
const N = parseInt(process.argv[3] || '25', 10);
const DIRS = {
  'name-obfuscation': 'codenet_dataset_name-obfuscation',
  'string-obfuscation': 'codenet_dataset_string-obfuscation',
  'control-flow-flattening': 'codenet_dataset_control-flow-flattening',
  'combinations': 'codenet_dataset_combinations',
};

function tokens(code) {
  return new Set((code.match(/[A-Za-z_$][\w$]*|\d+|[^\s\w]/g) || []));
}
function jaccard(a, b) {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const uni = a.size + b.size - inter;
  return uni === 0 ? 1 : inter / uni;
}
function nodeCount(code) {
  try {
    const ast = parser.parse(code, { sourceType: 'unambiguous', errorRecovery: true });
    let n = 0;
    (function walk(o) {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) return o.forEach(walk);
      if (typeof o.type === 'string') n++;
      for (const k in o) if (k !== 'loc' && k !== 'start' && k !== 'end') walk(o[k]);
    })(ast);
    return n;
  } catch { return null; }
}
function parses(code) {
  try { parser.parse(code, { sourceType: 'unambiguous' }); return true; } catch { return false; }
}

const rows = [];
const summary = {};
for (const [label, dir] of Object.entries(DIRS)) {
  const full = path.join(ROOT, dir);
  // Quét đệ quy vì một số nhóm (combinations) có thư mục con.
  const findObf = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) return findObf(p);
    return e.name.endsWith('.obf.js') ? [p] : [];
  });
  const obfFiles = findObf(full).sort().slice(0, N);
  const agg = { n: 0, syntaxOk: 0, byteRed: [], nodeRed: [], simObf: [], simDeobf: [] };

  for (const obfPath of obfFiles) {
    const obfFile = path.basename(obfPath);
    const origPath = obfPath.replace('.obf.js', '.js');
    const obf = fs.readFileSync(obfPath, 'utf8');
    const orig = fs.readFileSync(origPath, 'utf8');

    let deobf, ok = true;
    try { deobf = deobfuscate(obf).code; } catch { ok = false; deobf = obf; }
    const syntaxOk = ok && parses(deobf);

    const obfB = Buffer.byteLength(obf), deB = Buffer.byteLength(deobf);
    const byteRed = obfB ? (obfB - deB) / obfB : 0;
    const onc = nodeCount(obf), dnc = nodeCount(deobf);
    const nodeRed = onc && dnc != null ? (onc - dnc) / onc : 0;

    const to = tokens(orig);
    const simObf = jaccard(tokens(obf), to);
    const simDeobf = jaccard(tokens(deobf), to);

    agg.n++; if (syntaxOk) agg.syntaxOk++;
    agg.byteRed.push(byteRed); agg.nodeRed.push(nodeRed);
    agg.simObf.push(simObf); agg.simDeobf.push(simDeobf);
    rows.push([label, obfFile, syntaxOk ? 1 : 0, byteRed.toFixed(3), nodeRed.toFixed(3), simObf.toFixed(3), simDeobf.toFixed(3)].join(','));
  }
  const avg = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  summary[label] = {
    n: agg.n,
    syntaxRate: (agg.syntaxOk / agg.n),
    byteRed: avg(agg.byteRed),
    nodeRed: avg(agg.nodeRed),
    simObf: avg(agg.simObf),
    simDeobf: avg(agg.simDeobf),
  };
}

// CSV
fs.writeFileSync(path.join(__dirname, 'results.csv'),
  'transformation,file,syntax_ok,byte_reduction,node_reduction,sim_obf_to_orig,sim_deobf_to_orig\n' + rows.join('\n') + '\n');

// Bảng tóm tắt
const pad = (s, w) => String(s).padEnd(w);
const padL = (s, w) => String(s).padStart(w);
console.log(pad('transformation', 24) + padL('n', 4) + padL('syntax%', 9) + padL('size-', 8) + padL('node-', 8) + padL('sim:obf', 9) + padL('sim:deobf', 11));
console.log('-'.repeat(73));
for (const [k, v] of Object.entries(summary)) {
  console.log(
    pad(k, 24) + padL(v.n, 4) +
    padL((v.syntaxRate * 100).toFixed(0) + '%', 9) +
    padL((v.byteRed * 100).toFixed(1) + '%', 8) +
    padL((v.nodeRed * 100).toFixed(1) + '%', 8) +
    padL(v.simObf.toFixed(3), 9) +
    padL(v.simDeobf.toFixed(3), 11)
  );
}
console.log('\nGhi chú: size-/node- = mức giảm so với bản đã làm rối. sim = độ giống bản gốc (0..1).');
console.log('CSV chi tiết: eval/results.csv');
