# Bộ đánh giá (đặc tả mục 8)

Hai phần đo riêng:

| Phần | Đo gì | Chạy | Cần |
|---|---|---|---|
| **A. AI tách lệnh** | Gemini đọc câu tiếng Việt thành giấy ủy quyền đúng tới đâu: tỷ lệ **trích đúng trường**, tỷ lệ **hỏi lại đúng** khi câu thiếu/mơ hồ, số câu đủ mà **hỏi thừa** | `pnpm eval:parse` | `GEMINI_API_KEY`, `GEMINI_MODEL` trong `.env.local` |
| **B. Bộ kiểm tra đơn cuối** | Ví **chặn đúng**, **bỏ lọt** (cho trả đơn gian lận), **chặn nhầm** (không cho trả đơn hợp lệ) | `pnpm eval:verify` | Không gọi AI, không cần database |

Báo cáo ghi ra `eval/results/parse-<ngày>.md` và `eval/results/verify-<ngày>.md`.

## Phần A

- Bộ câu ở `eval/cases/<dịch vụ>.json`. Mỗi câu có `kind` (`full` đủ thông tin, `trap` có bẫy, `missing` thiếu, `ambiguous` mơ hồ),
  `expect` (đáp án từng trường của giấy ủy quyền) và/hoặc `expectMissing` (trường phải hỏi lại). `{ "$contains": "..." }` = chuỗi có chứa.
- Mỗi câu đi đúng đường của app: Gemini tách câu → `normalizeParsed` (chuẩn hoá ngày, tiền, bí danh) → so với đáp án.
  "Hôm nay" cố định là thứ Tư 25/11/2026 13:00 giờ Việt Nam để đáp án ngày không đổi.
- **Tách tập** (đặc tả: "tách các câu diễn đạt lại khỏi tập dùng để chỉnh prompt"): `split: "dev"` là câu đã dùng khi sửa lời dặn,
  `split: "test"` là câu diễn đạt mới. **Chỉ công bố số của tập `test`.** Thêm câu mới để sửa lỗi thì đưa vào `dev`.
- Hỏi lại đúng = hỏi đủ mọi trường còn thiếu **và** không tự điền giá trị cho trường đó (không đoán).
- Gemini mỗi lần có thể trả lời hơi khác: `pnpm eval:parse -- --runs=3` chạy 3 lượt, báo cộng dồn.
- `pnpm eval:intent`: chấm bước đối chiếu ý nghĩa (`src/core/intent.ts`) trên bộ mẫu `eval/intent-cases.ts` (đầu ra AI giả lập, không gọi AI),
  so trước/sau: sai được hiệu chỉnh, sai bỏ lọt, đúng bị sửa thành sai, hỏi thừa, không hỏi khi cần, câu ví chưa hỗ trợ.
- Mặc định chỉ chạy Gemini (kể cả model Gemini dự phòng). `pnpm eval:parse -- --provider=groq` chạy riêng Groq (cần `GROQ_API_KEY`,
  `GROQ_MODEL`), báo cáo ghi `-groq` trong tên file. Bộ đánh giá không tự chuyển provider; dòng "Model đã trả lời" đếm số câu theo model.
- Gói miễn phí giới hạn 15 lượt/phút mỗi model: script giãn 5 giây mỗi câu và tự chờ khi gặp 429 (`--delay=` để đổi).
- Lọc: `--service=bus` (hoặc vài dịch vụ: `--service=electricity,water,mobile_data`), `--split=test`. Chạy một phần thì báo cáo
  mang tên dịch vụ (`parse-<ngày>-<dịch vụ>.md`) để không ghi đè báo cáo đủ bộ.

## Tự chọn phương án (model thật, chưa chạy)

- Bộ câu `eval/autopick-cases.ts` (29 câu, cả 5 dịch vụ): cách nói **chưa dùng** khi viết lời dặn hay test tự động — giao quyền, chỉ định,
  chỉ hỏi gợi ý, chưa nói, cấm chọn hộ, câu hỏi, phạm vi thể loại, gõ không dấu/teencode.
- Chấm: quyền tự chọn đúng (không thừa, không thiếu), vài trường (thể loại, ưu tiên, giờ đến; trường phải để trống như ngân sách khi chỉ
  nói "rẻ nhất"), hỏi lại đúng trường mà không tự điền, cách chọn kỳ điện/nước (một kỳ / trả hết / không nói).
- Chạy: `pnpm eval:autopick` (Gemini) hoặc `pnpm eval:autopick -- --provider=groq`; báo cáo `eval/results/autopick-<ngày>.md`. Tốn lượt gọi.
- `tests/eval-autopick.test.ts` chỉ kiểm tra bộ câu viết đúng và hàm chấm, **không gọi model**. Tới nay **chưa chạy** với model thật
  nên chưa có số liệu; logic trong code được test bằng đầu ra AI giả lập (`tests/autopick.test.ts`).

## Điều kiện giá (model thật, chưa chạy)

- Bộ câu `eval/price-cases.ts` (43 câu, cả 5 dịch vụ, gồm ký hiệu, số viết liền, số có dấu cách, khoảng có từ so sánh, phủ định): cách nói **chưa dùng** trong `tests/price-language.test.ts`. Gồm:
  - đủ <, ≤, >, ≥, = và khoảng gồm / không gồm biên;
  - "tầm / chừng", câu chưa rõ mỗi vé hay tổng, hai mức tiền;
  - bẫy "tầng trên", "ít nhất 3GB";
  - vế từ chối ("đừng lấy vé dưới 400k", "trên 600 nghìn thì đừng trả");
  - câu gõ không dấu.
- Chấm ba trường giá của giấy ủy quyền (`budget`, `unitPrice`, `pendingPrice`) và tập trường giá phải hỏi lại (hỏi thiếu hay hỏi thừa
  đều sai). Mỗi câu chấm hai lần:
  - **AI một mình**: bỏ bước đối chiếu câu gốc;
  - **sau đối chiếu**: đúng như giấy ủy quyền app tạo.

  Báo cáo đếm thêm câu AI sai mà đối chiếu sửa đúng, và câu AI đúng mà đối chiếu làm sai (hồi quy).
- Chạy: `pnpm eval:price` (Gemini), `pnpm eval:price -- --provider=groq`, thêm `--runs=3` hoặc `--service=bus`. Báo cáo ghi ra
  `eval/results/price-<ngày>.md`. Lệnh này tốn lượt gọi.
- `tests/eval-price.test.ts` chỉ kiểm tra bộ câu viết đúng và hàm chấm, **không gọi model**. Tới nay **chưa chạy** với model thật nên
  chưa có số liệu.
- Kiểm tra riêng phần code, với đầu ra AI giả lập không có giá: bộ đọc câu đúng 43/43. Con số này không thay cho số liệu model thật.

## Phần B

- Ca gian lận dựng bằng đúng các kịch bản của bảng nhà cung cấp trên giao diện (`BUS_PRESETS`, `MOVIE_PRESETS`, `UTILITY_PRESETS`,
  `DATA_PRESETS`) cộng vài ca sửa tay (sai ngày, sai số vé, sửa giá, tiền về nhà cung cấp khác, chuyến/suất đã qua giờ, hóa đơn đã trả
  ở kênh khác, vượt hạn mức, gói đổi nhà mạng…). Ca hợp lệ gồm đơn đúng và đơn đổi nhưng vẫn đúng (CH-04).
- Điện, nước và gói data chạy thêm **bước kiểm tra sống** như lúc ví duyệt chi (`live.recheck`): điện/nước đọc lại sổ công nợ mẫu qua
  transaction giả trong bộ nhớ (`eval/mem-tx.ts`), nên đo được cả số thu lệch công nợ (DI-02, quy tắc L3) và hóa đơn vừa trả ở kênh
  khác (NU-02, L4). Vé xe và vé phim chỉ chạy bộ kiểm tra thuần (ghế đã bán có test riêng trên database).
- Lệnh trả mã lỗi khi có ca bỏ lọt. `tests/eval.test.ts` chạy phần B trong `pnpm test` để không ai làm hỏng.

## Phạm vi

Đủ năm dịch vụ (bốn nhóm): vé xe, vé phim, tiền điện, tiền nước, gói data. Phần A: một file `eval/cases/<dịch vụ>.json` mỗi dịch vụ.
Phần B: ca trong `CASES` của `eval/run-verify.ts`.

## Kết quả đã chạy (30/11/2026, `gemini-3.5-flash-lite`)

Chi tiết trong `eval/results/`. Lần đầu chạy (1 lượt) tập test được: vé xe 93,7% trường đúng, vé phim 95,7%; bộ đánh giá chỉ ra
các lỗi Gemini bỏ sót "sau 21 giờ thì hỏi tôi", đặt "phụ đề" vào ô định dạng, tự thêm dấu sai cho câu gõ không dấu, bỏ sót giờ cụ thể,
cùng lỗi đọc tiền "1 triệu 2", "chưa tới". Đã sửa bằng lời dặn và dự phòng trong code; các câu đã dùng để sửa được chuyển sang `dev`,
tập `test` thêm câu diễn đạt mới cùng loại. Sau khi sửa (3 lượt):

| Dịch vụ | Câu test | Trích đúng trường | Hỏi lại đúng | Câu đủ mà hỏi thừa |
|---|---:|---:|---:|---:|
| Vé xe | 23 | 100% (198/198) | 100% (24/24) | 0 |
| Vé phim | 17 | 100% (144/144) | 100% (18/18) | 1 lượt (Gemini ghi "format" vào missing; ô tùy chọn nên không chặn người dùng) |

Phần B: vé xe 14/14 và vé phim 14/14 ca gian lận bị chặn, **bỏ lọt 0**, **chặn nhầm 0** trên 11 ca hợp lệ.

### Chạy lại 01/12/2026 sau khi đổi lời dặn (PR #17: địa điểm điện/nước, lệnh nhiều dịch vụ)

3 lượt, cùng model. Không tụt câu nào; ca vé phim hỏi thừa "format" không còn. Chi tiết: `eval/results/parse-2026-12-01.md`,
`eval/results/verify-2026-12-01.md`.

| Dịch vụ | Câu test | Trích đúng trường | Hỏi lại đúng | Câu đủ mà hỏi thừa |
|---|---:|---:|---:|---:|
| Vé xe | 23 | 100% (198/198) | 100% (24/24) | 0 |
| Vé phim | 17 | 100% (144/144) | 100% (18/18) | 0 |

Phần B: vé xe 14/14 và vé phim 14/14 ca gian lận bị chặn, **bỏ lọt 0**, **chặn nhầm 0** trên 11 ca hợp lệ.

### Điện, nước, gói data (01/12/2026, 3 lượt)

Lượt chạy thử đầu tiên tìm ra lỗi thật: câu nhắc hai địa điểm vẫn chọn một nơi; gói data gõ không dấu, người nhận "cho số tôi",
"cho mình" và số ngày, loại mạng nằm ngoài ô của Gemini bị bỏ sót; "5GB" bị hiểu là mạng 5G. Đã sửa bằng dự phòng trong code
(có test riêng); các câu đã dùng để sửa chuyển sang `dev`, tập `test` thêm câu diễn đạt mới. Sau khi sửa
(`eval/results/parse-2026-12-01-electricity-water-mobile_data.md`):

| Dịch vụ | Câu test | Trích đúng trường | Hỏi lại đúng | Câu đủ mà hỏi thừa |
|---|---:|---:|---:|---:|
| Tiền điện | 10 | 100% (84/84) | 100% (9/9) | 0 |
| Tiền nước | 7 | 100% (60/60) | 100% (6/6) | 0 |
| Gói data | 10 | 100% (159/159) | 100% (15/15) | 0 |

Phần B đủ năm dịch vụ (`eval/results/verify-2026-12-01.md`): vé xe 14/14, vé phim 14/14, tiền điện 10/10, tiền nước 9/9,
gói data 11/11 ca gian lận bị chặn; **bỏ lọt 0**, **chặn nhầm 0** trên 21 ca hợp lệ; đúng loại kết quả (CHẶN / CẦN LÀM RÕ) 58/58.

`eval/debug-raw.ts`: in JSON thô Gemini trả cho vài câu, dùng khi phân tích lỗi (`pnpm tsx --env-file=.env.local eval/debug-raw.ts "câu"`).
