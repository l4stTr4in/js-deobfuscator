'use strict';
const t = require('@babel/types');

// atob() là byte-wise (latin1), KHÔNG decode UTF-8 — emulate đúng ngữ nghĩa đó.
function atobDecode(b64) {
  return Buffer.from(b64, 'base64').toString('latin1');
}

// PASS 1 — String decoding.
// Mở đường cho constant folding: chuỗi hex/base64 -> literal sạch.
module.exports = function decodeStrings() {
  return {
    StringLiteral(path) {
      // Parser đã decode \x.. / \u.. vào node.value; escape gốc chỉ nằm ở extra.raw.
      // Xóa extra để generator in lại chuỗi SẠCH, không re-encode lại hex/unicode.
      if (path.node.extra) delete path.node.extra;
    },
    CallExpression(path) {
      const { callee, arguments: args } = path.node;
      if (
        t.isIdentifier(callee, { name: 'atob' }) &&
        args.length === 1 &&
        t.isStringLiteral(args[0])
      ) {
        path.replaceWith(t.stringLiteral(atobDecode(args[0].value)));
      }
    },
  };
};
