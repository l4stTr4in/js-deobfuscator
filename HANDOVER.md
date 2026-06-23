# HANDOVER — JS Deobfuscation Engine

> Tài liệu bàn giao cho người mới tiếp nhận. Đọc file này để hiểu **cái gì**, **vì sao**,
> và **cách dùng**. Muốn đi sâu vào quy ước/đồ án thì đọc thêm `CLAUDE.md`.
> Mọi đường dẫn trong tài liệu là tương đối so với thư mục gốc dự án.

---

## 1. Đây là cái gì? (trong 30 giây)

Một **engine giải mã (deobfuscate) JavaScript** viết bằng Node.js, chạy trên cây cú pháp
(AST) của Babel. Đầu vào là JS đã bị **làm rối** (obfuscate); đầu ra là JS **đọc được**,
**giữ nguyên hành vi**.

Bối cảnh: nghiên cứu / web penetration testing. Khi recon một website, ta tải về các file
`.js` (thường bị obfuscate để giấu logic) và cần đọc hiểu chúng. Engine này tự động hoá việc
"gỡ rối" đó.

Ví dụ cụ thể — cùng một chương trình:

```js
// MÃ RỐI (rút gọn từ 9.574 bytes)
'use strict';const a0_0x4dd32f=a0_0x75c5;(function(_0x3b0af6,_0x49dc0e){...})(a0_0x5257,0xe7137);
function main(_0x1c4852){const _0x40de21=a0_0x75c5;const _0x20924c={'gFgZa':function(_0x5e47a5,_0x1aa7b8){
return _0x5e47a5(_0x1aa7b8);},...}; /* + string-array, self-defending, debugger trap */ }
```

```js
// SAU KHI GỠ (1.036 bytes) — logic thật lộ ra
function main(arg0) {
  let v5 = arg0.trim().split("\n")[1].split(" ").map(Number);
  let v7 = 0;
  for (let v01 = 0; v01 < v5.length; v01++) {
    if ((v01 + 1) % 2 === 0) continue;
    if (v5[v01] % 2 === 0) continue;
    v7++;
  }
  console.log(v7);
}
main(require("fs").readFileSync("/dev/stdin", "utf8"));
```

**Nguyên tắc an toàn cốt lõi:** engine **KHÔNG BAO GIỜ thực thi (`eval`) mã đầu vào**. Đây là
bối cảnh phân tích malware — mọi suy luận đều làm **tĩnh** trên AST. Đây là điều quan trọng
nhất cần nhớ khi đọc/sửa code.

---

## 2. Mô hình tư duy: pipeline nhiều pass (multi-pass)

Engine không gỡ rối trong một bước. Nó chạy một **chuỗi pass**, mỗi pass làm một việc nhỏ,
và **thứ tự là quan trọng** — mỗi pass dọn dẹp để mở đường cho pass kế tiếp.

```
unpack-eval-packer        bung gói nén (Dean Edwards packer) -> lộ mã thật
        ↓
decode-strings            "\x48\x69" / atob("...") -> "Hi"
        ↓
decode-string-array       mảng chuỗi + hàm decoder + IIFE xoay vòng -> chuỗi gốc
        ↓
rename-identifiers        _0x41d2bb -> arg0 / v0 / fn0 (chỉ tên cục bộ)
        ↓
inline-object-proxies     obj['add'](a,b) -> a + b   (gỡ "object proxy")
        ↓
strip-self-defending      gỡ guard chống phân tích (self-defending / debugger trap)
        ↓
unflatten-control-flow    dựng lại luồng từ switch-dispatcher (control flow flattening)
        ↓
constant-folding          2 + 3 * 4 -> 14
        ↓
dead-code-elimination     if(false){...} -> bỏ; IIFE rỗng -> bỏ
        ↓
remove-unused-variables   xoá biến & hàm không còn ai dùng
        ↓
normalize-readability     obj["x"] -> obj.x ; 0x14 -> 20
```

**Vì sao thứ tự này?** Ví dụ: phải `decode-string-array` trước thì `obj['gFgZa']` mới thành
chuỗi sạch để `inline-object-proxies` đọc được; phải gỡ proxy trước thì `constant-folding`
mới thấy `2 + 3` để rút gọn. Chi tiết lý do từng bước nằm trong comment đầu mỗi file pass và
trong `src/pipeline.js`.

> ⚠️ Nếu bạn thêm/sửa pass: phải xác định nó đứng ở đâu trong chuỗi và **vì sao**, ghi comment
> rõ. Đổi thứ tự = đổi hành vi, không phải refactor vô hại.

---

## 3. Cài đặt & chạy thử nhanh

Yêu cầu: **Node.js** (v18+; đã test trên v22). Chỉ vậy.

```bash
npm install          # cài @babel/*, chalk@4, javascript-obfuscator, terser

# Gỡ rối một file, in ra màn hình:
node cli.js duong/dan/file.js

# Pipe nội dung qua stdin (tiện khi tự động hoá):
cat file.js | node cli.js -

# Ghi ra file:
node cli.js file.js -o ket-qua.js

# Chạy toàn bộ unit test (nên chạy sau mỗi lần sửa code):
npm test
```

Nếu `npm test` báo `25 passed, 0 failed` là môi trường OK.

---

## 4. Ba cách dùng engine

### 4.1. CLI (dòng lệnh) — dùng tay
```bash
node cli.js file.js                 # in mã đã gỡ + thống kê (size, passes) ra stderr
node cli.js file.js -o out.js       # ghi ra file
node cli.js - --json                # đọc stdin, in 1 object JSON (dùng cho tự động hoá)
node cli.js file.js --max-bytes 5000000   # nâng ngưỡng kích thước (mặc định 2MB)
```

`--json` in ra (để chương trình khác parse):
```json
{ "ok": true, "changed": true, "skipped": false, "reason": null,
  "bytesBefore": 9574, "bytesAfter": 1036, "reductionPct": 89.2,
  "passes": ["unpack-eval-packer", "decode-strings", ...],
  "errors": [], "code": "<mã đã gỡ rối>" }
```

### 4.2. Dùng như thư viện (trong code Node của bạn)
```js
const { deobfuscate } = require('./src/pipeline');

const result = deobfuscate(sourceCode);
// result.code        -> chuỗi mã đã gỡ rối
// result.changed      -> có thay đổi gì không
// result.skipped      -> true nếu bị bỏ qua (quá khổ / không phải JS / lỗi generate)
// result.reason       -> 'oversize' | 'parse-error' | 'generate-error' (khi skipped)
// result.passes       -> danh sách pass đã chạy
// result.errors        -> [{pass, message}] nếu có pass nào lỗi (vẫn chạy tiếp pass khác)
```

> `deobfuscate()` **không bao giờ ném lỗi** — luôn trả object. Một file rác không làm gãy
> chương trình của bạn. Tuỳ chọn: `deobfuscate(code, { maxBytes: 5_000_000 })`.

### 4.3. Tự động hoá / batch (vd n8n recon)
- Mỗi file `.js` tải về → `echo "$content" | node cli.js --json` → parse JSON → rẽ nhánh theo
  `skipped` / `errors`.
- **Chỉ dùng `cli.js` / `deobfuscate()`** ở nhánh recon. **TUYỆT ĐỐI KHÔNG** dùng
  `eval/semantic.js` cho mã mục tiêu (file đó *chạy* mã để chấm điểm — chỉ dành cho đánh giá
  offline trên dataset tin cậy).
- File **source map** (`.map`, là JSON): đừng đẩy vào engine (sẽ `skipped: parse-error`).
  Thay vào đó trích trường `sourcesContent` → đó là **mã gốc thật**, tốt hơn mọi deobfuscation.

---

## 5. Các pass — giải thích ngắn từng cái

| Pass | File | Gỡ kỹ thuật gì |
|---|---|---|
| `unpack-eval-packer` | `src/passes/unpackEvalPacker.js` | Gói nén Dean Edwards `eval(function(p,a,c,k,e,d){...})` — bung bằng thay-thế chuỗi tĩnh, không eval |
| `decode-strings` | `src/passes/decodeStrings.js` | Chuỗi hex `\x..`, unicode `\u..`, base64 `atob("...")` |
| `decode-string-array` | `src/passes/decodeStringArray.js` | Mảng chuỗi + hàm decoder + IIFE xoay vòng (cả biến thể decoder lazy tự-gán-lại) |
| `rename-identifiers` | `src/passes/renameIdentifiers.js` | Đổi tên rác `_0x41d2bb` → đọc được; **chỉ tên cục bộ**, giữ nguyên global |
| `inline-object-proxies` | `src/passes/inlineObjectProxies.js` | "Object proxy": `obj['k'](a,b)` → `a OP b` |
| `strip-self-defending` | `src/passes/stripSelfDefending.js` | Guard chống phân tích: self-defending (`.search('(((.+)+)+)+$')`) + debugger trap (`.constructor('debugger')`) |
| `unflatten-control-flow` | `src/passes/unflattenControlFlow.js` | Control-flow flattening: dựng lại luồng thẳng từ `switch(order[i++])` |
| `constant-folding` | `src/passes/constantFolding.js` | Rút gọn biểu thức hằng (post-order) |
| `dead-code-elimination` | `src/passes/deadCodeElimination.js` | Bỏ nhánh `if`/ternary hằng; xoá IIFE rỗng |
| `remove-unused-variables` | `src/passes/removeUnusedVariables.js` | Xoá biến + hàm chết (kể cả hàm tự-tham-chiếu) |
| `normalize-readability` | `src/passes/normalizeReadability.js` | `obj["x"]`→`obj.x`; hex→thập phân |

Hai file nền tảng cần đọc trước khi sửa pass:
- **`src/pipeline.js`** — điều phối, định nghĩa thứ tự pass + comment giải thích.
- **`src/evaluator.js`** — bộ "tính giá trị tĩnh" với sentinel `CANNOT_EVAL` (phân biệt "ra giá
  trị falsy" với "không tính được tại parse-time" — KHÔNG thay bằng null/false).

---

## 6. Kiểm thử & đánh giá

Có 4 cách đo, tương ứng 4 trục của benchmark JsDeObsBench (đúng cú pháp / đúng ngữ nghĩa /
mức đơn giản hoá / độ giống bản gốc):

```bash
npm test
#   25 unit test trên snippet thủ công — mỗi kỹ thuật có ít nhất 1 test.

npm run roundtrip
#   source sạch --[javascript-obfuscator]--> rối --[engine]--> gỡ.
#   Kiểm tra stdout(gỡ) == stdout(gốc) trên 5 config. Đây là "lưới an toàn" ngữ nghĩa.

node eval/evaluate.js <duong_dan>/build_dataset 100
#   Trên dataset JsDeObsBench THẬT (xem mục 7). Báo: % parse được, mức giảm bytes/node,
#   độ giống bản gốc (Jaccard). Ghi chi tiết ra eval/results.csv.

node eval/semantic.js <duong_dan>/build_dataset 50
#   Trục "đúng ngữ nghĩa": chạy mã đã gỡ với test_cases (stdin->stdout) của dataset, so kết quả.
#   ⚠️ File này CÓ chạy mã — chỉ dùng offline trên dataset tin cậy, KHÔNG cho mã recon.
```

**Kết quả tham chiếu hiện tại** (dataset thật, N=100 / semantic N=48):

| Nhóm | Đúng cú pháp | Đúng ngữ nghĩa | Giống bản gốc (sim) |
|---|---|---|---|
| name-obfuscation | 100% | 100% | 0.84 |
| string-obfuscation | 100% | 100% | 0.96 |
| control-flow-flattening | 100% | 100% | 0.96 |
| combinations (đủ kỹ thuật) | 100% | ~90% | 0.58–0.63 |

---

## 7. Dataset & testbed (dữ liệu đầu vào ở đâu ra)

Có 2 nguồn input:

1. **Testbed tự sinh** (`gen-testbed/`): dùng `javascript-obfuscator` (engine của obfuscator.io,
   cùng họ với JsDeObsBench) để làm rối các file nguồn sạch trong `gen-testbed/sources/`. Mỗi
   config trong `gen-testbed/configs/*.json` là một phép biến đổi. Vì có nguồn sạch nên luôn có
   "ground truth" để so.
   ```bash
   npm run gen -- --src gen-testbed/sources --config combined --out corpus
   npm run roundtrip
   ```

2. **Dataset JsDeObsBench thật** (CCS '25): clone từ GitHub, mỗi mẫu có sẵn `obfuscated`,
   `original`, và `test_cases`. Thư mục `build_dataset/` gồm 4 nhóm:
   `codenet_dataset_{name,string,control-flow-flattening,combinations}-obfuscation`.
   Repo: https://github.com/Ch3nYe/JsDeObsBench (lấy ở nhánh `build_dataset`).
   Trỏ `eval/evaluate.js` / `eval/semantic.js` vào thư mục `build_dataset` đó.

---

## 8. Giới hạn đã biết (đọc kỹ — đây là phần "hạn chế" cho báo cáo)

- **Phụ thuộc khuôn của obfuscator.io.** Các pass nhận diện theo *pattern* mà
  `javascript-obfuscator` sinh ra. Gặp obfuscator khác / biến thể lạ → pass **bail an toàn**
  (giữ nguyên, không phá). Đây là bản chất của mọi deobfuscator tĩnh.
- **Dynamic code gen tuỳ ý** (`eval(bien_runtime)`, `new Function(chuoi_dung_luc_chay)`): nội
  dung chỉ có lúc chạy → không giải tĩnh được (§6 cấm thực thi). Riêng eval-*packer* (xác định)
  thì đã gỡ được.
- **Opaque predicate nâng cao** kiểu `(x*x) >= 0`: cần phân tích miền giá trị của biến → chưa làm.
- **Polymorphic obfuscation**: ngoài phạm vi static.
- **Còn sót xác guard trơ**: sau `strip-self-defending`, đôi khi còn `var v2 = (function(){...})()`
  không ai gọi — vô hại (không ảnh hưởng output), chưa dọn.
- **File quá khổ** (mặc định > 2MB): bỏ qua an toàn (`skipped: oversize`). Nâng bằng `--max-bytes`.

---

## 9. Bản đồ file (đi đâu tìm gì)

```
cli.js                      CLI: stdin/file -> stdout/JSON
src/
  pipeline.js               ★ điều phối + THỨ TỰ PASS (đọc đầu tiên)
  evaluator.js              static evaluator + CANNOT_EVAL
  passes/*.js               11 pass (mỗi file 1 kỹ thuật, comment đầu file giải thích "vì sao")
eval/
  evaluate.js               chấm 3 trục (cú pháp/gọn/giống) trên dataset thật
  semantic.js               chấm trục "đúng ngữ nghĩa" (CÓ chạy mã — chỉ offline)
  results.csv               output chi tiết của evaluate.js
gen-testbed/
  gen-testbed.js            sinh corpus bằng javascript-obfuscator
  roundtrip.js              kiểm tra bảo toàn ngữ nghĩa trên 5 config
  configs/*.json            mỗi file = 1 phép biến đổi
  sources/                  mã nguồn sạch để làm rối
tests/
  run.js                    25 unit test
  samples/                  mẫu input cho test
CLAUDE.md                   quy ước dự án + ma trận kỹ thuật + roadmap (đọc khi sửa code)
HANDOVER.md                 (file này)
```

---

## 10. Muốn phát triển tiếp? (checklist)

1. Đọc `src/pipeline.js` (thứ tự pass) + `CLAUDE.md` §3, §4, §6 (các quyết định load-bearing và
   ràng buộc an toàn).
2. Mỗi pass là một **Babel visitor** trả về từ một factory `module.exports = function() { return {...} }`.
   Xem một pass đơn giản (`constantFolding.js`) làm mẫu trước.
3. Khi thêm pass: (a) viết file trong `src/passes/`, (b) đăng ký vào `PASSES` trong `pipeline.js`
   ĐÚNG vị trí + comment vì sao, (c) thêm ít nhất 1 unit test trong `tests/run.js`,
   (d) `npm test` + `npm run roundtrip` phải còn xanh.
4. Quy tắc vàng: **không đoán bừa**. Pass nào không chắc thì *giữ nguyên* (bail), đừng biến đổi
   liều — sai mà im lặng còn nguy hơn không làm. Và **không bao giờ `eval` mã đầu vào**.
5. Luôn kiểm tra **idempotency**: chạy engine 2 lần trên cùng output không được làm hỏng kết quả.

Chúc nghiên cứu vui. Có gì khó hiểu, đọc comment đầu mỗi file pass trước — chúng giải thích
*vì sao* chứ không chỉ *cái gì*.
