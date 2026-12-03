"use client";
// Trang Hướng dẫn (/huong-dan): nội dung giải thích cách dùng và nghiệp vụ, chuyển ra khỏi màn giao dịch.
// Không bắt buộc đọc; màn giao dịch không tự mở trang này.
import { useEffect, useRef, type ReactNode } from "react";
import { useWallet } from "./WalletApp";
import { ButtonLink } from "./ui";
import { MAX_TEXT } from "./TaskComposer";

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="text-lg font-semibold text-ink">{title}</h2>
      <ul className="list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-ink-2">{children}</ul>
    </section>
  );
}

export function GuidePage() {
  const w = useWallet();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 ref={heading} tabIndex={-1} className="flex-1 text-xl font-bold text-ink outline-none">Hướng dẫn</h1>
        <ButtonLink href={w.returnHref} icon="chevronLeft">Quay lại giao dịch</ButtonLink>
      </div>

      <Part id="g-1" title="1. Giao việc">
        <li>Gõ việc cần làm bằng tiếng Việt: vé xe, vé phim, tiền điện, tiền nước, gói data. Tối đa {MAX_TEXT} ký tự; Ctrl + Enter để gửi.</li>
        <li>Muốn thử nhanh các ca nghiệm thu: vào <b>Công cụ</b> → <b>Thử nhanh các tình huống</b>, bấm <b>Điền câu</b> để đưa câu của ca đó vào ô giao việc, sửa tùy ý rồi bấm <b>Giao việc</b>. Giữ nguyên văn câu của ca thì dùng kết quả tách lệnh lưu sẵn, không tốn lượt gọi AI.</li>
        <li>AI chỉ đọc câu và lập giấy ủy quyền nháp. Mỗi phiên có giới hạn lượt gọi AI; khi AI không dùng được, chọn dịch vụ để nhập tay.</li>
        <li>Lệnh “cả điện lẫn nước” được tách thành hai lượt duyệt chi riêng, lượt 2/2 dùng cùng địa điểm và kỳ.</li>
      </Part>

      <Part id="g-2" title="2. Xác nhận ủy quyền">
        <li>Ô đỏ là thông tin còn thiếu; ô vàng là chỗ AI tự hiểu, nên xem lại. Ví đối chiếu với câu gốc và tự sửa chỗ AI hiểu sai, có ghi lại trên thẻ.</li>
        <li>Điều kiện giá chọn được <b>&lt;</b>, <b>≤</b>, <b>&gt;</b>, <b>≥</b>, <b>=</b> hoặc <b>Khoảng</b>. Ví dụ <b>≤ 500.000đ</b> cho phép đúng 500.000đ, còn <b>&lt; 500.000đ</b> phải nhỏ hơn hẳn. Khoảng chọn riêng từng đầu có gồm biên hay không; khoảng ngược (đầu dưới lớn hơn đầu trên) được báo ngay tại ô, ví không tự đảo.</li>
        <li>Vé xe, vé phim có hai ô: <b>Tổng tiền</b> là tổng đơn sau phí và combo, <b>Mỗi vé</b> là giá từng vé. Từng vé phải đạt, không tính trung bình. Câu chưa rõ (“2 vé đúng 450k”) hiện ô <b>Giá này áp cho</b> để bạn chọn Mỗi vé hoặc Tổng tiền. Gói data so theo giá gói. Điện, nước so tổng hóa đơn đã chọn và không bao giờ đổi số tiền hóa đơn.</li>
        <li>“Tầm / khoảng 300k” là giá ước chừng nên ví hỏi bạn cách so. Số tiền không kèm từ so sánh được hiểu là ≤ và tô vàng. Câu từ chối như “đừng lấy vé dưới 400k” được hiểu ngược lại (≥ 400.000đ) và cũng tô vàng để bạn xem lại. Có thể gõ ký hiệu (“tổng=150k”, “giá &lt;=70000”, “phải bằng: 500000”), số viết liền hay có dấu cách (“500 000 đồng”), khoảng như “từ 425000 đến dưới 500000” và phủ định như “không được thấp hơn 500000” (= ≥). Khi ví chưa đọc chắc hoặc chỉ đọc được một vế (vd “tổng đúng 500”, “từ 425k” bỏ lửng), ô giá ghi <b>Cần xác nhận</b>, nêu đoạn câu gốc và cách hiểu đề xuất; bạn bấm dùng hoặc sửa tại ô rồi mới xác nhận được, và không bỏ trống được điều kiện câu đã nói (muốn bỏ thì sửa câu rồi Phân tích lại). <b>≥</b> và <b>&gt;</b> không có mức trần, nhưng bạn vẫn duyệt số tiền cụ thể của từng đơn.</li>
        <li>Không chọn nhà xe nào nghĩa là nhà xe nào cũng được; đã chọn thì đơn của nhà xe khác bị chặn.</li>
        <li><b>Hệ thống tự chọn</b>: khi bạn dặn “phim nào cũng được”, “nhà xe nào cũng được”, “gói nào cũng được” hay “kỳ nào cũng được”, ô đó ghi rõ ví sẽ chọn thay và theo lời dặn nào. Bạn cũng có thể chọn “Hệ thống tự chọn” ngay trong ô trên thẻ, hoặc sửa nguyên câu rồi bấm <b>Phân tích lại</b>; câu hỏi như “… à?” không được coi là đồng ý. Ví không tự chọn ngày, tuyến, số vé, ngân sách, số điện thoại hay mã khách hàng.</li>
        <li>“Hỏi trước nếu khởi hành sau”: chuyến sau giờ đó không được tự chọn, ví hỏi bạn trước.</li>
        <li>Yêu cầu vị trí mà ví chưa kiểm tự động được sẽ dẫn tới CẦN LÀM RÕ ở bước cuối. Đặt nhiều chỗ thì yêu cầu khu vực áp dụng cho ít nhất một chỗ.</li>
        <li>Điện/nước: tick từng hóa đơn muốn trả; số tiền là tổng các hóa đơn đó theo sổ công nợ. Hạn mức tổng là tùy chọn.</li>
        <li>Gói data: nhà mạng lấy theo danh bạ thuê bao (số ngoài danh bạ thì chỉ đoán theo đầu số, có thể sai nếu đã chuyển mạng) và là bên nhận tiền. Số nhập tay được coi là thuê bao trả trước, chỉ 4G. Bản thử nghiệm chỉ mua một lần, không tự gia hạn.</li>
        <li>Xác nhận chưa trừ tiền. Giấy ủy quyền có hiệu lực 60 phút; sửa điều kiện sau khi xác nhận thì phải xác nhận lại.</li>
      </Part>

      <Part id="g-3" title="3. Chọn kết quả">
        <li>Ví tìm chuyến, suất chiếu, hóa đơn hoặc gói theo giấy ủy quyền và nêu vì sao mỗi lựa chọn đạt hay bị loại.</li>
        <li>Chọn ghế/giường trên sơ đồ. Đã dặn cạnh nhau thì các chỗ phải liền nhau, cùng hàng, không cách lối đi.</li>
        <li>Lựa chọn chạm điều kiện “phải hỏi” nằm riêng để bạn quyết định.</li>
        <li>Mục bạn để ví tự chọn: ví chọn sẵn một lựa chọn đạt mọi điều kiện (theo ưu tiên bạn dặn, không có thì sớm nhất / rẻ nhất) và nêu lý do. Không có lựa chọn đạt thì ví nói điều kiện nào chưa đạt, không tự nới.</li>
        <li><b>Tạo đơn cuối</b> / <b>Tiếp tục</b>: nhà cung cấp gửi đơn cuối để ví đối chiếu. Chưa trừ tiền. Máy chủ kiểm lại mọi điều kiện khi tạo đơn và trước khi trừ tiền.</li>
      </Part>

      <Part id="g-4" title="4. Duyệt thanh toán">
        <li>Bộ kiểm tra bằng code đối chiếu đơn cuối với giấy ủy quyền: <b>KHỚP</b> thì duyệt được; <b>CẦN LÀM RÕ</b> là thiếu dữ kiện hoặc chạm điều kiện phải hỏi; <b>CHẶN</b> là vi phạm. Hai trường hợp sau không trả tiền.</li>
        <li><b>Ví thử nghiệm</b>: trừ vào số dư thử nghiệm của phiên; ví chạy lại bộ kiểm tra ngay trước khi trừ.</li>
        <li><b>MoMo sandbox</b>: mở cổng MoMo thử nghiệm ở tab mới (chọn thẻ ATM nội địa với thẻ test của MoMo, hoặc quét QR bằng app MoMo bản test). Ví kiểm tra lại đơn lần cuối rồi mới ghi biên nhận; số dư thử nghiệm không bị trừ. “Đóng màn chờ” chỉ đóng màn chờ trên ví, không hủy giao dịch: mở lại hoặc bấm “Kiểm tra MoMo” vẫn tra đúng giao dịch đó. MoMo đã thu mà ví chặn thì ví hoàn tiền.</li>
        <li>Cổng MoMo thử nghiệm chỉ nhận máy ở Việt Nam; không gọi được thì dùng ví thử nghiệm.</li>
        <li>Mỗi lần bấm trả (ví thử nghiệm hoặc MoMo), máy chủ đọc lại đơn mới nhất và kiểm tra lại. Nếu nhà cung cấp đã sửa đơn sau khi bạn xem: không trừ tiền, hiện ngay trước/sau và kết quả của phiên bản mới (<b>CHẶN</b>, <b>CẦN LÀM RÕ</b>, hoặc KHỚP thì bạn xem rồi duyệt lại). Đơn không được phép thì không mở cổng MoMo.</li>
        <li>Biên nhận và nhật ký chặn ở cột Lịch sử; mỗi phiên bản đơn bị chặn ghi một dòng.</li>
      </Part>

      <Part id="g-5" title="5. Công cụ thử nghiệm">
        <li><b>Thử nhanh các tình huống</b>: nhà cung cấp sửa đơn đang thử (kịch bản có sẵn, sửa tay người nhận hoặc tổng tiền, hóa đơn đã trả ở kênh khác); ví không được báo, phải tự phát hiện. Danh sách ca nghiệm thu có nút điền câu.</li>
        <li><b>Đặt lại dữ liệu mẫu</b>: giữ phiên; đưa số dư về 5.000.000đ, nạp lại công nợ điện/nước và ghế trống; xóa biên nhận, nhật ký chặn và đơn của phiên. Nên đặt lại trước khi thử ca trả tiền.</li>
        <li><b>Thiết kế dữ liệu</b>: thêm, sửa, nhân bản, ngừng dùng dữ liệu mẫu của vé xe, điện/nước, vé phim, gói data bằng biểu mẫu; lỗi hiện ngay tại trường.
          <b>Lưu nháp</b> giữ bản đang sửa; <b>Áp dụng</b> kiểm tra toàn bộ, xuất bản thành một phiên bản cố định và mở phiên mới dùng bộ đó (phiên cũ, lịch sử cũ không đổi).
          Nhà xe, rạp, đơn vị thu, nhà mạng và sơ đồ ghế là danh mục của hệ thống, chỉ chọn được. Dữ liệu hợp lệ nhưng không hợp một yêu cầu (gói tự gia hạn, combo, ghế cách lối đi) vẫn lưu được; bộ kiểm tra đơn quyết định khi giao dịch.</li>
        <li><b>Đặt lại dữ liệu mẫu</b> khôi phục theo bộ dữ liệu phiên đang dùng (kể cả bộ tùy chỉnh). Muốn về bộ mặc định: <b>Phiên mới (dữ liệu mặc định)</b>.</li>
        <li><b>Phiên mới</b>: tạo một ví thử nghiệm khác; phiên cũ không bị xóa, chỉ không dùng trên trình duyệt này nữa. Đang chờ MoMo thì chưa đổi được phiên.</li>
        <li>Mọi dữ liệu (chuyến, suất, hóa đơn, thuê bao) là hư cấu.</li>
      </Part>
    </div>
  );
}
