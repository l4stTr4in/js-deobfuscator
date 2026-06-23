'use strict';
const t = require('@babel/types');
const { CANNOT_EVAL, staticEval } = require('../evaluator');

// PASS 2 — Constant folding.
// Dùng POST-ORDER (exit) để viết lại cây từ dưới lên trong MỘT lượt:
// con fold trước -> cha mới có literal để fold tiếp (vd 2 + 3 * 4 -> 2 + 12 -> 14).
module.exports = function constantFolding() {
  const fold = (path) => {
    const value = staticEval(path.node);
    if (value === CANNOT_EVAL) return;        // phụ thuộc runtime -> để yên
    if (typeof value === 'undefined') return; // tránh literal hoá undefined
    path.replaceWith(t.valueToNode(value));
    path.skip();
  };
  return {
    BinaryExpression: { exit: fold },
    UnaryExpression: { exit: fold },
    LogicalExpression: { exit: fold },
  };
};
