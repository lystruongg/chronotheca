# Hướng Dẫn Sử Dụng Chronotheca

> **Chronotheca** là hệ thống lưu trữ, phân loại và chiếu video cục bộ (Self-hosted Local-first) với giao diện **Pastel Rose** (Sáng *Rose Pearl* & Tối *Velvet Rose*), liên kết trực tiếp tệp gốc trên máy tính/USB/ổ rời và đồng bộ 2 chiều với iPhone qua Wi-Fi LAN.

---

## 1. Khởi Động & Nhập Video Vào Kho (Không Sao Chép Tốn Ổ C)

- **Chạy hệ thống:** Mở terminal trong thư mục dự án và chạy `npm run dev` → truy cập `http://localhost:5173`.
- **3 cách đưa video vào Chronotheca:**
  1. **Nhập video từ máy** *(nút hồng trên Sidebar)*: Mở hộp thoại Windows chọn 1 hoặc nhiều tệp từ `Downloads`, `D:\`, `E:\`, USB... → **liên kết trực tiếp tệp gốc (0 sao chép vào `data/`)**.
  2. **Quét thư mục** *(nút bên dưới)*: Chọn nguyên một thư mục trên máy/USB → tự quét toàn bộ video bên trong (kể cả phụ đề `.srt/.vtt` đi kèm), tự nhận diện Loại hình/Series và **bật theo dõi thời gian thực (Live Watcher)**:
     - Đổi tên tệp trong File Explorer → Chronotheca tự cập nhật tên ngay lập tức.
     - Thêm video mới vào thư mục đó → tự thêm vào kho.
     - Nút **↻** cạnh *Quét thư mục* dùng để quét lại nhanh toàn bộ các thư mục đã liên kết.
  3. **Kéo thả trực tiếp** tệp video vào cửa sổ trình duyệt (tự dò đường dẫn gốc để liên kết không sao chép).

---

## 2. Phân Loại, Tổ Chức & Tìm Kiếm Nhanh

### Hệ thống phân loại 3 tầng gọn gàng
1. **Bộ sưu tập (Collection)** *(cột trái)*: Gom theo chủ đề lớn (ví dụ *Girls' Generation*, *Ghibli*, *FreenBecky*).
   - Có **Ảnh bìa ghép tự động** (4 khung / 2 khung) hoặc chọn ảnh bìa tùy chỉnh từ thư viện, ảnh trên máy, dán link ảnh, hay **tìm ảnh bìa online**.
   - Trong Bộ sưu tập có thể kéo thả đổi thứ tự phát (khi chọn sắp xếp *Thứ tự tùy chỉnh*) và tạo **Tag phụ riêng** cho từng bộ (ví dụ tên thành viên, Era...).
2. **Loại hình (Category)** *(thanh tab 1 hàng trên đầu)*: MV, Teaser, Gameshow, Show thực tế, Phim, Fanmeeting...
   - Tự giữ gọn trong 1 hàng với các loại phổ biến nhất; bấm nút **`+N loại khác ▾`** để tìm kiếm, lọc hoặc tạo thêm loại hình mới ngay lập tức (dù có 100+ loại vẫn gọn).
   - Có thể bấm thẳng vào nhãn loại hình ngay trên từng thẻ video để đổi nhanh.
3. **Series & Thẻ mở rộng (`#tag`)**:
   - Các video cùng tên Series tự gom thành **Thẻ nhóm Series** (bật/tắt gom Series trong *Bộ lọc*).
   - Bấm vào bất kỳ `#tag`, `Tag phụ` hay tên `Series` nào trên thẻ để lọc tức thì.

### Tìm kiếm, Lọc & Sắp xếp
- **Ô tìm kiếm (`/`):** Tìm đồng thời theo tiêu đề, tên tệp, tác giả, mô tả, loại hình, series, `#tag` và mốc thời gian (bookmarks).
- **Command Palette (`Ctrl + K`):** Nhảy nhanh tới bất kỳ Bộ sưu tập, Video hay Lệnh nào mà không cần dùng chuột.
- **Bộ lọc (nút *Bộ lọc*):**
  - **Tình trạng phân loại:** *Cần chỉnh sửa*, *Chưa chọn loại*, *Chưa gắn tag*, *Chưa vào bộ sưu tập*, *Chưa lưu tệp gốc*, *Chưa có Series*, và **`Từ iPhone Photos`**.
  - **Trạng thái xem:** *Chưa xem*, *Đang xem*, *Đã xem*.
  - **Độ phân giải & Thời lượng:** 4K, 1080p, 720p, SD · Ngắn (<5p), Vừa (5–30p), Dài (>30p).
  - **Nhóm hiển thị:** Phẳng / Theo Bộ sưu tập / Theo Loại hình · Bật/tắt hiện video trên **USB đang rút**.
- **Sắp xếp:** Theo ngày ghi, ngày nhập kho, vừa chỉnh sửa, tên A–Z, thời lượng, dung lượng, đánh giá sao, lượt xem.

---

## 3. Chỉnh Sửa Chi Tiết, Ghi Xuống Tệp Gốc & Lấy Thông Tin Online

- **Đổi tên siêu tốc trên thẻ:** **Nhấp đúp chuột** thẳng vào tiêu đề video ngoài danh sách → gõ tên mới → `Enter` (tự lưu metadata + đổi tên tệp gốc trên ổ đĩa).
- **Sửa nhanh (`E` hoặc nút bút trên thẻ):**
  - Chỉnh tiêu đề, tác giả, mô tả, ngày lưu mốc, loại hình, series, ảnh bìa (từ máy / dán link / tìm online).
  - Bấm **`Tìm thông tin online`** để tra cứu tự động mô tả & ảnh bìa từ Wikipedia, TVMaze, iTunes, YouTube.
  - Tích sẵn **Ghi metadata vào tệp gốc** (MP4/MOV ghi trực tiếp không tạo file thừa) & **Đồng bộ đổi tên tệp vật lý** → đổi tên trong app là File Explorer đổi tên theo ngay.
- **Thao tác hàng loạt (nút *Chọn* hoặc giữ `Shift` chọn cả dãy):**
  - Thanh nổi dưới đáy cho phép làm 1 lượt cho hàng chục video: **`Bộ sưu tập`** · **`Loại hình`** · **`Album iPhone`** · **`Đổi tên`** *(theo mẫu như `Running Man Tập {nn}`)* · **`Xóa`** · và menu **`Thêm ▾`** (*Lưu/Chuyển sang ổ đĩa*, *Chuyển bộ & thư mục*, *Gỡ khỏi bộ*, *Gom Series*, *Yêu thích*, *Xem sau*).

---

## 4. Trình Phát Cinema Player & Mini Player

- Bấm vào bất kỳ video nào để mở rạp chiếu toàn màn hình:
  - **Điều khiển mượt:** Phát/tạm dừng (`Space`), tua nhanh/chậm, đổi tốc độ (`0.5×` – `2×`), chế độ rạp (`T`), toàn màn hình (`F`), Hình trong hình (`P`), thu nhỏ thành **Mini Player** để vừa xem vừa duyệt thư viện.
  - **Tự lưu vị trí xem dở:** Thoát ra lần sau tự hiện trong mục **Xem tiếp**.
  - **Mốc thời gian (Bookmarks):** Đánh dấu những đoạn hay trong video dài kèm ghi chú để bấm nhảy tới ngay.
  - **Phụ đề (CC):** Tự nạp `.srt/.vtt` cùng tên hoặc tải thêm file phụ đề từ máy.
  - **Thanh tác vụ nhanh:** Yêu thích, Xem sau, Mở thư mục gốc (`Explorer`), **Lưu sang ổ đĩa**, **Album iPhone**, và **Sửa chi tiết & lưu gốc**.

---

## 5. Quản Lý Ổ Đĩa, Thư Mục Gốc & USB Rời Thông Minh

### Đồng bộ Bộ sưu tập ↔ Thư mục vật lý
- Khi sửa tên một Bộ sưu tập có gắn thư mục gốc → có tùy chọn **đổi luôn tên thư mục gốc trên ổ đĩa** và cập nhật toàn bộ đường dẫn video bên trong.
- Khi **Chuyển bộ & thư mục** → tự di chuyển tệp vật lý (kèm `.srt/.vtt/.nfo`) sang thư mục của bộ sưu tập đích, hỗ trợ cả khác ổ đĩa (`C:` → `D:` / `G:`).

### Lưu / Chuyển bất kỳ video nào sang ổ đĩa khác *(không cần gắn Bộ sưu tập)*
- Mở từ **`Thêm ▾` → `Lưu / Chuyển sang ổ đĩa...`** (chọn nhiều), **Trình phát → `Lưu sang ổ đĩa`**, hoặc **Sửa nhanh → `Chuyển ổ đĩa`**:
  - Chọn bất kỳ thư mục nào trên `D:\`, `E:\`, USB rời, NAS (tự nhớ 6 đích gần nhất để bấm 1 chạm).
  - **Chế độ `Di chuyển & liên kết`:** Chuyển hẳn tệp sang ổ mới để giải phóng dung lượng ổ C/ổ cũ, khôi phục tên tệp đẹp, giữ nguyên 100% tag & bộ sưu tập.
  - **Chế độ `Sao lưu (Copy)`:** Giữ nguyên tệp đang dùng + chép thêm 1 bản dự phòng sang USB/ổ ngoài.
  - **Chia thư mục con tự động:** *Để phẳng* · *Năm / Tháng (`2026\12`)* · *Theo Loại hình (`MV`, `Phim`...)*.

### USB Rời Thông Minh (Hot-Plug theo `Volume Serial Number`)
- Quét thư mục trên USB (ví dụ `G:\film`):
  - **Khi rút USB:** Toàn bộ video trên USB tự động **tạm ẩn** gọn gàng (nhưng **giữ nguyên 100%** ảnh bìa, tag, bộ sưu tập, bookmarks; không bị xóa nhầm kể cả khi bấm *Dọn mục thiếu tệp*).
  - **Khi cắm lại USB:** Tự động nhận diện (kể cả khi Windows đổi ổ từ `G:` sang `H:`), khôi phục tức thì toàn bộ video và tự quét bổ sung clip mới chép vào USB.
  - Nếu muốn xem lại danh sách video trên USB đang rút, bật tùy chọn trong **Bộ lọc**.

---

## 6. Quét Trùng Lặp & Xóa An Toàn

- **Quét trùng lặp** *(mục ở cột trái)*: Quét đa tầng — trùng **100% nội dung (`SHA-256`)** (kể cả tệp chưa nhập trong thư mục đang theo dõi), trùng **cùng clip gốc từ iPhone Photos**, trùng **cùng tên & thời lượng (khác độ phân giải)**, và **cùng dung lượng**. Tự đề xuất giữ bản đẹp nhất, cho gộp toàn bộ tag/bộ sưu tập trước khi dọn.
- **Xóa an toàn & linh hoạt:**
  - Với tệp liên kết trên máy: chọn **Chỉ gỡ khỏi Chronotheca** *(giữ tệp gốc)* hoặc **Xóa luôn tệp gốc** *(đưa vào Thùng rác Windows)*.
  - Với clip có nguồn từ **iPhone Photos**: mặc định **chỉ xóa khỏi Chronotheca** (giữ nguyên trong app Ảnh iPhone); chỉ khi bạn **chủ động tích ô *Xóa trên iPhone*** thì mới xếp vào hàng đợi xóa iPhone.

---

## 7. Kết Nối & Đồng Bộ 2 Chiều Với iPhone (Wi-Fi LAN)

Bấm biểu tượng **Điện thoại** ở góc trên phải (huy hiệu số màu hồng báo số mục đang chờ đồng bộ):

1. **Tab `Quét QR`:** Dùng Camera iPhone quét mã QR (cùng Wi-Fi với laptop) để mở Chronotheca trên Safari → *Chia sẻ → Thêm vào MH chính* dùng như app thật. Mọi sửa/xóa đồng bộ thời gian thực giữa 2 máy.
2. **Tab `Gửi clip`:**
   - **Chọn Thư mục lưu mặc định cho iPhone** (vd `D:\Videos\iPhone` + *Năm/Tháng* hoặc *Để phẳng*) để clip gửi vào Thư viện chung **không tốn dung lượng ổ C**.
   - Dùng Phím tắt **`Gửi lên Chronotheca`** trên iPhone → chọn **Chọn từng video** hoặc **Chọn nguyên Album** → gửi hàng loạt 1 lèo, 0 popup hỏi xóa, tự chống trùng lặp.
3. **Tab `Xóa iPhone`:** Xem danh sách các clip bạn đã tích *Xóa trên iPhone* (có thể bấm `×` để hủy giữ lại trên iPhone). Chạy Phím tắt **`Đồng bộ xóa Chronotheca`** để xóa gọn cả loạt trong app Ảnh iPhone chỉ với **1 lần xác nhận**.
4. **Tab `Album iPhone`:**
   - Trên Web, bấm **`Album iPhone`** (ở từng video, chọn nhiều, Sửa nhanh, hoặc cả Bộ sưu tập) → **bấm tích chọn 1 hoặc nhiều Album thật trên iPhone** (không cần gõ tay, tự đánh dấu `đã có` để chống trùng).
   - Chạy Phím tắt **`Đồng bộ album Chronotheca`** (hoặc nút gộp **`Đồng bộ Chronotheca`**): tự tải 1 lần duy nhất (nếu từ laptop) hoặc dùng bản có sẵn trên iPhone → gắn vào **nhiều Album mà không nhân đôi dung lượng**, đồng thời tự cập nhật lại danh sách Album thật từ iPhone về Web.

---

## 8. Bộ Phím Tắt Nhanh Trên Máy Tính (Nhấn `?` Để Xem Bất Cứ Lúc Nào)

| Phím | Tác dụng |
|---|---|
| `Ctrl + K` | Mở **Command Palette** nhảy nhanh mọi nơi |
| `/` | Đưa con trỏ vào ô tìm kiếm |
| `[` | Thu gọn / Mở rộng Sidebar |
| `J` / `K` hoặc phím mũi tên | Di chuyển focus giữa các thẻ video |
| `Enter` | Phát video đang focus |
| `Nhấp đúp tiêu đề` | Đổi tên trực tiếp trên thẻ & lưu xuống tệp gốc |
| `E` | Mở hộp thoại **Sửa nhanh** |
| `C` | Mở nhanh hộp gán **Bộ sưu tập** |
| `A` | Đưa video đang focus vào **Album iPhone** |
| `F` / `W` | Bật/tắt **Yêu thích** / **Xem sau** |
| `Delete` | Mở hộp thoại **Xóa** (có xác nhận an toàn) |
| `Ctrl + A` / `Esc` | Chọn toàn bộ video đang hiện / Hủy chọn & đóng hộp thoại |
