#!/usr/bin/env node
'use strict';
// gen-testbed — sinh corpus JS obfuscate bằng javascript-obfuscator (engine của obfuscator.io).
//
// Vì ta XUẤT PHÁT từ source sạch, mỗi mẫu obfuscate luôn kèm GROUND TRUTH (bản gốc) —
// đây chính là điều mà dataset "from the wild" không có, và là lý do JsDeObsBench
// cũng sinh dataset theo cách này (obfuscate code đã biết) thay vì cào từ web.
//
// Dùng:
//   node gen-testbed/gen-testbed.js --src <file|dir> --config <name> --out <dir>
//   node gen-testbed/gen-testbed.js --src gen-testbed/sources --config combined --out corpus

const fs = require('fs');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');

function arg(flag, def) {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

function listJs(src) {
  const st = fs.statSync(src);
  if (st.isFile()) return [src];
  return fs.readdirSync(src)
    .filter((f) => f.endsWith('.js'))
    .map((f) => path.join(src, f));
}

function main() {
  const src = arg('--src', 'gen-testbed/sources');
  const configName = arg('--config', 'combined');
  const outRoot = arg('--out', 'corpus');

  const configPath = path.join(__dirname, 'configs', configName + '.json');
  if (!fs.existsSync(configPath)) {
    console.error('[!] Không thấy config: ' + configPath);
    process.exit(1);
  }
  const options = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  options.seed = options.seed || 42; // tái lập được (reproducible)

  const outDir = path.join(outRoot, configName);
  fs.mkdirSync(outDir, { recursive: true });

  const manifest = [];
  for (const file of listJs(src)) {
    const code = fs.readFileSync(file, 'utf8');
    const obf = JavaScriptObfuscator.obfuscate(code, options).getObfuscatedCode();
    const base = path.basename(file, '.js');

    const origPath = path.join(outDir, base + '.orig.js'); // ground truth
    const obfPath = path.join(outDir, base + '.obf.js');   // input cho engine
    fs.writeFileSync(origPath, code);
    fs.writeFileSync(obfPath, obf);

    manifest.push({
      name: base,
      config: configName,
      original: path.relative(outRoot, origPath),
      obfuscated: path.relative(outRoot, obfPath),
      origBytes: Buffer.byteLength(code),
      obfBytes: Buffer.byteLength(obf),
    });
    console.error(`[+] ${base}: ${manifest.at(-1).origBytes} -> ${manifest.at(-1).obfBytes} bytes`);
  }

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.error(`[i] Xong: ${manifest.length} mẫu -> ${outDir}/`);
}
main();
