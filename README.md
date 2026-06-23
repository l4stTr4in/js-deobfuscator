# JS Deobfuscation Engine

Engine deobfuscate JavaScript multi-pass (Babel AST) cho mục đích nghiên cứu /
web pentest. Đây là phần lõi đã được dựng lại sau khi mất repo — bệ phóng để
phát triển tiếp các pass nâng cao bằng Claude Code. Đọc `CLAUDE.md` trước.

## Cài đặt
    npm install

## Dùng
    node cli.js <file.js>            # in ra stdout + metric size reduction
    node cli.js <file.js> -o out.js  # ghi ra file

## Test
    npm test

## Cấu trúc
    cli.js                         CLI (chalk@4), in metric size reduction
    src/pipeline.js                điều phối pipeline — THỨ TỰ PASS load-bearing
    src/evaluator.js               static evaluator + sentinel CANNOT_EVAL
    src/passes/
      decodeStrings.js             hex/unicode/base64(atob) -> plaintext
      constantFolding.js           post-order (exit) folding
      deadCodeElimination.js       if/ternary hằng -> bỏ nhánh chết
      removeUnusedVariables.js     Program:exit, lặp tới fixed point
    tests/                         sample + test runner (8 checks)

## Đã xử lý / Chưa xử lý
Xem ma trận kỹ thuật trong CLAUDE.md §5. Ưu tiên tiếp theo:
control-flow flattening (switch dispatcher), array-based string inlining.

## Testbed generator
Sinh input bằng `javascript-obfuscator` (cùng họ với benchmark JsDeObsBench):

    npm run gen -- --src gen-testbed/sources --config combined --out corpus
    npm run roundtrip   # kiểm tra engine bảo toàn ngữ nghĩa trên 5 config

Configs: gen-testbed/configs/*.json  (xem details.csv)

## Chấm điểm trên dataset JsDeObsBench
Clone dataset của thầy rồi trỏ script vào thư mục build_dataset:

    node eval/evaluate.js <đường_dẫn>/build_dataset 25

3 trục: output hợp lệ, mức gọn, độ giống bản gốc (ground truth). Kết quả -> eval/results.csv
(Trục "chạy đúng" cần bộ test stdin của CodeNet — làm sau.)
