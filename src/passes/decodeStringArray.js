'use strict';
const t = require('@babel/types');

// PASS 2 — String-array decoder inlining.
// Đặt SAU decode-strings (xem CLAUDE.md §10, lộ trình #1): decode-strings đã dọn xong
// hex/atob đơn giản; pass này gỡ một tầng giấu chuỗi PHỨC TẠP HƠN mà
// javascript-obfuscator hay sinh ra:
//
//   function _0x3d0f() { var arr = ['base64...', ...]; _0x3d0f = () => arr; return arr; }
//   (function(getArr, magic) {            // IIFE xoay vòng (rotate) mảng tại "runtime"
//     var arr = getArr();
//     while (true) { try { if (<checksum của vài phần tử> === magic) break;
//       else arr.push(arr.shift()); } catch (_) { arr.push(arr.shift()); } }
//   })(_0x3d0f, 0xc5278);
//   function _0x1eb0(idx, _unused) { idx -= 0x175; return base64Decode(_0x3d0f()[idx]); }
//   ... _0x1eb0(0x17d) ...
//
// Phải resolve ĐƯỢC độ xoay (rotation) trước khi suy ra _0x1eb0(0x17d) là gì — sai rotation
// = literal sai mà KHÔNG báo lỗi (nguy hiểm hơn là bỏ qua). Vì vậy mọi bước nhận diện đều có
// thể "abort" an toàn (giữ nguyên code, không đoán bừa) — cùng triết lý CANNOT_EVAL ở
// evaluator.js.
//
// QUAN TRỌNG (CLAUDE.md §6): không bao giờ eval()/new Function() code của target để tính
// rotation. Việc "chạy" cái IIFE xoay vòng dưới đây được làm bằng một interpreter RIÊNG, tự
// viết, chỉ hiểu một văn phạm số học cố định (literal số, unary -, + - * /, parseInt, gọi
// decoder với 1 literal số) — không có property access, không gọi hàm tuỳ ý, không eval().
//
// Mở đường cho constant-folding/DCE/unused-var phía sau: literal lộ ra -> fold -> dọn dead
// code -> dọn biến rác (đúng đơn thuốc multi-pass ở CLAUDE.md §3).

function generateCodeIncludes(fnPath, needle) {
  // Dò nhanh "có phải base64 decoder không" bằng cách soi thân hàm tìm các method
  // characteristic (fromCharCode/charCodeAt) mà javascript-obfuscator luôn sinh cho
  // base64 mode — không execute, chỉ duyệt AST tìm tên method.
  let found = false;
  fnPath.traverse({
    StringLiteral(p) {
      if (p.node.value === needle) found = true;
    },
  });
  return found;
}

// javascript-obfuscator KHÔNG dùng base64 chuẩn (Buffer.from(s,'base64') cho kết quả SAI) —
// decoder của nó tự viết một biến thể base64 thủ công (xem hàm sinh ra trong decoderFn, có
// literal bảng chữ base64). Lý do tách hẳn ra: nó duyệt 4 ký tự một nhóm nhưng chỉ
// String.fromCharCode() một số byte mỗi nhóm theo cách lệch khác chuẩn RFC 4648, nên phải
// tái tạo ĐÚNG state machine đó (dịch nguyên 1:1 từ AST đã quan sát) — không suy đoán.
const B64_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';
// Port 1:1 từ AST của decoder (giữ nguyên thứ tự side-effect n++ trong điều kiện
// để khỏi lệch state machine — xem comment phía trên).
function obfuscatorBase64Decode(str) {
  let bits = '';
  let n = 0, acc, ch, i = 0;
  while ((ch = str.charAt(i++))) {
    ch = B64_ALPHABET.indexOf(ch);
    if (~ch && (acc = n % 4 ? acc * 64 + ch : ch, n++ % 4)) {
      bits += String.fromCharCode(255 & (acc >> (-2 * n & 6)));
    }
  }
  let out = '';
  for (let j = 0; j < bits.length; j++) {
    out += '%' + ('00' + bits.charCodeAt(j).toString(16)).slice(-2);
  }
  return decodeURIComponent(out);
}

function rotateLeft(arr, r) {
  const n = arr.length;
  const rr = ((r % n) + n) % n;
  return arr.slice(rr).concat(arr.slice(0, rr));
}

// Interpreter bị giới hạn cố ý — xem comment đầu file. Bất kỳ node lạ -> throw,
// để caller coi như "không nhận diện được pattern" và bỏ qua an toàn.
function evalRestricted(node, ctx) {
  switch (node.type) {
    case 'NumericLiteral':
      return node.value;
    case 'UnaryExpression': {
      const v = evalRestricted(node.argument, ctx);
      if (node.operator === '-') return -v;
      if (node.operator === '+') return +v;
      throw new Error('unsupported unary ' + node.operator);
    }
    case 'BinaryExpression': {
      const l = evalRestricted(node.left, ctx);
      const r = evalRestricted(node.right, ctx);
      switch (node.operator) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return l / r;
        default: throw new Error('unsupported operator ' + node.operator);
      }
    }
    case 'CallExpression': {
      const { callee, arguments: args } = node;
      if (t.isIdentifier(callee, { name: 'parseInt' }) && args.length >= 1) {
        return parseInt(evalRestricted(args[0], ctx), 10);
      }
      if (t.isIdentifier(callee) && ctx.aliasSet.has(callee.name) &&
          args.length === 1 && t.isNumericLiteral(args[0])) {
        return ctx.decodeAt(args[0].value, ctx.rotation);
      }
      throw new Error('unsupported call');
    }
    default:
      throw new Error('unsupported node type ' + node.type);
  }
}

module.exports = function decodeStringArray() {
  return {
    Program(path) {
      try {
        run(path);
      } catch (e) {
        // Pattern không khớp giả định -> bỏ qua AN TOÀN, không đoán bừa (CLAUDE.md §6).
        // (im lặng: đây là pass "best-effort", input không có string-array là chuyện thường)
      }
    },
  };

  function run(path) {
    // --- Bước A: tìm hàm trả-về-mảng-chuỗi (string table) ---------------------------
    const arrayFns = new Map(); // name -> { fnPath, rawStrings }
    path.traverse({
      FunctionDeclaration(fnPath) {
        if (fnPath.node.params.length !== 0 || !fnPath.node.id) return;
        let rawStrings = null;
        for (const stmt of fnPath.node.body.body) {
          if (!t.isVariableDeclaration(stmt)) continue;
          for (const decl of stmt.declarations) {
            if (
              t.isArrayExpression(decl.init) &&
              decl.init.elements.length > 0 &&
              decl.init.elements.every((el) => t.isStringLiteral(el))
            ) {
              rawStrings = decl.init.elements.map((el) => el.value);
            }
          }
        }
        if (rawStrings) arrayFns.set(fnPath.node.id.name, { fnPath, rawStrings });
      },
    });
    if (arrayFns.size === 0) return;

    // --- Bước B: tìm hàm decoder (idx [, key]) -> chuỗi gốc --------------------------
    let decoderFnName = null, decoderFnPath = null, decoderOffset = 0;
    let decoderArrayFnName = null, decoderMode = 'none';
    path.traverse({
      FunctionDeclaration(fnPath) {
        if (decoderFnName) return; // chỉ hỗ trợ 1 decoder/file — đủ cho mẫu javascript-obfuscator
        const node = fnPath.node;
        if (!node.id || node.params.length < 1 || node.params.length > 2) return;
        if (!t.isIdentifier(node.params[0])) return;
        const paramName = node.params[0].name;

        // Offset (idx = idx - N) có thể nằm ở thân decoder TRỰC TIẾP, hoặc — với biến thể
        // "lazy self-reassign" (decoder tự gán lại chính nó ở lần gọi đầu để khởi tạo) —
        // nằm trong HÀM CON được gán lại. Vì phép tính cuối cùng đều là arr[idx - N], ta
        // chỉ cần tìm N: một phép `X = X - <số>` với X là THAM SỐ (binding kind 'param')
        // của hàm decoder hoặc hàm con đó. Yêu cầu X là param để khỏi nhặt nhầm phép trừ
        // bình thường. Nhiều N khác nhau -> nhập nhằng -> bỏ qua an toàn.
        let arrFnNameFound = null;
        const offsets = new Set();
        fnPath.traverse({
          AssignmentExpression(p) {
            const { left, right, operator } = p.node;
            if (operator !== '=' || !t.isIdentifier(left)) return;
            if (!t.isBinaryExpression(right, { operator: '-' }) ||
                !t.isIdentifier(right.left, { name: left.name }) ||
                !t.isNumericLiteral(right.right)) return;
            const b = p.scope.getBinding(left.name);
            if (!b || b.kind !== 'param') return;
            offsets.add(right.right.value);
          },
          VariableDeclarator(p) {
            const init = p.node.init;
            if (t.isCallExpression(init) && init.arguments.length === 0 &&
                t.isIdentifier(init.callee) && arrayFns.has(init.callee.name)) {
              arrFnNameFound = init.callee.name;
            }
          },
        });
        if (!arrFnNameFound) return; // không thấy gọi tới string-table -> không phải decoder
        if (offsets.size > 1) return; // nhiều offset khác nhau -> không chắc, bỏ qua
        const offset = offsets.size === 1 ? [...offsets][0] : 0;

        decoderFnName = node.id.name;
        decoderFnPath = fnPath;
        decoderOffset = offset || 0;
        decoderArrayFnName = arrFnNameFound;
        // base64 mode của javascript-obfuscator luôn nhúng bảng chữ base64 này theo nghĩa đen.
        decoderMode = generateCodeIncludes(fnPath,
          'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=') ? 'base64' : 'none';
      },
    });
    if (!decoderFnName) return;

    const rawStrings = arrayFns.get(decoderArrayFnName).rawStrings;

    function decodeRaw(s) {
      return decoderMode === 'base64' ? obfuscatorBase64Decode(s) : s;
    }
    function decodeAt(idx, rotation) {
      const arr = rotateLeft(rawStrings, rotation);
      const raw = arr[idx - decoderOffset];
      if (raw === undefined) throw new Error('index out of range');
      return decodeRaw(raw);
    }

    // --- Bước C: gom alias (var x = decoderFnName; lặp tới điểm cố định) -------------
    const aliasSet = new Set([decoderFnName]);
    let grew = true;
    while (grew) {
      grew = false;
      path.traverse({
        VariableDeclarator(p) {
          if (t.isIdentifier(p.node.id) && t.isIdentifier(p.node.init) &&
              aliasSet.has(p.node.init.name) && !aliasSet.has(p.node.id.name)) {
            aliasSet.add(p.node.id.name);
            grew = true;
          }
        },
      });
    }

    // --- Bước D: tìm IIFE xoay vòng, suy ra rotation bằng interpreter giới hạn -------
    let rotation = 0;
    let iifeStmtPath = null;
    path.traverse({
      CallExpression(p) {
        if (iifeStmtPath) return;
        const { callee, arguments: args } = p.node;
        if (!t.isFunctionExpression(callee)) return;
        if (args.length < 2) return;
        if (!t.isIdentifier(args[0], { name: decoderArrayFnName })) return;
        if (!t.isNumericLiteral(args[1])) return;
        const magic = args[1].value;
        const param1Name = t.isIdentifier(callee.params[1]) ? callee.params[1].name : null;
        if (!param1Name) return;

        let testExpr = null;
        p.get('callee').traverse({
          IfStatement(ifPath) {
            if (testExpr) return;
            const test = ifPath.node.test;
            if (t.isBinaryExpression(test, { operator: '===' }) &&
                t.isIdentifier(test.right, { name: param1Name })) {
              let lhs = test.left;
              // `if (checksum === magic)` — checksum thường là biến gán ở dòng trước
              // (`var checksum = <big expr>;`), không phải biểu thức trực tiếp.
              // Truy ngược binding để lấy đúng cây biểu thức cần evaluate.
              if (t.isIdentifier(lhs)) {
                const binding = ifPath.scope.getBinding(lhs.name);
                if (binding && t.isVariableDeclarator(binding.path.node) && binding.path.node.init) {
                  lhs = binding.path.node.init;
                }
              }
              testExpr = lhs;
            }
          },
        });
        if (!testExpr) return;

        // Brute-force rotation: đúng triết lý của chính cái IIFE (nó cũng dò bằng thử-sai),
        // chỉ khác là ta thử TĨNH bằng interpreter của mình, không chạy code target.
        const ctx = { aliasSet, decodeAt, rotation: 0 };
        let found = -1;
        for (let r = 0; r < rawStrings.length; r++) {
          ctx.rotation = r;
          let v;
          try { v = evalRestricted(testExpr, ctx); } catch { throw new Error('cannot resolve rotation'); }
          if (v === magic) { found = r; break; }
        }
        if (found < 0) throw new Error('rotation not found — abort to be safe');
        rotation = found;
        iifeStmtPath = p.getStatementParent();
      },
    });

    // --- Bước E: thay mọi alias(<literal số>) bằng chuỗi đã decode -------------------
    let replaced = 0;
    path.traverse({
      CallExpression(p) {
        const { callee, arguments: args } = p.node;
        if (!t.isIdentifier(callee) || !aliasSet.has(callee.name)) return;
        if (args.length !== 1 || !t.isNumericLiteral(args[0])) return;
        let str;
        try { str = decodeAt(args[0].value, rotation); } catch { return; }
        p.replaceWith(t.stringLiteral(str));
        replaced++;
      },
    });
    if (replaced === 0) return;

    // --- Bước F: dọn hạ tầng đã hết tác dụng (an toàn vì binding hết tham chiếu) -----
    path.scope.crawl();
    if (iifeStmtPath && iifeStmtPath.node) iifeStmtPath.remove();
    const decoderBinding = path.scope.getBinding(decoderFnName);
    if (decoderBinding && decoderBinding.references === 0) decoderFnPath.remove();
    const arrayBinding = path.scope.getBinding(decoderArrayFnName);
    if (arrayBinding && arrayBinding.references === 0) {
      arrayFns.get(decoderArrayFnName).fnPath.remove();
    }
  }
};
