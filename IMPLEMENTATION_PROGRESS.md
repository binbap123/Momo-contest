# Tiến độ: hiểu yêu cầu tự nhiên và tự chọn phương án (vé xe, vé phim, điện/nước, gói data)

Nhánh: `khoi/auto-choice` (tách từ `khoi/logo-no-samples`). Cập nhật sau mỗi chặng.
Đợt trước (Thiết kế dữ liệu, bộ dữ liệu theo phiên, kiểm tra khi bấm thanh toán) đã xong; chi tiết xem lịch sử git của file này.

## Mục tiêu

1. Sửa lỗi "Mua hai vé xem phim nào cũng được có giá không quá 200.000 đồng" bị báo thiếu phim (không bỏ kiểm tra phim nói chung).
2. Phân biệt: giao quyền tự chọn / đã chỉ định / chỉ hỏi gợi ý / chưa nói / cấm chọn hộ; câu hỏi không phải đồng ý; câu trả lời ngắn theo ngữ cảnh.
3. Tách bạch: quyền tự chọn + phạm vi, điều kiện bắt buộc, ưu tiên (xếp hạng, không phải ngân sách), thông tin thiếu, phương án đề xuất.
4. Tự chọn chỉ trong dữ liệu thật, lọc đủ điều kiện, xếp theo ưu tiên rồi quy tắc ổn định; không có thì nói điều kiện nào không đạt, không nới.
5. Tự chọn không phải tự thanh toán: vẫn xác nhận giấy ủy quyền, vẫn kiểm tra lại khi nhà cung cấp đổi đơn.

## Quyết định thiết kế

- **Biểu diễn** (trong `conditions`, JSON, tương thích ngược): `autoPick: {field, source, evidence?}[]`
  với field ∈ operator | movie | cinema | package | period; source ∈ text (câu lệnh) | reply (câu trả lời sau) | card (người dùng chọn trên thẻ).
  `prefer: cheapest | earliest | latest` chỉ để xếp hạng. Giấy ủy quyền cũ không có hai trường này vẫn hợp lệ, hành vi như cũ.
- **Phim**: `movieId: string | null`; null chỉ hợp lệ khi có `autoPick` movie (Zod `superRefine`). Thêm `genres` / `excludeGenres`
  (luật M18) khi người dùng nói thể loại. Ngân sách là tổng tiền (số vé × giá + combo).
- **Gói data**: `gb` / `days` / `allocation` có thể null chỉ khi có `autoPick` package; nhu cầu đã nói vẫn giữ (GB, ngân sách, không tự gia hạn).
  Số điện thoại có trong danh bạ thuê bao thì lấy đúng thuê bao đó; đầu số không phải bằng chứng nhà mạng (chỉ ghi "đoán theo đầu số").
- **Vé xe**: chỉ nhà xe được tự chọn; tuyến, ngày, số vé không bao giờ đoán. Thêm `arriveBy` ("đến trước 8 giờ", luật B17). Ràng buộc ghế giữ nguyên.
- **Điện/nước**: không tự chọn khách hàng/nhà cung cấp/số tiền. Mã khách trong câu phải khớp đúng mã đã lưu (lệch một số = hỏi, không sửa).
  "kỳ nào cũng được" → một hóa đơn, kỳ cũ nhất (tránh quá hạn). "trả hết" → mọi kỳ. Không nói kỳ mà còn nhiều kỳ → hỏi
  (trước đây chọn sẵn hết; đổi theo đặc tả "không có quyền thì hỏi"). Lượt 2/2 "điện lẫn nước" mang theo cách chọn kỳ của lượt đầu.
- **Đọc quyền**: LLM trả `auto_pick: {target, stance, evidence}[]` (+ `genre_text`, `prefer_text`, `arrive_text`); code chỉ nhận khi
  evidence tìm thấy trong câu gốc (bỏ dấu, chuẩn hoá teencode "dc/cx/j/ko…"). Câu hỏi và lời cấm thắng; mẫu trong code là dự phòng khi LLM bỏ sót.
  Mệnh đề chung ("tùy bạn") gần từ của thuộc tính khác (giờ, ghế, combo…) không bị hiểu là giao quyền chọn phim/nhà xe.
- **Mặc định khác giao quyền**: không nói giờ / nhà xe → `defaults` (hiện "bạn không dặn"), không phải `autoPick`.

## Chặng

| # | Chặng | Trạng thái |
|---|---|---|
| 1 | Hợp đồng AI + biểu diễn + chuẩn hoá + đối chiếu câu gốc | xong: `core/mandate.ts` (AutoPick, Prefer, nullable có điều kiện), `core/parseSchema.ts` (kiểu `object_array`, schema Gemini/Groq strict), `core/llm.ts` (lời dặn auto_pick), `core/autopick.ts` (mới: đọc quyền, bằng chứng, câu hỏi, cấm, thể loại, ưu tiên, giờ đến), `core/normalize.ts`, `core/intent.ts`, `core/reply.ts` (mới: câu trả lời ngắn theo ngữ cảnh, gộp sửa đổi), route `/api/mandate/reply` (mới), `/api/mandate/parse`, `/api/mandate/manual` |
| 2 | Tìm và chọn theo quyền | xong: phim (`rankShows`, M18, chọn sẵn suất, thông báo), xe (`rankTrips`, B17 giờ đến), data (nhu cầu null, nhãn nhà mạng, chọn sẵn khi bằng giá), điện/nước (`preselect` một/hết/hỏi, `findPlaceByCode`), `core/fits.ts` (`unmetSummary`: điều kiện chưa đạt, không tự nới); thể loại phim trong bộ dữ liệu (trường tùy chọn) |
| 3 | Giao diện: trạng thái "Hệ thống tự chọn", ô trả lời nhanh, tóm tắt điều kiện, đề xuất trên kết quả | xong: `MandateCard.tsx` (phim: lựa chọn "Hệ thống tự chọn", phạm vi thể loại trong gợi ý; rạp/nhà xe: gợi ý theo lời dặn hoặc câu trả lời, chọn giá trị cụ thể thì bỏ quyền; gói data: ô "Hệ thống tự chọn gói", ô trống = không yêu cầu; hóa đơn: tick sẵn một kỳ cũ nhất, tự tick thì bỏ quyền; ưu tiên, giờ đến; "Cả ngày (bạn không dặn giờ)", "Bạn không dặn nhà xe"; ô trả lời ngắn dưới "Cần bổ sung"; ghi chú ví đã chọn kỳ nào), `WalletApp.tsx` (gửi câu trả lời, dựng lại thẻ), `conditions.ts` (tóm tắt), `SearchResults.tsx` (nhãn lý do đề xuất), `DataPackagePicker.tsx` (nhà mạng "theo danh bạ thuê bao" / "đoán theo đầu số"), `types.ts`. Lượt 2/2 điện lẫn nước mang cách chọn kỳ (`followUp.pick`, route manual) |
| 4 | Kiểm thử hồi quy bổ sung, bộ đánh giá ngữ nghĩa cho model thật (chuẩn bị, không chạy), kịch bản trình duyệt, hướng dẫn/README, build | xong: `tests/autopick.db.test.ts` (6, route reply/manual/confirm/search, parseRequest bị mock để không gọi AI), thêm 4 test duyệt chi (M18, M2 giữ nguyên, movieId null không quyền thì không hợp lệ, B17) và test tóm tắt; `eval/autopick-cases.ts` (29 câu cách nói mới) + `eval/run-autopick.ts` + `pnpm eval:autopick` + `tests/eval-autopick.test.ts` (chỉ kiểm bộ câu và hàm chấm); README, `eval/README.md`, trang Hướng dẫn |

## Migration

Không cần migration: `conditions` lưu JSON; `genres` của phim là trường tùy chọn trong bộ dữ liệu (JSON). Database không đổi.

## Kiểm tra đã chạy

- Chặng 3–4: `tsc`, `eslint` sạch; `pnpm test` 613/613 (gồm database); `next build` sạch; `pnpm eval:verify` (bỏ lọt 0, chặn nhầm 0) và
  `pnpm eval:intent` (86/86) giống báo cáo đã commit. Kịch bản trình duyệt mới `ap-ui` 32/32 (đầu ra AI giả lập: phim nào cũng được,
  trả lời "rạp nào cũng được", câu hỏi "à?", "ừ" trơn, "bạn chọn đi" khi hai mục chờ, đổi sang phim cụ thể, giữ qua tải lại, xe ưu tiên
  rẻ nhất + nhãn đề xuất, gói data tự chọn, điện một kỳ cũ nhất, điện thoại 390px) và 13 kịch bản cũ qua hết (nav 25, scenarios 42,
  urlstate 19, busmap 7, expiry 5, whyfits 5, guide 5, datareceipt 2, intent-ui 17, paylatest 9, designer 10, header 4, bàn phím 3).
- **Chưa chạy**: `pnpm eval:autopick` với Gemini/Groq thật (tốn lượt gọi) nên chưa có số liệu model thật hiểu cách nói mới tới đâu.

- Chặng 1–2: `tsc` sạch; `pnpm test` 600/600 (Docker DB cổng 5434), trong đó `tests/autopick.test.ts` 65 test mới
  (cặp câu gần giống khác ý, chuẩn hoá từng dịch vụ, Zod, tìm/chọn từng dịch vụ, câu trả lời ngắn, gộp sửa đổi, lượt 2/2 điện lẫn nước);
  `tests/ai-parse.test.ts` thêm hợp đồng giả lập Gemini/Groq cho `auto_pick` và trường hợp mảng hỏng bị bỏ qua.
  Đã sửa `tests/utility.db.test.ts`, `tests/utility.test.ts` theo quy tắc chọn kỳ mới.

## Giới hạn đã biết

- Dữ liệu vé xe không có điểm đón/trả nên lời dặn kiểu "đón ở bến Miền Đông" chưa kiểm được.
- Câu trả lời theo ngữ cảnh chỉ trên thẻ nháp (trước khi xác nhận), chưa có trên danh sách kết quả.
- Chưa chạy đánh giá với model thật (Gemini/Groq) cho cách nói mới.
- Thể loại phim chỉ có ở 3 phim mẫu; phim chưa ghi thể loại thì bị loại khi người dùng giới hạn thể loại (không đoán).
- "Ừ" trơn chỉ được coi là đồng ý khi ví vừa hỏi có/không cho đúng một mục; câu trả lời có thông tin mới vẫn tốn một lượt AI.

## Bước tiếp theo

Các chặng đã xong và kiểm chứng (trừ đánh giá model thật). Chờ người dùng xem; nếu đồng ý thì chạy `pnpm eval:autopick` (tốn lượt),
push và tạo PR (nhánh xếp chồng trên `khoi/logo-no-samples`, cần push nhánh đó trước).
