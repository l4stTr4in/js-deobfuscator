'use strict';
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const generate = require('@babel/generator').default;

const unpackEvalPacker = require('./passes/unpackEvalPacker');
const decodeStrings = require('./passes/decodeStrings');
const decodeStringArray = require('./passes/decodeStringArray');
const renameIdentifiers = require('./passes/renameIdentifiers');
const inlineObjectProxies = require('./passes/inlineObjectProxies');
const stripSelfDefending = require('./passes/stripSelfDefending');
const unflattenControlFlow = require('./passes/unflattenControlFlow');
const constantFolding = require('./passes/constantFolding');
const deadCodeElimination = require('./passes/deadCodeElimination');
const removeUnusedVariables = require('./passes/removeUnusedVariables');
const normalizeReadability = require('./passes/normalizeReadability');

// ============================================================================
// THỨ TỰ PASS LÀ LOAD-BEARING — KHÔNG đảo tuỳ tiện (xem CLAUDE.md §3, §10).
//   unpack-eval-packer   -> bung Dean Edwards packer (eval(function(p,a,c,k,e,d){...})) bằng
//                            thay-thế chuỗi tĩnh; ĐẦU pipeline vì mã bung ra (thường là
//                            obfuscator.io) cần mọi pass sau xử lý tiếp.
//   decode-strings       -> lộ literal hex/atob đơn giản cho folding
//   decode-string-array  -> gỡ tầng giấu chuỗi phức tạp hơn (mảng + decoder + IIFE
//                            xoay vòng); đặt NGAY SAU decode-strings vì cùng mục
//                            đích "lộ literal", chỉ khác là literal nằm sau một lớp
//                            gián tiếp khó hơn — phải xong TRƯỚC constant-folding để
//                            các _0xfn(0x17d) trở thành StringLiteral mà folding ăn được.
//   rename-identifiers    -> đổi tên biến/param/hàm lồng dạng rác (_0x41d2bb) về tên
//                            dễ đọc; CHỈ đổi CÂY tên, không đổi cấu trúc, nên không phụ
//                            thuộc thứ tự với folding/DCE — đặt ở đây để output các bước
//                            sau (và log debug) đã dễ đọc luôn, tránh fold/DCE sinh thêm
//                            biến hex mới rồi phải rename lại lần 2.
//   inline-object-proxies -> gỡ object-literal proxy ({'k': (a,b)=>a OP b}); thay
//                            obj['k'](x,y) bằng x OP y. SAU rename (key sạch), TRƯỚC
//                            unflatten + folding: lộ biểu thức/lời gọi thật để 2 pass
//                            đó nhìn thấy luồng & hằng số mà rút gọn.
//   strip-self-defending  -> gỡ guard self-defending/debug-protection (chỉ phá người
//                            phân tích, không ảnh hưởng output). SAU inline-object-proxies
//                            (chữ ký đã là literal cho static-eval đọc), TRƯỚC folding.
//   unflatten-control-flow -> dựng lại luồng thẳng từ switch-dispatcher; PHẢI chạy SAU
//                            decode-string-array (cần chuỗi "thứ tự thực thi" và các
//                            property proxy-object đã là StringLiteral sạch để đọc tĩnh)
//                            và TRƯỚC constant-folding/DCE (luồng thẳng lộ ra thêm biểu
//                            thức hằng & nhánh chết mà 2 pass đó mới dọn được).
//   constant-folding      -> rút gọn biểu thức -> lộ nhánh dead
//   dead-code-elim        -> xoá nhánh chết -> sinh biến không còn tham chiếu
//   remove-unused         -> dọn các biến đó (kể cả alias decoder còn sót lại)
//   normalize-readability -> CUỐI: obj['x']->obj.x, 0x14->20; thuần thẩm mỹ, không
//                            mở đường cho pass nào nên đặt sau cùng.
// ============================================================================
const PASSES = [
  { name: 'unpack-eval-packer', factory: unpackEvalPacker },
  { name: 'decode-strings', factory: decodeStrings },
  { name: 'decode-string-array', factory: decodeStringArray },
  { name: 'rename-identifiers', factory: renameIdentifiers },
  { name: 'inline-object-proxies', factory: inlineObjectProxies },
  { name: 'strip-self-defending', factory: stripSelfDefending },
  { name: 'unflatten-control-flow', factory: unflattenControlFlow },
  { name: 'constant-folding', factory: constantFolding },
  { name: 'dead-code-elimination', factory: deadCodeElimination },
  { name: 'remove-unused-variables', factory: removeUnusedVariables },
  { name: 'normalize-readability', factory: normalizeReadability },
];

const MAX_INPUT_BYTES = 2 * 1024 * 1024; // guard cho JSFuck/packed quá khổ

// deobfuscate() KHÔNG BAO GIỜ ném lỗi — luôn trả về object kết quả. Lý do: trong pipeline
// tự động (vd n8n recon xử lý hàng loạt JS thật ngoài đời), một file lỗi không được phép
// làm gãy cả luồng. Mỗi pass chạy trong try/catch riêng (best-effort): pass nào lỗi thì
// ghi nhận và BỎ QUA, các pass khác vẫn chạy. Input vượt ngưỡng / không parse được /
// generate lỗi -> trả lại NGUYÊN BẢN kèm cờ `skipped` + `reason` để caller rẽ nhánh.
//
// Trả về: { code, passes, changed, skipped, reason?, error?, bytesBefore, bytesAfter, errors[] }
function deobfuscate(code, opts = {}) {
  const limit = opts.maxBytes || MAX_INPUT_BYTES;
  const before = Buffer.byteLength(code, 'utf8');
  const base = { code, passes: [], changed: false, skipped: true, bytesBefore: before, bytesAfter: before, errors: [] };

  if (before > limit) {
    return Object.assign(base, { reason: 'oversize' }); // JSFuck/bundle quá khổ -> bỏ qua an toàn
  }

  let ast;
  try {
    ast = parser.parse(code, { sourceType: 'unambiguous', errorRecovery: true });
  } catch (e) {
    return Object.assign(base, { reason: 'parse-error', error: e.message }); // không phải JS hợp lệ
  }

  const applied = [];
  const errors = [];
  for (const pass of PASSES) {
    try {
      traverse(ast, pass.factory());
      applied.push(pass.name);
    } catch (e) {
      // Một pass lỗi trên cú pháp lạ -> ghi nhận, vẫn chạy tiếp các pass khác.
      errors.push({ pass: pass.name, message: e.message });
    }
  }

  let output;
  try {
    output = generate(ast, { comments: true, jsescOption: { minimal: true } }).code;
  } catch (e) {
    return Object.assign(base, { passes: applied, reason: 'generate-error', error: e.message, errors });
  }

  const after = Buffer.byteLength(output, 'utf8');
  return {
    code: output,
    passes: applied,
    changed: output !== code,
    skipped: false,
    bytesBefore: before,
    bytesAfter: after,
    errors,
  };
}

module.exports = { deobfuscate, PASSES };
