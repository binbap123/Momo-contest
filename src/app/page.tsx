// Màn giao việc + ví. TODO (Bước 6/7): ô nhập lệnh, 5 câu mẫu, thẻ ủy quyền, bảng sửa đơn, ví và lịch sử.
export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-12">
      <h1 className="text-3xl font-semibold">Ví Ủy Quyền</h1>
      <p className="text-zinc-600">
        Giao việc cho AI bằng tiếng Việt: mua vé xe, vé phim, đóng tiền điện, tiền nước hoặc mua gói data.
        Ví chỉ ghi nợ khi đơn cuối khớp giấy ủy quyền và bạn bấm duyệt.
      </p>
      <p className="rounded border border-dashed border-zinc-300 p-4 text-sm text-zinc-500">
        Giao diện đang được xây dựng.
      </p>
    </main>
  );
}
