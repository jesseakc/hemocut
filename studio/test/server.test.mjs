import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createApp } from '../server.mjs'
import { REPO_ROOT } from '../lib/config.mjs'

const engineBin = join(REPO_ROOT, 'bin', 'hemocut-engine')
const skipAll = existsSync(engineBin) ? false : 'engine binary not built'
const KEY = 'oc_sk_test_1234567890'

const goRequests = []
let goChatReply = null

const goStub = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8')
    goRequests.push({ url: req.url, method: req.method, headers: req.headers, body: raw ? JSON.parse(raw) : null })
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({
        object: 'list',
        data: [
          { id: 'stub-vision', type: 'chat', name: 'Stub Vision', modalities: { input: ['text', 'image/png'], output: ['text'] }, limit: { context: 100000, output: 4000 }, api: { 'chat-completions': {} }, go: { monthly_usage: { go: 100 }, zdr: true, training: false, featured: true } },
          { id: 'stub-text', type: 'chat', name: 'Stub Text', modalities: { input: ['text'], output: ['text'] }, limit: { context: 100000, output: 4000 }, api: { 'chat-completions': {} }, go: { monthly_usage: { go: 60 }, zdr: true, training: false, featured: false } },
          { id: 'stub-responses', type: 'chat', name: 'Responses Only', api: { responses: {} } },
        ],
      }))
    }
    if (req.url === '/openai/v1/chat/completions') {
      const body = JSON.parse(raw)
      const lastUser = [...body.messages].reverse().find((m) => m.role === 'user')
      const text = typeof lastUser?.content === 'string' ? lastUser.content : lastUser?.content?.map((p) => p.text || '').join(' ')
      const reply = goChatReply || (String(text).includes('INVALID')
        ? 'Trying that now.\n\n```plan\n{"ops":[{"op":"launch_rocket"}]}\n```'
        : 'Added a title that fades in.\n\n```plan\n{"ops":[{"op":"add_track","kind":"overlay","id":"t_ai_title","name":"AI titles"},{"op":"add_clip","track":"t_ai_title","id":"c_ai_title","kind":"text","name":"AI title","text":"DIRECTED BY AI","at_ms":600,"dur_ms":1200,"y":-180,"scale":4.5,"color":"#ffffff"},{"op":"key_clip","clip":"c_ai_title","at_ms":600,"opacity":0},{"op":"key_clip","clip":"c_ai_title","at_ms":900,"opacity":1}]}\n```')
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      const parts = [reply.slice(0, 18), reply.slice(18, 60), reply.slice(60)]
      for (const part of parts) {
        if (part) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`)
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 500, completion_tokens: 80, cost: 0, opencode: { billing_source: 'go', allowance: 0.02 } } })}\n\n`)
      res.write('data: [DONE]\n\n')
      return res.end()
    }
    if (req.url === '/v1/usage') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ usage: { rolling: { status: 'ok', percent: 12, resetsAt: '2026-12-26T20:00:00.000Z' }, weekly: { status: 'ok', percent: 34, resetsAt: '2026-12-28T00:00:00.000Z' }, monthly: { status: 'ok', percent: 56, resetsAt: '2027-01-01T00:00:00.000Z' } } }))
    }
    res.writeHead(404)
    res.end()
  })
})

let app
let base
let dataDir
let stubUrl
const state = {}

async function call(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
  const opts = { method, headers: { ...headers } }
  if (body !== undefined) {
    if (Buffer.isBuffer(body)) opts.body = body
    else {
      opts.body = JSON.stringify(body)
      opts.headers['Content-Type'] = 'application/json'
    }
  }
  const res = await fetch(base + path, opts)
  if (raw) return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) }
  const ct = res.headers.get('content-type') || ''
  const json = ct.includes('application/json') ? await res.json() : null
  return { status: res.status, headers: res.headers, json, text: json ? null : await res.text() }
}

function parseSse(text) {
  return text
    .split('\n\n')
    .map((block) => block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n'))
    .filter(Boolean)
    .map((data) => JSON.parse(data))
}

before(async () => {
  if (skipAll) return
  await new Promise((resolve) => goStub.listen(0, '127.0.0.1', resolve))
  stubUrl = `http://127.0.0.1:${goStub.address().port}`
  dataDir = mkdtempSync(join(tmpdir(), 'hemocut-test-'))
  const env = { ...process.env, BLOODCUT_OPENCODE_API_KEY: '', OPENCODE_API_KEY: '', BLOODCUT_MODEL: '' }
  app = createApp({ dataDir, engineBin, baseUrl: stubUrl, env })
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${app.server.address().port}`
})

after(async () => {
  if (skipAll) return
  await new Promise((resolve) => app.server.close(resolve))
  await new Promise((resolve) => goStub.close(resolve))
  rmSync(dataDir, { recursive: true, force: true })
})

test('health and config report engine/tools without leaking secrets', { skip: skipAll }, async () => {
  const health = await call('/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.json.ok, true)
  assert.equal(health.json.engine.available, true)
  assert.equal(health.json.ai.configured, false)
  const cfg = await call('/api/config')
  assert.equal(cfg.status, 200)
  assert.equal(cfg.json.ai.configured, false)
  assert.equal(cfg.json.defaultModel, 'deepseek-v4.1-flash')
  assert.equal('engineBin' in cfg.json, false)
  assert.equal('apiKey' in cfg.json, false)
})

test('AI settings are stored server-side with 0600 and never returned', { skip: skipAll }, async () => {
  const before = await call('/api/ai/usage')
  assert.equal(before.status, 400)
  assert.equal(before.json.error, 'ai_not_configured')

  const saved = await call('/api/config', { method: 'PUT', body: { opencodeApiKey: KEY, model: 'stub-vision' } })
  assert.equal(saved.status, 200)
  assert.equal(saved.json.ai.configured, true)
  assert.equal(saved.json.ai.keySource, 'file')
  assert.equal(saved.json.model, 'stub-vision')
  assert.equal(JSON.stringify(saved.json).includes(KEY), false)

  const cfgPath = join(dataDir, 'config.json')
  assert.equal(JSON.parse(readFileSync(cfgPath, 'utf8')).opencodeApiKey, KEY)
  assert.equal(statSync(cfgPath).mode & 0o777, 0o600)

  const bad = await call('/api/config', { method: 'PUT', body: { opencodeApiKey: 'short' } })
  assert.equal(bad.status, 400)
  const badModel = await call('/api/config', { method: 'PUT', body: { model: 'bad model id!' } })
  assert.equal(badModel.status, 400)

  const usage = await call('/api/ai/usage')
  assert.equal(usage.status, 200)
  assert.equal(usage.json.usage.weekly.percent, 34)
})

test('projects: create, read, apply, validate and reject bad requests', { skip: skipAll }, async () => {
  const created = await call('/api/projects', { method: 'POST', body: { name: 'E2E Cut' } })
  assert.equal(created.status, 201)
  assert.equal(created.json.project.name, 'E2E Cut')
  assert.equal(created.json.summary.clips, 5)
  assert.equal(created.json.project.width, 3840)
  assert.equal(created.json.project.height, 2160)
  assert.equal(created.json.project.fps, 60)
  assert.equal(created.json.summary.total_frames, 720)
  state.projectId = created.json.id
  assert.match(state.projectId, /^p_[a-z0-9]+$/)

  const fetched = await call(`/api/projects/${state.projectId}`)
  assert.equal(fetched.status, 200)
  assert.equal(fetched.json.project.tracks.length, 3)
  assert.deepEqual(fetched.json.media, [])

  const applied = await call(`/api/projects/${state.projectId}/apply`, {
    method: 'POST',
    body: { ops: [{ op: 'add_track', kind: 'overlay', id: 't_extra' }, { op: 'add_clip', track: 't_extra', kind: 'text', id: 'c_extra', text: 'HELLO', at_ms: 100, dur_ms: 500 }] },
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.json.summary.tracks, 4)
  assert.equal(applied.json.summary.clips, 6)
  const extra = applied.json.project.tracks.find((t) => t.id === 't_extra')
  assert.equal(extra.clips[0].text, 'HELLO')

  const badOp = await call(`/api/projects/${state.projectId}/apply`, { method: 'POST', body: { ops: [{ op: 'split_clip', clip: 'c1', at_ms: 0 }] } })
  assert.equal(badOp.status, 422)
  assert.match(badOp.json.message, /strictly inside/)
  assert.equal((await call(`/api/projects/${state.projectId}`)).json.summary.clips, 6)

  const badBody = await call(`/api/projects/${state.projectId}/apply`, { method: 'POST', body: { ops: 'nope' } })
  assert.equal(badBody.status, 400)

  // Clips on one track cannot overlap.
  const overlap = await call(`/api/projects/${state.projectId}/apply`, { method: 'POST', body: { ops: [{ op: 'add_clip', track: 't2', kind: 'text', text: 'X', at_ms: 1000, dur_ms: 500 }] } })
  assert.equal(overlap.status, 422)
  assert.match(overlap.json.message, /overlaps/)

  // PUT validates through the engine and leaves the stored project untouched on failure.
  const current = (await call(`/api/projects/${state.projectId}`)).json.project
  const broken = structuredClone(current)
  broken.background = 'not-a-color'
  const badSave = await call(`/api/projects/${state.projectId}`, { method: 'PUT', body: { project: broken } })
  assert.equal(badSave.status, 422)
  assert.match(badSave.json.message, /background/)
  assert.equal((await call(`/api/projects/${state.projectId}`)).json.project.background, current.background)

  const renamed = structuredClone(current)
  renamed.name = 'E2E Cut v2'
  renamed.duration_ms = 14000
  const goodSave = await call(`/api/projects/${state.projectId}`, { method: 'PUT', body: { project: renamed } })
  assert.equal(goodSave.status, 200)
  assert.equal(goodSave.json.project.name, 'E2E Cut v2')
  assert.equal(goodSave.json.summary.duration_ms, 14000)

  const missing = await call('/api/projects/p_doesnotexist')
  assert.equal(missing.status, 404)
  const badId = await call('/api/projects/not-an-id')
  assert.equal(badId.status, 404)
})

test('Director chat streams SSE, injects stable session headers, and plans stay proposals until applied', { skip: skipAll }, async () => {
  const pid = state.projectId
  const models = await call('/api/models')
  assert.equal(models.status, 200)
  assert.equal(models.json.source, 'live')
  assert.deepEqual(models.json.models.map((m) => m.id), ['stub-vision', 'stub-text'])

  const notConfiguredModel = await call('/api/ai/chat', { method: 'POST', body: { projectId: pid, message: 'hi', model: 'stub-responses' } })
  assert.equal(notConfiguredModel.status, 400)
  assert.match(notConfiguredModel.json.message, /not available on OpenCode Go/)

  const before = (await call(`/api/projects/${pid}`)).json.project
  const res = await call('/api/ai/chat', {
    method: 'POST',
    body: { projectId: pid, message: 'Add a bold title that fades in', model: 'stub-vision', history: [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'ok' }], image: 'data:image/png;base64,AAAA' },
  })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type'), /text\/event-stream/)
  const events = parseSse(res.text)
  const deltas = events.filter((e) => e.type === 'delta').map((e) => e.text).join('')
  assert.match(deltas, /Added a title that fades in/)
  const done = events.find((e) => e.type === 'done')
  assert.ok(done)
  assert.equal(done.model, 'stub-vision')
  assert.equal(done.imageAttached, true)
  assert.equal(done.say, 'Added a title that fades in.')
  assert.equal(done.plan.ops.length, 4)
  assert.equal(done.plan.ops[0].op, 'add_track')
  assert.equal(done.plan.ops[1].op, 'add_clip')
  assert.equal(done.usage.opencode.allowance, 0.02)

  const goReq = goRequests.filter((r) => r.url === '/openai/v1/chat/completions').at(-1)
  assert.equal(goReq.headers['x-opencode-session'], `hemocut-${pid}`)
  assert.equal(goReq.headers.authorization, `Bearer ${KEY}`)
  assert.match(goReq.headers['user-agent'], /^hemocut\//)
  assert.equal(goReq.body.model, 'stub-vision')
  assert.equal(goReq.body.stream, true)
  const userMsg = goReq.body.messages.at(-1)
  assert.ok(Array.isArray(userMsg.content))
  assert.equal(userMsg.content[1].image_url.url, 'data:image/png;base64,AAAA')
  // History was forwarded plus the fresh project state in the system prompt.
  assert.equal(goReq.body.messages[1].content, 'earlier')
  assert.match(goReq.body.messages[0].content, /E2E Cut v2/)

  // Text-only model: the frame is not attached, and a custom session id is forwarded.
  const res2 = await call('/api/ai/chat', { method: 'POST', body: { projectId: pid, message: 'Tighten the intro', model: 'stub-text', image: 'data:image/png;base64,AAAA', sessionId: 'hc_custom_session_1' } })
  assert.equal(res2.status, 200)
  const done2 = parseSse(res2.text).find((e) => e.type === 'done')
  assert.equal(done2.imageAttached, false)
  const goReq2 = goRequests.filter((r) => r.url === '/openai/v1/chat/completions').at(-1)
  assert.equal(goReq2.headers['x-opencode-session'], 'hc_custom_session_1')
  assert.equal(typeof goReq2.body.messages.at(-1).content, 'string')

  // Plans are proposals: the project is unchanged until the client applies them.
  const stillBefore = (await call(`/api/projects/${pid}`)).json.project
  assert.equal(JSON.stringify(stillBefore), JSON.stringify(before))

  // Invalid AI plan -> engine rejects atomically, nothing changes.
  const badPlanRes = await call('/api/ai/chat', { method: 'POST', body: { projectId: pid, message: 'INVALID please', model: 'stub-text' } })
  const badPlan = parseSse(badPlanRes.text).find((e) => e.type === 'done').plan
  assert.equal(badPlan.ops[0].op, 'launch_rocket')
  const badApply = await call(`/api/projects/${pid}/apply`, { method: 'POST', body: { ops: badPlan.ops } })
  assert.equal(badApply.status, 422)
  assert.match(badApply.json.message, /unknown op/)
  assert.equal((await call(`/api/projects/${pid}`)).json.summary.clips, 6)

  // Applying the valid plan works through the engine.
  const applied = await call(`/api/projects/${pid}/apply`, { method: 'POST', body: { ops: done.plan.ops } })
  assert.equal(applied.status, 200)
  const title = applied.json.project.tracks.find((t) => t.id === 't_ai_title').clips.find((c) => c.id === 'c_ai_title')
  assert.ok(title)
  assert.equal(title.text, 'DIRECTED BY AI')
  assert.equal(title.keyframes.length, 2)

  const noKeyApp = createApp({ dataDir: mkdtempSync(join(tmpdir(), 'hemocut-nokey-')), engineBin: join(REPO_ROOT, 'bin', 'hemocut-engine'), env: { ...process.env, BLOODCUT_OPENCODE_API_KEY: '', OPENCODE_API_KEY: '' }, baseUrl: stubUrl })
  state.noKeyDataDir = noKeyApp.paths.dataDir
  await new Promise((resolve) => noKeyApp.server.listen(0, '127.0.0.1', resolve))
  const noKeyBase = `http://127.0.0.1:${noKeyApp.server.address().port}`
  const created = await (await fetch(noKeyBase + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()
  const noKey = await fetch(noKeyBase + '/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: created.id, message: 'hello' }) })
  assert.equal(noKey.status, 400)
  assert.equal((await noKey.json()).error, 'ai_not_configured')
  await new Promise((resolve) => noKeyApp.server.close(resolve))
  rmSync(state.noKeyDataDir, { recursive: true, force: true })
})

test('cross-origin mutations are blocked and traversal paths do not escape', { skip: skipAll }, async () => {
  const evil = await call('/api/projects', { method: 'POST', body: { name: 'x' }, headers: { Origin: 'http://evil.example' } })
  assert.equal(evil.status, 403)
  const same = await call('/api/projects', { method: 'POST', body: { name: 'Same Origin' }, headers: { Origin: base } })
  assert.equal(same.status, 201)
  state.secondProjectId = same.json.id

  for (const path of ['/../server.mjs', '/..%2fserver.mjs', '/%2e%2e/%2e%2e/package.json', '/js/../../server.mjs']) {
    const res = await call(path)
    assert.equal(res.status, 404, path)
  }
  const mediaBad = await call(`/api/projects/${state.projectId}/media/m_abc/secret.txt`)
  assert.equal(mediaBad.status, 404)
  const html = await call('/')
  assert.equal(html.status, 200)
  assert.match(html.headers.get('content-type'), /text\/html/)
  assert.match(html.headers.get('content-security-policy'), /default-src 'self'/)
  assert.equal(html.headers.get('x-content-type-options'), 'nosniff')
})

test('media import, engine frame render and MP4 export work end to end', { skip: skipAll }, async (t) => {
  const tools = await app.tools()
  if (!tools.ffmpeg || !tools.ffprobe) {
    t.skip('ffmpeg/ffprobe not available')
    return
  }
  const pid = state.projectId
  const fixture = join(dataDir, 'fixture.mp4')
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixture])

  const empty = await call(`/api/projects/${pid}/media`, { method: 'POST', body: Buffer.alloc(0), headers: { 'x-filename': 'empty.mp4' } })
  assert.equal(empty.status, 400)

  const upload = await call(`/api/projects/${pid}/media`, {
    method: 'POST',
    body: readFileSync(fixture),
    headers: { 'x-filename': encodeURIComponent('Fixture Clip.mp4') },
  })
  assert.equal(upload.status, 201)
  const media = upload.json.media
  assert.equal(media.kind, 'video')
  assert.equal(media.name, 'Fixture Clip.mp4')
  assert.equal(media.width, 320)
  assert.equal(media.height, 180)
  assert.equal(media.fps, 12)
  assert.equal(media.frames, 12)
  assert.equal(media.durationMs, 1000)
  assert.match(media.id, /^m_[a-z0-9]+$/)

  const poster = await call(`/api/projects/${pid}/media/${media.id}/poster.jpg`, { raw: true })
  assert.equal(poster.status, 200)
  assert.equal(poster.headers.get('content-type'), 'image/jpeg')
  assert.ok(poster.buffer.length > 500)
  const frame = await call(`/api/projects/${pid}/media/${media.id}/00005.jpg`, { raw: true })
  assert.equal(frame.status, 200)
  const rawRgba = await call(`/api/projects/${pid}/media/${media.id}/00000.rgba`, { raw: true })
  assert.equal(rawRgba.status, 404)

  const withClip = await call(`/api/projects/${pid}/apply`, {
    method: 'POST',
    body: {
      ops: [
        { op: 'add_track', kind: 'video', id: 't_media', name: 'Media' },
        {
          op: 'add_clip', track: 't_media', kind: 'video', id: 'c_fixture', name: 'Fixture Clip', at_ms: 500, dur_ms: 1000,
          src: media.id, src_kind: 'video', src_w: media.width, src_h: media.height, src_fps: media.fps, src_frames: media.frames,
        },
      ],
    },
  })
  assert.equal(withClip.status, 200)

  const png = await call(`/api/projects/${pid}/render`, { method: 'POST', body: { time_ms: 1000, width: 320 }, raw: true })
  assert.equal(png.status, 200)
  assert.equal(png.headers.get('content-type'), 'image/png')
  assert.equal(png.buffer.subarray(1, 4).toString(), 'PNG')

  // A photo upload becomes a still clip; it gets its own export master from the kept original.
  const imgFixture = join(dataDir, 'fixture.png')
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=800x600:rate=1:duration=1', '-frames:v', '1', imgFixture])
  const imgUpload = await call(`/api/projects/${pid}/media`, { method: 'POST', body: readFileSync(imgFixture), headers: { 'x-filename': 'Photo%20Still.png' } })
  assert.equal(imgUpload.status, 201)
  const photo = imgUpload.json.media
  assert.equal(photo.kind, 'image')
  assert.equal(photo.width, 480)
  assert.equal(photo.height, 360)
  assert.equal(photo.frames, 1)
  const withPhoto = await call(`/api/projects/${pid}/apply`, {
    method: 'POST',
    body: { ops: [{ op: 'add_track', kind: 'video', id: 't_photo', name: 'Photo' }, { op: 'add_clip', track: 't_photo', kind: 'image', id: 'c_photo', at_ms: 0, dur_ms: 500, src: photo.id, src_kind: 'image', src_w: photo.width, src_h: photo.height, src_frames: photo.frames }] },
  })
  assert.equal(withPhoto.status, 200)

  // The original upload is kept next to the proxies so exports can extract high-resolution masters.
  assert.equal(existsSync(join(dataDir, 'media', pid, media.id, 'source')), true)

  const waitJob = async (initial) => {
    let job = initial
    for (let i = 0; i < 160 && (job.status === 'preparing' || job.status === 'running'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 150))
      job = (await call(`/api/jobs/${job.id}`)).json.job
    }
    return job
  }

  const exp = await call(`/api/projects/${pid}/export`, { method: 'POST', body: { height: 180, fps: 6 } })
  assert.equal(exp.status, 202)
  assert.equal(exp.json.job.status, 'preparing')
  assert.equal(exp.json.job.stage, 'Preparing media')
  const job = await waitJob(exp.json.job)
  assert.equal(job.status, 'done', job.error || 'export did not finish')
  assert.equal(job.stage, 'Done')
  assert.equal(job.progress, 1)
  assert.equal(job.frames, 84)
  assert.equal(job.width, 320)
  assert.equal(job.height, 180)
  assert.ok(job.bytes > 2000)
  assert.equal(job.mediaPlan.length, 2)
  const videoPlan = job.mediaPlan.find((m) => m.kind === 'video')
  const photoPlan = job.mediaPlan.find((m) => m.kind === 'image')
  assert.equal(videoPlan.quality, 'master')
  assert.equal(videoPlan.width, 320)
  assert.equal(videoPlan.height, 180)
  assert.equal(videoPlan.fps, 6)
  assert.ok(videoPlan.frames >= 6 && videoPlan.frames <= 8, `master frames ${videoPlan.frames}`)
  assert.equal(photoPlan.quality, 'master')
  assert.equal(photoPlan.width, 240)
  assert.equal(photoPlan.height, 180)
  assert.equal(photoPlan.frames, 1)
  const file = await call(job.url, { raw: true })
  assert.equal(file.status, 200)
  assert.equal(file.headers.get('content-type'), 'video/mp4')
  assert.match(file.headers.get('content-disposition'), /attachment; filename="e2e-cut-v2-320x180\.mp4"/)
  assert.equal(file.buffer.length, job.bytes)
  assert.equal(file.buffer.subarray(4, 8).toString(), 'ftyp')
  // The master workspace (raw frames) is cleaned up after the export; only the MP4 remains.
  const leftover = readdirSync(join(dataDir, 'media', pid)).filter((n) => n.startsWith('.export-'))
  assert.deepEqual(leftover, [])

  // Fast proxy export skips master extraction and still renders the same timeline.
  const proxyExp = await call(`/api/projects/${pid}/export`, { method: 'POST', body: { height: 180, fps: 6, mediaQuality: 'proxy' } })
  assert.equal(proxyExp.status, 202)
  const proxyJob = await waitJob(proxyExp.json.job)
  assert.equal(proxyJob.status, 'done', proxyJob.error || 'proxy export did not finish')
  assert.equal(proxyJob.mediaPlan.length, 2)
  assert.ok(proxyJob.mediaPlan.every((m) => m.quality === 'proxy'))
  assert.equal(proxyJob.frames, 84)
  const proxyFile = await call(proxyJob.url, { raw: true })
  assert.equal(proxyFile.status, 200)
  assert.equal(proxyFile.buffer.subarray(4, 8).toString(), 'ftyp')

  const saved = (await call(`/api/projects/${pid}`)).json
  assert.equal(saved.media.length, 2)

  const del = await call(`/api/projects/${state.secondProjectId}`, { method: 'DELETE' })
  assert.equal(del.status, 200)
  assert.equal((await call(`/api/projects/${state.secondProjectId}`)).status, 404)
  assert.equal((await call(`/api/jobs/j_doesnotexist`)).status, 404)
})

test('media favorites persist in meta.json and validate requests', { skip: skipAll }, async (t) => {
  const tools = await app.tools()
  if (!tools.ffmpeg || !tools.ffprobe) {
    t.skip('ffmpeg/ffprobe not available')
    return
  }
  const created = await call('/api/projects', { method: 'POST', body: { name: 'Favorites Test' } })
  assert.equal(created.status, 201)
  const pid = created.json.id
  const fixture = join(dataDir, 'fav.png')
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=1:duration=1', '-frames:v', '1', fixture])
  const upload = await call(`/api/projects/${pid}/media`, { method: 'POST', body: readFileSync(fixture), headers: { 'x-filename': 'Keep%20Me.png' } })
  assert.equal(upload.status, 201)
  const mid = upload.json.media.id
  assert.equal(upload.json.media.favorite, undefined)

  const star = await call(`/api/projects/${pid}/media/${mid}`, { method: 'PATCH', body: { favorite: true } })
  assert.equal(star.status, 200)
  assert.equal(star.json.media.favorite, true)
  const meta = JSON.parse(readFileSync(join(dataDir, 'media', pid, mid, 'meta.json'), 'utf8'))
  assert.equal(meta.favorite, true)

  const listed = await call(`/api/projects/${pid}`)
  assert.equal(listed.json.media.find((m) => m.id === mid).favorite, true)

  const unstar = await call(`/api/projects/${pid}/media/${mid}`, { method: 'PATCH', body: { favorite: false } })
  assert.equal(unstar.status, 200)
  assert.equal(unstar.json.media.favorite, false)
  assert.equal(JSON.parse(readFileSync(join(dataDir, 'media', pid, mid, 'meta.json'), 'utf8')).favorite, false)

  const bad = await call(`/api/projects/${pid}/media/${mid}`, { method: 'PATCH', body: { favorite: 'yes' } })
  assert.equal(bad.status, 400)
  const missing = await call(`/api/projects/${pid}/media/m_deadbeef`, { method: 'PATCH', body: { favorite: true } })
  assert.equal(missing.status, 404)
  const badId = await call(`/api/projects/${pid}/media/not-an-id`, { method: 'PATCH', body: { favorite: true } })
  assert.equal(badId.status, 404)
  // Wrong method on the media item stays a 404, not an accidental write.
  const post = await call(`/api/projects/${pid}/media/${mid}`, { method: 'POST', body: { favorite: true } })
  assert.equal(post.status, 404)
})

test('a 4K UHD 60 fps export renders through the engine end to end', { skip: skipAll }, async (t) => {
  const tools = await app.tools()
  if (!tools.ffmpeg || !tools.ffprobe) {
    t.skip('ffmpeg/ffprobe not available')
    return
  }
  const created = await call('/api/projects', { method: 'POST', body: { name: '4K60 Export Test' } })
  assert.equal(created.status, 201)
  const id = created.json.id
  // Keep the 3D scene and backdrop, drop the timed clips so the project can be half a second long.
  const trimmed = await call(`/api/projects/${id}/apply`, {
    method: 'POST',
    body: {
      ops: [
        { op: 'remove_clip', clip: 'c1' }, { op: 'remove_clip', clip: 'c2' }, { op: 'remove_clip', clip: 'c3' },
        { op: 'remove_clip', clip: 'c4' }, { op: 'remove_clip', clip: 'c5' },
        { op: 'set_project', duration_ms: 500, fps: 60, width: 3840, height: 2160, name: '4K60 Export Test' },
      ],
    },
  })
  assert.equal(trimmed.status, 200)
  const exp = await call(`/api/projects/${id}/export`, { method: 'POST', body: { height: 2160, fps: 60 } })
  assert.equal(exp.status, 202)
  assert.equal(exp.json.job.width, 3840)
  assert.equal(exp.json.job.height, 2160)
  assert.equal(exp.json.job.fps, 60)
  assert.equal(exp.json.job.frames, 30)
  let job = exp.json.job
  for (let i = 0; i < 300 && (job.status === 'preparing' || job.status === 'running'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 200))
    job = (await call(`/api/jobs/${job.id}`)).json.job
  }
  assert.equal(job.status, 'done', job.error || '4K60 export did not finish')
  assert.equal(job.width, 3840)
  assert.equal(job.height, 2160)
  assert.equal(job.fps, 60)
  assert.equal(job.frames, 30)
  assert.ok(job.bytes > 20_000, `unexpectedly small 4K60 file: ${job.bytes}`)
  assert.equal(job.mediaPlan.length, 0)
  const file = await call(job.url, { raw: true })
  assert.equal(file.status, 200)
  assert.equal(file.buffer.length, job.bytes)
  assert.match(file.headers.get('content-disposition'), /attachment; filename="4k60-export-test-3840x2160\.mp4"/)
  const exportedFile = app.jobs.get(job.id).file
  assert.equal(existsSync(exportedFile), true)
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', exportedFile], { encoding: 'utf8' }))
  const stream = probe.streams.find((s) => s.codec_type === 'video')
  assert.equal(stream.codec_name, 'h264')
  assert.equal(stream.width, 3840)
  assert.equal(stream.height, 2160)
  assert.equal(stream.r_frame_rate, '60/1')
  assert.ok(Math.abs(Number(probe.format.duration) - 0.5) < 0.05, `duration ${probe.format.duration}`)
})
