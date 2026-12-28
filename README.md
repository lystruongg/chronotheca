# Chronotheca

**Chronotheca** là hệ thống lưu trữ, phân loại và trình phát video cục bộ (self-hosted, local-first) với giao diện **Pastel Rose** (*Rose Pearl* sáng thanh lịch & *Velvet Rose* tối điện ảnh), liên kết trực tiếp tệp gốc trên máy tính / ổ đĩa ngoài / USB rời và đồng bộ 2 chiều với **iPhone Photos** qua Wi-Fi LAN.

> Xem hướng dẫn thao tác chi tiết từng tính năng tại **[chronotheca-user-guide.md](./chronotheca-user-guide.md)**.

---

## Tính năng nổi bật

- **Giao diện Pastel Rose (*Rose Pearl* & *Velvet Rose*) & Responsive Mobile PWA**:
  - Hỗ trợ đầy đủ trên Desktop (Sidebar thu gọn, Command Palette `Ctrl + K`, phím tắt điều hướng) và iPhone/Android qua Safari (Add to Home Screen).
- **Liên kết trực tiếp tệp gốc (Zero-Copy) & Theo dõi File Explorer thời gian thực**:
  - Chọn tệp trực tiếp từ `Downloads`, `D:\`, `E:\`, USB rời hoặc quét nguyên thư mục — **không sao chép tốn ổ C**.
  - Tự động phát hiện khi đổi tên tệp hoặc thêm video mới trong File Explorer qua **Live Watcher (SSE)**.
- **Phân loại 3 tầng gọn gàng (Hỗ trợ 100+ loại hình)**:
  - **Bộ sưu tập (Collection):** Ảnh bìa ghép 4 khung tự động hoặc chọn ảnh bìa riêng (từ thư viện, từ máy, dán link, tìm online), kéo thả đổi thứ tự phát và **Tag phụ riêng** cho từng bộ.
  - **Loại hình (Category):** Thanh lọc 1 hàng gọn gàng kèm hộp tìm kiếm & tạo mới ngay trên từng video.
  - **Series & Thẻ mở rộng (`#tag`):** Tự gom các tập cùng Series và bấm lọc tức thì trên mọi thẻ.
- **Chỉnh sửa chi tiết, Lưu xuống tệp gốc & Tra cứu Online**:
  - Nhấp đúp tiêu đề ngoài danh sách để đổi tên nhanh; sửa hàng loạt theo mẫu (`Tập {nn}`).
  - Ghi metadata trực tiếp vào tệp MP4/MOV nguyên bản (`mp4-native` / FFmpeg stream-copy) và đồng bộ đổi tên tệp vật lý.
  - Tích hợp **Tìm thông tin & ảnh bìa online** (Wikipedia, TVMaze, iTunes, YouTube).
- **Quản lý Đa Ổ Đĩa, Đồng bộ Thư mục & USB Rời Thông Minh**:
  - Đổi tên Bộ sưu tập kèm đổi tên thư mục gốc trên ổ đĩa; di chuyển video + phụ đề `.srt/.vtt/.nfo` xuyên ổ đĩa (`EXDEV`).
  - **Lưu / Chuyển bất kỳ video nào sang ổ đĩa khác** theo chế độ **Di chuyển & liên kết (`Move`)** hoặc **Sao lưu dự phòng (`Copy`)**, tự chia thư mục con theo *Để phẳng*, *Năm / Tháng* hoặc *Loại hình*.
  - **USB Rời Hot-Plug (`Volume Serial Number`):** Rút USB tự tạm ẩn video và bảo toàn 100% metadata; cắm lại tự khôi phục kể cả khi đổi ký tự ổ (`G:` → `H:`).
- **Đồng bộ 2 chiều với iPhone Photos (Wi-Fi LAN + Phím tắt iOS)**:
  - Quét mã QR mở Web App trên Safari; cài **Thư mục lưu mặc định** (ổ `D:\`, `E:\`, USB) để clip từ iPhone không tốn ổ C.
  - Gửi hàng loạt nhiều video hoặc **nguyên 1 Album** từ iPhone lên Chronotheca (0 popup, tự chống trùng lặp).
  - Xóa an toàn: mặc định chỉ gỡ khỏi Chronotheca (giữ trên iPhone), hoặc tích chọn **Xóa trên iPhone** để dọn cả loạt trong 1 lần xác nhận.
  - **Đưa bất kỳ video nào vào 1 hoặc nhiều Album thật trên iPhone Photos** (chọn 1 chạm từ danh sách Album đồng bộ từ iPhone, chống trùng lặp 2 tầng, 0 nhân đôi dung lượng).
- **Quét Trùng Lặp Đa Tầng & Trình Phát Cinema Player**:
  - Quét trùng theo `SHA-256`, mã ảnh gốc iPhone, cùng nội dung/thời lượng, cùng dung lượng; tự gợi ý giữ bản chất lượng cao nhất & gộp metadata trước khi dọn.
  - Truyền phát **HTTP 206 Byte-Range**, Storyboard preview trên thanh tua, Bookmarks, phụ đề `.srt/.vtt`, Picture-in-Picture và **Mini-Player**.

---

## Khởi chạy

Yêu cầu: **Node.js >= 22.5** (sử dụng `node:sqlite` tích hợp sẵn, không cần cài database ngoài).

```bash
# Cài dependencies (lần đầu)
npm install

# Chạy chế độ phát triển (tự khởi động Backend API + Live Reload + Vite Frontend hỗ trợ Wi-Fi LAN)
npm run dev

# Hoặc build và chạy bản production trên 1 cổng duy nhất (http://0.0.0.0:3456)
npm run build
npm run start
```

---

## Tài liệu chi tiết

- **[chronotheca-user-guide.md](./chronotheca-user-guide.md)**: Hướng dẫn sử dụng đầy đủ 8 nhóm tính năng, cách cấu hình đồng bộ iPhone và bảng phím tắt.
