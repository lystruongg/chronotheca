import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import { generateQrMatrix, qrMatrixToSvgPath } from '../utils/qrcode'
import { Icon } from './Icons'

export function MobileConnectModal({
  collections = [],
  activeCollectionId = '',
  defaultTab = 'qr',
  isRemoteClient = false,
  onQueueChanged,
  onAlbumQueueChanged,
  onClose,
}) {
  const [tab, setTab] = useState(defaultTab) // 'qr' | 'shortcut' | 'delete-sync' | 'album-sync'
  const [info, setInfo] = useState(null)
  const [selectedIp, setSelectedIp] = useState('')
  const [shortcutColId, setShortcutColId] = useState(activeCollectionId || '')
  const [copiedKey, setCopiedKey] = useState('')
  const [error, setError] = useState('')
  const [queueItems, setQueueItems] = useState([])
  const [loadingQueue, setLoadingQueue] = useState(true)
  const [albumGroups, setAlbumGroups] = useState([])
  const [albumItemsCount, setAlbumItemsCount] = useState(0)
  const [phoneAlbums, setPhoneAlbums] = useState([])
  const [loadingAlbumQueue, setLoadingAlbumQueue] = useState(true)
  const [defaultIphoneDir, setDefaultIphoneDir] = useState('')
  const [defaultIphoneOrganize, setDefaultIphoneOrganize] = useState('flat')
  const [savingDefaultDir, setSavingDefaultDir] = useState(false)

  const loadDeleteQueue = useCallback(async () => {
    try {
      const data = await api.getPhoneDeleteQueue()
      setQueueItems(data.items || [])
      onQueueChanged?.(data.count || 0)
    } catch {
      // ignore
    } finally {
      setLoadingQueue(false)
    }
  }, [onQueueChanged])

  const loadAlbumQueue = useCallback(async () => {
    try {
      const data = await api.getPhoneAlbumQueue()
      setAlbumGroups(data.groups || [])
      setAlbumItemsCount(data.count || 0)
      setPhoneAlbums(data.phoneAlbums || [])
      onAlbumQueueChanged?.(data.count || 0)
    } catch {
      // ignore
    } finally {
      setLoadingAlbumQueue(false)
    }
  }, [onAlbumQueueChanged])

  useEffect(() => {
    let cancelled = false
    api
      .getNetworkInfo()
      .then((data) => {
        if (cancelled) return
        const activePort = window.location.port || String(data.port || 3456)
        const serverPort = String(data.serverPort || 3456)
        const addresses = (data.addresses || []).map((item) => ({
          ...item,
          url: `http://${item.address}:${activePort}`,
          serverUrl: `http://${item.address}:${serverPort}`,
        }))
        const firstIp = data.primaryIp || addresses[0]?.address || ''
        setInfo({ ...data, port: activePort, serverPort, addresses })
        setSelectedIp(firstIp)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Không lấy được địa chỉ mạng LAN')
      })

    api
      .getPhoneDeleteQueue()
      .then((data) => {
        if (cancelled) return
        setQueueItems(data.items || [])
        onQueueChanged?.(data.count || 0)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingQueue(false)
      })

    api
      .getPhoneAlbumQueue()
      .then((data) => {
        if (cancelled) return
        setAlbumGroups(data.groups || [])
        setAlbumItemsCount(data.count || 0)
        setPhoneAlbums(data.phoneAlbums || [])
        onAlbumQueueChanged?.(data.count || 0)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingAlbumQueue(false)
      })

    api
      .getSettings()
      .then((res) => {
        if (cancelled) return
        const s = res.settings || {}
        setDefaultIphoneDir(s.iphoneDefaultDestDir || '')
        setDefaultIphoneOrganize(s.iphoneDefaultOrganize || 'flat')
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [onQueueChanged, onAlbumQueueChanged])

  const handlePickDefaultIphoneDir = async () => {
    setSavingDefaultDir(true)
    setError('')
    try {
      const picked = await api.pickNativeFolder({ initialDir: defaultIphoneDir || '' })
      if (!picked.cancelled && picked.folderPath) {
        const res = await api.updateSettings({ iphoneDefaultDestDir: picked.folderPath })
        setDefaultIphoneDir(res.settings?.iphoneDefaultDestDir || picked.folderPath)
      }
    } catch (err) {
      setError(err.message || 'Không thể lưu thư mục đích mặc định')
    } finally {
      setSavingDefaultDir(false)
    }
  }

  const handleClearDefaultIphoneDir = async () => {
    setSavingDefaultDir(true)
    setError('')
    try {
      await api.updateSettings({ iphoneDefaultDestDir: '' })
      setDefaultIphoneDir('')
    } catch (err) {
      setError(err.message || 'Không thể gỡ thư mục mặc định')
    } finally {
      setSavingDefaultDir(false)
    }
  }

  const handleChangeDefaultOrganize = async (nextOrg) => {
    setDefaultIphoneOrganize(nextOrg)
    try {
      await api.updateSettings({ iphoneDefaultOrganize: nextOrg })
    } catch {
      // ignore
    }
  }

  // Real-time SSE updates inside MobileConnectModal so queues & iPhone albums update live without reopening
  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    const es = new EventSource('/api/events')
    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data)
        if (msg.type === 'phone-delete-queue-updated') {
          loadDeleteQueue()
        } else if (
          msg.type === 'phone-album-queue-updated' ||
          msg.type === 'phone-albums-updated'
        ) {
          loadAlbumQueue()
        }
      } catch {
        // ignore
      }
    }
    return () => es.close()
  }, [loadDeleteQueue, loadAlbumQueue])

  const selectedEntry =
    info?.addresses?.find((a) => a.address === selectedIp) || info?.addresses?.[0] || null
  const webUrl = selectedEntry?.url || ''
  const serverBaseUrl = selectedEntry?.serverUrl || ''
  const selectedCol = collections.find((c) => c.id === shortcutColId) || null

  // Direct backend URL (:3456) for iOS Shortcuts so large 4K iPhone videos stream with zero proxy timeout
  const shortcutUrl = useMemo(() => {
    if (!serverBaseUrl) return ''
    const base = `${serverBaseUrl}/api/mobile/shortcut-upload`
    if (!selectedCol) return base
    return `${base}?collection=${encodeURIComponent(selectedCol.name)}`
  }, [serverBaseUrl, selectedCol])

  const deleteQueueUrl = serverBaseUrl ? `${serverBaseUrl}/api/mobile/delete-queue` : ''
  const deleteQueueAckUrl = serverBaseUrl ? `${serverBaseUrl}/api/mobile/delete-queue/ack` : ''
  const albumQueueUrl = serverBaseUrl ? `${serverBaseUrl}/api/mobile/album-queue` : ''
  const albumQueueAckUrl = serverBaseUrl ? `${serverBaseUrl}/api/mobile/album-queue/ack` : ''
  const phoneAlbumsSyncUrl = serverBaseUrl ? `${serverBaseUrl}/api/mobile/phone-albums` : ''

  const qrData = useMemo(() => {
    if (!webUrl) return null
    const matrix = generateQrMatrix(webUrl)
    if (!matrix) return null
    return { size: matrix.length, path: qrMatrixToSvgPath(matrix) }
  }, [webUrl])

  const handleCopy = async (text, key) => {
    if (!text) return
    let copied = false
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text)
        copied = true
      } catch {
        copied = false
      }
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.top = '-9999px'
        ta.style.left = '-9999px'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.focus()
        ta.select()
        ta.setSelectionRange(0, text.length)
        copied = document.execCommand('copy')
        document.body.removeChild(ta)
      } catch {
        copied = false
      }
    }
    if (copied) {
      setCopiedKey(key)
      setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 1800)
    }
  }

  const handleRemoveQueueItem = async (id) => {
    try {
      await api.removePhoneDeleteQueueItem(id)
      await loadDeleteQueue()
    } catch {
      // ignore
    }
  }

  const handleClearQueue = async () => {
    try {
      await api.ackPhoneDeleteQueue()
      await loadDeleteQueue()
    } catch {
      // ignore
    }
  }

  const handleCancelAlbumGroup = async (videoId) => {
    try {
      await api.ackPhoneAlbumQueue({ videoId, cancelOnly: true })
      await loadAlbumQueue()
    } catch {
      // ignore
    }
  }

  const handleClearAlbumQueue = async () => {
    try {
      await api.ackPhoneAlbumQueue({ cancelOnly: true })
      await loadAlbumQueue()
    } catch {
      // ignore
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 600 }} onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Kết nối Điện thoại (Wi-Fi LAN)</h2>
            <p>
              Quét QR, gửi nhiều clip từ app Ảnh, đồng bộ xóa 2 chiều &amp; đưa video vào nhiều Album iPhone
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="mobile-connect-tabs is-four">
          <button
            type="button"
            className={`cat-picker-seg ${tab === 'qr' ? 'is-active' : ''}`}
            onClick={() => setTab('qr')}
          >
            Quét QR
          </button>
          <button
            type="button"
            className={`cat-picker-seg ${tab === 'shortcut' ? 'is-active' : ''}`}
            onClick={() => setTab('shortcut')}
          >
            Gửi clip
          </button>
          <button
            type="button"
            className={`cat-picker-seg ${tab === 'delete-sync' ? 'is-active' : ''}`}
            onClick={() => setTab('delete-sync')}
          >
            Xóa iPhone{queueItems.length > 0 ? ` (${queueItems.length})` : ''}
          </button>
          <button
            type="button"
            className={`cat-picker-seg ${tab === 'album-sync' ? 'is-active' : ''}`}
            onClick={() => setTab('album-sync')}
          >
            Album iPhone{albumItemsCount > 0 ? ` (${albumItemsCount})` : ''}
          </button>
        </div>

        {error && <div className="alert-error">{error}</div>}

        {!info && !error ? (
          <p className="muted-note" style={{ textAlign: 'center', padding: 20 }}>
            Đang dò địa chỉ Wi-Fi LAN của máy tính...
          </p>
        ) : !webUrl ? (
          <div className="alert-error">
            Không tìm thấy địa chỉ IP mạng LAN (Wi-Fi/Ethernet). Hãy kiểm tra kết nối Wi-Fi trên laptop.
          </div>
        ) : tab === 'qr' ? (
          <div className="mobile-qr-body">
            {qrData && (
              <div className="mobile-qr-frame" aria-label={`Mã QR mở ${webUrl}`}>
                <svg
                  viewBox={`-4 -4 ${qrData.size + 8} ${qrData.size + 8}`}
                  width="216"
                  height="216"
                  shapeRendering="crispEdges"
                >
                  <rect
                    x="-4"
                    y="-4"
                    width={qrData.size + 8}
                    height={qrData.size + 8}
                    fill="#ffffff"
                    rx="2"
                  />
                  <path d={qrData.path} fill="#26131d" />
                </svg>
              </div>
            )}

            <div className="mobile-url-bar">
              <code>{webUrl}</code>
              <button
                type="button"
                className="btn btn-rose btn-xs"
                onClick={() => handleCopy(webUrl, 'web')}
              >
                <Icon name={copiedKey === 'web' ? 'check' : 'copy'} size={13} />
                {copiedKey === 'web' ? 'Đã chép' : 'Sao chép'}
              </button>
            </div>

            {info.addresses && info.addresses.length > 1 && (
              <label className="field-label" style={{ width: '100%' }}>
                <span>Chọn card mạng Wi-Fi / LAN</span>
                <select
                  className="text-input"
                  value={selectedIp}
                  onChange={(e) => setSelectedIp(e.target.value)}
                >
                  {info.addresses.map((item) => (
                    <option key={item.address} value={item.address}>
                      {item.name} — {item.url}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <ol className="mobile-steps-list">
              <li>
                Đảm bảo <strong>iPhone / Android</strong> và laptop đang kết nối <strong>cùng một mạng Wi-Fi</strong>.
              </li>
              <li>
                Mở <strong>Camera</strong> trên điện thoại quét mã QR → mở bằng Safari, bấm <strong>Chia sẻ → Thêm vào MH chính</strong> để dùng như ứng dụng thật.
              </li>
              <li>
                Mọi chỉnh sửa, đổi tên, xóa trên điện thoại hay laptop đều <strong>tự cập nhật tức thì (Real-Time)</strong> trên cả hai màn hình.
              </li>
            </ol>

            <p className="muted-note" style={{ fontSize: 11.5, textAlign: 'center' }}>
              Mẹo: Nếu điện thoại chưa vào được ở lần đầu, hãy cho phép Node.js qua Windows Firewall (Private Network).
            </p>
          </div>
        ) : tab === 'shortcut' ? (
          <div className="shortcut-guide-body">
            <p className="muted-note" style={{ fontSize: 12.5 }}>
              Gửi <strong>nhiều video cùng lúc (10–50 clip)</strong> từ app <strong>Ảnh (Photos)</strong> sang laptop qua Wi-Fi — <strong>0 hộp thoại xác nhận, tự chống trùng lặp</strong> theo mã vân tay + mã ảnh gốc iPhone.
            </p>

            <div className="phone-queue-box">
              <div className="phone-queue-head">
                <strong>Thư mục lưu mặc định cho clip từ iPhone</strong>
                {!isRemoteClient && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-rose btn-xs"
                      disabled={savingDefaultDir}
                      onClick={handlePickDefaultIphoneDir}
                    >
                      <Icon name="folderOpen" size={12} />
                      {defaultIphoneDir ? 'Đổi thư mục...' : 'Chọn ổ đĩa...'}
                    </button>
                    {defaultIphoneDir && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={savingDefaultDir}
                        onClick={handleClearDefaultIphoneDir}
                        title="Quay lại lưu mặc định vào data/videos"
                      >
                        Gỡ
                      </button>
                    )}
                  </div>
                )}
              </div>
              {defaultIphoneDir ? (
                <>
                  <div className="drive-preview-path" style={{ marginTop: 0 }}>
                    <code>{defaultIphoneDir}</code>
                  </div>
                  <div className="col-cover-tabs">
                    <button
                      type="button"
                      className={`cat-picker-seg ${defaultIphoneOrganize === 'flat' ? 'is-active' : ''}`}
                      onClick={() => handleChangeDefaultOrganize('flat')}
                    >
                      Để phẳng
                    </button>
                    <button
                      type="button"
                      className={`cat-picker-seg ${defaultIphoneOrganize === 'year_month' ? 'is-active' : ''}`}
                      onClick={() => handleChangeDefaultOrganize('year_month')}
                    >
                      Năm / Tháng
                    </button>
                    <button
                      type="button"
                      className={`cat-picker-seg ${defaultIphoneOrganize === 'category' ? 'is-active' : ''}`}
                      onClick={() => handleChangeDefaultOrganize('category')}
                    >
                      Theo Loại hình
                    </button>
                  </div>
                  <p className="muted-note" style={{ fontSize: 11.5, margin: 0 }}>
                    Clip gửi vào Thư viện chung sẽ lưu thẳng sang thư mục này (<strong>0 byte vào ổ C</strong>). Nếu gửi vào Bộ sưu tập đã gắn thư mục riêng thì ưu tiên thư mục của Bộ sưu tập đó.
                  </p>
                </>
              ) : (
                <p className="muted-note" style={{ fontSize: 11.5, margin: 0 }}>
                  Hiện đang dùng kho nội bộ <code>data/videos</code> khi gửi vào Thư viện chung. Bấm <strong>Chọn ổ đĩa...</strong> (trên laptop) để trỏ thẳng sang ổ <code>D:\</code>, <code>E:\</code> hoặc USB rời!
                </p>
              )}
            </div>

            {collections.length > 0 && (
              <label className="field-label">
                <span>Chọn Bộ sưu tập đích cho Phím tắt</span>
                <select
                  className="text-input"
                  value={shortcutColId}
                  onChange={(e) => setShortcutColId(e.target.value)}
                >
                  <option value="">Thư viện chung (không gắn bộ sưu tập)</option>
                  {collections.map((col) => (
                    <option key={col.id} value={col.id}>
                      {col.name}
                      {col.linkedFolderPath && !col.isVolumeOffline ? ` — 📁 ${col.linkedFolderPath}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="field-label">
              <span>Đường dẫn API Gửi video (cổng trực tiếp :{info.serverPort})</span>
              <div className="mobile-url-bar">
                <code title={shortcutUrl}>{shortcutUrl}</code>
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  onClick={() => handleCopy(shortcutUrl, 'shortcut')}
                >
                  <Icon name={copiedKey === 'shortcut' ? 'check' : 'copy'} size={13} />
                  {copiedKey === 'shortcut' ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
              {selectedCol?.linkedFolderPath && !selectedCol?.isVolumeOffline && (
                <span className="muted-note" style={{ fontSize: 11.5 }}>
                  Clip gửi từ iPhone sẽ lưu thẳng vào <code>{selectedCol.linkedFolderPath}</code> (0 byte vào ổ C).
                </span>
              )}
            </div>

            <div className="shortcut-steps-box">
              <div className="section-mini-title" style={{ marginBottom: 4 }}>
                Phím tắt &ldquo;Gửi lên Chronotheca&rdquo; (chỉ 3 khối — gửi hàng loạt không bị dừng)
              </div>
              <ol className="mobile-steps-list">
                <li>
                  <strong>Chọn ảnh</strong> → mở mũi tên <code>&gt;</code>, bật <strong>Chọn nhiều mục</strong> và chỉ tích <strong>Video</strong>.
                </li>
                <li>
                  <strong>Lặp lại với từng mục trong [Ảnh]</strong>.
                </li>
                <li>
                  Bên trong vòng lặp, chỉ đặt <strong>1 khối duy nhất: Lấy nội dung của URL</strong>:
                  <br />• Dán URL ở trên • Phương thức: <strong>POST</strong>
                  <br />• <strong>Tiêu đề</strong> → Thêm trường mới: Khóa <code>X-File-Name</code> • Văn bản: chọn biến <strong>Lặp lại mục</strong> → đổi thành <strong>Tên</strong>
                  <br />• <strong>Yêu cầu nội dung</strong>: <strong>Tệp</strong> → chọn biến <strong>Lặp lại mục</strong>.
                </li>
              </ol>
            </div>
          </div>
        ) : tab === 'delete-sync' ? (
          <div className="shortcut-guide-body">
            <p className="muted-note" style={{ fontSize: 12.5 }}>
              Khi xóa clip từ iPhone trên Chronotheca, bạn có thể <strong>chỉ gỡ khỏi Chronotheca</strong> (giữ nguyên trên iPhone) hoặc tích <strong>xếp hàng đợi xóa trên iPhone Photos</strong> để xuất hiện tại đây.
            </p>

            <div className="phone-queue-box">
              <div className="phone-queue-head">
                <strong>
                  Đang chờ xóa trên iPhone ({queueItems.length})
                </strong>
                {queueItems.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={handleClearQueue}
                    title="Xóa danh sách chờ (giữ lại các video này trên iPhone)"
                  >
                    Bỏ qua tất cả
                  </button>
                )}
              </div>
              {loadingQueue ? (
                <p className="muted-note" style={{ fontSize: 12, margin: 0 }}>
                  Đang kiểm tra hàng đợi...
                </p>
              ) : queueItems.length === 0 ? (
                <p className="muted-note" style={{ fontSize: 12, margin: 0 }}>
                  Chưa có video nào chờ xóa trên iPhone.
                </p>
              ) : (
                <div className="phone-queue-list">
                  {queueItems.map((item) => (
                    <div key={item.id} className="phone-queue-row">
                      <div className="phone-queue-meta">
                        <span className="phone-queue-title">{item.videoTitle}</span>
                        <code>{item.phoneAssetName}</code>
                      </div>
                      <button
                        type="button"
                        className="icon-btn icon-btn-xs"
                        title="Giữ lại trên iPhone (gỡ khỏi hàng đợi)"
                        onClick={() => handleRemoveQueueItem(item.id)}
                      >
                        <Icon name="close" size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="field-label">
              <span>1. URL lấy danh sách cần xóa (GET)</span>
              <div className="mobile-url-bar">
                <code title={deleteQueueUrl}>{deleteQueueUrl}</code>
                <button
                  type="button"
                  className="btn btn-rose btn-xs"
                  onClick={() => handleCopy(deleteQueueUrl, 'dq-get')}
                >
                  <Icon name={copiedKey === 'dq-get' ? 'check' : 'copy'} size={13} />
                  {copiedKey === 'dq-get' ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
            </div>

            <div className="field-label">
              <span>2. URL xác nhận đã dọn sạch (POST)</span>
              <div className="mobile-url-bar">
                <code title={deleteQueueAckUrl}>{deleteQueueAckUrl}</code>
                <button
                  type="button"
                  className="btn btn-rose btn-xs"
                  onClick={() => handleCopy(deleteQueueAckUrl, 'dq-ack')}
                >
                  <Icon name={copiedKey === 'dq-ack' ? 'check' : 'copy'} size={13} />
                  {copiedKey === 'dq-ack' ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
            </div>

            <div className="shortcut-steps-box">
              <div className="section-mini-title" style={{ marginBottom: 4 }}>
                Phím tắt &ldquo;Đồng bộ xoá Chronotheca&rdquo; (1 lần xác nhận cho cả loạt)
              </div>
              <ol className="mobile-steps-list">
                <li>
                  <strong>Lấy nội dung của URL</strong> (GET) → <em>URL #1</em> → <strong>Lấy Giá trị cho <code>names</code></strong>.
                </li>
                <li>
                  <strong>Lặp lại với từng mục trong [Giá trị từ điển]</strong> → <strong>Tìm Tất cả Ảnh</strong> lọc <code>Tên là [Lặp lại mục]</code> + <code>Loại phương tiện là Video</code>.
                </li>
                <li>
                  Dưới <em>Kết thúc lặp lại</em>: <strong>Nếu [Lặp lại kết quả] (Phương tiện ảnh) có giá trị bất kỳ</strong> → <strong>Xóa [Lặp lại kết quả]</strong> → <strong>POST</strong> tới <em>URL #2</em>.
                </li>
              </ol>
            </div>
          </div>
        ) : (
          <div className="shortcut-guide-body">
            <p className="muted-note" style={{ fontSize: 12.5 }}>
              Đưa <strong>bất kỳ video nào</strong> (từ laptop, YouTube, USB hay từ chính iPhone) vào <strong>1 hoặc nhiều Album</strong> trong app Ảnh iPhone — <strong>chống trùng lặp 2 tầng</strong> (trên server + ngay trên app Ảnh, không tạo bản sao khi gắn nhiều Album!).
            </p>

            <div className="phone-queue-box">
              <div className="phone-queue-head">
                <strong>
                  Hàng đợi đưa vào Album iPhone ({albumGroups.length} video • {albumItemsCount} lượt album)
                </strong>
                {albumGroups.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={handleClearAlbumQueue}
                  >
                    Hủy tất cả
                  </button>
                )}
              </div>
              {loadingAlbumQueue ? (
                <p className="muted-note" style={{ fontSize: 12, margin: 0 }}>
                  Đang tải hàng đợi Album...
                </p>
              ) : albumGroups.length === 0 ? (
                <p className="muted-note" style={{ fontSize: 12, margin: 0 }}>
                  Chưa có video nào chờ đưa vào Album iPhone. Hãy chọn video (nút <strong>Chọn</strong>) hoặc mở trình phát → bấm <strong>Album iPhone</strong>!
                </p>
              ) : (
                <div className="phone-queue-list">
                  {albumGroups.map((grp) => (
                    <div key={grp.videoId} className="phone-queue-row">
                      <div className="phone-queue-meta">
                        <span className="phone-queue-title">{grp.title}</span>
                        <code>Album: {grp.albums.join(' • ')}</code>
                      </div>
                      <button
                        type="button"
                        className="icon-btn icon-btn-xs"
                        title="Hủy video này khỏi hàng đợi Album"
                        onClick={() => handleCancelAlbumGroup(grp.videoId)}
                      >
                        <Icon name="close" size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="field-label">
              <span>1. URL lấy hàng đợi Album (GET)</span>
              <div className="mobile-url-bar">
                <code title={albumQueueUrl}>{albumQueueUrl}</code>
                <button
                  type="button"
                  className="btn btn-rose btn-xs"
                  onClick={() => handleCopy(albumQueueUrl, 'aq-get')}
                >
                  <Icon name={copiedKey === 'aq-get' ? 'check' : 'copy'} size={13} />
                  {copiedKey === 'aq-get' ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
            </div>

            <div className="field-label">
              <span>2. URL xác nhận đã thêm vào Album (POST)</span>
              <div className="mobile-url-bar">
                <code title={albumQueueAckUrl}>{albumQueueAckUrl}</code>
                <button
                  type="button"
                  className="btn btn-rose btn-xs"
                  onClick={() => handleCopy(albumQueueAckUrl, 'aq-ack')}
                >
                  <Icon name={copiedKey === 'aq-ack' ? 'check' : 'copy'} size={13} />
                  {copiedKey === 'aq-ack' ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
            </div>

            <div className="field-label">
              <span>
                3. URL đồng bộ danh sách tên Album trên iPhone ({phoneAlbums.length} Album đã lưu)
              </span>
              <div className="mobile-url-bar">
                <code title={phoneAlbumsSyncUrl}>{phoneAlbumsSyncUrl}</code>
                <button
                  type="button"
                  className="btn btn-rose btn-xs"
                  onClick={() => handleCopy(phoneAlbumsSyncUrl, 'aq-list')}
                >
                  <Icon name={copiedKey === 'aq-list' ? 'check' : 'copy'} size={13} />
                  {copiedKey === 'aq-list' ? 'Đã chép' : 'Sao chép'}
                </button>
              </div>
              {phoneAlbums.length > 0 && (
                <div className="phone-album-suggestions" style={{ marginTop: 4 }}>
                  {phoneAlbums.map((alb) => (
                    <span key={alb.name} className="tag-chip" style={{ fontSize: 11 }}>
                      {alb.name}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="shortcut-steps-box">
              <div className="section-mini-title" style={{ marginBottom: 4 }}>
                Thêm 2 dòng cuối vào Phím tắt &ldquo;Đồng bộ album&rdquo; để tự hiện danh sách Album iPhone (khỏi nhập tay!)
              </div>
              <ol className="mobile-steps-list">
                <li>
                  <strong>Tìm Tất cả Ảnh</strong> (không cần lọc hoặc lọc <code>Loại phương tiện là Video</code>).
                </li>
                <li>
                  <strong>Lấy nội dung của URL</strong> (Phương thức: <strong>POST</strong>) → dán <em>URL #3</em> ở trên → <strong>Yêu cầu nội dung: JSON</strong> → Thêm trường Văn bản: Khóa <code>albums</code> • Văn bản: chọn biến <strong>Ảnh</strong> rồi chạm vào nó đổi thành <strong>Album</strong>!
                </li>
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
