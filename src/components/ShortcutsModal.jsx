import { useEffect } from 'react'
import { Icon } from './Icons'

const GROUPS = [
  {
    title: 'Điều hướng & Tìm kiếm',
    items: [
      { keys: ['Ctrl', 'K'], desc: 'Mở Command Palette (nhảy nhanh Bộ sưu tập, Video, Lệnh)' },
      { keys: ['/'], desc: 'Đưa con trỏ vào ô tìm kiếm thư viện' },
      { keys: ['J', 'K'], desc: 'Di chuyển focus tới video tiếp theo / trước đó' },
      { keys: ['↑', '↓', '←', '→'], desc: 'Di chuyển focus qua các thẻ video' },
      { keys: ['Enter'], desc: 'Phát video đang chọn (focus)' },
      { keys: ['['], desc: 'Thu gọn / Mở rộng thanh Sidebar' },
    ],
  },
  {
    title: 'Quản lý nhanh video ngoài danh sách',
    items: [
      { keys: ['Nhấp đúp tên'], desc: 'Đổi tên video ngay trên thẻ & lưu xuống tệp gốc' },
      { keys: ['E'], desc: 'Mở hộp thoại Sửa nhanh chi tiết video đang focus' },
      { keys: ['C'], desc: 'Mở nhanh hộp gán Bộ sưu tập cho video đang focus' },
      { keys: ['A'], desc: 'Đưa video đang focus vào Album trên iPhone Photos' },
      { keys: ['F'], desc: 'Đánh dấu / Bỏ Yêu thích' },
      { keys: ['W'], desc: 'Thêm / Bỏ khỏi Xem sau' },
      { keys: ['Del'], desc: 'Xóa video đang chọn hoặc đang focus' },
      { keys: ['Ctrl', 'A'], desc: 'Chọn toàn bộ video đang hiển thị' },
      { keys: ['Esc'], desc: 'Bỏ chọn / Đóng hộp thoại' },
    ],
  },
]

export function ShortcutsModal({ onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Phím tắt Chronotheca</h2>
            <p>Phân loại, sửa tên và điều hướng kho video siêu tốc bằng bàn phím</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="shortcuts-grid">
          {GROUPS.map((group) => (
            <section key={group.title} className="shortcuts-group">
              <h3>{group.title}</h3>
              <div className="shortcuts-list">
                {group.items.map((item) => (
                  <div key={item.desc} className="shortcut-row">
                    <span>{item.desc}</span>
                    <div className="shortcut-keys">
                      {item.keys.map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
