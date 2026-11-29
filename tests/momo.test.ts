// Chữ ký và mã giao dịch MoMo sandbox (không gọi mạng).
import { describe, expect, it } from "vitest";
import { momoConfig, momoOrderIdFor, parseMomoOrderId, sign, verifyResultSignature } from "@/core/momo";

describe("MoMo sandbox", () => {
  it("mã giao dịch MoMo ghép và tách lại đúng đơn, phiên bản; mỗi lần tạo một mã khác", () => {
    const id = "3f0c2a8e-1b2c-4d5e-8f90-123456789abc";
    const a = momoOrderIdFor(id, 3);
    expect(a).toMatch(/^[0-9a-zA-Z]([-_.]*[0-9a-zA-Z]+)*$/); // định dạng orderId MoMo chấp nhận
    expect(parseMomoOrderId(a)).toEqual({ orderId: id, orderVersion: 3 });
    expect(momoOrderIdFor(id, 3)).not.toBe(a);
    expect(parseMomoOrderId("ORDER123")).toBeNull();
  });

  it("chữ ký HMAC-SHA256 theo mẫu của MoMo", () => {
    expect(sign("abc", "key")).toBe("9c196e32dc0175f86f4b1cb89289d6619de6bee699e4c378e68309ed97a1a6ab");
  });

  it("chỉ nhận kết quả có chữ ký đúng", () => {
    const c = momoConfig();
    const r = { partnerCode: c.partnerCode, orderId: "VUQ_x", requestId: "VUQ_x", amount: "840000", orderInfo: "Vé xe",
      orderType: "momo_wallet", transId: "4100000001", resultCode: "0", message: "Thành công.", payType: "napas",
      responseTime: "1795800000000", extraData: "" };
    const raw = `accessKey=${c.accessKey}&amount=840000&extraData=&message=Thành công.&orderId=VUQ_x&orderInfo=Vé xe` +
      `&orderType=momo_wallet&partnerCode=${c.partnerCode}&payType=napas&requestId=VUQ_x&responseTime=1795800000000` +
      `&resultCode=0&transId=4100000001`;
    const signature = sign(raw);
    expect(verifyResultSignature({ ...r, signature })).toBe(true);
    expect(verifyResultSignature({ ...r, amount: "1000", signature })).toBe(false);
    expect(verifyResultSignature({ ...r, signature: "00" })).toBe(false);
  });
});
