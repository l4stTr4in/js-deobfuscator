'use strict';
// Trục thứ 4 của JsDeObsBench — ĐÚNG NGỮ NGHĨA (semantic correctness) trên dataset thật.
// Đây là bằng chứng quan trọng nhất: engine có BẢO TOÀN hành vi chương trình không, đo
// trên hàng trăm mẫu CodeNet (mỗi mẫu kèm test_cases stdin->stdout là ground truth).
//
// Quy trình mỗi mẫu:
//   1) chạy bản GỐC với input -> nếu stdout != expected thì mẫu/host không hợp lệ (vd
//      khác phiên bản Node) -> bỏ qua, KHÔNG tính (tránh đổ lỗi sai cho engine).
//   2) deobfuscate(obfuscated) rồi chạy với cùng input -> so stdout với expected.
//      Khớp = đúng ngữ nghĩa.
// Cũng chạy bản OBFUSCATED để biết tỉ lệ "obf vốn đã chạy đúng" làm mốc.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const parser = require('@babel/parser');
const generate = require('@babel/generator').default;
const { deobfuscate } = require('../src/pipeline');

// "Self-defending" / anti-tamper: javascript-obfuscator chèn guard tự kiểm tra source
// (RegExp trên Function.prototype.toString) — chỉ cần IN LẠI cây (parse->generate, KHÔNG
// biến đổi gì) là guard kích hoạt vòng lặp vô hạn. Đây là CLAUDE.md §6 "ngoài phạm vi
// static". Ta phát hiện bằng phép thử khách quan: nếu reformat-thuần đã làm hỏng hành vi
// trong khi bản obf gốc chạy đúng -> mẫu thuộc diện ngoài phạm vi, KHÔNG tính là engine
// sai (tính riêng cho trung thực).
function reformatOnly(code) {
  const ast = parser.parse(code, { sourceType: 'unambiguous', errorRecovery: true });
  return generate(ast, { comments: true }).code;
}

const ROOT = process.argv[2] || path.join('C:', 'Users', 'MINH', 'Downloads', 'jsdeobsbench', 'build_dataset');
const N = parseInt(process.argv[3] || '100', 10);
const DIRS = {
  'name-obfuscation': 'codenet_dataset_name-obfuscation',
  'string-obfuscation': 'codenet_dataset_string-obfuscation',
  'control-flow-flattening': 'codenet_dataset_control-flow-flattening',
  'combinations': 'codenet_dataset_combinations',
};

function findJsonl(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = findJsonl(p); if (r) return r; }
    else if (e.name.endsWith('.jsonl')) return p;
  }
  return null;
}

// Chạy code với input. CodeNet đọc qua readFileSync('/dev/stdin') — không tồn tại trên
// Windows; thay literal đường dẫn đó bằng file input tạm để chạy đa nền tảng. Nếu code
// không dùng '/dev/stdin' thì truyền input qua stdin như bình thường.
function runNode(code, input) {
  const tmpIn = path.join(os.tmpdir(), 'sem_in_' + Math.random().toString(36).slice(2) + '.txt');
  const tmpJs = path.join(os.tmpdir(), 'sem_js_' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmpIn, input);
  const patched = code.split('/dev/stdin').join(tmpIn.replace(/\\/g, '\\\\'));
  fs.writeFileSync(tmpJs, patched);
  try {
    return execFileSync(process.execPath, [tmpJs], {
      input,
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'ignore'],
      maxBuffer: 16 * 1024 * 1024,
    });
  } finally {
    try { fs.unlinkSync(tmpIn); } catch {}
    try { fs.unlinkSync(tmpJs); } catch {}
  }
}

const norm = (s) => (s == null ? '' : String(s).replace(/\r\n/g, '\n').replace(/\s+$/g, ''));

const pad = (s, w) => String(s).padEnd(w);
const padL = (s, w) => String(s).padStart(w);
console.log(pad('transformation', 22) + padL('valid', 7) + padL('obf-ok', 8) + padL('self-def', 10) + padL('deobf-ok', 10) + padL('deobf%', 9));
console.log('-'.repeat(66));

for (const [label, dirName] of Object.entries(DIRS)) {
  const jl = findJsonl(path.join(ROOT, dirName));
  const lines = fs.readFileSync(jl, 'utf8').trim().split('\n');
  let considered = 0, valid = 0, obfOk = 0, selfDef = 0, deobfOk = 0;

  for (const line of lines) {
    if (considered >= N) break;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry.test_cases || !entry.test_cases.length || !entry.original || !entry.obfuscated) continue;
    const [input, expected] = entry.test_cases[0];
    considered++;

    // (1) sanity: bản gốc phải ra đúng expected trên host này
    let origOut;
    try { origOut = runNode(entry.original, input); } catch { continue; }
    if (norm(origOut) !== norm(expected)) continue; // mẫu không hợp lệ trên host -> bỏ
    valid++;

    // mốc: bản obfuscate có chạy đúng không
    let obfRunsRight = false;
    try { obfRunsRight = norm(runNode(entry.obfuscated, input)) === norm(expected); } catch {}
    if (obfRunsRight) {
      obfOk++;
      // self-def (THÔNG TIN): chỉ reformat-thuần (không transform) đã hỏng? -> có guard
      // self-defending. KHÔNG còn bỏ qua: engine giờ gỡ được guard, vẫn chấm deobf bên dưới.
      let reformatRight = false;
      try { reformatRight = norm(runNode(reformatOnly(entry.obfuscated), input)) === norm(expected); } catch {}
      if (!reformatRight) selfDef++;
    }

    // (2) engine: deobfuscate rồi chạy — chấm TẤT CẢ mẫu hợp lệ.
    let deobf;
    try { deobf = deobfuscate(entry.obfuscated).code; } catch { continue; }
    try { if (norm(runNode(deobf, input)) === norm(expected)) deobfOk++; } catch {}
  }

  const rate = valid ? (deobfOk / valid * 100).toFixed(1) + '%' : 'n/a';
  console.log(
    pad(label, 22) + padL(valid, 7) + padL(obfOk, 8) +
    padL(selfDef, 10) + padL(deobfOk, 10) + padL(rate, 9)
  );
}

console.log('\nvalid    = bản gốc chạy đúng expected trên host (mẫu hợp lệ để chấm).');
console.log('obf-ok   = bản đã obfuscate chạy đúng (mốc tham chiếu).');
console.log('self-def = (thông tin) số mẫu CÓ self-defending: chỉ in lại cây đã hỏng. Engine nay gỡ guard nên VẪN chấm.');
console.log('deobf-ok / deobf% = trong số mẫu hợp lệ, bao nhiêu mẫu sau deobfuscate vẫn ra ĐÚNG ngữ nghĩa.');
