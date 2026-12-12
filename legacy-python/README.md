# Telegram Group Finder

Tool tìm **nhóm và kênh Telegram công khai** theo từ khóa, xuất bảng CSV/XLSX để anh lọc và chọn nơi tiếp cận.
Tool **chỉ đọc**: không join nhóm, không gửi tin.

## Cột trong bảng kết quả

| Cột | Ý nghĩa |
|---|---|
| score | Điểm liên quan: +3 nếu từ khóa nằm trong tên/username, +1 nếu chỉ có trong mô tả |
| title, type, username, link | Tên, loại (nhóm/kênh), username, link t.me |
| members, online | Số thành viên, số người đang online (nếu Telegram trả về) |
| activity, days_since_last_post, posts_per_day | Mức hoạt động, tính từ ~30 tin gần nhất |
| ads_policy, ads_evidence | Chính sách quảng cáo đoán từ tên + mô tả: `cấm` / `trả phí/liên hệ admin` / `cho phép` / `không rõ`, kèm cụm từ làm căn cứ |
| about | Mô tả nhóm (500 ký tự đầu) |
| matched_queries | Những từ khóa đã tìm ra nhóm này |
| scam_or_fake | Telegram gắn cờ SCAM/FAKE |

## Cài đặt và chạy giao diện web (Docker)

1. Lấy API ID/HASH: vào https://my.telegram.org → *API development tools* → tạo app.
2. Tạo file `.env` từ `.env.example` và điền `TG_API_ID`, `TG_API_HASH`.
3. Chạy:
   ```bash
   docker compose up -d --build
   ```
4. Mở trình duyệt: **http://localhost:8000**
   - Lần đầu: nhập số điện thoại → nhập mã OTP Telegram gửi trong app (và mật khẩu 2 lớp nếu có).
   - Nhập từ khóa, chọn bộ lọc, bấm **Bắt đầu tìm**. Log tiến trình hiện ngay bên dưới, có nút **Dừng**.
   - Bảng kết quả lọc được theo chữ, chính sách quảng cáo, loại, mức hoạt động, số thành viên; bấm tiêu đề cột để sắp xếp.
   - **Tải Excel / Tải CSV** để lưu kết quả. File cũng được lưu trong `./output/`.
   - **Gửi về Telegram**: gửi danh sách link các mục đang hiện trong bảng (kèm file Excel) về **Saved Messages** của chính anh. Muốn nhận ở kênh/nhóm riêng của anh thì đặt `REPORT_CHAT=@ten_kenh` trong `.env`. Có thể tick "Gửi kết quả về Telegram của tôi khi xong" để tự gửi sau mỗi lượt tìm.
   - Mục không đạt bộ lọc (thành viên/điểm) **không bị xóa**: log ghi rõ lý do từng mục, tick "Hiện cả mục bị loại" để xem, và file Excel có sheet `bi_loai`.
5. Dừng tool: `docker compose down`.

Session đăng nhập được lưu ở `./data/session.session`. **Không chia sẻ file này**, nó tương đương quyền đăng nhập tài khoản.

**Bảo mật:** mặc định web chỉ mở trên chính máy anh (`127.0.0.1`). Nếu muốn đặt lên VPS hoặc mở cho mạng LAN, hãy đặt `WEB_PASSWORD` trong `.env` và bỏ `127.0.0.1:` trong `docker-compose.yml`; tốt nhất là đặt sau reverse proxy có HTTPS (Caddy/Nginx).

### Dùng bằng dòng lệnh (tùy chọn)

```bash
# tìm theo keywords.txt
docker compose run --rm cli
# chỉ lấy nhóm, tối thiểu 500 thành viên
docker compose run --rm cli -f keywords.txt --type group --min-members 500
# tìm nhanh, bỏ qua bước đọc mô tả/hoạt động
docker compose run --rm cli -k "facebook ads" -k "meta ads" --no-details
```

Chạy không Docker: `pip install -r requirements.txt`, rồi `uvicorn app:app --port 8000` (web) hoặc `python finder.py -f keywords.txt` (dòng lệnh).

## Giới hạn cần biết

- Tìm kiếm toàn cục của Telegram chỉ trả khoảng vài chục kết quả mỗi từ khóa. Muốn phủ rộng thì thêm nhiều biến thể từ khóa (tool đã tự thêm bản không dấu và viết liền).
- Nhóm riêng tư (không có username) không tìm được, đây là giới hạn của Telegram.
- Cột `ads_policy` là **đoán từ mô tả**, không đọc được tin ghim/quy tắc riêng. Luôn đọc nội quy nhóm trước khi đăng.
- Tool nghỉ 2 giây giữa các lệnh và tự chờ khi Telegram yêu cầu (FloodWait). Nếu bị yêu cầu chờ quá 10 phút, tool dừng để bảo vệ tài khoản. Nên dùng tài khoản phụ và không chạy liên tục hàng trăm từ khóa một lúc.
- Chi tiết đã lấy được cache 72 giờ (`--cache-hours`), chạy lại sẽ nhanh hơn.

## Cách dùng danh sách để bán hàng mà không bị khóa tài khoản

1. **Nhóm `cho phép`**: vào bằng tay, đọc nội quy, đăng một bài giới thiệu có giá trị (mẹo, case study) kèm link bot, không đăng lặp lại dày đặc.
2. **Nhóm/kênh `trả phí/liên hệ admin`**: nhắn admin mua bài ghim hoặc bài tài trợ. Đây thường là kênh hiệu quả nhất vì đúng tệp và được admin bảo chứng.
3. **Nhóm `cấm`**: đừng đăng quảng cáo. Có thể tham gia trả lời câu hỏi chuyên môn để người khác tự tìm đến profile/bot của anh.
4. **Telegram Ads** (ads.telegram.org): chạy quảng cáo hiển thị trong các kênh lớn, nhắm theo kênh/chủ đề, trỏ thẳng về bot của anh. Có thể dùng chính danh sách kênh từ tool này làm danh sách nhắm mục tiêu.
5. Tự xây **kênh riêng** và dẫn người dùng về bot qua nội dung, giữ chân khách lâu dài hơn so với đăng tin rời rạc.
