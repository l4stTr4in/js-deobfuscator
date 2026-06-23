'use strict';
// PASS — Strip self-defending / debug-protection (CLAUDE.md §6, §10).
//
// CLAUDE.md §6 coi anti-debugging/self-defending là "ngoài phạm vi static" theo nghĩa
// KHÔNG cố gắng *vô hiệu hoá khi chạy*. Nhưng các guard này có một tính chất quan trọng:
// chúng KHÔNG đóng góp gì vào output chương trình — mục đích duy nhất là phá người phân
// tích (loop vô hạn / debugger / so khớp source). Vì vậy gỡ chúng bằng phân tích TĨNH
// (match AST, KHÔNG thực thi code target) là chính đáng và an toàn cho việc khôi phục mã.
//
// javascript-obfuscator sinh 2 guard có chữ ký rất đặc trưng:
//   - Self-defending: một "call-controller" so khớp source của chính nó —
//       var C = FACTORY(this, function () {
//         return C.toString().search('(((.+)+)+)+$').toString().constructor(C).search('(((.+)+)+)+$');
//       });
//       C();
//   - Debug-protection: hàm gọi Function-constructor với 'debugger' / 'while (true) {}' —
//       function DP(c){ function inner(d){ ... ['constructor']('debu'+'gger')... ; inner(++d); } ... }
//       (được kích hoạt qua một IIFE bao quanh).
//
// CHIẾN LƯỢC AN TOÀN:
//   1) Tìm CHỮ KÝ guard (qua static-eval đối số, không chạy code): `.search('(((.+)+)+)+$')`
//      hoặc `.constructor(<chuỗi chứa 'debugger'/'while (true)'>)`.
//   2) "Nhiễm độc" (taint) binding chứa chữ ký đó: hàm khai báo (DP) hoặc biến gán
//      controller (C). Xoá khai báo của chúng.
//   3) Xoá luôn câu lệnh KÍCH HOẠT: với mỗi binding bị nhiễm, tìm CÂU LỆNH biểu thức bao
//      ngoài cùng (con trực tiếp của block) có tham chiếu tới nó — `C();` và IIFE debug.
//   Các factory phụ trợ còn sót lại (vd `var v2 = (function(){...})()`) là trơ (chỉ trả
//   về hàm, không ai gọi) -> không ảnh hưởng output; để pass dọn biến xử lý nếu có thể.
//
// Đặt SAU inline-object-proxies + decode-string-array (chữ ký lúc này đã là literal/concat
// mà static evaluator đọc được), TRƯỚC constant-folding.
const t = require('@babel/types');
const { CANNOT_EVAL, staticEval } = require('../evaluator');

const SELF_DEFENDING_REGEX = '(((.+)+)+)+$';

function memberPropName(member) {
  if (member.computed) return t.isStringLiteral(member.property) ? member.property.value : null;
  return t.isIdentifier(member.property) ? member.property.name : null;
}

// Một CallExpression có phải chữ ký guard không?
function isGuardSignature(callNode) {
  const callee = callNode.callee;
  if (!t.isMemberExpression(callee)) return false;
  const prop = memberPropName(callee);
  if (!prop || callNode.arguments.length < 1) return false;
  const argVal = staticEval(callNode.arguments[0]);
  if (argVal === CANNOT_EVAL || typeof argVal !== 'string') return false;

  if (prop === 'search') return argVal === SELF_DEFENDING_REGEX;
  if (prop === 'constructor') return /debugger|while\s*\(\s*true\s*\)/.test(argVal);
  return false;
}

// Câu lệnh biểu thức GẦN NHẤT (con trực tiếp của block/program) bao quanh refPath —
// là câu lệnh "kích hoạt" guard (vd `C();`, hoặc lời gọi controller trong IIFE debug).
// KHÔNG đi quá xa lên trên (tránh nuốt cả hàm main bao ngoài).
function nearestActivationStatement(refPath) {
  let cur = refPath;
  while (cur && !cur.isProgram()) {
    if (cur.isExpressionStatement() &&
        (cur.parentPath.isBlockStatement() || cur.parentPath.isProgram())) {
      return cur;
    }
    cur = cur.parentPath;
  }
  return null;
}

// refPath có nằm bên trong một trong các node thuộc set không (theo identity)?
function isInsideAny(refPath, nodeSet) {
  return !!refPath.find((p) => nodeSet.has(p.node));
}

// Binding tương ứng một hàm: tên FunctionDeclaration, hoặc biến được gán hàm biểu thức,
// hoặc tên của named-function-expression.
function bindingOfFunction(fnPath) {
  if (fnPath.isFunctionDeclaration() && fnPath.node.id) {
    return fnPath.scope.getBinding(fnPath.node.id.name);
  }
  const p = fnPath.parentPath;
  if (p && p.isVariableDeclarator() && t.isIdentifier(p.node.id)) {
    return p.scope.getBinding(p.node.id.name);
  }
  if (fnPath.isFunctionExpression() && fnPath.node.id) {
    return fnPath.scope.getBinding(fnPath.node.id.name);
  }
  return null;
}

// Binding có được tham chiếu từ BÊN NGOÀI thân hàm fnNode không (tức hàm này được "dùng"
// như một đơn vị, không chỉ tự gọi đệ quy bên trong).
function referencedOutside(binding, fnNode) {
  return binding.referencePaths.some((ref) => !ref.find((p) => p.node === fnNode));
}

// Hàm "thuần guard": có chứa chữ ký guard NHƯNG không làm việc thật (không I/O). Dùng để
// KHÔNG chọn nhầm hàm `main`/entry khi obfuscator nhét guard VÀO TRONG main — main có
// console/require/process nên bị loại, ta lùi về biến controller bao quanh chữ ký.
function isPureGuardFunction(fnPath) {
  let hasSignature = false;
  let hasRealWork = false;
  fnPath.traverse({
    CallExpression(c) { if (isGuardSignature(c.node)) hasSignature = true; },
    MemberExpression(m) {
      const obj = m.node.object;
      if (t.isIdentifier(obj) && (obj.name === 'console' || obj.name === 'process' || obj.name === 'module')) {
        hasRealWork = true;
      }
    },
    Identifier(id) { if (id.node.name === 'require') hasRealWork = true; },
  });
  return hasSignature && !hasRealWork;
}

module.exports = function stripSelfDefending() {
  return {
    Program(path) {
      path.scope.crawl();
      const guardBindings = new Set();   // Binding của guard (controller C, debug DP, factory…)
      const declNodes = new Set();       // node KHAI BÁO của guard binding -> xoá
      const activationNodes = new Set(); // câu lệnh KÍCH HOẠT guard -> xoá

      // (1) Seed: tìm chữ ký guard -> binding chứa nó.
      path.traverse({
        CallExpression(cp) {
          if (!isGuardSignature(cp.node)) return;
          // Chọn ĐƠN VỊ guard đúng: hàm bao NGOÀI CÙNG (gần Program nhất) mà binding của nó
          // được tham chiếu từ bên ngoài thân nó. Tránh chọn hàm con nội bộ (vd `fn0` chỉ
          // dùng trong DP) — sẽ làm hỏng DP; cũng tránh chọn `main` (binding không ai dùng).
          const funcs = [];
          let cur = cp;
          while (cur && !cur.isProgram()) { if (cur.isFunction()) funcs.push(cur); cur = cur.parentPath; }
          let chosen = null;
          for (const fn of funcs) { // innermost -> outermost: giữ cái ngoài cùng đủ điều kiện
            const b = bindingOfFunction(fn);
            // Phải là hàm THUẦN GUARD (không có I/O thật) -> không nuốt nhầm `main`/entry.
            if (b && referencedOutside(b, fn.node) && isPureGuardFunction(fn)) chosen = b;
          }
          if (chosen) { guardBindings.add(chosen); declNodes.add(chosen.path.node); return; }

          // Không có hàm-có-binding phù hợp (vd checker self-defending là hàm vô danh) ->
          // dùng biến controller bao quanh.
          const vd = cp.findParent((p) => p.isVariableDeclarator());
          if (vd && t.isIdentifier(vd.node.id)) {
            const b = vd.scope.getBinding(vd.node.id.name);
            if (b) { guardBindings.add(b); declNodes.add(b.path.node); return; }
          }
          const st = nearestActivationStatement(cp);
          if (st) activationNodes.add(st.node);
        },
      });
      if (guardBindings.size === 0) return;

      // (2) Xoá CÂU LỆNH KÍCH HOẠT guard: mỗi reference của guard binding (TRỪ self-ref
      // nằm trong chính khai báo guard) -> câu lệnh biểu thức gần nhất bị đánh dấu xoá.
      // CỐ Ý KHÔNG lan toả taint sang binding khác (vd factory `var v2 = (fn)()`): việc đó
      // từng nuốt nhầm code thật khi một binding thật vô tình chỉ được dùng trong vùng đã
      // xoá. Factory phụ trợ còn sót là TRƠ (chỉ trả về hàm, không ai gọi) -> không ảnh
      // hưởng output; chấp nhận để đổi lấy an toàn tuyệt đối cho logic thật.
      for (const binding of guardBindings) {
        for (const ref of binding.referencePaths) {
          if (isInsideAny(ref, declNodes)) continue; // bỏ self-ref trong khai báo guard
          const st = nearestActivationStatement(ref);
          if (st) activationNodes.add(st.node);
        }
      }

      // (3) Xoá: khai báo guard + câu lệnh kích hoạt (ngoài-trước-trong, skip để an toàn).
      path.traverse({
        enter(p) {
          if (declNodes.has(p.node) || activationNodes.has(p.node)) {
            p.remove();
            p.skip();
          }
        },
      });
    },
  };
};
