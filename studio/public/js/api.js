// Browser API client for the Hemocut studio server.

export class ApiError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

async function request(path, { method = 'GET', body, headers, signal, raw = false } = {}) {
  const opts = { method, headers: { ...(headers || {}) }, signal }
  if (body !== undefined) {
    if (body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array) {
      opts.body = body
      opts.headers['Content-Type'] = opts.headers['Content-Type'] || 'application/octet-stream'
    } else {
      opts.body = JSON.stringify(body)
      opts.headers['Content-Type'] = 'application/json'
    }
  }
  let res
  try {
    res = await fetch(path, opts)
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError('Cannot reach the Hemocut server.', { status: 0, code: 'offline' })
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`
    let code = ''
    try {
      const data = await res.json()
      if (data?.message) message = data.message
      if (typeof data?.error === 'string') code = data.error
    } catch {
      // non-JSON error body
    }
    throw new ApiError(message, { status: res.status, code })
  }
  if (raw) return res
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('application/json')) return res.json()
  return res
}

export const api = {
  getConfig: () => request('/api/config'),
  putConfig: (patch) => request('/api/config', { method: 'PUT', body: patch }),
  getModels: (fresh = false) => request(`/api/models${fresh ? '?fresh=1' : ''}`),
  getUsage: () => request('/api/ai/usage'),

  listProjects: () => request('/api/projects'),
  createProject: (name) => request('/api/projects', { method: 'POST', body: { name } }),
  getProject: (id) => request(`/api/projects/${encodeURIComponent(id)}`),
  saveProject: (id, project) => request(`/api/projects/${encodeURIComponent(id)}`, { method: 'PUT', body: { project } }),
  deleteProject: (id) => request(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  applyOps: (id, ops) => request(`/api/projects/${encodeURIComponent(id)}/apply`, { method: 'POST', body: { ops } }),

  uploadMedia: (id, file, { signal } = {}) =>
    request(`/api/projects/${encodeURIComponent(id)}/media`, {
      method: 'POST',
      body: file,
      headers: { 'x-filename': encodeURIComponent(file.name || 'upload') },
      signal,
    }),

  setMediaFavorite: (id, mediaId, favorite) =>
    request(`/api/projects/${encodeURIComponent(id)}/media/${encodeURIComponent(mediaId)}`, {
      method: 'PATCH',
      body: { favorite },
    }),

  renderFrame: async (id, timeMs, width = 960) => {
    const res = await request(`/api/projects/${encodeURIComponent(id)}/render`, {
      method: 'POST',
      body: { time_ms: timeMs, width },
    })
    return res.blob()
  },

  startExport: (id, options) =>
    request(`/api/projects/${encodeURIComponent(id)}/export`, { method: 'POST', body: options || {} }),
  getJob: (jobId) => request(`/api/jobs/${encodeURIComponent(jobId)}`),
}

/** POST a Director turn and dispatch SSE events to `onEvent`. */
export async function streamChat(payload, { onEvent, signal }) {
  let res
  try {
    res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(payload),
      signal,
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError('Cannot reach the Hemocut server.', { status: 0, code: 'offline' })
  }
  if (!res.ok) {
    let message = `Director request failed (${res.status})`
    let code = ''
    try {
      const data = await res.json()
      if (data?.message) message = data.message
      if (typeof data?.error === 'string') code = data.error
    } catch {
      // ignore
    }
    throw new ApiError(message, { status: res.status, code })
  }
  if (!res.body) throw new ApiError('Streaming is not supported by this browser.')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let sawDone = false
  const dispatch = (block) => {
    const dataLines = block
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
    if (!dataLines.length) return
    try {
      const evt = JSON.parse(dataLines.join('\n'))
      if (evt.type === 'done' || evt.type === 'error') sawDone = true
      onEvent(evt)
    } catch {
      // ignore keep-alive comments and malformed frames
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let idx
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 2)
        dispatch(block)
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) dispatch(buffer)
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError('The Director connection dropped.')
  }
  if (!sawDone) throw new ApiError('The Director connection closed before the reply finished.')
}
