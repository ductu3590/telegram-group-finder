# Telegram Group Finder (web dùng chung)

Web tìm **nhóm/kênh Telegram công khai** theo từ khóa, lập bảng số thành viên, mức hoạt động, chính sách quảng cáo; tải Excel/CSV hoặc gửi danh sách về **Saved Messages** của chính người dùng. Chỉ đọc: không join nhóm, không gửi tin vào nhóm.

Bản này dành cho máy chủ riêng, nhiều người dùng chung qua `https://tele.soccernow.net`.

## Kiến trúc: máy chủ không lưu gì

- Toàn bộ logic chạy **trên trình duyệt** người dùng bằng [GramJS](https://github.com/gram-js/gramjs). Trình duyệt kết nối thẳng tới Telegram qua WebSocket (`wss://*.web.telegram.org`).
- Máy chủ chỉ là **Caddy phục vụ file tĩnh** (HTML/JS/CSS). Không có backend, database hay API.
- API ID/Hash, số điện thoại, OTP, phiên đăng nhập, kết quả và cache đều lưu trong `localStorage` của trình duyệt (hoặc `sessionStorage` nếu bỏ tick "Ghi nhớ"). Người dùng xóa được bằng nút **Đăng xuất** hoặc **Xóa toàn bộ dữ liệu**.
- Caddy không bật access log, nên máy chủ không lưu IP hay lịch sử truy cập. Volume `caddy_data` chỉ chứa chứng chỉ HTTPS.
- Header CSP chỉ cho trang kết nối tới chính nó và `*.web.telegram.org`, nên mã trên trang không thể gửi dữ liệu đi nơi khác.

## Triển khai trên máy chủ

Yêu cầu: máy chủ Linux có Docker + Docker Compose, mở cổng 80 và 443.

1. Trỏ DNS: tạo bản ghi **A** `tele.soccernow.net` → IP máy chủ (nếu dùng Cloudflare, để chế độ **DNS only** lúc xin chứng chỉ lần đầu, hoặc dùng SSL mode *Full (strict)*).
2. Chép thư mục này lên máy chủ, rồi:
   ```bash
   cp .env.example .env        # sửa DOMAIN nếu cần
   docker compose up -d --build
   ```
3. Mở `https://tele.soccernow.net`. Caddy tự xin và gia hạn chứng chỉ Let's Encrypt; HTTP tự chuyển sang HTTPS.

Cập nhật phiên bản mới: chép đè file rồi `docker compose up -d --build`.

### Máy chủ đã có Nginx / reverse proxy khác chiếm cổng 80/443

Build file tĩnh rồi cho Nginx phục vụ thư mục `dist/`:
```bash
docker run --rm -v "$PWD":/app -w /app node:22-alpine sh -c "npm ci && npm run build"
```
Trỏ `root` của server block `tele.soccernow.net` vào `dist/`, thêm `try_files $uri /index.html;`, tắt `access_log off;`, và chép header CSP trong `Caddyfile` sang `add_header`.

## Chạy thử trên máy cá nhân

```bash
npm install
npm run dev      # mở http://localhost:5173
```

## Hướng dẫn cho người dùng

Trang `/guide.html` (link "Hướng dẫn" trên trang chủ, mở tab mới): đăng ký API ở my.telegram.org, nhập API ID/Hash + số điện thoại, nhập OTP (và mật khẩu 2 bước nếu có), cảnh báo dùng tài khoản phụ, cách dùng danh sách hợp lệ.

## Cấu trúc

| File | Vai trò |
|---|---|
| `index.html` | Trang chủ: đăng nhập → tìm kiếm → kết quả (một luồng) |
| `guide.html` | Trang hướng dẫn đăng ký API, mở ở tab mới |
| `src/style.css` | Giao diện |
| `src/main.js` | Điều khiển giao diện |
| `src/tg.js` | Kết nối Telegram (đăng nhập, tìm, lấy chi tiết, gửi về Saved Messages) |
| `src/core.js` | Chấm điểm liên quan, nhận diện chính sách quảng cáo |
| `src/store.js` | Lưu trữ trong trình duyệt |
| `src/export.js` | Xuất Excel/CSV ngay trên trình duyệt |
| `Dockerfile`, `Caddyfile`, `docker-compose.yml` | Build tĩnh + Caddy HTTPS |
| `legacy-python/` | Bản Python cũ (chạy cục bộ một người dùng), giữ để tham khảo |

## Lưu ý

- Mỗi từ khóa Telegram chỉ trả khoảng vài chục kết quả; nhóm riêng tư không tìm được.
- Cột "Quảng cáo" là đoán từ tên + mô tả nhóm; luôn đọc nội quy trước khi đăng.
- Tool giãn 2 giây giữa các lệnh và dừng nếu Telegram yêu cầu chờ quá 10 phút. Khuyến nghị người dùng dùng tài khoản phụ.
- Người dùng phải giữ tab mở trong lúc tìm (mọi việc chạy trong trình duyệt).
- Người dùng tin tưởng mã JS do máy chủ của anh phục vụ. Nếu muốn họ yên tâm hơn, hãy công khai mã nguồn để ai cũng kiểm tra được.
