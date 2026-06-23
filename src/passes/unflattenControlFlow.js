'use strict';
// PASS — Control-flow un-flattening (CLAUDE.md §5 "nâng cao — ưu tiên tiếp theo",
// §10 lộ trình #3). Đặt SAU decode-string-array + rename-identifiers, TRƯỚC
// constant-folding/dead-code-elimination: dựng lại luồng thẳng từ switch-dispatcher
// trước đã LỘ RA các biểu thức/nhánh mà folding & DCE mới ăn được; còn nó cần
// decode-string-array chạy trước để chuỗi "thứ tự thực thi" (kiểu "3|1|4|2|5|6|0")
// và các property string trên object-literal proxy đã là StringLiteral sạch, không
// còn nằm sau một lời gọi decoder.
//
// Hình dạng javascript-obfuscator sinh ra (mức CƠ BẢN — hoán vị thẳng, không có
// nhánh/jump động được tiêm vào bộ đếm):
//
//   var order = "3|1|4|2|5|6|0".split('|'), i = 0;   // (có thể nằm trong var tổ hợp khác)
//   while (true) {
//     switch (order[i++]) {
//       case '0': return X;
//       case '1': stmt1; continue;
//       case '2': stmt2; continue;
//       ...
//     }
//     break;
//   }
//
// CHIẾN LƯỢC AN TOÀN — "không gỡ được thì để nguyên, đừng đoán bừa":
//   - order phải phủ ĐÚNG 1-1 các nhãn case (không thiếu/không lặp) — không suy đoán
//     nếu lệch.
//   - bộ đếm `i` CHỈ được đọc ở `i++` trong discriminant, KHÔNG được ghi/đọc ở nơi
//     khác (constantViolations/references phải khớp đúng 1) — nếu có, nghĩa là dispatcher
//     có logic nhảy động (CFF nâng cao thật, ngoài phạm vi "mức cơ bản") -> bỏ qua.
//   - mỗi case phải kết ở MỘT trong hai dạng: `continue;` (không nhãn) -> nối tiếp case
//     kế trong order, hoặc `return`/`throw` -> dừng hẳn (khớp đúng ngữ nghĩa: dispatcher
//     thật cũng dừng tại đây). Bất kỳ hình dạng lạ khác (fallthrough, break có nhãn,
//     case rỗng...) -> bỏ qua AN TOÀN, không cố suy luận.
const t = require('@babel/types');

function isTruthyLoopTest(node) {
  if (t.isBooleanLiteral(node, { value: true })) return true;
  // !![] — phủ định hai lần một ArrayExpression rỗng, pattern chuẩn của obfuscator.
  return (
    t.isUnaryExpression(node, { operator: '!' }) &&
    t.isUnaryExpression(node.argument, { operator: '!' }) &&
    t.isArrayExpression(node.argument.argument)
  );
}

// obfuscator hay xen giữa dot-notation và bracket-notation (`x.split(...)` lẫn
// `x['split'](...)`) một cách không nhất quán — so khớp cả 2 dạng.
function isPropertyNamed(memberNode, name) {
  if (!t.isMemberExpression(memberNode)) return false;
  const { property, computed } = memberNode;
  if (!computed) return t.isIdentifier(property, { name });
  return t.isStringLiteral(property, { value: name });
}

// Suy ra giá trị string TĨNH của một biểu thức, kể cả khi nó là tra cứu thuộc tính
// trên một object-literal cục bộ (proxy object kiểu {'JqUzB': "3|1|..."} mà
// javascript-obfuscator hay sinh) — chỉ đọc AST, không eval.
function resolveStringExpr(node, scope) {
  if (t.isStringLiteral(node)) return node.value;
  if (t.isMemberExpression(node) && node.computed && t.isIdentifier(node.object)) {
    const binding = scope.getBinding(node.object.name);
    if (!binding || !t.isVariableDeclarator(binding.path.node)) return null;
    const objInit = binding.path.node.init;
    if (!t.isObjectExpression(objInit)) return null;
    if (!t.isStringLiteral(node.property)) return null;
    for (const prop of objInit.properties) {
      if (!t.isObjectProperty(prop)) continue;
      const key = t.isStringLiteral(prop.key) ? prop.key.value
        : t.isIdentifier(prop.key) ? prop.key.name : null;
      if (key === node.property.value) {
        return t.isStringLiteral(prop.value) ? prop.value.value : null;
      }
    }
  }
  return null;
}

function resolveOrderArray(node, scope) {
  if (t.isArrayExpression(node) && node.elements.length > 0 &&
      node.elements.every((el) => t.isStringLiteral(el))) {
    return node.elements.map((el) => el.value);
  }
  if (
    t.isCallExpression(node) &&
    isPropertyNamed(node.callee, 'split') &&
    node.arguments.length === 1 && t.isStringLiteral(node.arguments[0])
  ) {
    const str = resolveStringExpr(node.callee.object, scope);
    if (str == null) return null;
    return str.split(node.arguments[0].value);
  }
  return null;
}

module.exports = function unflattenControlFlow() {
  return {
    WhileStatement(path) {
      try {
        tryUnflatten(path);
      } catch (e) {
        // Pattern không khớp giả định -> bỏ qua AN TOÀN (cùng triết lý CANNOT_EVAL).
      }
    },
  };
};

function tryUnflatten(path) {
  const node = path.node;
  if (!isTruthyLoopTest(node.test)) return;
  if (!t.isBlockStatement(node.body)) return;
  const bodyStmts = node.body.body;
  if (bodyStmts.length < 1 || bodyStmts.length > 2) return;
  if (!t.isSwitchStatement(bodyStmts[0])) return;
  if (bodyStmts.length === 2 && !(t.isBreakStatement(bodyStmts[1]) && !bodyStmts[1].label)) return;
  const switchStmt = bodyStmts[0];

  const disc = switchStmt.discriminant;
  if (
    !t.isMemberExpression(disc) || !disc.computed || !t.isIdentifier(disc.object) ||
    !t.isUpdateExpression(disc.property, { operator: '++', prefix: false }) ||
    !t.isIdentifier(disc.property.argument)
  ) return;
  const orderArrName = disc.object.name;
  const counterName = disc.property.argument.name;
  if (orderArrName === counterName) return;

  const orderBinding = path.scope.getBinding(orderArrName);
  const counterBinding = path.scope.getBinding(counterName);
  if (!orderBinding || !counterBinding) return;
  if (!t.isVariableDeclarator(orderBinding.path.node)) return;
  if (!t.isVariableDeclarator(counterBinding.path.node)) return;
  if (!orderBinding.path.node.init) return;
  if (!counterBinding.path.node.init || !t.isNumericLiteral(counterBinding.path.node.init, { value: 0 })) return;

  // Bộ đếm/mảng-thứ-tự không được dùng ở đâu khác ngoài chính dispatcher này —
  // nếu có, đó là dấu hiệu của logic nhảy động (CFF nâng cao), KHÔNG suy đoán.
  //
  // Lưu ý: khi dispatcher này nằm LỒNG trong một loop khác (vd. for...in bọc ngoài),
  // Babel coi chính khai báo `var order = ...` là một "constantViolation" của nó (vì
  // loop có thể chạy lại declarator nhiều lần) — đây KHÔNG phải gán lại thật, phải
  // loại trừ riêng, không được tính là dấu hiệu bất thường.
  const allowedCounterViolations = new Set([counterBinding.path.node, disc.property]);
  const allowedOrderViolations = new Set([orderBinding.path.node]);
  if (
    orderBinding.references !== 1 ||
    orderBinding.constantViolations.some((v) => !allowedOrderViolations.has(v.node))
  ) return;
  if (
    counterBinding.references !== 1 ||
    counterBinding.constantViolations.some((v) => !allowedCounterViolations.has(v.node))
  ) return;

  const orderList = resolveOrderArray(orderBinding.path.node.init, path.scope);
  if (!orderList || orderList.length === 0) return;

  const caseMap = new Map();
  for (const c of switchStmt.cases) {
    if (c.test == null) return; // có default case -> ngoài phạm vi "hoán vị thẳng", bail
    if (!t.isStringLiteral(c.test)) return;
    if (caseMap.has(c.test.value)) return; // nhãn lặp -> bất thường, bail
    caseMap.set(c.test.value, c.consequent);
  }
  if (caseMap.size !== orderList.length) return; // order không phủ đúng 1-1 các case
  const seenLabels = new Set();
  for (const label of orderList) {
    if (!caseMap.has(label) || seenLabels.has(label)) return;
    seenLabels.add(label);
  }

  // Dựng lại tuần tự thẳng bằng cách đi đúng theo order, nối statement từng case.
  const output = [];
  for (const label of orderList) {
    const stmts = caseMap.get(label);
    if (stmts.length === 0) return; // case rỗng/fallthrough -> hình dạng không chắc, bail
    const last = stmts[stmts.length - 1];
    if (t.isContinueStatement(last) && !last.label) {
      output.push(...stmts.slice(0, -1));
    } else if (t.isReturnStatement(last) || t.isThrowStatement(last)) {
      output.push(...stmts);
      break;
    } else {
      return; // hình dạng case lạ -> không đoán, giữ nguyên cả khối
    }
  }

  orderBinding.path.remove();
  counterBinding.path.remove();
  if (output.length === 0) path.remove();
  else path.replaceWithMultiple(output);
}
