# Tiến độ: bỏ ô trả lời bổ sung, phân tích lại, và điều kiện giá đầy đủ (nhánh `khoi/price-conditions`)

## Mục tiêu

- Bỏ ô trả lời bổ sung và luồng nhiều lượt. Sửa yêu cầu bằng hai cách: sửa nguyên câu rồi "Phân tích lại", hoặc sửa từng trường trên thẻ.
- Điều kiện giá đủ năm toán tử (<, ≤, >, ≥, =) và khoảng có/không gồm biên; phân biệt giá mỗi vé, tổng đơn, giá gói, số tiền hóa đơn;
  dùng chung một bộ so sánh từ phân tích câu tới lúc trừ tiền.

## Chặng

| Chặng | Nội dung | Trạng thái |
| --- | --- | --- |
| 1 | Bỏ trả lời bổ sung; phân tích lại; sửa từng trường | Xong |
| 2 | Schema và bộ so sánh giá; dữ liệu cũ vẫn đọc được | Chưa |
| 3 | Hiểu câu, tìm kiếm, kiểm tra, thanh toán dùng chung bộ so sánh | Chưa |
| 4 | Test hồi quy, tài liệu, bộ đánh giá model thật (chưa chạy) | Chưa |

## Chặng 1: đã làm

- Xóa `src/app/api/mandate/reply` và `src/core/reply.ts`; bỏ ô nhập, nút gửi, câu hỏi "trả lời 'bạn chọn đi'" trên thẻ
  (`MandateCard`, `WalletApp`, `types.ts`). Nguồn `autoPick` "reply" vẫn nằm trong schema để giấy ủy quyền cũ đọc được (có test).
- **Phân tích lại** (`src/core/replace.ts`): route parse và nhập tay nhận `replaces` (giấy đang hiện). Giấy đó chuyển trạng thái
  `replaced` ngay khi bắt đầu, kể cả khi phân tích lỗi. Xác nhận lại trả 409; tìm, tạo đơn và trả tiền bị chặn (C1, lý do "Yêu cầu đã
  được phân tích lại"). Giấy đã dùng hay hết hạn giữ nguyên; giao dịch và lịch sử không bị đụng. Không cần migration vì cột trạng thái
  là text.
- **Giao diện**:
  - Nút đổi thành "Phân tích lại" khi đã có giấy ủy quyền.
  - Bắt đầu phân tích lại thì xóa xác nhận, kết quả tìm và đơn cũ; câu đang gõ giữ trong ô; lỗi thì mở nhập tay.
  - Bộ đếm luồng `flowGen` bỏ phản hồi đến muộn của parse, nhập tay, lượt 2/2, xác nhận, tìm, tạo đơn và mở liên kết.
  - Đang chờ MoMo thì không thay giấy, báo ngắn "Đang chờ MoMo xác nhận đơn hiện tại…".
  - Liên kết tới giấy đã bị thay thì báo, không dựng lại.
- **Sửa từng trường**: thẻ chỉ ghi đúng khóa vừa sửa (không gọi AI). Sửa sau khi xác nhận thì vẫn qua cơ chế cũ: chặn duyệt tới khi
  xác nhận lại, phiên bản tăng, tìm lại.

## Kiểm tra đã chạy

- Chặng 1:
  - `tsc` và `eslint` sạch.
  - `tests/reparse.db.test.ts` (4 test, database Docker cổng 5434, AI giả lập):
    - câu mới không mang tầng, cạnh nhau, ngân sách hay giờ hỏi lại của câu cũ;
    - giấy cũ không xác nhận, tìm hay trả tiền được (C1), không phát sinh giao dịch;
    - giấy đã trả giữ trạng thái `used` và giao dịch;
    - lỗi phân tích vẫn thay giấy cũ, nhập tay bắt đầu từ thẻ trống;
    - mã giấy của phiên khác không bị đụng.
  - Kịch bản trình duyệt `reparse-ui` (20 kiểm tra, vá `fetch` trong trang để giả lập MoMo và lỗi AI): không còn ô trả lời; tắt/bật
    cạnh nhau vẫn giữ tầng dưới và ngân sách; đang chờ MoMo thì không gửi phân tích, đơn còn nguyên; "Phân tích lại" gửi `replaces`
    và xóa bước 3–4 cũ; phản hồi chậm của câu trước không ghi đè; lỗi giữ câu; liên kết giấy cũ; 390px.

---

# Việc trước: hiểu yêu cầu tự nhiên và tự chọn phương án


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
