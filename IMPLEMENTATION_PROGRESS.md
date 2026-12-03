# Tiến độ: luồng cho giám khảo, 7 yêu cầu (nhánh `khoi/judge-flow`, tách từ `khoi/price-bounds` ced9d71)

Mục tiêu: hai tab cùng phiên thấy đúng giao dịch; giữ tiến độ khi đóng tab/trình duyệt; Quay lại bước trước / Quay lại từ đầu;
Đặt lại toàn bộ phiên; Ca nghiệm thu thu gọn; mô phỏng nhà cung cấp gắn với thanh toán; hỏi lại khi tự đổi ghế trái lời dặn.

## Thiết kế (đã chốt)

- Migration `drizzle/0003_judge_flow.sql` (chỉ thêm, phiên cũ vẫn chạy): bảng `session_flows` (một dòng mỗi phiên: epoch, revision,
  mandate_id, order_id do máy chủ ghi, ui = bản nháp giao diện, tab_id), bảng `momo_attempts` (mỗi lần tạo giao dịch MoMo),
  cột `orders.seat_consent`. Trạng thái mới (cột text sẵn có): mandates/orders `cancelled`.
- `core/session-flow.ts`: parse / manual / confirm / tạo đơn ghi giao dịch đang làm; `/api/session/flow` (đọc), `/flow/save`
  (lưu ui, epoch lệch → 409), `/flow/abandon` (Quay lại từ đầu: hủy giấy chưa dùng + đơn chưa trả của lượt, epoch+1).
  Tạo đơn mới cho cùng giấy → đơn cũ chưa trả bị hủy. Xác nhận điều kiện mới (phiên bản mới) → đơn cũ chưa trả bị hủy.
- Đặt lại phiên: tra các giao dịch MoMo đang chờ trước (409 nếu còn chờ), xoá thêm momo_attempts, epoch+1.
- MoMo: `startMomo` ghi `momo_attempts`; giao dịch chờ của đúng đơn + phiên bản thì mở lại (resumed), không tạo mới.
  `settleMomo` ghi kết quả vào lượt (paid / failed / blocked).
- Nhà cung cấp: PATCH nhận `baseVersion`; lệch → 409 `ORDER_CONFLICT` kèm đơn mới nhất.
- Đồng ý đổi ghế (`core/seat-consent.ts`): tạo đơn kèm `seatConsent {seats, rules}`; máy chủ chỉ miễn quy tắc vị trí
  (B7, B8, B13, B14; M9, M15) đang thật sự vi phạm, cho đúng tập ghế, ghi vào đơn kèm phạm vi chuyến/suất@ngày và phiên bản giấy.
  verify miễn khi ghế trên đơn đúng tập đó, đúng phiên bản giấy; nhà cung cấp đổi ghế → không miễn. Giá luôn kiểm.

## Chặng

1. [x] Máy chủ (commit 5e71b47): migration, session-flow, routes, reset, MoMo attempts, PATCH baseVersion, seat consent.
   Kiểm chứng: `tests/judge-flow.db.test.ts` 8/8 qua; toàn bộ test cũ 835/835 qua.
2. [x] Giao diện (đã chạy trình duyệt A–E, xem mục 6):
   - `components/flowStore.ts`: localStorage theo phiên (ghi đồng bộ mỗi phím), BroadcastChannel + sự kiện cùng tab, TAB_ID.
   - `WalletApp.tsx`: `loadFlow` (đọc /api/session/flow, gộp bản cục bộ cùng epoch & mới hơn; URL có mã lượt khác → chế độ
     xem liên kết `detachedRef`, không lưu đè), `applySnapshot`, `persist`/`flush` (400 ms, 409 STALE_EPOCH → dựng lại),
     sendBeacon lúc pagehide, `syncFromServer` (tab khác lưu; áp khi tab không focus, hoặc khi focus/visible lại), `startOver`
     (Quay lại từ đầu + hộp xác nhận), `backTo` (Quay lại bước trước; 4→3 mở chọn lại, đổi lựa chọn → "Tạo lại đơn cuối" và
     chặn duyệt), Back/Forward như lùi/tiến bước, `resetSession` trả boolean + `resetError`, báo tab khác qua epoch.
   - `MandateCard`: `initialEdits` / `onEdit` (sửa chưa xác nhận được lưu và dựng lại).
   - `OrderPanel`: `initialMomo` (mở lại tra đúng giao dịch MoMo đang chờ), `receipt` (đã trả: hiện biên nhận, không kiểm lại),
     "Đóng màn chờ" ≠ hủy (thẻ "Giao dịch MoMo chưa có kết quả" + Kiểm tra MoMo), `selectionChanged`.
   - `ToolsPage`: đơn đang thử đọc từ máy chủ, "Chưa có đơn", tải lại khi tab khác báo / focus; nút "Đặt lại toàn bộ phiên"
     + ConfirmDialog; SupplierPanel gửi `baseVersion`, 409 → "Tải lại đơn".
   - `ui.tsx`: `ConfirmDialog` (<dialog>, Escape/đóng/bấm ngoài = không).
3. [x] Đặt lại toàn bộ phiên + xung đột nhà cung cấp: code xong cùng chặng 2, chưa chạy trình duyệt.
4. [x] Popup đổi ghế: `BusSeatPicker.busSeatIssues`, `SeatPicker.seatIssues` (mã B7/B8/B13/B14, M9/M15, giá không đồng ý được),
   giường khác tầng bấm được; `SearchResults` hỏi bằng ConfirmDialog "Có, đổi ghế" / "Không, giữ ghế cũ" khi đủ số ghế,
   lựa chọn cũ giữ tới khi đồng ý; `createOrder` gửi `seatConsent`. Máy chủ gửi `zone` cho sơ đồ phim. Chưa chạy trình duyệt.
5. [x] Ca nghiệm thu:
   - `ScenarioGuide`: thu gọn mặc định sau nút "Ca nghiệm thu" (aria-expanded/aria-controls, vùng hidden), không hiện mã ca,
     mỗi ca có nhãn kết quả (KHỚP / CẦN LÀM RÕ / CHẶN / HỎI LẠI / BỊ LOẠI).
   - Nhãn kịch bản nhà cung cấp bỏ mã "(XE-01)", "(CH-04)"… (bus/movie/utility/mobile *_PRESETS).
   - `scenarios.ts`: thêm `outcome`, `rule`, `pick` (ghế + đồng ý), `turn2`, `markPaid`, `subscriber`; ca mới: XE-03 cách lối
     đi (B8), XE-04 bỏ mã giường (CẦN LÀM RÕ, B0), XE-05 tổng đạt nhưng một vé vượt giá mỗi vé (C6, kịch bản mới
     `uneven_price` + câu ẩn "mỗi vé tối đa 450.000đ, tổng tối đa 900.000đ"), XE-06 giảm giá khi dặn "mỗi vé đúng 420.000đ"
     (C6, câu ẩn mới), XE-07 tự chọn tầng trên + đồng ý (KHỚP, trả được), XE-08 đã đồng ý rồi nhà cung cấp đổi giường (B7),
     PH-03 ghế không liền + đồng ý (KHỚP), PH-04 cách lối đi (M9), DI-03 bỏ mã hóa đơn (CẦN LÀM RÕ), DATA-07 bỏ trường gia hạn
     (CẦN LÀM RÕ); DATA-06 thành "BỊ LOẠI" (gói 5G bị loại ở bước tìm; MobiFone không có gói 5G, Viettel không có gói đạt
     điều kiện nên không lập đơn 5G được).
   - Kiểm chứng: `tests/scenarios.db.test.ts` chạy từng ca (trừ ca cần AI) qua route thật: tách lệnh (câu lưu sẵn) → xác nhận
     → tìm → chọn/đồng ý → tạo đơn → PATCH kịch bản / báo đã trả → verify → so outcome + luật chính; ca KHỚP trả ví được, ca
     khác trả bị từ chối. **37/37 qua** (gồm kiểm mỗi dịch vụ đủ KHỚP, CẦN LÀM RÕ, CHẶN).
   - Còn: thử trên trình duyệt (D: thu gọn mặc định, bàn phím, không mã, mở danh sách không đổi đơn).
   - Toàn bộ vitest (TEST_DATABASE_URL vi_test): 878/878 qua sau khi thêm `uneven_price` vào test liệt kê kịch bản vé xe
     (tests/bus.test.ts, thêm có chủ đích) + test riêng cho `uneven_price` (470.000đ / 380.000đ, tổng 850.000đ).
6. [x] Kiểm thử trình duyệt A–E (server 3201, khóa AI trống, DB Docker vi_uy_quyen), build, commit.
   Hạ tầng thử (scratchpad, không commit): `momo-mock.mjs` = MoMo giả cục bộ :3299 (create/query/refund, IPN có chữ ký bằng khóa
   thử công khai, đếm số lệnh tạo); server thử chạy với `MOMO_ENDPOINT=http://127.0.0.1:3299` nên đi đúng đường máy chủ thật mà
   không gọi MoMo. `tab2.mjs` mở tab thứ hai cùng Chrome (chung localStorage/phiên). `jf-lib.mjs` thao tác chung.
   - **A (jf-a.mjs) QUA 30/30**, 0 lỗi console, 0 lần gọi AI: hộp đặt lại (Hủy/Escape không gọi API, xác nhận → 5.000.000đ);
     tab 2 `/thu-nghiem` không mã trên URL thấy đúng đơn của tab 1; nhà cung cấp tăng giá → tab 1 bấm trả ví (chưa đọc lại)
     → máy chủ kiểm phiên bản 2 → CHẶN, không trừ tiền, không biên nhận; API MoMo → BLOCKED, MoMo giả 0 lệnh tạo; Quay lại
     bước trước → Tạo lại đơn cuối → đơn mới, tab 2 tự theo đơn mới; nhà cung cấp đổi cặp giường hợp lệ → hiện trước/sau,
     không tự trả, duyệt lại → trả ví đúng phiên bản 2; tab 2 thấy "Đã thanh toán"; lượt mới trả MoMo → 1 lệnh tạo, tab 2
     thấy MoMo chờ, MoMo báo thành công → biên nhận.
   - Lỗi tìm thấy khi chạy A và đã sửa (chưa commit):
     1. Tab chỉ đứng xem (trang Công cụ) tự lưu bản nháp cũ sau mỗi lần render → đè "Quay lại bước trước" của tab 1 và ghi đè
        localStorage. Sửa: `uiKey` (khóa nội dung, bỏ phần trình bày); tab chỉ lưu (cả localStorage và máy chủ) khi khóa của
        mình khác bản máy chủ đang giữ (`lastSent` = khóa bản máy chủ lúc dựng lại / đồng bộ / sau khi lưu / sau epoch mới).
     2. Thông báo + trước/sau của bảng nhà cung cấp gắn theo đơn ví của tab đó → tab Công cụ chuyển sang đơn mới vẫn hiện
        thông báo đơn cũ. Sửa: `supplierViewOf(orderId)` theo đơn trang Công cụ đang hiện.
     3. Tab ở trang khác "/" nhận tin tab khác nhưng chờ focus mới đồng bộ. Sửa: chỉ hoãn khi đang nhìn màn giao dịch.
     4. Trả xong / bắt đầu chờ MoMo không báo tab khác → tab Công cụ không thấy "Đã thanh toán" / MoMo chờ. Sửa: `walletChange`
        và `momoWaitChange` phát tin "order" (by wallet); tab nhận đọc lại số dư/biên nhận.
     5. Hộp hỏi đổi ghế: thêm câu hướng dẫn chọn cả cặp mới (bỏ giường đang chọn trước), vì bấm giường mới khi đã đủ số sẽ
        thay giường chọn sớm nhất → bộ lỡ cỡ bị hỏi (đúng đặc tả: bộ đủ số mà trái lời dặn thì hỏi).
   - **B (jf-b1.mjs) QUA 22/22**: tải lại ngay sau khi gõ (chưa tới 400 ms) → câu còn nhờ localStorage rồi lên máy chủ; tab mới
     trống không đè; bước 2 tải lại còn bản nháp + ô ngân sách đang sửa (chưa xác nhận), xác nhận theo bản đã sửa; bước 3 giữ
     giường; giường A13 bị bán lúc tab đóng (ghi thẳng seat_bookings) → mở lại bỏ A13, báo "vừa có người đặt. Hãy chọn lại";
     bước 4 tải lại cùng đơn; MoMo chờ → tải lại tra đúng giao dịch (vẫn 1 lệnh tạo), không có nút trả khác; Đóng màn chờ →
     thẻ "chưa có kết quả" + Kiểm tra MoMo; đóng tab, IPN thành công về (204) → mở lại thấy biên nhận, không tạo giao dịch mới;
     điện + nước: tải lại sau lượt 1 và ở lượt 2/2 đều giữ.
   - **B2 (jf-b2a/b/c.mjs) QUA**: gõ rồi đóng tab ngay (X) → máy chủ vẫn nhận (sendBeacon); đóng hẳn trình duyệt rồi mở lại →
     câu còn (từ máy chủ), tạo đơn, đóng; giấy hết hạn lúc đóng (SQL) → mở lại đúng đơn, báo hết hạn, hai nút duyệt khóa.
     Giới hạn bộ thử: Chrome headless không giữ localStorage khi tắt, nên lần mở lại chỉ nạp mã phiên (như trình duyệt thật giữ)
     còn bản nháp dựng hoàn toàn từ máy chủ (trường hợp xấu nhất).
     Sửa thêm: gửi sendBeacon cả khi `visibilitychange → hidden` (pagehide có lúc không chạy khi tắt cửa sổ / di động).
   - **C (jf-c.mjs) QUA 30/30, chạy 4 lần liên tiếp đều qua** (1 lần trước đó hỏng: sau Quay lại từ đầu, máy chủ có lại câu cũ
     trong lượt mới; không tái hiện được, xem bên dưới): bước 3 → Quay lại bước trước giữ giường; sửa điều kiện → bước 3 "Theo
     điều kiện cũ", không tạo đơn được → Xác nhận lại (phiên bản 2) → đơn KHỚP; Back = lùi bước, giữ đơn; Forward = lại bước 4,
     thôi chọn lại; Quay lại từ đầu: "Ở lại" giữ nguyên, xác nhận → bước 1 trống, URL sạch, máy chủ không còn giao dịch, giữ số
     dư/biên nhận/nhật ký, đơn cũ trả ví/MoMo → ORDER_NOT_OPEN (MoMo giả 0 lệnh tạo), tab Công cụ "Chưa có đơn", tải lại vẫn
     trống; tab cũ lỡ tin (tắt BroadcastChannel) bấm trả → "Đơn đã đóng", không trừ tiền; tab cũ thao tác → 409 → về bước 1 có
     báo, không hồi sinh; MoMo chờ → Quay lại từ đầu bị từ chối (409 MOMO_PENDING), MoMo thất bại → bỏ được; phiên độc lập
     (hồ sơ trình duyệt riêng) trả xong, đặt lại phiên này không đụng phiên kia.
   - Lỗi tìm thấy khi chạy C và đã sửa (chưa commit):
     6. Forward về lại đơn vẫn giữ cờ "chọn lại" (reselect) → sửa: Forward về đơn thì tắt.
     7. Tab cũ bị 409 dựng lại theo URL của nó (mã lượt đã bỏ) → rơi vào chế độ xem liên kết, vẫn hiện giấy cũ. Sửa: 409
        STALE_EPOCH (lưu, Quay lại từ đầu) → xoá mã trên URL trước khi dựng lại.
     8. (tìm khi lần lỗi không tái hiện) `syncFromServer` gửi trước khi tab bắt đầu lại nhưng về sau → epoch lùi. Sửa: bỏ qua
        phản hồi có epoch nhỏ hơn epoch của tab.
   - **E (jf-e.mjs) QUA 30/30**: xe giường (dặn tầng dưới cạnh nhau): giường tầng trên bấm được; bỏ 1 giường + chọn B04 → hộp
     "Bạn đã chọn tầng dưới. Giường B04 ở tầng trên. Bạn có chắc muốn đổi không?" + "Có, đổi ghế" / "Không, giữ ghế cũ"; hộp
     mở thì lựa chọn cũ còn hiệu lực; Escape / Không giữ ghế cũ; 1 giường chưa đủ số thì chưa hỏi; cả bộ B04+B05 → hỏi một lần
     → Có → đồng ý lưu trong giao dịch → đơn KHỚP, máy chủ ghi seatConsent {B04,B05; B7; phiên bản giấy 1}; nhà cung cấp đổi
     sang cặp khác → không KHỚP, không trừ tiền; tạo lại đơn khi B05 vừa bị bán (SQL) → "đã có người đặt", không tạo đơn;
     bộ mới B07+B08 → hỏi lại (không dùng đồng ý cũ) → KHỚP; nhà cung cấp tăng giá → CHẶN (đồng ý không nới giá); tạo lại →
     trả ví 840.000đ. Phim (dặn hai ghế cạnh nhau): A3+A5 → hỏi "cạnh nhau" → Có → KHỚP (M9) → MoMo giả thành công.
     Giới hạn: giá mỗi giường/ghế trong dữ liệu mẫu bằng nhau nên "chọn ghế vượt ngân sách" không tạo được từ sơ đồ; đã thử
     nhánh giá bằng nhà cung cấp tăng giá sau khi đồng ý (CHẶN), và code hộp hỏi bỏ qua khi có lỗi giá (không cho đồng ý).
   - Ghi chú: ở dev, React StrictMode gọi tạo phiên 2 lần khi hồ sơ trình duyệt chưa có phiên (có từ trước nhánh này, bản build
     không bị).

## Bước tiếp theo

- Server thử đang chạy: `next dev -p 3201` (khóa AI trống, MOMO_ENDPOINT=MoMo giả :3299, DB vi_uy_quyen) + `node momo-mock.mjs`.
  Server 3200 của người dùng ĐÃ DỪNG, nhớ khởi động lại khi xong.
- A, B, B2, C, E đã qua (ở trên).
- **16 kịch bản giao diện cũ pb-*.mjs: QUA HẾT** (chạy với `PB_FRESH=1`: cdp.mjs bỏ giao dịch đang làm trước khi mở "/", vì
  kịch bản cũ giả định mở "/" là bước 1 trống). ap-ui 27, busmap 9, datareceipt 2, designer 10, expiry 5, guide 5, hdr 4,
  intent-ui 17, kbd 3, nav 25, paylatest 9, price-ui 15, reparse-ui 20, scenarios 43, urlstate 18, whyfits 5 kiểm tra.
  Kỳ vọng cũ đã sửa vì hành vi đổi CÓ CHỦ ĐÍCH theo 7 yêu cầu (không phải che lỗi):
  - busmap: giường tầng trên / bộ cách lối đi không còn khóa cứng mà hỏi xác nhận; "Không, giữ ghế cũ" giữ lựa chọn cũ.
  - guide: "Ca nghiệm thu" thu gọn sau nút, không còn mã ca → tìm ca theo tiêu đề.
  - guide, paylatest, scenarios, urlstate: đơn chưa trả không còn "Giao việc mới" mà là "Quay lại từ đầu" + hộp xác nhận.
  - reparse-ui, scenarios: "Thôi chờ" → "Đóng màn chờ", không hủy giao dịch MoMo: còn chờ thì chưa phân tích lại / chưa trả
    cách khác; MoMo báo thất bại (Kiểm tra MoMo) mới mở lại.
  - urlstate: Back giữ đơn (bước 3 mở để chọn lại, bước 4 còn); Back về đầu giữ giao dịch; URL có mã đơn lạ nhưng đúng giấy
    đang làm → hiện đơn máy chủ đang giữ (không đoán theo URL).
  Sửa app kèm theo: trang Hướng dẫn còn nhắc "Thôi chờ" → đổi thành "Đóng màn chờ" (GuidePage.tsx).
- **D (jf-d.mjs) QUA 12/12**: nút "Ca nghiệm thu" thu gọn mặc định (aria-expanded=false, vùng hidden); trang Công cụ không có
  mã ca kể cả khi mở; Enter mở, phím cách đóng; mở/đóng không gọi API sửa đơn, đơn đang thử giữ nguyên (so bản máy chủ); "Điền
  câu" chỉ điền, không gọi tách lệnh; XE-05 chạy trọn trên giao diện: đơn giá danh mục KHỚP → kịch bản "một vé đắt hơn" →
  CHẶN nêu vé vượt 450.000đ, không trừ tiền. (Bộ thử: sửa cdp.mjs gửi `text` cho Enter/phím cách để nút thật sự nhận phím;
  chạy lại pb-kbd 3/3, pb-ap-ui 27/27 sau sửa.) Log server thử: 0 dòng `[llm]` (không gọi AI).
- **Kiểm tra cuối (sau mọi sửa)**: tsc sạch, eslint sạch, vitest 878/878 (TEST_DATABASE_URL = vi_test, gồm
  judge-flow.db 8/8, scenarios.db 37/37), `next build` qua. Server thử + MoMo giả đã dừng.
- Đã commit cục bộ chặng 2–6 (không gồm KICH_BAN_VIDEO_DEMO.md). Chưa push, chưa deploy.
- Sau đó (cũ): jf-d.mjs (Ca nghiệm thu trên trình duyệt + chạy trọn XE-05), tsc/eslint/vitest/build, đếm `[llm]` trong log,
  commit, dừng server thử, bật lại server 3200, báo cáo.
- Nếu phiên bị ngắt/: đọc file này, `git status`, `git diff` (phần chặng 2–4 chưa commit nằm trong working tree).

## Migration cần áp

Đã áp lên Postgres Docker trên máy (`vi_test`, `vi_uy_quyen`). Supabase CHƯA áp: trước khi deploy chạy `pnpm db:migrate` với
DIRECT_URL của Supabase.

---

# Tiến độ: bốn lỗi hiểu điều kiện giá (nhánh `khoi/price-bounds`, tách từ `khoi/price-digits` 1291247)

## Chặng 1: tái hiện (hóa đơn điện mẫu 420.000đ, AI giả lập đọc đúng ý người dùng)

Trên 1291247, cả bốn câu đều PAID đơn 420.000đ:

| Câu | Nghĩa đúng | Bản 1291247 lưu | Nguyên nhân |
|---|---|---|---|
| tổng đúng 500 000 đồng | = 500.000đ | không có điều kiện | "500 000" (nhóm nghìn bằng dấu cách) không được nhận là tiền; câu "không có số" nên điều kiện của AI bị coi là AI tự thêm và bị xóa |
| tổng phải bằng: 500000 đồng | = 500.000đ | ≤ 500.000đ | dấu ":" chặn việc nhận từ so sánh "bằng"; số thành số trơn, mặc định ≤ |
| tổng từ 425000 đến dưới 500000 | [425.000đ, 500.000đ) | < 500.000đ | khoảng chỉ ghép khi đầu trên không có từ so sánh; 425000 bị bỏ như giá tham khảo |
| tổng không được thấp hơn 500000 | ≥ 500.000đ | < 500.000đ | "không được" đứng trước "thấp hơn" bị bỏ qua |

## Chặng 2: bộ đọc (`core/intent.ts`), sửa theo cơ chế

- Số nhóm nghìn bằng dấu cách (kể cả NBSP) được nối khi có căn cứ là tiền: đơn vị đồng đứng sau, từ so sánh hoặc từ chỉ tiền đứng
  trước, "mỗi vé" đứng sau, nằm trong khoảng. "2 vé 150 000 mỗi vé" và "mua 2 150 000đ mỗi vé" vẫn là 2 vé, mỗi vé 150.000đ;
  số điện thoại có dấu cách không bị nối.
- Dấu hai chấm giữa từ so sánh và số được bỏ qua.
- Khoảng: mỗi đầu giữ từ so sánh của nó ("từ A đến dưới B", "từ trên A tới B", "từ A trở lên đến dưới B", "từ A tới không quá B").
- Phủ định trước từ so sánh đảo chiều ("không được / không thể / chẳng được / đừng / cấm" + "thấp hơn / dưới / vượt quá / quá / trên…").
  "quá" đứng một mình là "trên". "đúng" (bỏ dấu trùng "đừng") không bị đảo.
- "mỗi vé" xa số tiền hơn 25 ký tự (cụm phủ định dài) từng làm mất phạm vi: nới thành 40 ký tự trong cùng vế câu.
- Đọc chưa trọn (`PriceRead.partial`): khoảng bỏ lửng "từ X", mức tiền thừa cùng vế, "hoặc / trừ khi / ngoại trừ", phủ định chưa giải
  thích được ngay trước cụm giá.

## Chặng 3: chỉ tự chốt khi hiểu trọn; xác nhận trên thẻ và chặn ở máy chủ

- Ba trường hợp: không đặt điều kiện / đã hiểu đủ (ví sửa AI theo câu như trước) / đã nói nhưng chưa hiểu đủ.
- Chưa hiểu đủ (vế chưa trọn, hoặc AI dùng một số trong câu mà ví không nhận ra là tiền): không ghi đè cách hiểu của AI bằng một vế.
  Đề xuất cách hiểu của AI khi mọi số AI dùng có trong câu và AI giữ nguyên phần ví đọc chắc (cùng cận, cùng chiều, cùng gồm biên);
  không thì không đề xuất, yêu cầu nhập đủ. Trường để ở dạng chưa đủ (giữ cách so / cận đã biết, bỏ số).
  Số ví đã thấy và có lý do bỏ (giá tham khảo, mức người dùng rút lại, mã khách hàng) không gây hỏi: vẫn sửa theo câu như trước.
- AI đọc thêm một trường giá từ số có trong câu mà ví không dùng: hỏi kèm cách hiểu của AI thay vì âm thầm bỏ.
- Thẻ: ô giá ghi "Cần xác nhận", nêu đoạn câu gốc và câu đề xuất dạng "425.000đ ≤ tổng hóa đơn < 500.000đ" ngay tại ô, nút "Dùng …";
  sửa được cách so, số tiền, từng cận tại ô. Hạn mức điện/nước câu đã nói thì không bỏ chọn được. Không có ô trả lời bổ sung.
- Máy chủ (`core/price-review.ts`): bản nháp lưu câu hỏi và đề xuất cùng điều kiện (khóa `priceReview`, mất khi xác nhận). Route
  xác nhận đòi trường đó có điều kiện hợp lệ (400 kèm lý do, kể cả khi bỏ trống hạn mức điện/nước); route đọc lại trả câu hỏi và đề
  xuất để thẻ hiện lại sau khi tải trang. Không đổi schema database, không cần migration.
- Phân tích lại: bản nháp cũ bị thay (409 khi xác nhận bản cũ), như trước.
- Lời dặn AI thêm các quy tắc trên; bộ câu đánh giá model thật thêm 6 câu (43 câu, chưa chạy với model thật).

## Chặng 4: kiểm tra từ tìm kiếm đến thanh toán

Không đổi bộ so sánh: tìm, tạo đơn, verify, ví thử nghiệm và MoMo đều dùng `priceOk()`; khi bấm trả máy chủ đọc lại đơn và phiên bản.
`tests/price-bounds.db.test.ts` (16, route thật, database test, AI và MoMo giả lập; ca bị chặn kiểm cả số dư, số giao dịch, số lần gọi MoMo):

- Điện, bốn câu gốc × AI đúng / bỏ sót / đọc trái: lưu đúng điều kiện; bước tìm dừng; đơn tạo thẳng qua route và đơn nhà cung cấp gửi
  thẳng đều CHẶN (C2) ở ví và MoMo; số dư không đổi, 0 giao dịch, 0 lần gọi MoMo.
- Chiều ngược lại: [425.000, 500.000) với 424.999 / 425.000 / 499.999 / 500.000 → CHẶN / PAID / PAID / CHẶN; "không được thấp hơn
  500000" với 499.999 / 500.000 → CHẶN / PAID; "đúng 500 000 đồng" với hóa đơn 500.000đ trả được, MoMo tạo được yêu cầu.
- Ví chỉ đọc một vế ("tổng từ 425000, nhưng dưới 500000"): không thành < 500.000đ; xác nhận nguyên bản nháp, bỏ trống hạn mức, gọi
  thẳng API đều 400; tải lại trang trả lại đề xuất; tìm trước khi xác nhận bị từ chối; dùng đề xuất thì lưu đúng khoảng và hóa đơn
  420.000đ bị CHẶN; người dùng sửa khoảng khác tại ô thì giá đó được lưu và hóa đơn đạt thì PAID; AI bỏ sót hoặc trái thì không đề xuất.
- Vé xe "mỗi vé từ 400 000 đến dưới 460 000 đồng, tổng không được vượt quá 900000" (AI mất cận dưới và đảo "không được vượt quá"):
  giữ cả hai; PAID; nhà cung cấp đổi một vé thành đúng 460.000đ (tổng vẫn đạt) → CHẶN C6, không C2; đổi cặp giường mà vẫn đạt → bấm
  trả theo bản đã xem bị dừng (ORDER_CHANGED, KHỚP, không trừ tiền), duyệt bản mới thì PAID.
- Vé phim "mỗi vé không được thấp hơn 110 000 đồng" (AI đọc <): chỉ suất ≥ 110k, PAID; hạ còn 109.999đ → CHẶN C6.
- Nước không dấu "tong tu 100 000 den duoi 150 000 dong": hóa đơn 132.000đ PAID; nhà cung cấp thu thêm thành 162.000đ → CHẶN C2.
- Gói data "giá gói phải bằng: 30 000 đồng" cạnh số điện thoại (AI đọc ≤): gói 30.000đ PAID; đổi thành 30.001đ → CHẶN C2.
- Hóa đơn không có điều kiện giá: không hạn mức, không hỏi, PAID 420.000đ.

## Kiểm tra đã chạy

- `tests/price-bounds.test.ts` (46, hàm thuần): bốn nhóm cách viết × nhiều mức tiền × có dấu / không dấu, NBSP, biên từng đồng,
  đọc chưa trọn và các ca không được hỏi thừa, AI đúng / bỏ sót / trái, mã khách hàng AI lấy nhầm, quy tắc chặn ở máy chủ.
- Sửa đáp án một test cũ có chủ đích: "tổng quá 900k thì thôi" trước là số trơn, nay đọc đúng là chỉ trả khi ≤ 900.000đ.
- `tsc`, `eslint` sạch; `next build` thành công.
- `vitest`: 835/835 (37 file), database Docker cổng 5434 (`vi_test`), AI và MoMo giả lập.
- `pnpm eval:intent` (không gọi AI): không có câu sai, không hỏi thừa. Bộ câu giá với code một mình: 43/43.
- Trình duyệt (server để trống khóa AI, 0 lượt gọi AI): `bounds-ui` mới (ô "Cần xác nhận" với khoảng và với giá mỗi vé, nút
  xác nhận chung bị từ chối, dùng đề xuất rồi bước tìm dừng với 420.000đ, 390px) và 17 kịch bản cũ đều qua.

## Chưa xác minh

- Chưa chạy `pnpm eval:price` / `eval:parse` với Gemini/Groq sau khi đổi lời dặn.
- Kiểm tra trình duyệt dùng câu mẫu và sửa phản hồi tách câu trong trang (không gọi AI); chặn ở máy chủ và tải lại trang được kiểm qua
  route thật trong test database, chưa bấm trong trình duyệt với bản nháp do máy chủ lưu.
- Bộ phát hiện "đọc chưa trọn" dựa trên dấu hiệu trong câu; cách nói lạ không có dấu hiệu nào mà AI và ví cùng đọc thiếu thì vẫn lọt.
- "mua 2 150 000đ" được hiểu là 2 + 150.000đ (ưu tiên số lượng sau "mua / lấy / đặt"); câu thật sự là 2.150.000đ sẽ bị đọc sai.
- Chưa thử MoMo sandbox thật và Supabase.

---

# Tiến độ: số tiền viết liền và ký hiệu so sánh (nhánh `khoi/price-digits`, tách từ `khoi/price-conditions`)

## Lỗi gốc và nguyên nhân

- **Ca thử:** hóa đơn điện 420.000đ, AI giả lập đọc đúng điều kiện "tổng = 500.000đ".
- **Trước khi sửa:** cả hai câu đều **PAID** đơn 420.000đ và ghi nợ 1 giao dịch.
  - "Đóng điện nhà mẹ, tổng đúng 500000": điều kiện lưu là `null`. Bộ đọc câu chỉ nhận tiền có đơn vị hoặc dấu chấm ngăn nghìn.
    Câu "không có số tiền" nên điều kiện của AI bị coi là "AI tự thêm" và bị xóa; với điện/nước không có câu hỏi nào.
  - "Đóng điện nhà mẹ, tổng = 500k": điều kiện lưu là `≤ 500.000đ`. Ký hiệu "=" không có trong bộ từ so sánh, nên số bị coi là
    số trơn và mặc định ≤.
- **Sau khi sửa:** cả hai đều lưu `= 500.000đ`.
  - Bước tìm dừng và nêu "420.000đ không đạt điều kiện tổng tiền = 500.000đ".
  - Đơn tạo thẳng qua route, đơn nhà cung cấp gửi thẳng, và MoMo đều bị CHẶN (C2). Không ghi nợ, không gọi MoMo.

## Đã làm

- **`intent.ts`:**
  - Ký hiệu `<`, `<=`, `≤`, `>`, `>=`, `≥`, `=`, viết cách hay sát số; "<=" và ">=" là một toán tử.
  - "≠" / "!=" thì hỏi lại. Trước đây bỏ dấu biến "≠" thành "=", và "!" bị coi là dấu ngắt câu.
  - Số viết liền là đồng khi có căn cứ: từ hoặc ký hiệu so sánh, từ chỉ tiền đứng trước, "/vé" đứng sau, hoặc nối khoảng.
  - Loại số đứng trước đơn vị không phải tiền (GB, vé, giờ, ngày, tuổi…) và số định danh (mã, SĐT, thuê bao, mã KH, số 0 đầu).
  - Sửa lỗi cũ: "2026 đóng tiền" bị đọc thành 2.026 đồng.
- **Chưa đọc chắc:** ví giữ phần đã hiểu (cách so), để trống số tiền, hỏi kèm nút gợi ý. Zod chặn xác nhận tới khi người dùng chốt
  trên thẻ hoặc bấm "Phân tích lại". Các trường hợp:
  - "tổng đúng 500" (thiếu đơn vị);
  - AI có giá và số đó có trong câu nhưng không có căn cứ;
  - tiền bằng chữ mà cách so AI đọc lệch với câu;
  - điện/nước có tiền bằng chữ.
  - Câu không có tiền thì vẫn là "không đặt điều kiện".
- **Thẻ:** nút gợi ý hiện cả khi ô có cách so nhưng thiếu số tiền. Ô hạn mức điện/nước có viền đỏ, nhãn "Cần xác nhận", câu hỏi
  và nút gợi ý.
- **Tìm điện/nước:** tổng hóa đơn không đạt hạn mức thì dừng (như hóa đơn đã trả), nêu lý do, không cho tạo đơn. Trước đây vẫn
  "tìm thấy 1 lựa chọn đạt đủ điều kiện" kèm nhãn đỏ. Server vẫn chặn khi trả tiền.
- **Lời dặn AI:** thêm quy tắc ký hiệu, số viết liền và số định danh.
- **Bộ đánh giá:** thêm 6 câu ký hiệu và số viết liền vào `eval/price-cases.ts` (37 câu, **chưa chạy** với model thật).
- **Tài liệu:** README, Hướng dẫn trong app.

## Kiểm tra đã chạy

- `tsc`, `eslint` sạch; `next build` thành công.
- `vitest`: 773/773 (35 file), database Docker cổng 5434, AI và MoMo giả lập.
- `tests/price-digits.test.ts` (56): bảng 5 toán tử × 6 mức tiền (1.000 đến 2.345.678, có 125.501) × nhiều cách viết.
  - Cách viết: chữ, ký hiệu, sát số, không dấu, viết tắt.
  - Mỗi ca thử n−1, n, n+1; khoảng thử cả hai biên.
  - "tổng đúng 150000" = "tổng = 150.000đ" = "tổng=150k".
  - Số vé, giờ, ngày, GB, SĐT, mã khách hàng không thành giá.
  - AI đúng, bỏ sót, hoặc đọc sai toán tử.
- `tests/price-digits.db.test.ts` (10), qua route thật tới bước thanh toán:
  - điện: hai lỗi gốc (ví, MoMo, đơn nhà cung cấp); hóa đơn đúng 500.000đ trả được bằng ví và MoMo tạo được yêu cầu; AI bỏ sót
    hoặc đọc ≤; "tổng đúng 500" chưa xác nhận được tới khi chọn gợi ý; câu không có điều kiện giá;
  - nước: "tong =132000" trả được; nhà cung cấp thu thêm sau khi đơn hợp lệ thì CHẶN;
  - vé xe: mỗi vé ≤ 460k và tổng ≤ 1 triệu; vé 480k + 450k (tổng đạt, một vé vượt) CHẶN C6; nhà cung cấp tăng giá thì CHẶN;
  - vé phim: mỗi vé = 110.000 (AI đọc ≤) chỉ ra suất 110k, trả được; giá vé thành 110.001đ thì CHẶN;
  - gói data: giá gói ≤ 70000 cạnh số điện thoại (thuê bao giữ nguyên), trả được; giá gói thành 70.001đ thì CHẶN.
- `pnpm eval:intent` (không gọi AI): không có câu sai. Bộ câu giá với code một mình: 37/37.
- 17 kịch bản trình duyệt qua, gồm `digits-ui` mới. Server để trống khóa AI: 0 lượt gọi AI.

## Chưa xác minh

- Chưa chạy `pnpm eval:price` với Gemini/Groq.
- Số viết liền không có căn cứ ("Đóng điện nhà mẹ 500000") không được nhận là tiền. Nếu AI đọc ra điều kiện có đúng số đó thì ví hỏi
  lại; nếu AI cũng không đọc ra thì coi như không đặt điều kiện.
- "giá 500" (dưới 1.000) chỉ được đánh dấu chưa chắc khi có từ chỉ tiền; gợi ý ×1.000 là phỏng đoán để người dùng bấm, không tự áp.
- Chưa thử MoMo sandbox thật và Supabase.

---

# Tiến độ: bỏ ô trả lời bổ sung, phân tích lại, và điều kiện giá đầy đủ (nhánh `khoi/price-conditions`)

## Mục tiêu

- Bỏ ô trả lời bổ sung và luồng nhiều lượt. Sửa yêu cầu bằng hai cách: sửa nguyên câu rồi "Phân tích lại", hoặc sửa từng trường trên thẻ.
- Điều kiện giá đủ năm toán tử (<, ≤, >, ≥, =) và khoảng có/không gồm biên; phân biệt giá mỗi vé, tổng đơn, giá gói, số tiền hóa đơn;
  dùng chung một bộ so sánh từ phân tích câu tới lúc trừ tiền.

## Chặng

| Chặng | Nội dung | Trạng thái |
| --- | --- | --- |
| 1 | Bỏ trả lời bổ sung; phân tích lại; sửa từng trường | Xong |
| 2 | Schema và bộ so sánh giá; dữ liệu cũ vẫn đọc được | Xong |
| 3 | Hiểu câu, tìm kiếm, kiểm tra, thanh toán dùng chung bộ so sánh | Xong |
| 4 | Test hồi quy, tài liệu, bộ đánh giá model thật (chưa chạy) | Xong |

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

## Chặng 2: đã làm

- `src/core/price.ts`: một kiểu `PriceCond` = một mức (`lt | lte | gt | gte | eq` + `amountVnd` nguyên dương) hoặc khoảng
  (`min` / `max`, mỗi đầu có `inclusive`). Khoảng ngược hoặc rỗng (tính theo số nguyên đồng) bị Zod từ chối tại `max`, không tự đảo
  biên. `priceOk` là bộ so sánh duy nhất; `priceLabel` ("≥ 100.000đ và < 150.000đ"), `priceReason` (nói đúng chiều: "vượt" /
  "thấp hơn"), `priceCap` (≥ / > không có trần), `ticketPriceIssues` (dùng chung cho máy chủ và hai sơ đồ ghế).
- `src/core/mandate.ts`: `Budget = PriceCond` nên giấy cũ chỉ có `lte` / `lt` đọc y như trước. Xe / phim: `budget` (tổng đơn) và
  `unitPrice` (mỗi vé) đều tùy chọn nhưng phải có ít nhất một. `pendingPrice` (chưa rõ mỗi vé hay tổng) luôn chưa xác nhận được.
  Gói data: `budget` = giá gói, bắt buộc. Điện / nước: hạn mức tùy chọn, nhận đủ toán tử, số tiền hóa đơn không bao giờ bị đổi.
- `verify.ts`: C2 so tổng đơn bằng `priceOk`; C6 (mới, đặt sau C5 để không xê dịch thứ tự luật cũ) so từng dòng vé với `unitPrice`
  (CHẶN), đơn không có dòng vé thì CẦN LÀM RÕ. Không lấy trung bình. Không cần migration (điều kiện lưu JSON).

## Chặng 3: đã làm

- **Hiểu câu** (`intent.ts`, đọc trên câu gốc, thắng đầu ra AI): "dưới / không quá / tối đa" → < / ≤; "trên / hơn / từ" → > / ≥;
  "đúng / bằng" → =; "không dưới / ít nhất" → ≥ (kể cả viết tắt "k / ko / hok"); "100-150k", "từ A đến B", "trên A nhưng dưới B" →
  khoảng (biên theo từ); "mỗi vé / giá vé" → mỗi vé, "tổng / cả thảy" → tổng, gói data → giá gói. "tầm / khoảng / cỡ X" → hỏi cách
  so trên thẻ (gợi ý "≤ X"). Số tiền trơn → ≤ kèm cờ vàng "AI tự hiểu". Xe / phim nhiều vé mà không rõ phạm vi → hỏi "Mỗi vé / Tổng
  tiền". "tầng trên / giường dưới" không bị đọc nhầm thành toán tử.
- **AI**: schema Gemini / Groq chặt thêm `price_conditions` (scope, op, số nguyên, hai đầu khoảng, evidence); prompt nêu rõ quy tắc.
  Câu gốc vẫn là căn cứ cuối: AI nói "tối đa 900k" cho câu "đúng giá 900k" thì giấy ủy quyền vẫn là "= 900.000đ".
- **Tìm kiếm**: vé xe thử thêm các tổ hợp tầng (sau tổ hợp rẻ nhất) để có nhóm giường đạt điều kiện "≥ / = / khoảng", không chỉ nhóm rẻ
  nhất; phim, data, điện nước dùng `priceOk`; lý do loại nêu đúng vé / tổng. Hai preset nhà cung cấp mới `price_up` / `price_down`
  (±30k mỗi vé) để thử đổi giá sau khi tạo đơn.
- **Thẻ ủy quyền** (`PriceInput.tsx`, `MandateCard.tsx`): ô Tổng tiền / Mỗi vé / Giá gói / Hạn mức chọn <, ≤, >, ≥, =, Khoảng; khoảng
  ngược báo ngay dưới ô; "≥ / >" nhắc "không có mức trần"; ô "Giá này áp cho" với hai nút Mỗi vé / Tổng tiền khi chưa rõ phạm vi.

## Chặng 4: đã làm

- **Bộ đánh giá model thật (chưa chạy)**:
  - `eval/price-cases.ts`: 31 câu mới, cả 5 dịch vụ.
  - `eval/run-price.ts`: lệnh `pnpm eval:price`. Chấm "AI một mình" và "sau đối chiếu", đếm hồi quy.
  - `tests/eval-price.test.ts`: chỉ kiểm tra bộ câu và hàm chấm, không gọi model.
- **Lỗi bộ câu tìm ra**: trước khi sửa, bộ đọc câu trong code chỉ đúng 28/31 câu (đầu ra AI giả lập không có giá).
  - **Vế từ chối bị hiểu ngược chiều**:
    - "đừng lấy vé dưới 400k mỗi vé" thành < 400k;
    - "trên 600 nghìn thì đừng trả" thành > 600k.
    - Đã sửa: `REFUSE_BEFORE` / `REFUSE_AFTER` trong `intent.ts` đảo chiều điều kiện, tô vàng và ghi "hiểu là …".
    - Với "đúng X thì đừng lấy" (không biểu diễn được ≠), ví để thiếu cách so và hỏi.
  - **"vé nào cũng từ 400k"** chưa được hiểu là giá mỗi vé. Đã sửa; trước đây ví hỏi phạm vi, không sai chiều.
  - Sau khi sửa: 31/31. Thêm test cho vế từ chối, gồm các câu không được đảo nhầm: "không quá 500k, đừng chọn ghế cuối",
    "đừng lấy giường tầng dưới".
- **Tài liệu**:
  - `GuidePage` (Hướng dẫn trong app): toán tử, khoảng, Mỗi vé / Tổng tiền, tầm, vế từ chối, không trần.
  - `README.md`: mục "Sửa yêu cầu và điều kiện giá".
  - `eval/README.md`: mục bộ đánh giá giá.

## Kiểm tra đã chạy (chặng 2–3)

- `tsc`, `eslint` sạch; `vitest` toàn bộ 695/695 (database Docker cổng 5434, AI và MoMo giả lập), chạy 3 lần. Một lần trước đó
  `utility.db` DI-01 hỏng một lần rồi qua khi chạy riêng và ở hai lượt toàn bộ sau: chưa tìm ra nguyên nhân, ghi lại để theo dõi.
- Nhóm A `tests/price.test.ts` (21): biên 149.999 / 150.000 / 150.001 cho cả năm toán tử, khoảng 4 kiểu biên, khoảng rỗng, mỗi vé và
  tổng không lấy trung bình, dữ liệu cũ.
- Nhóm B `tests/price-language.test.ts` (47) + `ai-parse.test.ts` (hợp đồng `price_conditions`): câu tiếng Việt có dấu / không dấu /
  viết tắt, AI trả sai cách so.
- Nhóm C `tests/price-pay.db.test.ts` (5, route thật + database test): "tổng đúng giá 900k", "không dưới 900k" + nhà cung cấp giảm
  giá, "mỗi vé trên 400k nhưng dưới 460k" với vé lẫn tầng và tăng giá, "đúng 450k" chưa rõ phạm vi, giấy cũ "≤ 900k" trả được.
- Nhóm D `tests/price-search.test.ts` (13): tìm / chọn ghế / kiểm tra đơn của cả bốn dịch vụ.
- Kịch bản trình duyệt `price-ui` (17 kiểm tra): ký hiệu đủ, khoảng ngược báo tại ô và xác nhận bị từ chối (không tự đảo), khoảng
  "> 800k và ≤ 900k" cho kết quả đúng, chọn Mỗi vé cho "đúng 110k", nhắc không trần, 390px không tràn.

## Kiểm tra đã chạy (chặng 1)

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

## Kiểm tra đã chạy (chặng 4, lần cuối)

- `tsc`, `eslint` sạch; `vitest` toàn bộ 707/707 (33 file, database Docker cổng 5434, AI và MoMo giả lập); `next build` thành công.
- `pnpm eval:intent` (không gọi AI): sau đối chiếu không còn trường sai, không hỏi thừa, không bỏ sót câu cần hỏi.
- **16 kịch bản trình duyệt đều qua**: ap-ui, nav, scenarios, urlstate, busmap, expiry, whyfits, guide, datareceipt, intent-ui,
  paylatest, designer, hdr, kbd, reparse-ui, price-ui.
  - `ap-ui` thay bước "trả lời ngắn" bằng sửa ô rạp trên thẻ.
  - `scenarios` / `whyfits` bấm "Phân tích lại" khi đã có giấy ủy quyền.
  - `designer` chọn "≤" trước khi gõ ngân sách, vì ô số khóa tới khi chọn cách so.
- **Sự cố khi chạy thử**: dev server đầu tiên đọc khóa AI trong `.env.local`, nên câu tự gõ của `scenarios` đã gọi Gemini thật đúng
  **một lần** (`gemini-3.5-flash-lite`). Đã dừng ngay. Dev server chạy lại với `GEMINI_API_KEY=`, `GEMINI_API_KEY_BACKUP=`,
  `GROQ_API_KEY=` để trống, và vòng chạy tự dừng nếu thấy dòng `[llm]`: 0 lượt gọi.

## Chưa xác minh / giới hạn

- **Chưa chạy với model thật**: `pnpm eval:price`, `pnpm eval:autopick`. Chưa có số liệu Gemini/Groq cho điều kiện giá. Số 31/31 chỉ là
  phần code với đầu ra AI giả lập.
- **Mặc định của ví**:
  - số trơn mặc định ≤ (tô vàng);
  - "giữa A và B" hiểu là gồm hai đầu;
  - vế từ chối được đảo chiều theo mẫu từ ("đừng/không + lấy/mua/chọn/trả…", "… thì đừng/thôi/hỏi").
- **Cách nói chưa nhận ra**: các cách nói từ chối khác chưa có trong mẫu thì đọc như câu thường; bộ đánh giá model thật là nơi đo điều này.
- **Test chập chờn**: `utility.db` DI-01 hỏng một lần trong một lượt toàn bộ (chặng 2–3), không lặp lại ở các lượt sau.
- **Chưa thử thật**: MoMo sandbox thật và Supabase không được chạy trong đợt này. Không deploy.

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
