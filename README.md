# Ví Ủy Quyền

Giao việc cho AI bằng tiếng Việt (vé xe, vé phim, tiền điện, tiền nước, gói data 4G/5G). AI lập giấy ủy quyền,
bộ kiểm tra bằng code đối chiếu đơn cuối, ví chỉ ghi nợ khi người dùng duyệt đơn KHỚP.

## Công nghệ

Next.js (App Router) + TypeScript, PostgreSQL trên Supabase, Drizzle ORM, Zod, Gemini qua `@google/genai` (dự phòng Groq qua API HTTP), Vitest, Vercel.

## Thư viện, tài sản có sẵn và công cụ AI

**Thư viện** (phiên bản đúng trong `pnpm-lock.yaml`):

| Thư viện | Phiên bản | Dùng để |
|---|---|---|
| `next`, `react`, `react-dom` | 16.4.6, 19.3.0 | Khung web (App Router), giao diện |
| `tailwindcss`, `@tailwindcss/turbopack` | 4.3.3 | CSS; token thiết kế trong `src/app/globals.css` |
| `drizzle-orm`, `drizzle-kit`, `postgres` | 0.45, 0.31, 4.1 | Truy vấn và migration PostgreSQL |
| `zod` | 4.6 | Kiểm tra dữ liệu vào API và điều kiện giấy ủy quyền |
| `@google/genai` | 3.6 | Gọi Gemini để tách lệnh tiếng Việt |
| `vitest`, `tsx`, `dotenv` | 5.1, 4.23, 18.0 | Test, chạy script đánh giá, đọc biến môi trường cho test |
| `typescript`, `eslint`, `eslint-config-next` | 5, 9, 16.4.6 | Kiểu và lint |

**Tài sản có sẵn và dữ liệu:**

- Font **Be Vietnam Pro** (Google Fonts, giấy phép SIL OFL) qua `next/font`, tự host khi build.
- Biểu tượng giao diện tự vẽ bằng SVG (`src/components/icons.tsx`), không dùng bộ icon bên ngoài; `favicon.ico` từ khung Next.js.
- **Cổng thanh toán MoMo môi trường thử nghiệm** (`test-payment.momo.vn`) với khóa test công khai trong tài liệu MoMo
  (`src/core/momo.ts`); không dùng tiền thật.
- Toàn bộ danh mục chuyến xe, suất chiếu, rạp, nhà xe, địa điểm, mã khách, công nợ, người nhận và số thuê bao là **dữ liệu hư cấu**
  do nhóm tự đặt (`src/services/*/data.ts`). Tên các nhà mạng (Viettel, MobiFone, VinaPhone, Vietnamobile) là tên thật để nhận diện
  đầu số; mã gói, giá và số thuê bao là dữ liệu mô phỏng.

**Công cụ AI:**

- **Trong sản phẩm:** Google **Gemini** (`gemini-3.5-flash-lite`, model dự phòng cấu hình được) tách câu lệnh tiếng Việt thành giấy
  ủy quyền nháp. Gemini hết lượt, lỗi hoặc trả sai thì **Groq** (model do người vận hành chọn, tùy chọn) tách thay theo cùng
  hợp đồng JSON. AI chỉ đề xuất; mọi quyết định cho trả hay chặn là **bộ kiểm tra bằng code** (`src/core/verify.ts`), không qua AI.
  Không có khóa AI nào thì câu mẫu dùng kết quả lưu sẵn và người dùng nhập điều kiện bằng tay.
- **Khi phát triển:** **Claude Code** (Anthropic) hỗ trợ viết code, test, bộ đánh giá và tài liệu; các commit có AI hỗ trợ ghi
  `Co-Authored-By` trong lịch sử git. Nhóm đọc lại, chạy test và tự quyết định trước khi merge.
- **Khi làm bài nộp:** **Claude** (Anthropic) hỗ trợ soạn slide trình bày. Số liệu trong slide lấy từ báo cáo đã chạy trong
  `eval/results/`.

## Chạy trên máy (không cần Supabase)

Cần: **Node.js 20+**, **pnpm** (`corepack enable` hoặc `npm i -g pnpm`), **Docker Desktop** đang mở.

```bash
pnpm install
pnpm db:setup     # tạo .env.local, dựng PostgreSQL trong Docker (cổng 5434), tạo bảng
pnpm dev          # mở http://localhost:3000 (cổng bận thì: pnpm dev -p 3100)
pnpm test         # toàn bộ test, gồm cả test ghi nợ trên database test vi_test
```

- **Không cần khóa Gemini** để thử trọn luồng: câu của các ca nghiệm thu (trang **Công cụ** → **Thử nhanh các tình huống** →
  **Điền câu**), giữ nguyên văn, dùng kết quả tách lệnh lưu sẵn; câu tự gõ thì app báo và chuyển sang nhập điều kiện bằng tay. Muốn AI đọc câu tự do: điền `GEMINI_API_KEY` và `GEMINI_MODEL` trong `.env.local` (khóa miễn phí ở
  Google AI Studio), rồi chạy lại `pnpm dev`.
- Muốn có AI dự phòng khi Gemini hết lượt: điền thêm `GROQ_API_KEY` và `GROQ_MODEL` (xem mục **AI tách lệnh và dự phòng Groq** bên dưới).
- Lần đầu mở trang app tạo một phiên (lưu trong trình duyệt): ví thử nghiệm 5.000.000đ cùng công nợ điện/nước mẫu. Nút **Công cụ**
  (biểu tượng ống nghiệm, góc trên bên phải) mở trang `/thu-nghiem`: **Thử nhanh các tình huống** (nhà cung cấp sửa đơn đang thử,
  danh sách ca nghiệm thu), **Đặt lại dữ liệu mẫu** (giữ phiên, nạp lại số dư, công nợ, ghế; xoá biên nhận và nhật ký chặn),
  **Thiết kế dữ liệu** (sửa dữ liệu mẫu, xem mục bên dưới) và **Phiên mới** (một ví khác, dữ liệu mặc định). Nút **Hướng dẫn** mở `/huong-dan` (giải thích cách dùng và nghiệp vụ).
  Chuyển sang hai trang này rồi quay lại không mất giao dịch đang làm (câu đang gõ, giấy ủy quyền, lựa chọn, đơn, chờ MoMo).
- Dừng database: `pnpm db:down` (dữ liệu giữ lại); xoá hẳn: `docker compose down -v`.
- Bộ đánh giá AI tách lệnh và bộ kiểm tra đơn: xem `eval/README.md`.

### Cách dùng

Luồng có bốn bước, thanh tiến trình ở đầu trang: **Giao việc** → **Xác nhận ủy quyền** → **Chọn kết quả** → **Duyệt thanh toán**.

1. Tự gõ yêu cầu (hoặc lấy câu của một ca ở **Công cụ** → **Thử nhanh các tình huống** → **Điền câu**: chỉ điền, chưa gửi), rồi bấm **Giao việc**.
2. Kiểm tra giấy ủy quyền: ô đỏ là thiếu, ô vàng là AI tự hiểu. Sửa nếu cần rồi bấm **Xác nhận ủy quyền** (chưa trừ tiền;
   giấy ủy quyền có hiệu lực 60 phút, sửa điều kiện sau khi xác nhận thì phải xác nhận lại).
3. Chọn chuyến, suất chiếu (đổi ghế trên sơ đồ), hóa đơn hoặc gói data, rồi bấm **Tạo đơn cuối** / **Tiếp tục**.
4. Ví đối chiếu đơn cuối: **KHỚP** thì duyệt bằng ví thử nghiệm hoặc MoMo sandbox; **CẦN LÀM RÕ** / **CHẶN** thì ví nêu lý do,
   điều kiện và thực tế.

Thử gian lận: khi đã có đơn ở bước 4, mở **Công cụ** → **Nhà cung cấp sửa đơn** để đổi đơn như một nhà cung cấp gian lận,
**Quay lại giao dịch** rồi bấm **Kiểm tra lại** hoặc duyệt để xem ví phát hiện. Cũng trên trang Công cụ, **Ca nghiệm thu**
liệt kê từng ca và các bước bấm. Biên nhận và nhật ký chặn ở cột bên phải (trên điện thoại: nút **Lịch sử**).

### Nhóm phát triển (Supabase)

Đặt `DATABASE_URL` (pooler 6543) và `DIRECT_URL` (cổng 5432) của Supabase trong `.env.local`; khi đó `pnpm db:setup` không đụng
tới Docker. Đổi schema: `pnpm db:generate` rồi `pnpm db:migrate` (một người chạy).

Migration `drizzle/0002_datasets.sql` (Thiết kế dữ liệu) chỉ **thêm** bảng `dataset_versions`, `dataset_drafts` và cột
`sessions.dataset_version_id` (để trống = bộ mặc định), không xoá dữ liệu. Database Supabase cần chạy `pnpm db:migrate` một lần
trước khi deploy bản có Thiết kế dữ liệu; phiên cũ vẫn chạy với bộ mặc định.

## Thiết kế dữ liệu

Trang `/thu-nghiem/du-lieu` (Công cụ → Thiết kế dữ liệu) cho ban giám khảo sửa dữ liệu mẫu bằng biểu mẫu, không cần JSON hay sửa code:
chuyến xe và thành phố, hóa đơn và địa điểm, phim, suất chiếu, combo, gói data, thuê bao và danh bạ. Thêm, sửa, nhân bản, tìm,
ngừng dùng (xoá chỉ khi không bản ghi nào tham chiếu). Lỗi hiện ngay tại trường bằng cùng bộ kiểm tra với máy chủ
(`src/core/dataset-schema.ts`: kiểu, trường bắt buộc, tiền VND nguyên không âm, mã duy nhất, tham chiếu, giờ/kỳ, ghế thuộc sơ đồ,
đầu số đúng nhà mạng).

- **Lưu nháp** giữ bản đang sửa (thuộc phiên hiện tại). **Áp dụng** kiểm tra toàn bộ, xuất bản thành phiên bản cố định và mở
  **phiên mới** dùng bộ đó, trong một transaction. Phiên cũ, lịch sử giao dịch và phiên bản đã xuất bản không đổi khi sửa tiếp.
- Nhà xe, rạp, đơn vị thu, nhà mạng (gắn người nhận đã xác minh) và mẫu sơ đồ ghế là danh mục của hệ thống: chỉ chọn, không sửa.
- Dữ liệu tùy chỉnh đi vào toàn bộ luồng: mỗi request của phiên chạy với bộ dữ liệu của phiên (`src/core/dataset-context.ts`),
  nên tách lệnh, tìm, tạo đơn, mô phỏng nhà cung cấp, kiểm tra, kiểm tra lúc trả và ghi kết quả dịch vụ đọc cùng một bộ.
- **Đặt lại dữ liệu mẫu** khôi phục theo bộ dữ liệu phiên đang dùng; **Phiên mới** dùng bộ mặc định.
- Bộ mặc định (soạn lúc phát triển) có thêm tuyến TP.HCM → Vũng Tàu / Cần Thơ, chiều về Đà Lạt → TP.HCM, phim Gió Bấc,
  địa điểm Nhà bố, gói tự gia hạn và liên hệ Em gái, để thử giá dưới/bằng/trên ngân sách, hết chỗ, khác tầng, có/không combo,
  hóa đơn đã/chưa trả.

## AI tách lệnh và dự phòng Groq

Chỉ câu tự gõ mới gọi AI; câu mẫu dùng kết quả lưu sẵn. Một câu gửi lên tốn đúng một lượt của phiên (30 lượt/phiên) dù chuỗi
dưới đây gọi mấy nhà cung cấp; hết lượt thì không gọi AI nào. Thứ tự (`src/core/aiParse.ts`), gọi lần lượt, không song song:

1. **Gemini** `GEMINI_MODEL` (khóa `GEMINI_API_KEY`; khóa `GEMINI_API_KEY_BACKUP` chỉ dùng khi khóa chính bị từ chối, không dùng để
   "thêm lượt" vì hai khóa cùng project chung hạn mức).
2. **Gemini dự phòng** `GEMINI_MODEL_FALLBACK` (mặc định `gemini-3.5-flash-lite`).
3. **Groq** `GROQ_MODEL` (khóa `GROQ_API_KEY`). Thiếu một trong hai biến thì bỏ qua bước này.
4. **Nhập tay**: giao diện báo lý do của từng nhà cung cấp đã thử và mở form nhập điều kiện.

Chuyển bước khi gặp 429, lỗi 5xx, quá giờ, lỗi mạng, JSON không đọc được hoặc sai hợp đồng; model không có (404) hay yêu cầu bị từ chối
thì bỏ model đó, không thử lại cùng cấu hình. Mỗi lần gọi có hạn giờ (Gemini 20 giây, Groq 10 giây), cả chuỗi có hạn chót chung
`LLM_DEADLINE_MS` (mặc định 30 giây; route khai `maxDuration = 60`). Gemini chậm không được ăn hết phần giờ chừa cho Groq.
Groq báo 429 kèm `retry-after` từ 3 giây trở xuống thì chờ rồi thử lại đúng một lần.

Kết quả từ nhà cung cấp nào cũng qua cùng bộ kiểm tra hợp đồng (Zod, `src/core/parseSchema.ts`) rồi cùng bước chuẩn hóa
`normalizeParsed`; giấy ủy quyền và API trả về không đổi. Log server chỉ ghi nhà cung cấp, model, thời gian và loại lỗi
(`[llm] groq model=... attempt=2 ok 812ms`), không ghi khóa hay câu người dùng.

**Chọn model Groq.** Không có model mặc định. Xem model đang có trên tài khoản bằng
`curl https://api.groq.com/openai/v1/models -H "Authorization: Bearer $GROQ_API_KEY"`, và hạn mức của tài khoản (gói Free có giới hạn
lượt/phút, lượt/ngày, token/phút theo từng model) ở console.groq.com/settings/limits. Theo tài liệu Groq (đọc ngày 02/12/2026),
`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b` có **strict structured outputs** (đầu ra luôn khớp JSON Schema), nên ưu tiên
một trong các model này. Model khác vẫn dùng được ở JSON Object mode: schema nằm trong lời dặn và ví kiểm tra lại chặt chẽ, trả sai thì
chuyển nhập tay.

Thử bằng tay: điền khóa Groq và tạm để `GEMINI_API_KEY` trống (giả lập Gemini không dùng được), chạy `pnpm dev`, gõ một câu tự do và xem log
`[llm]` trong terminal. In JSON thô của từng nhà cung cấp: `pnpm tsx --env-file=.env.local eval/debug-raw.ts --provider=groq "câu"`.
Bộ đánh giá phần A chạy riêng từng nhà cung cấp: `pnpm eval:parse -- --provider=groq` (mặc định chỉ Gemini; không tự chuyển nên số
liệu không lẫn).

## Tự chọn phương án

Người dùng có thể để ví chọn thay một số mục: "phim nào cũng được", "nhà xe nào cũng được", "gói nào cũng được", "kỳ nào cũng được",
"bạn chọn giúp", hoặc chọn "Hệ thống tự chọn" trong ô tương ứng trên thẻ.

- **Mục được tự chọn**: vé xe chỉ nhà xe; vé phim là phim và rạp; gói data là gói; điện/nước chỉ chọn **một** kỳ (kỳ cũ nhất còn nợ).
  Không bao giờ đoán tuyến, ngày, số vé, ngân sách, số điện thoại, mã khách hàng, địa điểm hay số tiền.
- **Có bằng chứng**: AI trả `auto_pick` kèm đoạn câu; code chỉ nhận khi đoạn đó có trong câu gốc (`src/core/autopick.ts`).
  Câu hỏi ("nhà xe nào cũng được à?"), chỉ hỏi gợi ý ("có phim gì hay?") và lời cấm ("đừng chọn hộ tôi") không phải đồng ý.
- **Lưu trên giấy ủy quyền**: `autoPick` (mục, nguồn: câu lệnh / chọn trên thẻ, đoạn câu;
  nguồn "câu trả lời" của luồng trả lời bổ sung cũ vẫn đọc được) và `prefer` (rẻ nhất, sớm nhất,
  muộn nhất: chỉ để xếp hạng, không phải ngân sách). Phim do ví chọn có `movieId: null`, kèm thể loại cho phép/loại trừ nếu người dùng nói.
  Giấy ủy quyền cũ không có hai trường này vẫn hợp lệ; không cần migration.
- **Chọn**: lọc theo mọi điều kiện bắt buộc, xếp theo ưu tiên rồi quy tắc ổn định, chọn sẵn một lựa chọn để người dùng xem lại.
  Không có lựa chọn đạt thì nói điều kiện nào chưa đạt; ví không tự nới điều kiện.
- **Không phải tự thanh toán**: người dùng vẫn xác nhận giấy ủy quyền và duyệt chi; nhà cung cấp đổi đơn thì ví kiểm tra lại (phim ngoài
  phạm vi thể loại bị chặn bằng luật M18, xe tới muộn hơn giờ dặn bị chặn bằng luật B17).
- Bộ đánh giá với model thật: `pnpm eval:autopick` (xem `eval/README.md`).

## Sửa yêu cầu và điều kiện giá

- **Sửa yêu cầu**: không còn ô trả lời bổ sung. Có hai cách sửa:
  - sửa nguyên câu rồi bấm **Phân tích lại**: giấy ủy quyền cũ chuyển trạng thái `replaced` và không xác nhận, tìm hay trả tiền được
    nữa (C1); câu mới không mang giá trị nào của câu cũ; giao dịch đã có giữ nguyên;
  - sửa từng ô trên thẻ: không gọi AI.
- **Điều kiện giá** (`src/core/price.ts`): một mức (`lt`, `lte`, `gt`, `gte`, `eq`, số nguyên đồng) hoặc khoảng có hai đầu, mỗi đầu
  gồm hoặc không gồm biên. Khoảng ngược hoặc rỗng bị từ chối tại ô, không tự đảo biên. `priceOk` là bộ so sánh duy nhất, dùng cho
  tìm kiếm, chọn ghế, kiểm tra đơn cuối (C2 tổng tiền, C6 từng vé) và lúc trả tiền.
- **Phạm vi**:
  - vé xe và vé phim: `budget` là tổng đơn, `unitPrice` là giá mỗi vé, có ít nhất một;
  - nói giá mà không rõ áp cho mỗi vé hay tổng thì lưu tạm `pendingPrice` và hỏi, chưa xác nhận được;
  - gói data: giá gói;
  - điện, nước: hạn mức tổng tùy chọn, số tiền hóa đơn không bao giờ bị đổi; tổng hóa đơn không đạt hạn mức thì bước tìm dừng
    và nêu lý do, không cho tạo đơn.
- **Hiểu câu**: đọc trên câu gốc và thắng đầu ra AI.
  - "đúng" → =; "không dưới / ít nhất" → ≥; "trên A nhưng dưới B", "từ A đến B" → khoảng.
  - "tầm / khoảng X" → hỏi cách so.
  - Số trơn → ≤ và tô vàng.
  - Vế từ chối ("đừng lấy vé dưới 400k", "trên 600k thì đừng trả") được hiểu ngược chiều và tô vàng.
  - Ký hiệu `<`, `<=`, `≤`, `>`, `>=`, `≥`, `=`, viết cách hay sát số ("tổng=150k", "giá <=70000"); "≠" thì hỏi lại.
  - Số viết liền không đơn vị là đồng khi có căn cứ: từ so sánh, từ chỉ tiền ("tổng", "giá gói", "số tiền hóa đơn") hoặc "/vé".
    Số vé, giờ, ngày, GB, số điện thoại, mã khách hàng không bị đọc thành giá.
  - Nhóm nghìn bằng dấu cách ("500 000 đồng") là một số tiền khi có căn cứ; "2 vé 150 000 mỗi vé" vẫn là 2 vé, mỗi vé 150.000đ.
    Dấu hai chấm sau từ so sánh ("phải bằng: 500000") không đổi nghĩa.
  - Mỗi đầu khoảng giữ từ so sánh của nó: "từ 425000 đến dưới 500000" = [425.000đ, 500.000đ). Phủ định trước từ so sánh đảo chiều:
    "không được thấp hơn 500000" = ≥, "không được vượt quá 500k" = ≤.
  - Ba trường hợp tách bạch: **không đặt điều kiện** (không có ô giá; điện/nước không hạn mức), **đã hiểu đủ** (số, cách so, phạm vi,
    các cận đều có căn cứ trong câu; ví sửa AI theo câu nếu AI sai), **đã nói nhưng chưa hiểu đủ** (khoảng bỏ lửng "từ 425k", số tiền
    thừa cùng vế, "hoặc / trừ khi", phủ định chưa giải thích được, hoặc AI dùng một số trong câu mà ví không nhận ra là tiền). Trường
    hợp cuối: ví không ghi đè cách hiểu của AI bằng một vế; ô giá "Cần xác nhận" nêu đoạn câu gốc và cách hiểu đề xuất (của AI, khi
    khớp phần ví đọc chắc) để bấm dùng, hoặc sửa tại ô.
  - Chặn ở máy chủ (`core/price-review.ts`): bản nháp lưu trường đó ở dạng chưa đủ kèm câu hỏi và đề xuất; route xác nhận đòi trường
    đó phải có điều kiện hợp lệ (không bỏ trống được, kể cả hạn mức điện/nước) nên tải lại trang, mở tab khác hay gọi thẳng API đều
    không bỏ qua được. Muốn bỏ điều kiện thì sửa câu rồi bấm "Phân tích lại".
  - Ví và AI đọc khác nhau mà câu không rõ (vd "tổng đúng 500", số AI đọc có trong câu nhưng không có căn cứ là tiền): ví giữ cách
    so đã hiểu, để trống số tiền, hỏi kèm nút gợi ý; giấy ủy quyền chưa xác nhận được tới khi người dùng chốt. Điện/nước: câu có nói
    tiền thì không coi là "không đặt hạn mức".
  - AI trả `price_conditions` theo schema chặt.
- **Tương thích**: giấy ủy quyền cũ chỉ có `lte` / `lt` đọc và chạy y như trước. Không cần migration.
- Bộ đánh giá với model thật: `pnpm eval:price` (xem `eval/README.md`, **chưa chạy**).

## Thanh toán qua MoMo sandbox

Ở bước duyệt chi, đơn KHỚP có thể trả qua cổng thanh toán MoMo môi trường thử nghiệm (`test-payment.momo.vn`, không dùng tiền thật):

1. Ví chạy lại bộ kiểm tra (`precheck`). Chỉ đơn KHỚP mới được tạo giao dịch MoMo.
2. Trang MoMo mở ở tab mới. Trang thử nghiệm cho chọn thẻ ATM nội địa với thẻ test trong tài liệu MoMo, hoặc quét QR bằng app MoMo bản test.
3. Tab ví hỏi trạng thái MoMo mỗi 3 giây; trang quay về (`/momo/return`) và IPN (`/api/pay/momo/ipn`) cũng chốt giao dịch. Cả ba gọi `pay()`
   nên bộ kiểm tra chạy lại lần cuối và không ghi biên nhận hai lần. Biên nhận ghi mã giao dịch MoMo; số dư thử nghiệm không bị trừ.
4. MoMo đã thu mà ví chặn (đơn đổi trong lúc trả, số tiền lệch) thì ví gọi API hoàn tiền của MoMo.

Lưu ý: cổng thử nghiệm của MoMo trả 403 cho máy chủ ngoài Việt Nam (đã thử Vercel vùng Mỹ và Singapore), nên bản trên Vercel
luôn rơi về ví thử nghiệm. Muốn thử MoMo thật thì chạy `pnpm dev` trên máy ở Việt Nam: tab ví tự hỏi trạng thái nên không cần IPN.

MoMo không trả lời được thì giao diện báo và người dùng vẫn trả bằng ví thử nghiệm như trước. Mặc định dùng khóa test công khai của MoMo;
đặt `MOMO_PARTNER_CODE`, `MOMO_ACCESS_KEY`, `MOMO_SECRET_KEY` để dùng khóa riêng. MoMo chỉ mở cổng thanh toán cho bên ngoài, nên vé, hóa đơn
và gói data vẫn là dữ liệu hư cấu theo đặc tả.
