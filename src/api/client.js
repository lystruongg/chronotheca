async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.error || `Yêu cầu thất bại (${response.status})`)
  }
  return data
}

export const api = {
  getHealth() {
    return requestJson('/api/health')
  },

  getSettings() {
    return requestJson('/api/settings')
  },

  updateSettings(payload) {
    return requestJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  transferVideosToFolder(payload) {
    return requestJson('/api/videos/transfer-to-folder', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  getNetworkInfo() {
    return requestJson('/api/network/info')
  },

  getPhoneDeleteQueue() {
    return requestJson('/api/mobile/delete-queue')
  },

  ackPhoneDeleteQueue(payload = {}) {
    return requestJson('/api/mobile/delete-queue/ack', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  removePhoneDeleteQueueItem(id) {
    return requestJson(`/api/mobile/delete-queue/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  getPhoneAlbumQueue() {
    return requestJson('/api/mobile/album-queue')
  },

  enqueuePhoneAlbums(payload) {
    return requestJson('/api/mobile/album-queue', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  ackPhoneAlbumQueue(payload = {}) {
    return requestJson('/api/mobile/album-queue/ack', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  removePhoneAlbumQueueItem(id) {
    return requestJson(`/api/mobile/album-queue/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  getPhoneAlbums() {
    return requestJson('/api/mobile/phone-albums')
  },

  savePhoneAlbums(payload) {
    return requestJson('/api/mobile/phone-albums', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  deletePhoneAlbum(name) {
    return requestJson(`/api/mobile/phone-albums/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    })
  },

  listVolumes() {
    return requestJson('/api/volumes')
  },

  scanDuplicates({ includeDisk = true } = {}) {
    return requestJson(`/api/duplicates?includeDisk=${includeDisk ? 'true' : 'false'}`)
  },

  resolveDuplicates(payload) {
    return requestJson('/api/duplicates/resolve', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  revealLocalPath(filePath) {
    return requestJson('/api/files/reveal-path', {
      method: 'POST',
      body: JSON.stringify({ filePath }),
    })
  },

  listVideos(params = {}) {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '' && value !== 'all') {
        search.set(key, String(value))
      }
    }
    const query = search.toString()
    return requestJson(`/api/videos${query ? `?${query}` : ''}`)
  },

  getVideo(id, { collectionId = '' } = {}) {
    const q = collectionId ? `?collection=${encodeURIComponent(collectionId)}` : ''
    return requestJson(`/api/videos/${encodeURIComponent(id)}${q}`)
  },

  updateVideo(id, payload, { collectionId = '' } = {}) {
    const q = collectionId ? `?collection=${encodeURIComponent(collectionId)}` : ''
    return requestJson(`/api/videos/${encodeURIComponent(id)}${q}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  cleanupMissingVideos() {
    return requestJson('/api/videos/cleanup-missing', {
      method: 'POST',
    })
  },

  batchUpdateVideos(payload) {
    return requestJson('/api/videos/batch-update', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  batchRenameVideos(payload) {
    return requestJson('/api/videos/batch-rename', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  listCategories() {
    return requestJson('/api/categories')
  },

  createCategory(payload) {
    return requestJson('/api/categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  deleteCategory(id) {
    return requestJson(`/api/categories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  pickNativeVideoFiles(payload = {}) {
    return requestJson('/api/picker/files', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  pickNativeFolder(payload = {}) {
    return requestJson('/api/picker/folder', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  importVideoPaths(paths, { collectionId = '' } = {}) {
    return requestJson('/api/videos/import-paths', {
      method: 'POST',
      body: JSON.stringify({ paths, collectionId }),
    })
  },

  resolveLocalVideo(payload) {
    return requestJson('/api/videos/resolve-local', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  relinkVideoFile(id, payload = {}) {
    return requestJson(`/api/videos/${encodeURIComponent(id)}/relink`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  revealVideoFile(id) {
    return requestJson(`/api/videos/${encodeURIComponent(id)}/reveal`, {
      method: 'POST',
    })
  },

  deleteVideo(id, { deleteFile = false, deletePhone = false } = {}) {
    const params = new URLSearchParams()
    if (deleteFile) params.set('deleteFile', 'true')
    if (deletePhone) params.set('deletePhone', 'true')
    const q = params.toString() ? `?${params.toString()}` : ''
    return requestJson(`/api/videos/${encodeURIComponent(id)}${q}`, {
      method: 'DELETE',
    })
  },

  batchDeleteVideos(videoIds, { deleteFile = false, deletePhone = false } = {}) {
    return requestJson('/api/videos/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ videoIds, deleteFile, deletePhone }),
    })
  },

  searchOnline(q, { type = 'video' } = {}) {
    return requestJson(
      `/api/online/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(type)}`,
    )
  },

  setVideoCover(id, payloadOrDataUrl, { collectionId = '' } = {}) {
    const q = collectionId ? `?collection=${encodeURIComponent(collectionId)}` : ''
    const payload =
      typeof payloadOrDataUrl === 'string'
        ? { imageDataUrl: payloadOrDataUrl }
        : payloadOrDataUrl || {}
    return requestJson(`/api/videos/${encodeURIComponent(id)}/cover${q}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  saveProgress(id, payload) {
    return requestJson(`/api/videos/${encodeURIComponent(id)}/progress`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  saveAssets(id, payload) {
    return requestJson(`/api/videos/${encodeURIComponent(id)}/assets`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  uploadVideoFile(file, { title, collectionId = '', onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/videos/upload')
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name))
      xhr.setRequestHeader('X-Mime-Type', file.type || 'video/mp4')
      if (file.lastModified) {
        xhr.setRequestHeader('X-File-Modified', String(file.lastModified))
      }
      if (title) {
        xhr.setRequestHeader('X-Video-Title', encodeURIComponent(title))
      }
      if (collectionId) {
        xhr.setRequestHeader('X-Collection-Id', encodeURIComponent(collectionId))
      }

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && typeof onProgress === 'function') {
          onProgress(Math.round((event.loaded / event.total) * 100))
        }
      }

      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}')
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(data)
          } else {
            reject(new Error(data.error || `Tải lên thất bại (${xhr.status})`))
          }
        } catch {
          reject(new Error('Phản hồi máy chủ không hợp lệ'))
        }
      }

      xhr.onerror = () => reject(new Error('Lỗi kết nối khi tải video lên'))
      xhr.send(file)
    })
  },

  addBookmark(videoId, payload) {
    return requestJson(`/api/videos/${encodeURIComponent(videoId)}/bookmarks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  deleteBookmark(id) {
    return requestJson(`/api/bookmarks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  async uploadSubtitle(videoId, file, { label, language = 'vi' } = {}) {
    const text = await file.text()
    const response = await fetch(`/api/videos/${encodeURIComponent(videoId)}/subtitles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Subtitle-Label': encodeURIComponent(label || file.name.replace(/\.(srt|vtt)$/i, '')),
        'X-Subtitle-Lang': language,
      },
      body: text,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(data.error || 'Tải phụ đề thất bại')
    }
    return data
  },

  deleteSubtitle(id) {
    return requestJson(`/api/subtitles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  listCollections() {
    return requestJson('/api/collections')
  },

  createCollection(payload) {
    return requestJson('/api/collections', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  updateCollection(id, payload) {
    return requestJson(`/api/collections/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
  },

  setCollectionCover(id, payload) {
    return requestJson(`/api/collections/${encodeURIComponent(id)}/cover`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  moveVideosToCollection(targetCollectionId, payload) {
    return requestJson(
      `/api/collections/${encodeURIComponent(targetCollectionId)}/move-videos`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    )
  },

  deleteCollection(id) {
    return requestJson(`/api/collections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  addVideoToCollection(collectionId, videoId) {
    return requestJson(`/api/collections/${encodeURIComponent(collectionId)}/videos`, {
      method: 'POST',
      body: JSON.stringify({ videoId }),
    })
  },

  batchAddVideosToCollection(collectionId, videoIds) {
    return requestJson(`/api/collections/${encodeURIComponent(collectionId)}/videos/batch`, {
      method: 'POST',
      body: JSON.stringify({ videoIds }),
    })
  },

  batchRemoveVideosFromCollection(collectionId, videoIds) {
    return requestJson(`/api/collections/${encodeURIComponent(collectionId)}/videos/batch-remove`, {
      method: 'POST',
      body: JSON.stringify({ videoIds }),
    })
  },

  removeVideoFromCollection(collectionId, videoId) {
    return requestJson(
      `/api/collections/${encodeURIComponent(collectionId)}/videos/${encodeURIComponent(videoId)}`,
      { method: 'DELETE' },
    )
  },

  reorderCollectionVideos(collectionId, videoIds) {
    return requestJson(`/api/collections/${encodeURIComponent(collectionId)}/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ videoIds }),
    })
  },

  listCollectionTags(collectionId) {
    return requestJson(`/api/collections/${encodeURIComponent(collectionId)}/tags`)
  },

  createCollectionTag(collectionId, payload) {
    return requestJson(`/api/collections/${encodeURIComponent(collectionId)}/tags`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  deleteCollectionTag(collectionId, tagId) {
    return requestJson(
      `/api/collections/${encodeURIComponent(collectionId)}/tags/${encodeURIComponent(tagId)}`,
      { method: 'DELETE' },
    )
  },

  setVideoCollectionTags(collectionId, videoId, payload) {
    return requestJson(
      `/api/collections/${encodeURIComponent(collectionId)}/videos/${encodeURIComponent(videoId)}/tags`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    )
  },

  listTags() {
    return requestJson('/api/tags')
  },

  createTag(payload) {
    return requestJson('/api/tags', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  deleteTag(id) {
    return requestJson(`/api/tags/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  listFolders() {
    return requestJson('/api/folders')
  },

  listMtpDevices() {
    return requestJson('/api/mtp/devices')
  },

  scanFolder(
    folderPath,
    { autoCreateCollection = true, targetCollectionId = '', isRescan = false, localDestDir = '' } = {},
  ) {
    return requestJson('/api/folders/scan', {
      method: 'POST',
      body: JSON.stringify({
        folderPath,
        autoCreateCollection,
        targetCollectionId,
        isRescan,
        localDestDir,
      }),
    })
  },

  rescanAllFolders() {
    return requestJson('/api/folders/rescan-all', {
      method: 'POST',
    })
  },

  deleteFolder(id) {
    return requestJson(`/api/folders/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },
}
