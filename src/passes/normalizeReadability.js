'use strict';
// PASS CUỐI — Normalize readability. Không đổi ngữ nghĩa, chỉ làm output dễ đọc cho con
// người (đúng tinh thần "similarity-to-original" của JsDeObsBench). Đặt CUỐI pipeline vì
// nó thuần thẩm mỹ, không mở đường cho pass nào khác.
//   1) member access dạng chuỗi  obj['log']  ->  obj.log  (khi key là tên định danh hợp lệ)
//   2) số hex/bát phân            0x0, 0x14   ->  0, 20    (xoá extra.raw để generator in
//                                                           dạng thập phân thường)
// Cẩn trọng: KHÔNG đụng key không phải định danh hợp lệ (vd obj['a-b'], obj['123']) — đổi
// sang dot sẽ sai cú pháp. Số: chỉ chuẩn hoá literal, không tính toán.
const t = require('@babel/types');

// Tên thuộc tính dùng được với dot-notation: định danh JS hợp lệ. Từ khoá (if, for...)
// VẪN hợp lệ ở vị trí thuộc tính (obj.if là đúng cú pháp), nên chỉ cần khớp dạng định danh.
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

module.exports = function normalizeReadability() {
  return {
    MemberExpression(path) {
      const node = path.node;
      if (!node.computed) return;
      if (!t.isStringLiteral(node.property)) return;
      if (!IDENT_RE.test(node.property.value)) return;
      node.property = t.identifier(node.property.value);
      node.computed = false;
    },
    NumericLiteral(path) {
      // node.value đã là số thập phân; chỉ extra.raw giữ dạng gốc (0x..) -> xoá để in lại.
      if (path.node.extra) delete path.node.extra;
    },
  };
};
