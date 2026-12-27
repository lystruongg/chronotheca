import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { formatFileSize, formatTotalDuration } from '../utils/format'
import { Icon } from './Icons'
import { OnlineLookupPanel } from './OnlineLookupPanel'

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh'))
    reader.readAsDataURL(file)
  })
}

export function CollectionMiniCollage({ collection }) {
  const coverUrl = collection?.coverUrl || ''
  const thumbs = collection?.coverThumbnails || []

  if (coverUrl) {
    return (
      <div className="col-mini-collage">
        <img src={coverUrl} alt="" />
      </div>
    )
  }
  if (thumbs.length >= 4) {
    return (
      <div className="col-mini-collage is-quad">
        {thumbs.slice(0, 4).map((src, idx) => (
          <img key={`${src}-${idx}`} src={src} alt="" />
        ))}
      </div>
    )
  }
  if (thumbs.length >= 2) {
    return (
      <div className="col-mini-collage is-split">
        {thumbs.slice(0, 2).map((src, idx) => (
          <img key={`${src}-${idx}`} src={src} alt="" />
        ))}
      </div>
    )
  }
  if (thumbs.length === 1) {
    return (
      <div className="col-mini-collage">
        <img src={thumbs[0]} alt="" />
      </div>
    )
  }
  return (
    <div
      className="col-mini-collage is-empty"
      style={{
        background: `linear-gradient(135deg, ${collection?.color || '#e48ea6'}44, ${collection?.color || '#e48ea6'}18)`,
      }}
    >
      <Icon name="collection" size={14} />
    </div>
  )
}

export function CollectionHeroBanner({
  collection,
  videos = [],
  displayedCount = 0,
  canDragReorder = false,
  collectionTagsCount = 0,
  showColTagTools = false,
  pickingFiles = false,
  isRemoteClient = false,
  hasActiveFilters = false,
  onEditCollection,
  onCoverUpdated,
  onPlayAll,
  onImportFiles,
  onScanFolder,
  onSendToPhoneAlbum,
  onToggleTagTools,
  onClearFilters,
}) {
  const [showCoverPicker, setShowCoverPicker] = useState(false)
  const [coverTab, setCoverTab] = useState('library') // 'library' | 'upload' | 'online'
  const [urlDraft, setUrlDraft] = useState('')
  const [savingCover, setSavingCover] = useState(false)
  const [coverErr, setCoverErr] = useState('')
  const pickerRef = useRef(null)
  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!showCoverPicker) return
    const onOutside = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) {
        setShowCoverPicker(false)
      }
    }
    const onEsc = (e) => {
      if (e.key === 'Escape') setShowCoverPicker(false)
    }
    document.addEventListener('mousedown', onOutside)
    window.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      window.removeEventListener('keydown', onEsc)
    }
  }, [showCoverPicker])

  const coverUrl = collection.coverUrl || ''
  const thumbs = collection.coverThumbnails || []
  const candidatesWithThumbs = videos.filter((v) => v.thumbnailUrl)

  const handleChooseVideoCover = async (videoId) => {
    setSavingCover(true)
    setCoverErr('')
    try {
      await api.updateCollection(collection.id, { coverVideoId: videoId })
      setShowCoverPicker(false)
      onCoverUpdated?.(
        videoId
          ? 'Đã cập nhật ảnh bìa chính cho bộ sưu tập'
          : 'Đã chuyển về ảnh bìa ghép 4 khung tự động',
      )
    } catch (err) {
      setCoverErr(err.message || 'Không thể cập nhật ảnh bìa')
    } finally {
      setSavingCover(false)
    }
  }

  const handleUploadCoverPayload = async (payload, msg) => {
    setSavingCover(true)
    setCoverErr('')
    try {
      await api.setCollectionCover(collection.id, payload)
      setShowCoverPicker(false)
      setUrlDraft('')
      onCoverUpdated?.(msg)
    } catch (err) {
      setCoverErr(err.message || 'Không thể tải ảnh bìa')
    } finally {
      setSavingCover(false)
    }
  }

  const handlePickLocalFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const dataUrl = await readFileAsDataUrl(file)
      await handleUploadCoverPayload(
        { imageDataUrl: dataUrl },
        'Đã tải ảnh bìa bộ sưu tập từ máy tính',
      )
    } catch (err) {
      setCoverErr(err.message || 'Không đọc được tệp ảnh')
    }
  }

  return (
    <section
      className="collection-hero-banner"
      style={{ '--col-accent': collection.color || '#e48ea6' }}
    >
      <div className="col-hero-cover-anchor" ref={pickerRef}>
        <div className="col-hero-cover">
          {coverUrl ? (
            <img className="col-hero-single" src={coverUrl} alt={collection.name} />
          ) : thumbs.length >= 4 ? (
            <div className="col-hero-quad">
              {thumbs.slice(0, 4).map((src, idx) => (
                <img key={`${src}-${idx}`} src={src} alt="" />
              ))}
            </div>
          ) : thumbs.length >= 2 ? (
            <div className="col-hero-split">
              {thumbs.slice(0, 2).map((src, idx) => (
                <img key={`${src}-${idx}`} src={src} alt="" />
              ))}
            </div>
          ) : thumbs.length === 1 ? (
            <img className="col-hero-single" src={thumbs[0]} alt={collection.name} />
          ) : (
            <div className="col-hero-placeholder">
              <Icon name="collection" size={30} />
            </div>
          )}

          <button
            type="button"
            className="col-hero-cover-btn"
            onClick={() => {
              setCoverErr('')
              setShowCoverPicker((v) => !v)
            }}
            title="Đổi ảnh bìa từ máy tính, link ảnh, tìm online hoặc chọn video trong bộ"
          >
            <Icon name="image" size={12} />
            <span>{collection.hasCustomCover ? 'Đổi bìa' : 'Chọn bìa'}</span>
          </button>
        </div>

        {showCoverPicker && (
          <div className="quick-popover col-cover-picker" onClick={(e) => e.stopPropagation()}>
            <div className="quick-popover-head">
              <span>Ảnh bìa bộ sưu tập</span>
              <button
                type="button"
                className="icon-btn-xs"
                onClick={() => setShowCoverPicker(false)}
              >
                <Icon name="close" size={14} />
              </button>
            </div>

            <div className="col-cover-tabs">
              <button
                type="button"
                className={`cat-picker-seg ${coverTab === 'library' ? 'is-active' : ''}`}
                onClick={() => setCoverTab('library')}
              >
                Trong bộ
              </button>
              <button
                type="button"
                className={`cat-picker-seg ${coverTab === 'upload' ? 'is-active' : ''}`}
                onClick={() => setCoverTab('upload')}
              >
                Từ máy / Link
              </button>
              <button
                type="button"
                className={`cat-picker-seg ${coverTab === 'online' ? 'is-active' : ''}`}
                onClick={() => setCoverTab('online')}
              >
                Tìm online
              </button>
            </div>

            {coverErr && (
              <div className="alert-error" style={{ padding: '6px 9px', fontSize: 11.5 }}>
                {coverErr}
              </div>
            )}

            {coverTab === 'library' && (
              <>
                <button
                  type="button"
                  className={`quick-popover-item ${!collection.hasCustomCover ? 'is-checked' : ''}`}
                  disabled={savingCover}
                  onClick={() => handleChooseVideoCover('')}
                >
                  <Icon name="grid" size={14} />
                  <span>Tự động ghép 4 khung mới nhất</span>
                  {!collection.hasCustomCover && <Icon name="check" size={14} />}
                </button>

                {candidatesWithThumbs.length === 0 ? (
                  <p className="muted-note" style={{ textAlign: 'center', padding: 10 }}>
                    Chưa có video nào có ảnh bìa — dùng tab &ldquo;Từ máy / Link&rdquo; hoặc &ldquo;Tìm online&rdquo;.
                  </p>
                ) : (
                  <div className="col-cover-grid">
                    {candidatesWithThumbs.slice(0, 16).map((v) => {
                      const isPinned = collection.coverVideoId === v.id
                      return (
                        <button
                          key={v.id}
                          type="button"
                          className={`col-cover-option ${isPinned ? 'is-selected' : ''}`}
                          disabled={savingCover}
                          title={v.title}
                          onClick={() => handleChooseVideoCover(v.id)}
                        >
                          <img src={v.thumbnailUrl} alt={v.title} />
                          {isPinned && (
                            <span className="col-cover-check">
                              <Icon name="check" size={12} />
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </>
            )}

            {coverTab === 'upload' && (
              <div className="col-cover-upload-pane">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handlePickLocalFile}
                />
                <button
                  type="button"
                  className="btn btn-rose btn-sm full-width"
                  disabled={savingCover}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="upload" size={14} />
                  {savingCover ? 'Đang tải lên...' : 'Chọn ảnh từ máy tính'}
                </button>

                <div className="col-cover-or">hoặc dán đường dẫn ảnh</div>

                <div className="cover-url-row">
                  <input
                    type="url"
                    className="text-input"
                    placeholder="https://example.com/poster.jpg"
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        if (urlDraft.trim()) {
                          handleUploadCoverPayload(
                            { imageUrl: urlDraft.trim() },
                            'Đã tải ảnh bìa từ liên kết & lưu cục bộ',
                          )
                        }
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={savingCover || !urlDraft.trim()}
                    onClick={() =>
                      handleUploadCoverPayload(
                        { imageUrl: urlDraft.trim() },
                        'Đã tải ảnh bìa từ liên kết & lưu cục bộ',
                      )
                    }
                  >
                    Tải về
                  </button>
                </div>
              </div>
            )}

            {coverTab === 'online' && (
              <OnlineLookupPanel
                initialQuery={collection.name}
                lookupType="collection"
                coverOnlyMode={true}
                onApply={(item) =>
                  handleUploadCoverPayload(
                    { imageUrl: item.imageUrl },
                    `Đã tải ảnh bìa từ ${item.source}`,
                  )
                }
              />
            )}
          </div>
        )}
      </div>

      <div className="col-hero-body">
        <div className="page-title-row">
          <span className="page-col-dot" style={{ background: collection.color }} />
          <h2>{collection.name}</h2>
          <button
            type="button"
            className="icon-btn-xs page-title-edit"
            title="Chỉnh sửa tên, mô tả hoặc màu bộ sưu tập"
            onClick={onEditCollection}
          >
            <Icon name="edit" size={14} />
          </button>
        </div>

        {collection.description && <p className="col-hero-desc">{collection.description}</p>}

        <div className="col-hero-stats">
          <span>
            <strong>{displayedCount}</strong> video
          </span>
          {collection.totalDuration > 0 && (
            <>
              <span>•</span>
              <span>{formatTotalDuration(collection.totalDuration)}</span>
            </>
          )}
          {collection.totalBytes > 0 && (
            <>
              <span>•</span>
              <span>{formatFileSize(collection.totalBytes)}</span>
            </>
          )}
          {collection.linkedFolderPath && (
            <>
              <span>•</span>
              <span className="col-hero-folder-pill" title={`Thư mục gốc liên kết: ${collection.linkedFolderPath}`}>
                <Icon name="folder" size={12} />
                <span className="truncate">{collection.linkedFolderPath}</span>
              </span>
            </>
          )}
          {collection.isVolumeOffline && (
            <>
              <span>•</span>
              <span className="badge-usb-offline">
                USB đã rút ({collection.linkedVolumeLabel || collection.linkedVolumeDrive || 'USB'}) — cắm lại sẽ tự hiện {collection.offlineVideoCount} video
              </span>
            </>
          )}
          {canDragReorder && (
            <>
              <span>•</span>
              <span>Kéo thả để đổi thứ tự phát</span>
            </>
          )}
        </div>

        <div className="page-header-actions" style={{ marginTop: 10 }}>
          {displayedCount > 0 && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onPlayAll}>
              <Icon name="play" size={13} /> Phát tất cả
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onImportFiles}
            disabled={pickingFiles}
            title={
              isRemoteClient
                ? `Tải clip lên thẳng "${collection.name}"`
                : `Chọn video từ máy để thêm thẳng vào "${collection.name}"`
            }
          >
            <Icon name={isRemoteClient ? 'upload' : 'folderOpen'} size={14} />{' '}
            {isRemoteClient ? 'Tải vào bộ' : 'Nhập vào bộ'}
          </button>
          {!isRemoteClient && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onScanFolder}
              title={`Quét thư mục trên máy vào thẳng "${collection.name}"`}
            >
              <Icon name="folderPlus" size={14} /> Quét vào bộ
            </button>
          )}
          {displayedCount > 0 && onSendToPhoneAlbum && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onSendToPhoneAlbum}
              title={`Đưa toàn bộ ${displayedCount} video trong "${collection.name}" vào Album trên iPhone Photos`}
            >
              <Icon name="smartphone" size={14} /> Album iPhone
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${showColTagTools || collectionTagsCount > 0 ? 'btn-rose' : 'btn-secondary'}`}
            onClick={onToggleTagTools}
            title="Tag phụ riêng trong bộ sưu tập (ví dụ: Thành viên, Era...)"
          >
            <Icon name="tag" size={14} /> Tag phụ ({collectionTagsCount})
          </button>
          {hasActiveFilters && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClearFilters}>
              Xóa bộ lọc
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
