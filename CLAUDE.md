# CLAUDE.md — JS Deobfuscation Toolchain (Đồ án)

> File context cho Claude Code. Đọc file này TRƯỚC khi sửa bất kỳ code nào.
> Mục tiêu: hỗ trợ một đồ án nghiên cứu về **tự động phát hiện & giải mã (deobfuscate)
> JavaScript bị obfuscate** trong môi trường web penetration testing. Framing học thuật,
> nhưng yêu cầu code đạt chất lượng kỹ thuật cao.

---

## 1. Bối cảnh & mục tiêu

Đây là một research artifact gồm 2 nửa bổ sung cho nhau:

1. **Testbed generator** (`gen-testbed` CLI): sinh ra các môi trường mục tiêu (Docker-based)
   chứa JS đã bị obfuscate, dùng làm input để kiểm thử.
2. **Deobfuscation engine**: phân tích và giải mã các target đó bằng Babel AST.

Engine đã được validate trên test sample: đạt size reduction có ý nghĩa, decode thành công
hex-encoded string và base64 `atob()` về plaintext.

Code phải **modular, có comment giải thích *vì sao*** một quyết định được đưa ra — không chỉ
"code chạy được" mà phải truyền đạt được lý do thiết kế.

---

## 2. Stack & ràng buộc kỹ thuật (KHÔNG tự ý thay đổi)

- **Runtime/ngôn ngữ:** Node.js, **CommonJS** (không phải ESM).
- **AST tooling:** Babel — `@babel/parser`, `@babel/traverse`, `@babel/generator`.
- **CLI/output:** `chalk@4` (KHÔNG nâng lên v5 — v5 là ESM-only, sẽ vỡ CommonJS).
- **Container:** Docker (cho testbed).
- **Thiết kế hàm:** ưu tiên **pipeable/composable**, kiến trúc **multi-pass tường minh**.

---

## 3. Kiến trúc multi-pass — THỨ TỰ LÀ LOAD-BEARING

Pipeline deobfuscate phải chạy theo thứ tự, vì **mỗi pass mở ra cơ hội cho pass kế tiếp**:

```
string decoding  →  constant folding  →  dead code elimination  →  unused variable removal
```

Lý do (đọc kỹ trước khi đổi thứ tự hoặc gộp pass):
- **String decoding** biến hex/base64 thành literal sạch → tạo điều kiện cho constant folding.
- **Constant folding** rút gọn biểu thức → lộ ra các nhánh dead code.
- **Dead code elimination** xóa nhánh chết → tạo ra biến không còn được tham chiếu.
- **Unused variable removal** dọn các biến đó.

> Nếu thêm pass mới, phải xác định nó đặt ở đâu trong chuỗi này và VÌ SAO, ghi comment rõ.
> Đổi thứ tự pass = thay đổi hành vi, không phải refactor vô hại.

---

## 4. Quyết định kỹ thuật cần BẢO TOÀN (gotchas)

Đây là các bài học đã trả giá để có; đừng "dọn dẹp" mất:

- **Xóa `node.extra.raw` trong `StringLiteral` của Babel** → ép generator in chuỗi sạch
  thay vì re-encode lại escape hex. Thiếu bước này, output sẽ lại bị hex hóa.
- **Constant folding dùng post-order (`exit`) traversal** → cho phép viết lại cây từ dưới
  lên (bottom-up) trong một lượt duy nhất.
- **Unused variable removal chạy ở `Program:exit`** → đảm bảo mọi pass trước đã hoàn tất
  rồi mới dọn biến, tránh xóa nhầm biến mà pass sau còn cần.
- **Sentinel `Symbol('CANNOT_EVAL')`** trong static evaluator → phân biệt rạch ròi giữa
  "biểu thức eval ra giá trị falsy" và "không thể xác định tại parse-time". KHÔNG thay
  bằng `null`/`undefined`/`false` — sẽ gây nhầm hai trường hợp này.

---

## 5. Ma trận kỹ thuật obfuscation cần xử lý

Tham chiếu taxonomy trong tài liệu đồ án. Cập nhật cột "Trạng thái" khi làm.

| Kỹ thuật | Mức độ | Trạng thái |
|---|---|---|
| Identifier renaming | Cơ bản | ✅ đã xử lý (pass `rename-identifiers`, chỉ tên cục bộ) |
| String encoding (hex / unicode / base64 `atob`) | Cơ bản | ✅ đã xử lý |
| Array-based string storage | Trung bình | ✅ đã xử lý (`decode-string-array`: mảng + decoder + IIFE xoay vòng; kể cả decoder lazy tự-gán-lại) |
| Object-literal proxy (wrapper object) | Trung bình | ✅ đã xử lý (`inline-object-proxies`) |
| Dead code injection | Trung bình | một phần (qua DCE pass) |
| Opaque predicates | Trung bình | (cần static evaluator) |
| Dynamic code generation (`eval` / `new Function`) | Trung bình | (cẩn trọng — xem §6) |
| Code packing / compression (eval-packer) | Trung bình | ✅ đã xử lý (`unpack-eval-packer`: bung Dean Edwards P.A.C.K.E.R tĩnh, không eval) |
| Control flow flattening (switch dispatcher) | Nâng cao | ✅ mức cơ bản (`unflatten-control-flow`, kể cả lồng nhau) |
| Polymorphic obfuscation | Nâng cao | (ngoài phạm vi static?) |
| Anti-debugging / self-defending | Nâng cao | ✅ gỡ tĩnh (`strip-self-defending`: nhận diện chữ ký `.search('(((.+)+)+)+$')` & `.constructor('debugger'/'while(true)')`, xoá guard, giữ logic thật) |

---

## 6. An toàn & edge case (BẮT BUỘC)

- **File JSFuck quá khổ:** phải có guard giới hạn kích thước / độ sâu trước khi parse,
  tránh treo hoặc OOM. Không cố deobfuscate input vượt ngưỡng — báo và bỏ qua an toàn.
- **KHÔNG bao giờ `eval()` code của target để "phân tích".** Đây là malware analysis context;
  mọi đánh giá biểu thức phải làm tĩnh qua static evaluator, không thực thi code đầu vào.
- **Idempotency:** chạy engine 2 lần trên cùng output không được làm hỏng kết quả.

---

## 7. Quy trình chạy & kiểm thử

```bash
# Cài đặt
npm install

# Sinh testbed (input mẫu)
# node gen-testbed ...   <-- ĐIỀN đúng lệnh thực tế của repo

# Chạy deobfuscation engine
# node <engine> <input.js>   <-- ĐIỀN đúng entrypoint

# Chạy test
npm test
```

> Khi sửa code: luôn `npm test` lại và đối chiếu metric (size reduction, số string decode
> thành công). Báo cáo pass/fail từng sample, không chỉ "đã xong".

---

## 8. "Hoàn thiện" nghĩa là gì (definition of done)

- Mỗi kỹ thuật trong §5 có ít nhất 1 sample test (input từ `gen-testbed`) + kỳ vọng output.
- Control flow flattening được un-flatten ở mức cơ bản (dựng lại luồng từ switch dispatcher).
- Mọi pass có comment giải thích vai trò + vị trí trong pipeline.
- README/báo cáo mô tả được kiến trúc multi-pass và lý do thứ tự pass.
- Edge case ở §6 đều có guard + test.

---

## 9. Cách làm việc mong muốn với agent

- Giải thích **vì sao**, không chỉ **cái gì**.
- Làm từng mục tiêu nhỏ, chạy test sau mỗi thay đổi.
- Trước khi xóa/đổi code có vẻ "thừa", kiểm tra lại §4 — có thể nó load-bearing.
- Giữ code CommonJS, modular, pipeable.

---

## 10. Testbed generator (gen-testbed) & đánh giá kiểu JsDeObsBench

Input mẫu KHÔNG viết tay nữa — sinh bằng `javascript-obfuscator` (engine của obfuscator.io),
cùng họ tool mà benchmark JsDeObsBench (CCS '25) dùng. Vì xuất phát từ source sạch nên mỗi
mẫu obfuscate luôn kèm **ground truth**.

    npm run gen -- --src gen-testbed/sources --config <name> --out corpus
    npm run roundtrip     # kiểm tra ngữ nghĩa qua 5 config

Config nằm ở `gen-testbed/configs/*.json` (mỗi file = một phép biến đổi riêng), `details.csv`
ghi rõ phép biến đổi từng config — mô phỏng đúng cách JsDeObsBench tổ chức dataset.

**Hướng đánh giá (thay cho chỉ đo size):** 4 trục của JsDeObsBench —
(1) đúng cú pháp (parse được), (2) đúng ngữ nghĩa (chạy với test case, so stdout),
(3) mức đơn giản hoá (giảm bytes & node AST), (4) độ tương đồng với bản gốc (Jaccard token).
Cả 4 trục đã đo được:
- `npm test` — unit test từng pass (snippet thủ công).
- `npm run roundtrip` — ngữ nghĩa + size trên 5 config gen-testbed.
- `node eval/evaluate.js <build_dataset> <N>` — trục 1/3/4 trên dataset JsDeObsBench thật.
- `node eval/semantic.js <build_dataset> <N>` — trục 2 (đúng ngữ nghĩa) trên dataset thật,
  chạy mỗi mẫu với `test_cases` (stdin→stdout) làm ground truth. Cột `self-def` báo (thông
  tin) số mẫu CÓ self-defending; engine nay GỠ được guard nên vẫn chấm tất cả.

**Trạng thái thực tế hiện tại (dataset JsDeObsBench, N=100 / semantic N=48):**
- Đúng cú pháp: 100% cả 4 nhóm.
- Đúng ngữ nghĩa: name / string / control-flow-flattening = **100%** (48/48);
  combinations = **89.6%** (43/48) — dù 100% mẫu có self-defending, engine gỡ guard +
  giải string-array lazy nên đa số chạy đúng (5 mẫu còn lại chủ yếu là lệch định dạng
  test-data, không phải lỗi engine).
- Đơn giản hoá + tương đồng (sim→gốc): control-flow-flattening node↓ 26% / **0.96**;
  string node↓ 64% / **0.96**; combinations node↓ 88% / **0.62**; name **0.84**.

### Lộ trình đã hoàn thành (theo thứ tự pass)
1. ✅ **String-array decoder inlining** — `decode-string-array` (cả decoder lazy tự-gán-lại + IIFE xoay vòng).
2. ✅ **Identifier renaming heuristic** — `rename-identifiers` (chỉ tên cục bộ, giữ global).
3. ✅ **Object-literal proxy inlining** — `inline-object-proxies` (noise lớn nhất của CFF/combined).
4. ✅ **Strip self-defending / debug-protection** — `strip-self-defending` (gỡ guard tĩnh, giữ logic thật).
5. ✅ **Control-flow un-flattening** — `unflatten-control-flow` (kể cả dispatcher lồng nhau).
6. ✅ **Dead self-referential function removal** + **normalize readability** (`obj['x']`→`obj.x`, hex→dec, IIFE rỗng).

### Tích hợp tự động (n8n recon)
- `deobfuscate()` KHÔNG BAO GIỜ ném: mỗi pass try/catch riêng; input quá khổ / không parse /
  generate lỗi -> trả nguyên bản kèm cờ `skipped`+`reason`+`errors[]`. Một file rác không gãy luồng.
- CLI: `node cli.js -` đọc stdin; `--json` xuất `{ok,changed,skipped,reason,bytesBefore,bytesAfter,
  reductionPct,passes,errors,code}`; `--max-bytes N` cấu hình ngưỡng. Recon CHỈ dùng `deobfuscate()`
  — KHÔNG dùng `eval/semantic.js` (file đó chạy mã, chỉ để chấm điểm offline).
- Source map: route file `.map` (JSON) sang bước trích `sourcesContent` (bản gốc thật), đừng đẩy
  vào engine (engine trả `skipped: parse-error` an toàn).

### Việc còn lại (nice-to-have, không chặn DoD)
- Factory phụ trợ trơ của guard (`var v2 = (function(){...})()`) còn sót — vô hại, chưa dọn.
- Tích hợp escomplex/Halstead vào harness để báo độ phức tạp tuyệt đối (hiện dùng node-count proxy).
- Opaque predicate nâng cao cần domain-analysis (vd `(x*x) >= 0`); dynamic code gen tuỳ ý (ngoài §6).
