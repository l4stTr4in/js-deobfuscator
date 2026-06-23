'use strict';
const t = require('@babel/types');
const { CANNOT_EVAL, staticEval } = require('../evaluator');

function stmtsOf(stmt) {
  if (!stmt) return [];
  return t.isBlockStatement(stmt) ? stmt.body : [stmt];
}

// PASS 3 — Dead code elimination.
// Điều kiện hằng (if(false), if(true), ternary hằng) -> giữ nhánh đúng, bỏ nhánh chết.
// Lưu ý: opaque predicate kiểu (x*x) >= 0 sẽ ra CANNOT_EVAL (cần domain của x)
// -> ta CỐ Ý để yên cho an toàn, không đoán bừa.
module.exports = function deadCodeElimination() {
  return {
    IfStatement: {
      exit(path) {
        const v = staticEval(path.node.test);
        if (v === CANNOT_EVAL) return;
        const keep = v ? path.node.consequent : path.node.alternate;
        const stmts = stmtsOf(keep);
        if (stmts.length === 0) path.remove();
        else path.replaceWithMultiple(stmts);
      },
    },
    ConditionalExpression: {
      exit(path) {
        const v = staticEval(path.node.test);
        if (v === CANNOT_EVAL) return;
        path.replaceWith(v ? path.node.consequent : path.node.alternate);
      },
    },
    // IIFE rỗng `(function(){})();` không tham số -> không tác dụng (thường là phần còn
    // sót sau khi strip-self-defending gỡ ruột guard). Xoá cho sạch. Chỉ xoá khi callee là
    // hàm THÂN RỖNG và không truyền đối số (đối số có thể có side-effect).
    ExpressionStatement: {
      exit(path) {
        const expr = path.node.expression;
        if (!t.isCallExpression(expr) || expr.arguments.length !== 0) return;
        const callee = expr.callee;
        if (!t.isFunctionExpression(callee) && !t.isArrowFunctionExpression(callee)) return;
        const body = callee.body;
        if (t.isBlockStatement(body) && body.body.length === 0) path.remove();
      },
    },
  };
};
