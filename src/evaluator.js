'use strict';
// Static evaluator: cố gắng tính giá trị của một biểu thức TẠI PARSE-TIME.
//
// Sentinel CANNOT_EVAL phân biệt rạch ròi hai trường hợp:
//   - biểu thức eval ra giá trị falsy (0, "", false, null...)
//   - KHÔNG thể xác định tĩnh (vì phụ thuộc biến runtime)
// Nếu dùng null/undefined/false làm "không xác định" sẽ nhập nhằng với case đầu.
const CANNOT_EVAL = Symbol('CANNOT_EVAL');

function staticEval(node) {
  if (node == null) return CANNOT_EVAL;
  switch (node.type) {
    case 'NumericLiteral':
    case 'StringLiteral':
    case 'BooleanLiteral':
      return node.value;
    case 'NullLiteral':
      return null;

    case 'ParenthesizedExpression':
      return staticEval(node.expression);

    case 'UnaryExpression': {
      const a = staticEval(node.argument);
      if (a === CANNOT_EVAL) return CANNOT_EVAL;
      switch (node.operator) {
        case '-': return -a;
        case '+': return +a;
        case '!': return !a;
        case '~': return ~a;
        case 'typeof': return typeof a;
        case 'void': return undefined;
        default: return CANNOT_EVAL;
      }
    }

    case 'BinaryExpression': {
      const l = staticEval(node.left);
      const r = staticEval(node.right);
      if (l === CANNOT_EVAL || r === CANNOT_EVAL) return CANNOT_EVAL;
      switch (node.operator) {
        case '+': return l + r;   case '-': return l - r;
        case '*': return l * r;   case '/': return l / r;
        case '%': return l % r;   case '**': return l ** r;
        case '==': return l == r; case '===': return l === r;
        case '!=': return l != r; case '!==': return l !== r;
        case '<': return l < r;   case '>': return l > r;
        case '<=': return l <= r; case '>=': return l >= r;
        case '&': return l & r;   case '|': return l | r;
        case '^': return l ^ r;   case '<<': return l << r;
        case '>>': return l >> r; case '>>>': return l >>> r;
        default: return CANNOT_EVAL;
      }
    }

    case 'LogicalExpression': {
      const l = staticEval(node.left);
      if (l === CANNOT_EVAL) return CANNOT_EVAL;
      if (node.operator === '&&') return l ? staticEval(node.right) : l;
      if (node.operator === '||') return l ? l : staticEval(node.right);
      if (node.operator === '??') return (l === null || l === undefined) ? staticEval(node.right) : l;
      return CANNOT_EVAL;
    }

    default:
      return CANNOT_EVAL;
  }
}

module.exports = { CANNOT_EVAL, staticEval };
