#!/usr/bin/env node
// Hemocut studio server: zero-dependency HTTP API + static PWA host.
// The Blood engine binary owns project validation, edit application and rendering;
// this server owns transport, storage, media I/O (ffmpeg) and the OpenCode Go proxy.
import { createServer } from 'node:http'
import { createReadStream, existsSync, openSync, closeSync, writeSync, unlinkSync, statSync, renameSync } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createConfigStore, resolvePaths, DEFAULT_MODEL } from './lib/config.mjs'
import { createEngine } from './lib/engine.mjs'
import { chatStream, fetchModels, fetchUsage } from './lib/opencode-go.mjs'
import { buildMessages, extractPlan, stripPlanBlock } from './lib/director.mjs'
import { checkTool, exportVideo, importMedia, ppmToPng, prepareExportMedia } from './lib/media.mjs'
import { createProjectStore, MEDIA_ID_RE, PROJECT_ID_RE } from './lib/projects.mjs'

export const VERSION = '0.1.0'
const MAX_UPLOAD_BYTES = 512 * 1024 * 1024
const MAX_JSON_BYTES = 4 * 1024 * 1024
const MODELS_TTL_MS = 10 * 60 * 1000

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}

const CSP =
  "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"

export class HttpError extends Error {
  constructor(status, message, code = '') {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

function sendJson(res, status, payload) {
  if (res.headersSent) return
  const body = typeof payload === 'string' || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readBody(req, limit) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let size = 0
    let rejected = false
    req.on('data', (chunk) => {
      if (rejected) return
      size += chunk.length
      if (size > limit) {
        rejected = true
        rejectPromise(new HttpError(413, 'Request body is too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!rejected) resolvePromise(Buffer.concat(chunks))
    })
    req.on('error', (err) => {
      if (!rejected) rejectPromise(err)
    })
  })
}

async function readJson(req, limit = MAX_JSON_BYTES) {
  const buf = await readBody(req, limit)
  if (!buf.length) return {}
  let value
  try {
    value = JSON.parse(buf.toString('utf8'))
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  return value
}

function clampInt(value, lo, hi, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(lo, Math.min(hi, Math.round(n)))
}

function even(n) {
  return Math.max(2, Math.round(n / 2) * 2)
}

function slugify(name) {
  const s = String(name || 'hemocut')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return s || 'hemocut'
}

export function createApp(options = {}) {
  const env = options.env || process.env
  const paths = { ...resolvePaths(env), ...options.paths }
  if (options.dataDir) {
    const dataDir = resolve(options.dataDir)
    paths.dataDir = dataDir
    paths.projectsDir = join(dataDir, 'projects')
    paths.mediaDir = join(dataDir, 'media')
    paths.configFile = join(dataDir, 'config.json')
  }
  if (options.engineBin) paths.engineBin = options.engineBin
  if (options.ffmpegPath) paths.ffmpegPath = options.ffmpegPath
  if (options.ffprobePath) paths.ffprobePath = options.ffprobePath
  if (options.baseUrl) paths.baseUrl = options.baseUrl.replace(/\/+$/, '')
  if (options.publicDir) paths.publicDir = options.publicDir

  const config = createConfigStore({ configFile: paths.configFile, env })
  const engine = createEngine({ bin: paths.engineBin, env })
  const store = createProjectStore({ projectsDir: paths.projectsDir, mediaDir: paths.mediaDir, engine })

  let toolsPromise = null
  function tools() {
    if (!toolsPromise) {
      toolsPromise = Promise.all([checkTool(paths.ffmpegPath), checkTool(paths.ffprobePath)]).then(([ffmpeg, ffprobe]) => ({
        ffmpeg: Boolean(ffmpeg),
        ffprobe: Boolean(ffprobe),
        ffmpegVersion: ffmpeg,
        ffprobeVersion: ffprobe,
      }))
    }
    return toolsPromise
  }

  let modelsCache = null
  async function getModels({ fresh = false } = {}) {
    const sig = (config.apiKey() ? 'key' : 'anon') + '|' + paths.baseUrl
    if (!fresh && modelsCache && modelsCache.sig === sig && Date.now() - modelsCache.at < MODELS_TTL_MS) return modelsCache.value
    const value = await fetchModels({ apiKey: config.apiKey(), baseUrl: paths.baseUrl })
    modelsCache = { at: Date.now(), sig, value }
    return value
  }

  async function publicConfig() {
    const t = await tools()
    return {
      name: 'hemocut',
      version: VERSION,
      defaultModel: DEFAULT_MODEL,
      model: config.model(),
      inferenceBase: paths.baseUrl,
      ai: { configured: Boolean(config.apiKey()), keySource: config.keySource() },
      engine: engine.status(),
      tools: { ffmpeg: t.ffmpeg, ffprobe: t.ffprobe },
    }
  }

  const jobs = new Map()

  function publicJob(job) {
    return {
      id: job.id,
      projectId: job.projectId,
      status: job.status,
      stage: job.stage || null,
      progress: Math.round(job.progress * 1000) / 1000,
      error: job.error || null,
      filename: job.filename || null,
      width: job.width,
      height: job.height,
      fps: job.fps,
      frames: job.frames,
      bytes: job.bytes || null,
      mediaPlan: job.mediaPlan || [],
      createdAt: job.createdAt,
      url: job.status === 'done' ? `/api/jobs/${job.id}/file` : null,
    }
  }

  async function handleUpload(req, res, projectId, url) {
    const project = store.readProject(projectId) // 404 before touching disk
    void project
    const t = await tools()
    if (!t.ffmpeg || !t.ffprobe) throw new HttpError(503, 'ffmpeg and ffprobe are required for media import', 'no_ffmpeg')
    const declared = Number(req.headers['content-length'] || 0)
    if (declared > MAX_UPLOAD_BYTES) throw new HttpError(413, 'File is larger than 512 MB')
    let filename = 'upload'
    try {
      filename = decodeURIComponent(String(req.headers['x-filename'] || url.searchParams.get('filename') || 'upload'))
    } catch {
      filename = 'upload'
    }
    const base = store.ensureMediaDir(projectId)
    const uploads = join(base, '.uploads')
    await mkdir(uploads, { recursive: true })
    const tmp = join(uploads, `up-${randomBytes(6).toString('hex')}`)
    let size = 0
    let tooBig = false
    const fd = openSync(tmp, 'w')
    try {
      await new Promise((resolvePromise, rejectPromise) => {
        req.on('data', (chunk) => {
          if (tooBig) return
          size += chunk.length
          if (size > MAX_UPLOAD_BYTES) {
            tooBig = true
            rejectPromise(new HttpError(413, 'File is larger than 512 MB'))
            return
          }
          try {
            writeSync(fd, chunk)
          } catch (err) {
            rejectPromise(new HttpError(500, `Could not store upload: ${err.message}`))
          }
        })
        req.on('end', () => resolvePromise())
        req.on('error', (err) => rejectPromise(new HttpError(400, `Upload failed: ${err.message}`)))
        req.on('aborted', () => rejectPromise(new HttpError(400, 'Upload aborted')))
      })
    } catch (err) {
      closeSync(fd)
      try { unlinkSync(tmp) } catch {}
      throw err
    }
    closeSync(fd)
    if (size === 0) {
      try { unlinkSync(tmp) } catch {}
      throw new HttpError(400, 'Upload was empty')
    }
    try {
      const id = store.newMediaId()
      const media = await importMedia({
        ffmpegPath: paths.ffmpegPath,
        ffprobePath: paths.ffprobePath,
        sourcePath: tmp,
        originalName: filename,
        id,
        mediaRoot: base,
      })
      // Keep the original upload beside its proxies so exports can extract high-resolution masters.
      try {
        renameSync(tmp, join(store.mediaDirFor(projectId), media.id, 'source'))
      } catch {
        // Without the original the proxy is still usable; exports simply fall back to it.
      }
      sendJson(res, 201, { media })
    } finally {
      try { unlinkSync(tmp) } catch {}
    }
  }

  async function handleChat(req, res) {
    const body = await readJson(req, 3.5 * 1024 * 1024)
    const projectId = String(body.projectId || '')
    if (!PROJECT_ID_RE.test(projectId)) throw new HttpError(404, 'Project not found')
    const project = store.readProject(projectId)
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (!message) throw new HttpError(400, 'Message is empty')
    if (message.length > 4000) throw new HttpError(413, 'Message is too long (4000 characters max)')
    const apiKey = config.apiKey()
    if (!apiKey) throw new HttpError(400, 'No OpenCode Go API key is configured. Add one in Settings.', 'ai_not_configured')

    const catalog = await getModels()
    const requested = typeof body.model === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(body.model) ? body.model : ''
    const model = requested || config.model()
    const meta = catalog.models.find((m) => m.id === model) || null
    if (!meta) {
      const liveIds = catalog.models.slice(0, 8).map((m) => m.id).join(', ')
      throw new HttpError(400, `Model "${model}" is not available on OpenCode Go (chat-completions). Try one of: ${liveIds}`, 'bad_model')
    }
    const media = await store.listMedia(projectId)
    const history = Array.isArray(body.history) ? body.history : []
    const image = typeof body.image === 'string' ? body.image : null
    const { messages, imageAttached } = buildMessages({ project, media, history, message, imageDataUrl: image, supportsImage: meta.image })
    const sessionIdRaw = typeof body.sessionId === 'string' ? body.sessionId : ''
    const sessionId = /^[A-Za-z0-9_-]{6,64}$/.test(sessionIdRaw) ? sessionIdRaw : `hemocut-${projectId}`

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    res.write(': hemocut director\n\n')
    let finished = false
    const ac = new AbortController()
    res.on('close', () => {
      if (!finished) ac.abort()
    })
    const send = (obj) => {
      if (finished) return
      res.write(`data: ${JSON.stringify(obj)}\n\n`)
    }
    try {
      const result = await chatStream({
        apiKey,
        baseUrl: paths.baseUrl,
        model,
        messages,
        sessionId,
        signal: ac.signal,
        onDelta: (text) => send({ type: 'delta', text }),
      })
      const plan = extractPlan(result.text)
      const say = stripPlanBlock(result.text)
      send({
        type: 'done',
        model,
        sessionId,
        imageAttached,
        say: say || (plan ? 'Plan ready.' : ''),
        plan,
        usage: result.usage || null,
        finishReason: result.finishReason || null,
      })
    } catch (err) {
      if (!(err?.name === 'AbortError')) {
        send({ type: 'error', message: err?.message || 'AI request failed', status: err?.status || 0 })
      }
    } finally {
      finished = true
      res.end()
    }
  }

  async function handleExport(req, res, projectId) {
    const project = store.readProject(projectId)
    const body = await readJson(req)
    const t = await tools()
    if (!t.ffmpeg) throw new HttpError(503, 'ffmpeg is required for export', 'no_ffmpeg')
    const fps = clampInt(body.fps, 1, 60, Math.min(project.fps, 60))
    let height = clampInt(body.height, 128, 2160, Math.min(2160, Math.max(128, project.height)))
    let width = even((height * project.width) / project.height)
    if (width > 3840) {
      width = 3840
      height = even((width * project.height) / project.width)
    }
    const mediaMode = body.mediaQuality === 'proxy' ? 'proxy' : 'auto'
    const id = 'j_' + randomBytes(5).toString('hex')
    const dir = store.exportsDir(projectId)
    const file = join(dir, `${id}.mp4`)
    const job = {
      id,
      projectId,
      status: 'preparing',
      stage: 'Preparing media',
      progress: 0,
      error: null,
      file,
      filename: `${slugify(project.name)}-${width}x${height}.mp4`,
      width,
      height,
      fps,
      frames: Math.max(1, Math.ceil((project.duration_ms * fps) / 1000)),
      bytes: null,
      mediaPlan: [],
      createdAt: new Date().toISOString(),
    }
    jobs.set(id, job)
    if (jobs.size > 80) {
      for (const [key, old] of jobs) {
        if (jobs.size <= 60) break
        if (old.status !== 'running' && old.status !== 'preparing') jobs.delete(key)
      }
    }
    const mediaRoot = store.mediaDirFor(projectId)
    ;(async () => {
      let prepared = null
      try {
        prepared = await prepareExportMedia({
          ffmpegPath: paths.ffmpegPath,
          project,
          mediaRoot,
          width,
          height,
          fps,
          jobId: id,
          budgetBytes: paths.masterBudgetBytes,
          mode: mediaMode,
          onProgress: (p) => {
            job.progress = p * 0.1
            job.stage = 'Preparing media'
          },
        })
        job.mediaPlan = prepared.plan
        job.status = 'running'
        job.stage = 'Rendering with the Blood engine'
        await exportVideo({
          engine,
          ffmpegPath: paths.ffmpegPath,
          project: prepared.exportProject,
          mediaRoot: prepared.mediaRoot,
          outPath: file,
          width,
          height,
          fps,
          onProgress: (p) => {
            job.progress = 0.1 + p * 0.9
            if (p >= 1) job.stage = 'Finalising MP4'
          },
        })
        job.status = 'done'
        job.progress = 1
        job.stage = 'Done'
        job.bytes = existsSync(file) ? statSync(file).size : null
        job.mediaPlan = prepared.plan
      } catch (err) {
        job.status = 'failed'
        job.stage = 'Failed'
        job.error = err?.message || 'Export failed'
      } finally {
        try { prepared?.cleanup?.() } catch {}
      }
    })()
    sendJson(res, 202, { job: publicJob(job) })
  }

  async function handleApi(req, res, url, method) {
    const path = url.pathname
    const key = config.apiKey()

    if (method === 'GET' && path === '/api/health') {
      const t = await tools()
      return sendJson(res, 200, {
        ok: true,
        name: 'hemocut',
        version: VERSION,
        engine: engine.status(),
        tools: { ffmpeg: t.ffmpeg, ffprobe: t.ffprobe },
        ai: { configured: Boolean(key), model: config.model() },
      })
    }

    if (method === 'GET' && path === '/api/config') {
      return sendJson(res, 200, await publicConfig())
    }

    if (method === 'PUT' && path === '/api/config') {
      const body = await readJson(req, 64 * 1024)
      const patch = {}
      if (Object.prototype.hasOwnProperty.call(body, 'opencodeApiKey')) patch.opencodeApiKey = body.opencodeApiKey
      if (Object.prototype.hasOwnProperty.call(body, 'model')) patch.model = body.model
      try {
        config.update(patch)
      } catch (err) {
        throw new HttpError(400, err.message)
      }
      modelsCache = null
      return sendJson(res, 200, await publicConfig())
    }

    if (method === 'GET' && path === '/api/models') {
      const fresh = url.searchParams.get('fresh') === '1'
      const value = await getModels({ fresh })
      return sendJson(res, 200, { ...value, defaultModel: DEFAULT_MODEL, current: config.model() })
    }

    if (method === 'GET' && path === '/api/ai/usage') {
      if (!key) throw new HttpError(400, 'No OpenCode Go API key is configured', 'ai_not_configured')
      try {
        const usage = await fetchUsage({ apiKey: key, baseUrl: paths.baseUrl })
        return sendJson(res, 200, usage)
      } catch (err) {
        throw new HttpError(502, err?.message || 'Could not read usage', 'usage_failed')
      }
    }

    if (method === 'POST' && path === '/api/ai/chat') {
      return handleChat(req, res)
    }

    if (method === 'GET' && path === '/api/projects') {
      return sendJson(res, 200, { projects: await store.list() })
    }

    if (method === 'POST' && path === '/api/projects') {
      if (!engine.status().available) throw new HttpError(503, engine.status().hint || 'Hemocut engine is not available', 'engine_unavailable')
      const body = await readJson(req, 64 * 1024)
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : ''
      const result = await store.create({ name: name || undefined })
      return sendJson(res, 201, result)
    }

    let m = /^\/api\/projects\/([^/]+)$/.exec(path)
    if (m) {
      const id = m[1]
      if (method === 'GET') {
        const result = await store.get(id)
        return sendJson(res, 200, { ...result, media: await store.listMedia(id) })
      }
      if (method === 'PUT') {
        const body = await readJson(req)
        const result = await store.save(id, body.project)
        return sendJson(res, 200, { ...result, media: await store.listMedia(id) })
      }
      if (method === 'DELETE') {
        store.remove(id)
        return sendJson(res, 200, { ok: true })
      }
    }

    m = /^\/api\/projects\/([^/]+)\/apply$/.exec(path)
    if (m && method === 'POST') {
      const body = await readJson(req)
      if (!Array.isArray(body.ops)) throw new HttpError(400, 'Body must include an ops array')
      const result = await store.apply(m[1], body.ops)
      return sendJson(res, 200, result)
    }

    m = /^\/api\/projects\/([^/]+)\/media$/.exec(path)
    if (m && method === 'POST') {
      return handleUpload(req, res, m[1], url)
    }

    m = /^\/api\/projects\/([^/]+)\/media\/([^/]+)$/.exec(path)
    if (m && method === 'PATCH') {
      const body = await readJson(req, 16 * 1024)
      if (typeof body.favorite !== 'boolean') throw new HttpError(400, 'Body must include a boolean favorite field')
      const media = store.setMediaFavorite(m[1], m[2], body.favorite)
      return sendJson(res, 200, { media })
    }

    m = /^\/api\/projects\/([^/]+)\/media\/([^/]+)\/([^/]+)$/.exec(path)
    if (m && method === 'GET') {
      const [, id, mid, file] = m
      if (!PROJECT_ID_RE.test(id) || !MEDIA_ID_RE.test(mid) || !/^(poster|\d{5})\.jpg$/.test(file)) {
        throw new HttpError(404, 'Media not found')
      }
      const filePath = join(paths.mediaDir, id, mid, file)
      let st
      try {
        st = await stat(filePath)
      } catch {
        throw new HttpError(404, 'Media not found')
      }
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': st.size,
        'Cache-Control': 'private, max-age=86400, immutable',
      })
      if (method === 'HEAD') return res.end()
      return createReadStream(filePath).pipe(res)
    }

    m = /^\/api\/projects\/([^/]+)\/render$/.exec(path)
    if (m && method === 'POST') {
      const id = m[1]
      const project = store.readProject(id)
      const body = await readJson(req, 64 * 1024)
      const t = await tools()
      if (!t.ffmpeg) throw new HttpError(503, 'ffmpeg is required for frame rendering', 'no_ffmpeg')
      const width = clampInt(body.width, 160, 1920, 960)
      const height = even((width * project.height) / project.width)
      const maxT = Math.max(0, project.duration_ms - 1)
      const timeMs = clampInt(body.time_ms, 0, maxT, 0)
      const ppm = await engine.renderPpm(project, { width, height, timeMs, mediaRoot: store.mediaDirFor(id) })
      const png = await ppmToPng({ ffmpegPath: paths.ffmpegPath, ppm })
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'no-store' })
      return res.end(png)
    }

    m = /^\/api\/projects\/([^/]+)\/export$/.exec(path)
    if (m && method === 'POST') {
      return handleExport(req, res, m[1])
    }

    m = /^\/api\/jobs\/([^/]+)$/.exec(path)
    if (m && method === 'GET') {
      const job = jobs.get(m[1])
      if (!job) throw new HttpError(404, 'Job not found')
      return sendJson(res, 200, { job: publicJob(job) })
    }

    m = /^\/api\/jobs\/([^/]+)\/file$/.exec(path)
    if (m && method === 'GET') {
      const job = jobs.get(m[1])
      if (!job || job.status !== 'done') throw new HttpError(404, 'Export not ready')
      let st
      try {
        st = await stat(job.file)
      } catch {
        throw new HttpError(404, 'Export file is gone')
      }
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': st.size,
        'Content-Disposition': `attachment; filename="${job.filename}"`,
        'Cache-Control': 'no-store',
      })
      return createReadStream(job.file).pipe(res)
    }

    throw new HttpError(404, 'Not found')
  }

  async function serveStatic(req, res, url, method) {
    let decoded
    try {
      decoded = decodeURIComponent(url.pathname)
    } catch {
      throw new HttpError(400, 'Bad path')
    }
    if (decoded.includes('\0')) throw new HttpError(400, 'Bad path')
    let rel = decoded === '/' ? '/index.html' : decoded
    const filePath = resolve(paths.publicDir, '.' + rel)
    const root = resolve(paths.publicDir)
    if (filePath !== root && !filePath.startsWith(root + sep)) throw new HttpError(404, 'Not found')
    let st
    try {
      st = await stat(filePath)
    } catch {
      throw new HttpError(404, 'Not found')
    }
    if (!st.isFile()) throw new HttpError(404, 'Not found')
    const ext = extname(filePath).toLowerCase()
    const type = MIME[ext] || 'application/octet-stream'
    const noCache = ['.html', '.js', '.mjs', '.css', '.webmanifest', '.json'].includes(ext)
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': noCache ? 'no-cache' : 'public, max-age=86400',
    })
    if (method === 'HEAD') return res.end()
    return createReadStream(filePath).pipe(res)
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', CSP)
    res.setHeader('X-Frame-Options', 'DENY')
    let url
    try {
      url = new URL(req.url || '/', 'http://localhost')
    } catch {
      return sendJson(res, 400, { error: 'bad_request', message: 'Bad URL' })
    }
    const method = req.method || 'GET'
    try {
      if (url.pathname.startsWith('/api/')) {
        // Same-origin guard for browser mutations (blocks cross-site form/fetch CSRF).
        if (method !== 'GET' && method !== 'HEAD') {
          const origin = req.headers.origin
          if (origin) {
            let originHost = ''
            try {
              originHost = new URL(origin).host
            } catch {}
            if (originHost !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked')
          }
        }
        await handleApi(req, res, url, method)
        return
      }
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Method Not Allowed')
        return
      }
      await serveStatic(req, res, url, method)
    } catch (err) {
      if (err instanceof HttpError) {
        if (!res.headersSent) sendJson(res, err.status, { error: err.code || 'error', message: err.message })
        else res.end()
        return
      }
      const status = err?.status && Number.isInteger(err.status) ? err.status : 500
      const message = status >= 500 && !['EngineError', 'ProjectError', 'MediaError'].includes(err?.name)
        ? 'Internal server error'
        : err?.message || 'Request failed'
      if (status >= 500) console.error(`[hemocut] ${method} ${url.pathname} failed: ${err?.message || err}`)
      if (!res.headersSent) sendJson(res, status, { error: err?.name || 'error', message })
      else res.end()
    }
  })

  return { server, paths, config, engine, store, jobs, getModels, tools, publicConfig }
}

export function start(overrides = {}) {
  const app = createApp(overrides)
  const { server, paths } = app
  server.listen(paths.port, paths.host, async () => {
    const cfg = await app.publicConfig()
    const shown = paths.host === '0.0.0.0' || paths.host === '::' ? 'localhost' : paths.host
    console.log(`\n  Hemocut studio ${VERSION}  →  http://${shown}:${paths.port}`)
    console.log(`  data: ${paths.dataDir}`)
    console.log(`  engine: ${cfg.engine.available ? 'hemocut-engine ' + cfg.engine.version : 'NOT AVAILABLE — ' + cfg.engine.hint}`)
    console.log(`  ai: OpenCode Go ${cfg.ai.configured ? 'key configured (' + cfg.ai.keySource + ')' : 'not configured — add a key in Settings'}`)
    console.log(`  ffmpeg: ${cfg.tools.ffmpeg ? 'ok' : 'missing (media import/export disabled)'}\n`)
    if (paths.host !== '127.0.0.1' && paths.host !== 'localhost' && paths.host !== '::1') {
      console.log('  Note: bound beyond localhost. Hemocut v0 has no login; use it only on a trusted network.\n')
    }
  })
  server.on('error', (err) => {
    console.error(`[hemocut] server error: ${err.message}`)
    process.exitCode = 1
  })
  return app
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) start()
