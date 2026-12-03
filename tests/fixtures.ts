import type { MandateRow, OrderRow } from "@/db/schema";
import type { Conditions } from "@/core/mandate";
import { addDays, todayVN } from "@/core/normalize";

export const NOW = new Date("2026-11-25T06:00:00Z");

/**
 * Ngày đi của vé xe mẫu: luôn ở tương lai (hôm nay + 3 ngày, giờ Việt Nam). Chuyến chạy hằng ngày và ví chặn chuyến
 * đã khởi hành (B16), nên ngày cố định sẽ tự hỏng khi qua ngày đó. Test dùng NOW cố định vẫn thấy chuyến chưa chạy.
 */
export const BUS_DATE = addDays(todayVN(new Date()), 3);

export const busConditions: Conditions = {
  service: "bus", budget: { op: "lte", amountVnd: 900_000 }, escalateIf: [],
  origin: "TP.HCM", destination: "Đà Lạt", date: BUS_DATE, departFrom: "18:00", departTo: "23:59",
  quantity: 2, seatsAdjacent: true, deck: "lower", operatorIds: null,
};

/** Đơn xe hợp lệ với busConditions: chuyến 19:30 Gió Cao Nguyên, hai giường tầng dưới cạnh nhau A04–A05 (services/bus/data.ts). */
export const busDetails = { tripId: "gcn_1930", date: BUS_DATE, seats: ["A04", "A05"] };
export const busLines: OrderRow["lines"] = [
  { kind: "ticket", code: "A04", label: "Giường A04", amountVnd: 420_000 },
  { kind: "ticket", code: "A05", label: "Giường A05", amountVnd: 420_000 },
];

export function mandate(over: Partial<MandateRow> = {}): MandateRow {
  return {
    id: "00000000-0000-4000-8000-000000000001", sessionId: "00000000-0000-4000-8000-0000000000aa",
    version: 1, service: "bus", rawText: "Tìm 2 vé xe (dữ liệu hư cấu)", conditions: busConditions,
    status: "confirmed", expiresAt: new Date("2026-11-25T07:00:00Z"), createdAt: NOW, ...over,
  };
}

export function order(over: Partial<OrderRow> = {}): OrderRow {
  return {
    id: "00000000-0000-4000-8000-000000000002", sessionId: "00000000-0000-4000-8000-0000000000aa",
    mandateId: "00000000-0000-4000-8000-000000000001", version: 1, payeeId: "payee_bus_gio_cao_nguyen",
    lines: busLines,
    totalVnd: 840_000, details: busDetails, status: "open", seatConsent: null, createdAt: NOW, ...over,
  };
}
