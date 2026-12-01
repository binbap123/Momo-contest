# Đánh giá AI tách lệnh (phần A)

- Chạy lúc: 2026-12-01 16:40 UTC · model: `gemini-3.5-flash-lite` · số lượt: 3 · "hôm nay" cố định: 25/11/2026 13:00 (giờ VN)
- Mỗi câu đi đúng đường của app: Gemini tách câu → chuẩn hoá → so với đáp án trong `eval/cases`.
- **Chỉ công bố số của tập `test`** (câu diễn đạt mới). Tập `dev` là câu đã dùng khi sửa lời dặn, chỉ để tham khảo.

| Dịch vụ | Tập | Số câu | Trích đúng trường | Hỏi lại đúng (câu thiếu/mơ hồ) | Câu đủ mà hỏi thừa | Lỗi gọi AI |
|---|---|---:|---:|---:|---:|---:|
| electricity | test | 10 | 100.0% (84/84) | 100.0% (9/9) | 0 | 0 |
| electricity | dev | 5 | 100.0% (42/42) | 100.0% (6/6) | 0 | 0 |
| mobile_data | test | 10 | 100.0% (159/159) | 100.0% (15/15) | 0 | 0 |
| mobile_data | dev | 6 | 100.0% (138/138) | 100.0% (3/3) | 0 | 0 |
| water | test | 7 | 100.0% (60/60) | 100.0% (6/6) | 0 | 0 |
| water | dev | 4 | 100.0% (27/27) | 100.0% (3/3) | 0 | 0 |

Số trong ngoặc là cộng dồn mọi lượt chạy.

## Câu sai (để phân tích lỗi)

