'use strict';
// PASS — Unpack eval-packer (Dean Edwards P.A.C.K.E.R), kỹ thuật "code packing" §5.
//
// Khuôn:  eval(function (p, a, c, k, e, d) { ... }('PAYLOAD', radix, count, 'kw1|kw2|…'.split('|'), 0, {}))
// Bộ giải nén của packer là HÀM THUẦN TÚY xác định: thay mỗi token base-`a` trong PAYLOAD
// bằng từ khoá k[token]. Vì xác định, ta tái dựng bằng thao tác CHUỖI — KHÔNG `eval` payload
// (CLAUDE.md §6: không thực thi mã target). Sau khi bung, mã thật lộ ra (thường lại là output
// obfuscator.io) nên đặt pass này ĐẦU pipeline để các pass sau xử lý tiếp.
//
// AN TOÀN: chỉ bung khi trích được TĨNH cả 4 tham số (payload string, radix, count, mảng từ
// khoá) và mã bung ra PARSE ĐƯỢC. Bất kỳ sai khác -> bỏ qua, giữ nguyên.
const t = require('@babel/types');
const parser = require('@babel/parser');
const { CANNOT_EVAL, staticEval } = require('../evaluator');

// Hàm mã hoá chỉ số -> token, TÁI DỰNG đúng hàm `e` chuẩn của packer:
//   e = c => (c<a?'':e(c/a|0)) + ((c=c%a)>35 ? String.fromCharCode(c+29) : c.toString(36))
function encodeToken(c, a) {
  return (c < a ? '' : encodeToken(Math.floor(c / a), a)) +
    ((c = c % a) > 35 ? String.fromCharCode(c + 29) : c.toString(36));
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Tái dựng phép thay thế của packer (không chạy code target).
function unpack(payload, radix, count, keywords) {
  let p = payload;
  let c = count;
  while (c--) {
    if (keywords[c]) {
      p = p.replace(new RegExp('\\b' + escapeRegExp(encodeToken(c, radix)) + '\\b', 'g'), keywords[c]);
    }
  }
  return p;
}

// Trích mảng từ khoá k: hoặc `['a','b',…]`, hoặc `'a|b|…'.split('|')`.
function extractKeywords(node) {
  if (t.isArrayExpression(node) && node.elements.every((el) => el == null || t.isStringLiteral(el))) {
    return node.elements.map((el) => (el ? el.value : ''));
  }
  if (
    t.isCallExpression(node) &&
    t.isMemberExpression(node.callee) &&
    ((node.callee.computed && t.isStringLiteral(node.callee.property, { value: 'split' })) ||
      (!node.callee.computed && t.isIdentifier(node.callee.property, { name: 'split' }))) &&
    node.arguments.length === 1 && t.isStringLiteral(node.arguments[0]) &&
    t.isStringLiteral(node.callee.object)
  ) {
    return node.callee.object.value.split(node.arguments[0].value);
  }
  return null;
}

// Một CallExpression có phải lời gọi packer `function(p,a,c,k,e,d){...}(args)` không?
function asPackerCall(node) {
  if (!t.isCallExpression(node)) return null;
  const callee = node.callee;
  if (!t.isFunctionExpression(callee) && !t.isArrowFunctionExpression(callee)) return null;
  if (callee.params.length !== 6) return null;
  if (node.arguments.length !== 6) return null;

  const payload = staticEval(node.arguments[0]);
  const radix = staticEval(node.arguments[1]);
  const count = staticEval(node.arguments[2]);
  const keywords = extractKeywords(node.arguments[3]);
  if (payload === CANNOT_EVAL || typeof payload !== 'string') return null;
  if (radix === CANNOT_EVAL || typeof radix !== 'number') return null;
  if (count === CANNOT_EVAL || typeof count !== 'number') return null;
  if (!keywords) return null;
  return { payload, radix, count, keywords };
}

module.exports = function unpackEvalPacker() {
  return {
    CallExpression(path) {
      // Packer thường bọc trong eval(...). Nhận cả `eval(packer(...))` lẫn packer(...) trần.
      let packerNode = path.node;
      let targetPath = path;
      if (t.isIdentifier(path.node.callee, { name: 'eval' }) && path.node.arguments.length === 1) {
        packerNode = path.node.arguments[0];
        targetPath = path;
      }
      const info = asPackerCall(packerNode);
      if (!info) return;

      let unpacked;
      try {
        unpacked = unpack(info.payload, info.radix, info.count, info.keywords);
      } catch (e) {
        return; // bung lỗi -> giữ nguyên
      }

      let newAst;
      try {
        newAst = parser.parse(unpacked, { sourceType: 'unambiguous', errorRecovery: true });
      } catch (e) {
        return; // mã bung không parse được -> không chắc, giữ nguyên
      }

      const stmt = targetPath.getStatementParent();
      if (stmt && (t.isExpressionStatement(stmt.node) &&
          (stmt.node.expression === path.node))) {
        // `eval(packer(...));` hoặc `packer(...);` là cả câu lệnh -> thay bằng các câu lệnh đã bung.
        stmt.replaceWithMultiple(newAst.program.body);
      } else {
        // Trường hợp hiếm: packer nằm trong biểu thức lớn hơn -> chỉ thay bằng IIFE chứa code bung
        // để khỏi đổi vị trí ngữ nghĩa. Ở đây giữ an toàn: bỏ qua nếu không phải câu lệnh trần.
        return;
      }
      path.scope && path.scope.crawl && path.scope.crawl();
    },
  };
};
