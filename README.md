# Chronotheca

**Chronotheca** là hệ thống lưu trữ, quản lý và trình phát video cá nhân (self-hosted) với giao diện **Pastel Rose** (*Rose Pearl* sáng thanh lịch & *Velvet Rose* tối điện ảnh), hỗ trợ ghi trực tiếp chi tiết vào tệp gốc, tổ chức theo dòng thời gian (*Timeline*) và hệ thống tag 2 tầng độc lập cho từng bộ sưu tập.

## Tính năng nổi bật

- **Giao diện Pastel Rose (Rose Pearl & Velvet Rose)**:
  - Mặc định sáng hồng phấn nhẹ dịu (*Rose Pearl*), có nút chuyển nhanh sang chế độ tối (*Velvet Rose*) ở góc trên bên phải.
  - Sân khấu phát video luôn dùng nền *Velvet Plum* tối sâu để tôn màu khung hình.
- **Chỉnh sửa chi tiết & Lưu trực tiếp vào tệp gốc**:
  - Sửa `Tiêu đề`, `Tác giả/Nguồn`, `Mô tả`, `Thẻ chung`, `Ngày ghi` và ghi trực tiếp vào tệp video gốc không làm giảm chất lượng:
    - Tự dùng **FFmpeg stream-copy** nếu máy có cài FFmpeg.
    - Tích hợp sẵn bộ ghi nguyên bản **ISO-BMFF MP4/MOV (`mp4-native`)** bằng Node thuần (giữ nguyên offset `mdat`, hiển thị được ngay trong Windows File Explorer / VLC).
    - Tự xuất tệp `.nfo` đi kèm cho các định dạng khác khi chưa có FFmpeg, kèm tùy chọn **đồng bộ đổi tên tệp gốc**.
- **Thêm vào Bộ sưu tập nhanh & Hệ thống Tag 2 tầng độc lập**:
  - Nút **Thêm vào bộ sưu tập nhanh** ngay trên từng thẻ (Grid) và dòng (List), cho phép tích chọn nhiều bộ sưu tập hoặc tạo mới tại chỗ.
  - **Tag riêng trong từng Bộ sưu tập**: mỗi bộ sưu tập có bộ danh mục tag màu pastel riêng; mỗi video trong bộ sưu tập gắn được **nhiều tag** hoàn toàn độc lập với bộ sưu tập khác, kèm thanh lọc nhiều tag theo chế độ **Khớp tất cả (AND)** hoặc **Khớp bất kỳ (OR)** và kéo thả đổi thứ tự phát.
- **Trình phát Cinema Player & Mini-Player**:
  - Truyền phát chuẩn **HTTP 206 Byte-Range Streaming**, storyboard preview trên thanh tua, mốc thời gian (*Bookmarks*), phụ đề `.srt`/`.vtt`, **đặt khung hình đang xem làm ảnh bìa** (phím `S`), **chụp ảnh PNG**, và **thu nhỏ thành Mini-Player** nổi để tiếp tục duyệt thư viện.
- **Chọn hàng loạt & Sao lưu**:
  - Chế độ **Chọn nhiều** để thêm vào bộ sưu tập hoặc xóa hàng loạt, cộng nút tải bản sao lưu metadata `.json`.

## Khởi chạy

Yêu cầu: **Node.js >= 22.5** (dùng `node:sqlite` tích hợp sẵn).

```bash
# Chạy chế độ phát triển (khởi động đồng thời API/Streaming server + Vite frontend)
npm run dev

# Hoặc build và chạy bản hoàn chỉnh trên 1 cổng duy nhất (http://127.0.0.1:3456)
npm run start
```

> Lưu ý: Nếu bạn đang chạy sẵn máy chủ `npm run dev` từ trước khi cập nhật, hãy khởi động lại terminal (`Ctrl + C` rồi chạy lại `npm run dev`) để máy chủ backend nạp các API mới nhất.
