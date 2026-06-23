'use strict';
// PASS 3 — Identifier renaming heuristic (CLAUDE.md §10, lộ trình #2).
// Đặt SAU decode-string-array, TRƯỚC constant-folding: không phụ thuộc thứ tự với
// folding/DCE (chỉ đổi TÊN, không đổi CÂY), nhưng đặt sớm giúp các pass debug/đọc log
// sau đó (và output cuối) đã dễ đọc, và tránh việc fold/DCE tạo thêm biến hex mới rồi
// phải rename lại lần 2 một cách lãng phí.
//
// Chỉ đổi tên định danh CỤC BỘ (param, var/let/const, function khai báo lồng, catch
// param) có hình dạng rác kiểu obfuscator (_0x41d2bb...). KHÔNG đụng:
//   - biến/hàm ở Program scope (global) — theo yêu cầu: giữ nguyên tên toàn cục, vì
//     code có thể bị truy cập từ ngoài (window['_0x..'], script khác, decoder tự tham
//     chiếu qua thuộc tính tĩnh kiểu _0x1eb0['nhRdOC']) — đổi tên global là KHÔNG AN TOÀN
//     để suy luận tĩnh đầy đủ.
//   - mọi tên đã "có nghĩa" (không khớp pattern hex) — coi là do người viết gốc đặt,
//     giữ nguyên.
//
// Ổn định (stable): tên mới sinh ra theo VỊ TRÍ/THỨ TỰ khai báo trong từng scope, không
// random — chạy lại trên cùng input ra cùng kết quả (đúng yêu cầu CLAUDE.md §6
// idempotency: chạy 2 lần không phá kết quả, lần 2 không còn tên hex nào để đổi nữa).
const t = require('@babel/types');

const HEX_NAME_RE = /^_0x[0-9a-fA-F]+$/;

function pickFreeName(scope, base) {
  let name = base;
  let suffix = 0;
  while (scope.hasBinding(name) || scope.hasGlobal(name) || scope.hasReference(name)) {
    suffix++;
    name = base + suffix;
  }
  return name;
}

module.exports = function renameIdentifiers() {
  return {
    Program(path) {
      path.scope.crawl();
      path.traverse({
        Scopable(scopePath) {
          // BlockStatement lồng trực tiếp trong Function/CatchClause CHIA SẺ scope với
          // node cha (Babel không tạo Scope mới cho "thân hàm"/"thân catch") — chỉ xử lý
          // đúng MỘT lần tại node thực sự sở hữu scope, tránh rename trùng/2 lần.
          if (scopePath.node !== scopePath.scope.block) return;
          const scope = scopePath.scope;

          let varCounter = 0;
          let fnCounter = 0;

          // Object.keys giữ thứ tự chèn (insertion order) của scope.crawl() — chính là
          // thứ tự khai báo trong source, nên kết quả rename ổn định & có thể dự đoán.
          for (const name of Object.keys(scope.bindings)) {
            if (!HEX_NAME_RE.test(name)) continue; // tên đã có nghĩa -> giữ nguyên
            const binding = scope.bindings[name];

            let base;
            if (binding.kind === 'param') {
              const idx = binding.path.listKey === 'params' ? binding.path.key : 0;
              base = 'arg' + idx;
            } else if (t.isCatchClause(scope.block) && binding.kind === 'let') {
              base = 'err';
            } else if (binding.path.isFunctionDeclaration() || binding.path.isFunctionExpression()) {
              base = 'fn' + fnCounter++;
            } else {
              base = 'v' + varCounter++;
            }

            const newName = pickFreeName(scope, base);
            scope.rename(name, newName);
          }
        },
      });
    },
  };
};
