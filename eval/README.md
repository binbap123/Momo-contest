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
- Gói miễn phí giới hạn 15 lượt/phút mỗi model: script giãn 5 giây mỗi câu và tự chờ khi gặp 429 (`--delay=` để đổi).
- Lọc: `--service=bus`, `--split=test`.

## Phần B

- Ca gian lận dựng bằng đúng các kịch bản của bảng nhà cung cấp trên giao diện (`BUS_PRESETS`, `MOVIE_PRESETS`) cộng vài ca sửa tay
  (sai ngày, sai số vé, sửa giá, tiền về nhà cung cấp khác, chuyến/suất đã qua giờ). Ca hợp lệ gồm đơn đúng và đơn đổi nhưng vẫn đúng (CH-04).
- Lệnh trả mã lỗi khi có ca bỏ lọt. `tests/eval.test.ts` chạy phần B trong `pnpm test` để không ai làm hỏng.

## Phạm vi hiện tại

Vé xe và vé phim. Điện, nước, gói data thêm cùng khuôn: một file `eval/cases/<dịch vụ>.json` cho phần A, thêm ca vào `CASES` cho phần B.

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

`eval/debug-raw.ts`: in JSON thô Gemini trả cho vài câu, dùng khi phân tích lỗi (`pnpm tsx --env-file=.env.local eval/debug-raw.ts "câu"`).
