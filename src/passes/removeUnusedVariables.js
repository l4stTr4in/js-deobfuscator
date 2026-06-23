'use strict';
const t = require('@babel/types');

// Chỉ coi là "không side-effect" các init an toàn; còn lại GIỮ để khỏi mất hành vi.
function isSideEffectFree(node) {
  if (node == null) return true;
  switch (node.type) {
    case 'NumericLiteral':
    case 'StringLiteral':
    case 'BooleanLiteral':
    case 'NullLiteral':
    case 'Identifier':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return true;
    case 'UnaryExpression':
      return isSideEffectFree(node.argument);
    case 'BinaryExpression':
      return isSideEffectFree(node.left) && isSideEffectFree(node.right);
    case 'ArrayExpression':
      return node.elements.every((el) => el == null || isSideEffectFree(el));
    case 'ObjectExpression':
      return node.properties.every(
        (p) => t.isObjectProperty(p) && !p.computed && isSideEffectFree(p.value)
      );
    default:
      return false; // CallExpression, NewExpression, Assignment... -> giữ
  }
}

// Một FunctionDeclaration là "chết" nếu MỌI tham chiếu tới nó đều nằm BÊN TRONG chính
// thân hàm đó (tự gọi / tự gán lại). Đây đúng là khuôn của string-array helper mà
// javascript-obfuscator sinh: `function _0x3d0f(){ ... _0x3d0f = function(){...}; return _0x3d0f(); }`
// — sau khi mọi lời gọi ngoài đã được inline, nó chỉ còn tự tham chiếu -> an toàn để xóa.
function isDeadFunctionDeclaration(binding, fnPath) {
  if (!binding) return false;
  const fnNode = fnPath.node;
  const within = (refPath) => {
    let cur = refPath;
    while (cur) {
      if (cur.node === fnNode) return true;
      cur = cur.parentPath;
    }
    return false;
  };
  // Tất cả reference và mọi lần gán lại đều phải nằm trong thân hàm.
  return (
    binding.referencePaths.every(within) &&
    binding.constantViolations.every(within)
  );
}

// PASS — Unused variable & dead-function removal.
// Chạy ở Program:exit để CHẮC CHẮN mọi pass trước đã hoàn tất (DCE/inlining mới sinh ra
// các biến & hàm không còn được tham chiếu). Lặp + crawl lại scope vì xóa một định danh
// có thể làm định danh khác trở nên unused (vd xóa decoder rồi tới lượt string-array helper).
module.exports = function removeUnusedVariables() {
  return {
    Program: {
      exit(path) {
        let changed = true;
        while (changed) {
          changed = false;
          path.scope.crawl();
          path.traverse({
            VariableDeclarator(p) {
              if (!t.isIdentifier(p.node.id)) return;
              const binding = p.scope.getBinding(p.node.id.name);
              if (!binding || binding.referenced) return;
              if (!isSideEffectFree(p.node.init)) return;
              p.remove();
              changed = true;
            },
            FunctionDeclaration(p) {
              if (!p.node.id) return;
              const binding = p.scope.getBinding(p.node.id.name);
              if (!binding) return;
              // Không tham chiếu, HOẶC chỉ tự tham chiếu trong chính thân nó -> chết.
              if (binding.referenced && !isDeadFunctionDeclaration(binding, p)) return;
              p.remove();
              changed = true;
            },
          });
        }
      },
    },
  };
};
