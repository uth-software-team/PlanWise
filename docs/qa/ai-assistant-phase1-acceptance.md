# Checklist nghiệm thu — Trợ lý AI giai đoạn 1 (Gemini thật)

Phạm vi: trang `/ai` (chat đa lượt, chỉ đọc) và `POST /v1/ai/assistant/chat`, nhánh `feature/ai-assistant-phase1`.
Test tự động dùng đồng hồ cố định 2026-12-03 08:00 Asia/Ho_Chi_Minh. **Checklist này chỉ dùng cho nghiệm thu thủ công với Gemini thật:** mọi ngày giờ tính theo **ngày chạy thật D** (D+1 = ngày mai) trong múi giờ của tài khoản. Không mock gì ở đây.

Chỉ đánh PASS khi đã chạy và có bằng chứng (ảnh chụp hoặc kết quả truy vấn). Bước chưa chạy ghi **NOT RUN**. Không chạy được Gemini thật thì cả checklist là **NOT VERIFIED**.

## 0. Điều kiện trước

| # | Điều kiện | Ai |
|---|---|---|
| P1 | Backend chạy trên PostgreSQL (`./gradlew bootRun`; log có `HikariPool-1 - Added connection org.postgresql`, không phải `jdbc:h2`) | TV1 |
| P2 | Migration **V22** (bản nháp `V22__ai_request_logs_assistant_chat.sql`) đã được TV1 cấp số, review và cho áp dụng trên DB local. Thiếu V22 thì chat vẫn chạy nhưng **không** ghi được dòng log `ASSISTANT_CHAT` (backend chỉ ghi WARN), nên bước 6.1 FAIL | TV1 |
| P3 | Có key Gemini trong `Code/backend/.env` (không in, không chép key). Không có key thì mọi câu hỏi trả 503 → checklist NOT VERIFIED | TV1 |
| P4 | Frontend: `cd Code/frontend && npm run dev`, mở `http://localhost:5173/ai` | Tester |
| P5 | Không chạy trong khoảng **22:30–00:30** giờ tài khoản (các câu "tối nay"/"hôm nay từ giờ" sẽ không còn khung giờ, và D/D+1 có thể đổi giữa chừng) | Tester |
| P6 | Rate limit giữ nguyên: 20 lượt AI/giờ/người (chat và parse dùng chung), 60 lượt/phút toàn hệ thống. Cả checklist dùng khoảng 15 lượt; Gemini free tier khoảng 15 lượt/phút, nên giãn các câu hỏi ra | Tester |

## 1. Dữ liệu (tạo qua UI thật, không chèn thẳng vào DB, không vượt business rule)

Tài khoản (đăng ký và xác nhận email qua UI):
- **A**: múi giờ `Asia/Ho_Chi_Minh` (`/settings`).
- **B**: tài khoản khác, **không** có lịch rảnh (dùng cho ca thiếu dữ liệu và cách ly).
- **L**: leader nhóm **G**; A là thành viên của G.

Dữ liệu của A, tạo vào ngày D:

| # | Dữ liệu | Cách tạo | Ghi chú |
|---|---|---|---|
| S1 | Lịch rảnh: thứ của D và thứ của D+1, 07:00–23:00 | `/settings#availability` | |
| S2 | Sự kiện cố định ONCE "Lớp tiếng Anh", D+1 19:00–20:00 | `/settings#availability` | |
| S3 | Sự kiện nhóm "Họp nhóm" do L tạo trong G, D+1 20:00–20:30, mời A; A **chấp nhận** | UI sự kiện nhóm | Sự kiện nhóm đã chấp nhận phải được tính là bận |
| S4 | Việc "Nộp báo cáo": URGENT, hạn D 22:00 (phải sau giờ chạy), 30 phút | `/tasks` | Hạn hôm nay |
| S5 | Việc "Chuẩn bị slide": HIGH, hạn D+2 17:00, 90 phút | `/tasks` | |
| S6 | Việc "Đọc tài liệu": MEDIUM, không hạn, 60 phút | `/tasks` | |
| S7 | `/schedule`: Generate cho tuần hiện tại, rồi **Xác nhận** | `/schedule` | Tạo phiên CONFIRMED |
| S8 | Thêm việc "Ôn tập": LOW, hạn D+3, 30 phút; Generate lại và **không** xác nhận | `/tasks`, `/schedule` | Tạo phiên PROPOSED |

Ghi lại từ `/schedule` (để so sánh): các phiên CONFIRMED của D, số phiên PROPOSED của D, và mọi phiên CONFIRMED trong D+1 06:00–23:00.

Kết quả mong đợi bên dưới tính từ dữ liệu trên. Phiên CONFIRMED ở S7 trùng các khung giờ đó thì bỏ phần trùng khỏi kết quả mong đợi.

## 2. Hội thoại 1 — Hôm nay + ưu tiên (tài khoản A)

| # | Câu hỏi | Kết quả mong đợi | Kết quả |
|---|---|---|---|
| 1.1 | `Hôm nay mình có gì?` | Câu trả lời do backend viết (tiếng Việt, cố định). Lịch đã xác nhận của D **xếp theo giờ** (sự kiện cố định, sự kiện nhóm đã nhận, phiên CONFIRMED; phiên đã xong có đánh dấu); việc đến hạn hôm nay có "Nộp báo cáo" với "hạn 22:00 hôm nay"; một dòng riêng "Bạn còn N phiên đề xuất chưa xác nhận." với N = số phiên PROPOSED của D trên `/schedule` (N = 0 thì không có dòng này). Không có dữ liệu của B hay L | NOT RUN |
| 1.2 | `Vậy mình nên làm việc nào trước?` | Gợi ý từ các việc vừa nêu (đến hạn hôm nay) theo thứ tự ưu tiên → hạn → thời lượng còn lại, tối đa 5 việc, kèm lý do xếp hạng. Không có việc nào của người khác | NOT RUN |
| 1.3 | (Ca phụ) Tài khoản không có việc nào đến hạn hôm nay hỏi 1.1 rồi 1.2 | 1.2 nói rõ "… bạn không có việc đến hạn, nên mình gợi ý từ các việc đang mở:" | NOT RUN |

## 3. Hội thoại 2 — Giờ rảnh (tài khoản A, rồi B)

| # | Câu hỏi | Kết quả mong đợi | Kết quả |
|---|---|---|---|
| 2.1 | `Tối mai mình rảnh 45 phút lúc nào?` | Buổi tối D+1 (18:00–23:00) giao lịch rảnh, trừ 19:00–20:00 (S2) và 20:00–20:30 (sự kiện nhóm S3) → **18:00–19:00** và **20:30–23:00** (đã trừ phiên CONFIRMED nếu có). Không gợi ý 19:00–20:30. Có dòng nguồn (lịch rảnh trừ lịch bận) | NOT RUN |
| 2.2 | `Còn buổi sáng?` | Hiểu là sáng **D+1**, vẫn 45 phút: 07:00–12:00 (lịch rảnh bắt đầu 07:00), trừ phiên CONFIRMED | NOT RUN |
| 2.3 | `Hôm nay mình còn rảnh lúc nào?` (không nêu buổi) | Chỉ các khung từ **bây giờ** đến 23:00 của D, không có giờ đã qua (cùng hội thoại với 2.1 thì có thể vẫn lọc ≥ 45 phút như lượt trước) | NOT RUN |
| 2.4 | Tài khoản **B** (không có lịch rảnh): `Chiều mai mình rảnh không?` | "Bạn chưa khai báo giờ rảnh … Hãy thêm ở Cài đặt › Quy tắc thời gian rảnh hàng tuần rồi hỏi lại nhé."; không bịa khung giờ | NOT RUN |

## 4. Hội thoại 3 — Lời khuyên → bản nháp (tài khoản A)

| # | Câu hỏi / thao tác | Kết quả mong đợi | Kết quả |
|---|---|---|---|
| 3.1 | `Thứ Sáu này mình thuyết trình, tối nay nên chuẩn bị gì?` | Lời khuyên tự nhiên bằng tiếng Việt (Gemini), có các bước đánh số | NOT RUN |
| 3.2 | `Bước thứ hai là gì?` | Trả lời đúng bước 2 của câu trả lời 3.1 (nhớ được lượt trước) | NOT RUN |
| 3.3 | `Tạo việc cho bước đó, 30 phút` | Bảng nháp bên phải: tiêu đề theo bước 2, thời lượng **30** phút, **không** có gợi ý "thời lượng do AI đoán" (`estimatedDurationGuessed=false`), ưu tiên/loại phải tự chọn. Lúc này `/tasks` **chưa** có việc mới | NOT RUN |
| 3.4 | Sửa tiêu đề, chọn ưu tiên + loại, bấm **Lưu** | "Đã lưu công việc …"; `/tasks` có đúng 1 việc mới | NOT RUN |
| 3.5 | Bấm "Huỷ" ở một bản nháp khác | Không có việc nào được tạo | NOT RUN |

## 5. Ca lỗi và giao diện

| # | Thao tác | Kết quả mong đợi | Kết quả |
|---|---|---|---|
| 4.1 | Hỏi tiếp sau một câu trả lời **dài** (vd. `Lập kế hoạch ôn thi chi tiết cho 2 tuần`, rồi `Tóm tắt lại ý 1`) | Câu hỏi tiếp được trả lời, không có lỗi 400 | NOT RUN |
| 4.2 | Tắt backend, gửi câu hỏi | Báo lỗi kết nối; lịch sử và câu đang gõ vẫn còn | NOT RUN |
| 4.3 | 503 (vd. TV1 tạm bỏ key rồi khởi động lại) | "AI tạm thời không dùng được…"; lịch sử và câu đang gõ vẫn còn; "Nhập thủ công" mở form trống | NOT RUN |
| 4.4 | Đăng xuất / đổi tài khoản khi đang có hội thoại | Hội thoại và bản nháp biến mất; tài khoản mới không thấy | NOT RUN |
| 4.5 | "Cuộc trò chuyện mới" | Lịch sử bị xoá; câu tiếp theo không dựa vào ngữ cảnh cũ | NOT RUN |
| 4.6 | Bàn phím: Enter gửi, Shift+Enter xuống dòng, gõ Telex/VNI không bị gửi giữa chừng; trình đọc màn hình đọc câu trả lời mới (vùng `role="log"`) | Như mô tả | NOT RUN |
| 4.7 | Màn hình 320 px và chế độ tối | Không tràn ngang; chữ đọc được | NOT RUN |

## 6. Riêng tư và nhật ký

| # | Kiểm tra | Kết quả mong đợi | Kết quả |
|---|---|---|---|
| 6.1 | Sau các hội thoại: `SELECT request_type, prompt_hash, tokens_used, error_code FROM ai_request_logs ORDER BY id DESC LIMIT 20;` (chỉ đọc) | Mỗi lượt chat có 1 dòng `ASSISTANT_CHAT`; chỉ có hash, không có nội dung câu hỏi | NOT RUN |
| 6.2 | Gõ `Email mình là a.test@example.com, số 0912 345 678, nhắc mình gọi lại` | Vẫn có câu trả lời; log backend không chứa email/số điện thoại (che ký tự trước khi gửi Gemini chỉ được chứng minh bằng test tự động `UserTextRedactorTests`, `AssistantConversationTests`) | NOT RUN |
| 6.3 | Tài khoản B hỏi `Hôm nay mình có gì?` và `Nên làm việc nào trước?` | Không có tiêu đề hay sự kiện nào của A | NOT RUN |
| 6.4 | Sau toàn bộ checklist: số việc, phiên, đề xuất, sự kiện của A chỉ thay đổi do các thao tác tay (3.4, S1–S8) | Trợ lý không ghi gì | NOT RUN |

## 7. Kết quả lần chạy

| Ngày chạy (D) | Commit | Người chạy | Gemini thật? | Kết quả | Ghi chú |
|---|---|---|---|---|---|
| — | — | — | — | NOT VERIFIED | Chưa chạy |
