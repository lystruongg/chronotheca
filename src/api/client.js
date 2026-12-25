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

  revealVideoFile(id) {
    return requestJson(`/api/videos/${encodeURIComponent(id)}/reveal`, {
      method: 'POST',
    })
  },

  deleteVideo(id) {
    return requestJson(`/api/videos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  setVideoCover(id, imageDataUrl, { collectionId = '' } = {}) {
    const q = collectionId ? `?collection=${encodeURIComponent(collectionId)}` : ''
    return requestJson(`/api/videos/${encodeURIComponent(id)}/cover${q}`, {
      method: 'POST',
      body: JSON.stringify({ imageDataUrl }),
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

  uploadVideoFile(file, { title, onProgress } = {}) {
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

  scanFolder(folderPath, { autoCreateCollection = true } = {}) {
    return requestJson('/api/folders/scan', {
      method: 'POST',
      body: JSON.stringify({ folderPath, autoCreateCollection }),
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
