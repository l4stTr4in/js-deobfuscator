#!/usr/bin/env node
'use strict';
const fs = require('fs');
const chalk = require('chalk'); // chalk@4 — CommonJS (v5 là ESM-only, sẽ vỡ require)
const { deobfuscate } = require('./src/pipeline');

// Usage:
//   node cli.js <file.js> [-o out.js] [--json] [--max-bytes N]
//   node cli.js -            # đọc stdin (tiện cho n8n: pipe nội dung JS vào, khỏi file tạm)
//   cat app.js | node cli.js --json
//
// --json: in MỘT object JSON ra stdout (cho n8n parse & rẽ nhánh):
//   { ok, changed, skipped, reason, bytesBefore, bytesAfter, reductionPct, passes, errors, code }
// Mặc định (không --json): in mã đã gỡ rối ra stdout, thống kê ra stderr.
function readInput(file) {
  if (!file || file === '-') return fs.readFileSync(0, 'utf8'); // fd 0 = stdin (đa nền tảng)
  return fs.readFileSync(file, 'utf8');
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const maxIdx = argv.indexOf('--max-bytes');
  const opts = {};
  if (maxIdx !== -1 && argv[maxIdx + 1]) opts.maxBytes = parseInt(argv[maxIdx + 1], 10);

  // File = đối số dạng đường dẫn / '-' (stdin). Bỏ qua GIÁ TRỊ đi kèm các flag nhận
  // tham số (-o <path>, --max-bytes <N>) để không nhầm chúng thành file.
  const flagValueIdx = new Set();
  ['-o', '--max-bytes'].forEach((flag) => {
    const i = argv.indexOf(flag);
    if (i !== -1) flagValueIdx.add(i + 1);
  });
  const file = argv.find((a, i) =>
    !flagValueIdx.has(i) && (a === '-' || !a.startsWith('-'))
  );

  let code;
  try {
    code = readInput(file);
  } catch (e) {
    if (json) process.stdout.write(JSON.stringify({ ok: false, reason: 'read-error', error: e.message }));
    else console.error(chalk.red('[!] Read error: ' + e.message));
    process.exit(1);
  }

  // deobfuscate() không bao giờ ném -> luôn có kết quả.
  const r = deobfuscate(code, opts);
  const pct = r.bytesBefore ? (((r.bytesBefore - r.bytesAfter) / r.bytesBefore) * 100).toFixed(1) : '0.0';

  if (json) {
    process.stdout.write(JSON.stringify({
      ok: true,
      changed: r.changed,
      skipped: r.skipped,
      reason: r.reason || null,
      bytesBefore: r.bytesBefore,
      bytesAfter: r.bytesAfter,
      reductionPct: Number(pct),
      passes: r.passes,
      errors: r.errors,
      code: r.code,
    }));
    return; // exit 0 — kể cả skipped: file lỗi/quá khổ KHÔNG làm gãy luồng batch
  }

  const outIdx = argv.indexOf('-o');
  if (outIdx !== -1 && argv[outIdx + 1]) {
    fs.writeFileSync(argv[outIdx + 1], r.code);
    console.error(chalk.green('[+] Wrote ' + argv[outIdx + 1]));
  } else {
    console.log(r.code);
  }
  if (r.skipped) console.error(chalk.yellow('[!] Skipped (' + r.reason + ')' + (r.error ? ': ' + r.error : '')));
  else console.error(chalk.cyan('[i] Passes: ' + r.passes.join(' -> ')));
  console.error(chalk.cyan(`[i] Size: ${r.bytesBefore} -> ${r.bytesAfter} bytes (${pct}% reduction)`));
  if (r.errors && r.errors.length) {
    console.error(chalk.yellow('[!] Pass errors: ' + r.errors.map((x) => x.pass).join(', ')));
  }
}
main();
