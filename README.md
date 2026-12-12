# Telegram Group Finder (web dùng chung)

Web tìm **nhóm/kênh Telegram công khai** theo từ khóa, lập bảng số thành viên, mức hoạt động, chính sách quảng cáo; tải Excel/CSV hoặc gửi danh sách về **Saved Messages** của chính người dùng. Chỉ đọc: không join nhóm, không gửi tin vào nhóm.

Bản này dành cho máy chủ riêng, nhiều người dùng chung qua `https://tele.soccernow.net`.

## Kiến trúc: máy chủ không lưu gì

- Toàn bộ logic chạy **trên trình duyệt** người dùng bằng [GramJS](https://github.com/gram-js/gramjs). Trình duyệt kết nối thẳng tới Telegram qua WebSocket (`wss://*.web.telegram.org`).
- Máy chủ chỉ là **Caddy phục vụ file tĩnh** (HTML/JS/CSS). Không có backend, database hay API.
- API ID/Hash, số điện thoại, OTP, phiên đăng nhập, kết quả và cache đều lưu trong `localStorage` của trình duyệt (hoặc `sessionStorage` nếu bỏ tick "Ghi nhớ"). Người dùng xóa được bằng nút **Đăng xuất** hoặc **Xóa toàn bộ dữ liệu**.
- Caddy và mẫu cấu hình Nginx đều tắt access log, nên máy chủ không lưu IP hay lịch sử truy cập.
- Header CSP chỉ cho trang kết nối tới chính nó và `*.web.telegram.org`, nên mã trên trang không thể gửi dữ liệu đi nơi khác.

## Triển khai trên máy chủ

### Cách A: máy chủ đã có Nginx (mặc định)

Container chỉ mở cổng nội bộ `127.0.0.1:8088`; Nginx nhận domain và lo HTTPS.

```bash
git clone https://github.com/ductu3590/telegram-group-finder.git
cd telegram-group-finder
cp .env.example .env
docker compose up -d --build
curl -I http://127.0.0.1:8088        # phải trả về HTTP/1.1 200

# Cấu hình Nginx cho domain
sudo cp deploy/nginx-tele.soccernow.net.conf /etc/nginx/sites-available/tele.soccernow.net
sudo ln -s /etc/nginx/sites-available/tele.soccernow.net /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# Thêm HTTPS (Let's Encrypt). Cần bản ghi A trỏ về IP máy chủ và cổng 80/443 mở ra Internet.
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d tele.soccernow.net --redirect
```

Nếu domain đi qua **Cloudflare Tunnel** thay vì mở cổng: bỏ bước Nginx/certbot, trỏ public hostname `tele.soccernow.net` của tunnel về `http://localhost:8088`. Cloudflare tự lo HTTPS.

### Cách B: máy chủ không có web server nào khác

```bash
cp .env.example .env
docker compose -f docker-compose.standalone.yml up -d --build
```
Caddy chiếm cổng 80/443 và tự xin chứng chỉ HTTPS cho `DOMAIN`.

### Cập nhật phiên bản mới

```bash
git pull && docker compose up -d --build
```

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
| `Dockerfile`, `Caddyfile` | Build tĩnh + Caddy phục vụ file |
| `docker-compose.yml` | Chạy sau Nginx (cổng 127.0.0.1:8088) |
| `docker-compose.standalone.yml` | Chạy độc lập, Caddy tự lo HTTPS |
| `deploy/nginx-tele.soccernow.net.conf` | Mẫu cấu hình Nginx |
| `legacy-python/` | Bản Python cũ (chạy cục bộ một người dùng), giữ để tham khảo |

## Lưu ý

- Mỗi từ khóa Telegram chỉ trả khoảng vài chục kết quả; nhóm riêng tư không tìm được.
- Cột "Quảng cáo" là đoán từ tên + mô tả nhóm; luôn đọc nội quy trước khi đăng.
- Tool giãn 2 giây giữa các lệnh và dừng nếu Telegram yêu cầu chờ quá 10 phút. Khuyến nghị người dùng dùng tài khoản phụ.
- Người dùng phải giữ tab mở trong lúc tìm (mọi việc chạy trong trình duyệt).
- Người dùng tin tưởng mã JS do máy chủ của anh phục vụ. Nếu muốn họ yên tâm hơn, hãy công khai mã nguồn để ai cũng kiểm tra được.
