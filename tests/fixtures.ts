import type { MandateRow, OrderRow } from "@/db/schema";
import type { Conditions } from "@/core/mandate";

export const NOW = new Date("2026-11-25T06:00:00Z");

export const busConditions: Conditions = {
  service: "bus", budget: { op: "lte", amountVnd: 900_000 }, escalateIf: [],
  origin: "TP.HCM", destination: "Đà Lạt", date: "2026-11-27", departFrom: "18:00", departTo: "23:59",
  quantity: 2, seatsAdjacent: true, deck: "lower", operatorIds: null,
};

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
    lines: [
      { kind: "ticket", label: "Giường A1", amountVnd: 420_000 },
      { kind: "ticket", label: "Giường A3", amountVnd: 420_000 },
    ],
    totalVnd: 840_000, details: { seats: ["A1", "A3"] }, status: "open", createdAt: NOW, ...over,
  };
}
