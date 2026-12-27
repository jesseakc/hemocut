// Hemocut studio app: mobile-first PWA front-end for the Hemocut Blood engine.
// The server + engine are authoritative; this module renders the live preview,
// edits the timeline, drives the OpenCode Go Director, and manages projects.
import { api, streamChat } from './api.js'
import { drawFrame, createImageCache, sampleClipPose, sampleObjectPose, clamp, clamp01, mediaUrlFor } from './render.js'

const $ = (sel, root = document) => root.querySelector(sel)
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel))

const MIN_CLIP_MS = 100
const MAX_DURATION_MS = 3_600_000
const ZOOMS = [16, 20, 24, 30, 36, 44, 52, 60, 72, 88, 104, 128, 160, 192, 256, 320]
const RES_PRESETS = [
  { w: 3840, h: 2160, label: '4K UHD · 3840×2160' },
  { w: 2560, h: 1440, label: 'QHD · 2560×1440' },
  { w: 1920, h: 1080, label: 'Full HD · 1920×1080' },
  { w: 1280, h: 720, label: 'HD · 1280×720' },
  { w: 1080, h: 1920, label: 'Vertical 9:16 · 1080×1920' },
  { w: 1080, h: 1080, label: 'Square · 1080×1080' },
]
const FPS_PRESETS = [24, 30, 60]
const EXPORT_HEIGHTS = [
  { h: 2160, label: '2160p · 4K UHD' },
  { h: 1440, label: '1440p · QHD' },
  { h: 1080, label: '1080p · Full HD' },
  { h: 720, label: '720p · HD' },
  { h: 540, label: '540p' },
  { h: 360, label: '360p' },
]
const EXPORT_FPS = [60, 30, 24, 12]
const CARD_PALETTES = [
  ['#1b0b32', '#43102f'],
  ['#06131f', '#12324a'],
  ['#1c1206', '#3d2a0e'],
  ['#0b1a14', '#143a2c'],
  ['#20101a', '#3a1f3f'],
]
const BOX_COLORS = ['#ffb547', '#57e6ff', '#ff3b5c', '#8b6cff', '#6ee7a8']

const state = {
  config: null,
  models: [],
  modelsSource: '',
  modelId: '',
  projects: [],
  projectId: null,
  project: null,
  summary: null,
  media: [],
  mediaFilter: 'all',
  lastServerJson: '',
  timeMs: 0,
  playing: false,
  loop: true,
  pxPerSec: 60,
  selection: null,
  tool: 'director',
  view: 'stage',
  undoStack: [],
  redoStack: [],
  dirty: false,
  saving: false,
  saveError: null,
  chat: {
    messages: [],
    streaming: false,
    abort: null,
    sessionId: null,
    attachFrame: true,
    usage: null,
    usageError: null,
    applying: null,
  },
  sheet: null,
  modal: null,
  exportJob: null,
  exportToken: 0,
  bootError: null,
}

// ---------- small utilities ----------

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const pad2 = (n) => String(n).padStart(2, '0')

function fmtTC(ms, fps) {
  const f = Math.max(1, Math.round(fps || 30))
  const totalFrames = Math.floor((Math.max(0, ms) * f) / 1000 + 1e-6)
  const ff = totalFrames % f
  const secs = Math.floor(totalFrames / f)
  const ss = secs % 60
  const mm = Math.floor(secs / 60)
  return `${pad2(mm)}:${pad2(ss)}:${pad2(ff)}`
}

function fmtSecs(ms) {
  const v = (Math.max(0, ms) / 1000).toFixed(1).replace(/\.0$/, '')
  return `${v}s`
}

function fmtRuler(ms) {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes)) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function fmtRelative(iso) {
  if (!iso) return ''
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ''
  const diff = Math.max(0, Date.now() - then)
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function trimNum(v, digits = 2) {
  return String(Number(Number(v).toFixed(digits)))
}

function uid(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`
}

function icon(name, cls = '') {
  return `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`
}

/** Keep 2D compositions in place when the project resolution changes: clip offsets and keys are pixels. */
function rescaleProject2D(project, sx, sy) {
  if (sx === 1 && sy === 1) return
  const round = (v) => Math.round(v * 1000) / 1000
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.kind === 'color') continue
      clip.x = round((clip.x || 0) * sx)
      clip.y = round((clip.y || 0) * sy)
      for (const k of clip.keyframes || []) {
        k.x = round((k.x || 0) * sx)
        k.y = round((k.y || 0) * sy)
      }
    }
  }
}

// ---------- project accessors ----------

function clipById(id) {
  const project = state.project
  if (!project || !id) return null
  for (let ti = 0; ti < project.tracks.length; ti++) {
    const track = project.tracks[ti]
    for (let ci = 0; ci < track.clips.length; ci++) {
      if (track.clips[ci].id === id) return { clip: track.clips[ci], track, ti, ci }
    }
  }
  return null
}

function objectById(id) {
  const project = state.project
  if (!project || !id) return null
  const objects = project.scene?.objects || []
  const oi = objects.findIndex((o) => o.id === id)
  return oi >= 0 ? { obj: objects[oi], oi } : null
}

function selectionExists() {
  if (!state.selection) return false
  return state.selection.type === 'clip' ? Boolean(clipById(state.selection.id)) : Boolean(objectById(state.selection.id))
}

function totalFramesOf(project) {
  return Math.max(1, Math.ceil((project.duration_ms * project.fps) / 1000))
}

function contentEnd(project) {
  let end = 0
  for (const track of project.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.start_ms + clip.dur_ms)
  }
  return Math.min(end, project.duration_ms)
}

function clipKindLabel(clip) {
  if (clip.kind === 'text') return (clip.text || clip.name || 'Text').replace(/\s+/g, ' ').slice(0, 20) || 'Text'
  if (clip.kind === 'color') return clip.name || 'Color card'
  return clip.name || (clip.kind === 'video' ? 'Video' : 'Image')
}

// ---------- toast ----------

let toastTimer = 0
function showToast(message, kind = 'info', duration = 3200) {
  const el = $('#toast')
  el.textContent = message
  el.dataset.kind = kind
  el.hidden = false
  requestAnimationFrame(() => el.classList.add('is-on'))
  clearTimeout(toastTimer)
  if (duration > 0) {
    toastTimer = setTimeout(() => {
      el.classList.remove('is-on')
      setTimeout(() => { el.hidden = true }, 220)
    }, duration)
  }
}
function toastError(err) {
  const message = typeof err === 'string' ? err : err?.message || 'Something went wrong'
  showToast(message, 'error', 4800)
}

// ---------- preview & playback ----------

const canvas = $('#preview')
const ctx = canvas.getContext('2d')
const images = createImageCache(() => scheduleRender())
let renderQueued = false

function scheduleRender() {
  if (renderQueued) return
  renderQueued = true
  requestAnimationFrame(() => {
    renderQueued = false
    drawPreview()
  })
}

function drawPreview() {
  if (!state.project) return
  drawFrame(ctx, state.project, state.timeMs, { projectId: state.projectId, getImage: images.get })
}

function applyAspect() {
  const p = state.project
  if (!p) return
  const w = 768
  const h = Math.max(2, 2 * Math.round((w * p.height) / p.width / 2))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  $('#monitor-wrap').style.aspectRatio = `${p.width} / ${p.height}`
  sizeStageForDesktop()
}

function sizeStageForDesktop() {
  const stage = $('#stage-view')
  if (!window.matchMedia('(min-width: 1100px)').matches || !state.project) {
    stage.style.width = ''
    return
  }
  const topbar = $('.topbar').offsetHeight
  const colWidth = $('#timeline-view').clientWidth || stage.clientWidth
  if (window.innerHeight <= 800) {
    // Short desktop windows scroll the page: keep a generous stage and a compact timeline below it.
    stage.style.width = `${Math.min(colWidth, 660)}px`
    return
  }
  const monitor = $('#monitor-wrap')
  // Chrome = everything in the stage card except the monitor canvas box.
  let chrome = 172
  if (monitor && monitor.offsetHeight > 40) {
    const mon = monitor.closest('.monitor')
    const measured = stage.offsetHeight - (mon ? mon.offsetHeight : monitor.offsetHeight)
    if (measured > 80 && measured < 320) chrome = measured
  }
  const p = state.project
  let rowsH = 24
  for (const t of p.tracks) rowsH += t.kind === 'overlay' ? 46 : 54
  const nObj = p.scene?.objects?.length || 0
  rowsH += nObj ? 6 + nObj * 16 : 42
  const timelineNeeded = rowsH + 54
  const targetTimeline = clamp(Math.max(Math.round(window.innerHeight * 0.34), timelineNeeded), 260, 620)
  const availCanvas = Math.max(180, window.innerHeight - topbar - 30 - 14 - targetTimeline - chrome)
  const ar = p.width / p.height
  const want = availCanvas * ar + 32
  stage.style.width = `${Math.min(colWidth, Math.max(360, want))}px`
}

function clampTime() {
  if (!state.project) return
  state.timeMs = clamp(state.timeMs, 0, Math.max(0, state.project.duration_ms - 1))
}

function setTime(ms, { keepLoop = true } = {}) {
  if (!state.project) return
  state.timeMs = clamp(Number(ms) || 0, 0, Math.max(0, state.project.duration_ms - 1))
  if (state.playing && keepLoop) {
    playAnchorTime = state.timeMs
    playAnchor = performance.now()
  }
  updateTransport()
  scheduleRender()
}

let playRaf = 0
let playAnchor = 0
let playAnchorTime = 0

function play() {
  if (!state.project || state.playing) return
  state.playing = true
  playAnchorTime = state.timeMs
  playAnchor = performance.now()
  updateTransport()
  playRaf = requestAnimationFrame(tickPlay)
}

function stop() {
  if (!state.playing) return
  state.playing = false
  cancelAnimationFrame(playRaf)
  updateTransport()
}

function togglePlay() {
  if (state.playing) stop()
  else play()
}

function tickPlay(now) {
  if (!state.playing || !state.project) return
  const dur = state.project.duration_ms
  let t = playAnchorTime + (now - playAnchor)
  if (t >= dur) {
    if (state.loop) {
      playAnchor = now
      playAnchorTime = 0
      t = 0
    } else {
      stop()
      setTime(dur - 1)
      return
    }
  }
  state.timeMs = t
  drawPreview()
  updateTransport()
  autoScrollPlayhead()
  playRaf = requestAnimationFrame(tickPlay)
}

function stepFrame(delta) {
  if (!state.project) return
  if (state.playing) stop()
  const fps = state.project.fps
  const frame = Math.round((state.timeMs * fps) / 1000)
  const next = clamp(frame + delta, 0, totalFramesOf(state.project) - 1)
  setTime(Math.round((next * 1000) / fps))
}

function autoScrollPlayhead() {
  if (window.matchMedia('(min-width: 1100px)').matches || state.view === 'timeline') {
    ensurePlayheadVisible(true)
  }
}

function labelWidth() {
  return window.matchMedia('(min-width: 1100px)').matches ? 84 : 70
}

function ensurePlayheadVisible(onlyIfOutside) {
  const scroller = $('#timeline-scroll')
  if (!scroller) return
  const px = (state.timeMs * state.pxPerSec) / 1000
  const lw = labelWidth()
  const left = scroller.scrollLeft + lw + 12
  const right = scroller.scrollLeft + scroller.clientWidth - 30
  if (px < left || px > right) {
    if (onlyIfOutside || !state.playing) {
      scroller.scrollLeft = Math.max(0, px - (scroller.clientWidth - lw) * 0.38)
    }
  }
}

function updateStageStats(p) {
  const el = (id, text) => { const n = document.getElementById(id); if (n) n.textContent = text }
  el('stat-duration', fmtSecs(p.duration_ms))
  el('stat-runtime', `${p.width}×${p.height}`)
  const clips = p.tracks.reduce((n, t) => n + (t.clips?.length || 0), 0)
  const objs = p.scene?.objects?.length || 0
  el('stat-layers', `${p.tracks.length} track${p.tracks.length === 1 ? '' : 's'}`)
  el('stat-layers-sub', `${clips} clip${clips === 1 ? '' : 's'} · ${objs} 3D`)
  el('stat-engine', state.config?.engine?.available ? `v${state.config.engine.version}` : 'offline')
}

function updateTransport() {
  const p = state.project
  if (!p) return
  const dur = p.duration_ms
  const t = clamp(state.timeMs, 0, Math.max(0, dur - 1))
  $('#tc-current').textContent = fmtTC(t, p.fps)
  $('#tc-total').textContent = fmtTC(Math.max(0, dur - 1), p.fps)
  const scrub = $('#scrub')
  scrub.max = String(Math.max(0, dur - 1))
  scrub.value = String(Math.round(t))
  scrub.style.setProperty('--p', `${clamp01(t / Math.max(1, dur - 1)) * 100}%`)
  const playBtn = $('#btn-play')
  playBtn.classList.toggle('is-playing', state.playing)
  playBtn.setAttribute('aria-label', state.playing ? 'Pause' : 'Play')
  $('#play-icon').innerHTML = `<use href="#i-${state.playing ? 'pause' : 'play'}"/>`
  $('#stage-dims').textContent = `${p.width}×${p.height} · ${p.fps} FPS`
  $('#stage-fps').textContent = `${p.fps} FPS`
  updateStageStats(p)
  const playhead = $('#playhead')
  const px = (t * state.pxPerSec) / 1000
  const lw = $('#timeline-inner') ? parseFloat(getComputedStyle($('#timeline-inner')).getPropertyValue('--label-w')) || 66 : 66
  playhead.style.transform = `translateX(${lw + px}px)`
}

// ---------- undo / save ----------

let gestureSnapshot = null
let gestureDirty = false
let saveTimer = 0

function pushUndo(snapshot = JSON.stringify(state.project)) {
  if (!snapshot) return
  state.undoStack.push(snapshot)
  if (state.undoStack.length > 40) state.undoStack.shift()
  state.redoStack.length = 0
  updateUndoButtons()
}

function beginGesture() {
  if (gestureSnapshot === null && state.project) gestureSnapshot = JSON.stringify(state.project)
}

function cancelGestureSnapshot() {
  gestureSnapshot = null
  gestureDirty = false
}

function commitLocalGesture(delay = 0, { timeline = true } = {}) {
  if (gestureSnapshot === null || !gestureDirty) {
    cancelGestureSnapshot()
    return
  }
  const snap = gestureSnapshot
  gestureSnapshot = null
  gestureDirty = false
  pushUndo(snap)
  state.dirty = true
  if (timeline) updateTimeline()
  updateTransport()
  scheduleSave(delay)
}

function updateUndoButtons() {
  $('#btn-undo').disabled = state.undoStack.length === 0
  $('#btn-redo').disabled = state.redoStack.length === 0
}

function updateSaveState() {
  const el = $('#save-state')
  const text = $('#save-text')
  let status = 'saved'
  let label = 'Saved'
  if (state.saveError) {
    status = 'error'
    label = 'Not saved'
  } else if (state.saving) {
    status = 'saving'
    label = 'Saving…'
  } else if (state.dirty) {
    status = 'dirty'
    label = 'Unsaved'
  }
  el.dataset.state = status
  text.textContent = label
  el.title = state.saveError || label
}

function cancelSaveTimer() {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = 0
  }
}

function scheduleSave(delay = 350) {
  if (!state.projectId || !state.project) return
  state.dirty = true
  state.saveError = null
  cancelSaveTimer()
  updateSaveState()
  saveTimer = setTimeout(() => {
    saveTimer = 0
    saveNow().catch(() => {})
  }, delay)
}

function adoptServerProject(project, summary) {
  state.project = project
  state.lastServerJson = JSON.stringify(project)
  if (state.selection && !selectionExists()) state.selection = null
  clampTime()
}

async function saveNow() {
  if (!state.projectId || !state.project) return
  cancelSaveTimer()
  const projectId = state.projectId
  const sentProject = state.project
  const sentJson = JSON.stringify(sentProject)
  state.saving = true
  updateSaveState()
  try {
    const res = await api.saveProject(projectId, sentProject)
    if (state.projectId !== projectId) return
    state.saving = false
    state.summary = res.summary
    if (Array.isArray(res.media)) state.media = res.media
    state.lastServerJson = sentJson
    const currentJson = JSON.stringify(state.project)
    if (gestureSnapshot === null && currentJson === sentJson) {
      state.project = res.project
      state.dirty = false
      state.saveError = null
    } else if (currentJson !== sentJson) {
      state.dirty = true
      scheduleSave(300)
    } else {
      state.dirty = false
    }
    updateSaveState()
    updateTimelineMetaOnly()
    updateTransport()
  } catch (err) {
    if (state.projectId !== projectId) return
    state.saving = false
    state.saveError = err?.message || 'Save failed'
    const rollback = state.lastServerJson || gestureSnapshot
    gestureSnapshot = null
    gestureDirty = false
    if (rollback) {
      try { state.project = JSON.parse(rollback) } catch {}
      if (state.selection && !selectionExists()) state.selection = null
      clampTime()
    }
    state.dirty = false
    updateSaveState()
    toastError(`Could not save: ${state.saveError}`)
    refreshAfterProjectChange({ inspector: false })
  }
}

async function undo() {
  if (!state.undoStack.length || !state.project || gestureSnapshot !== null) return
  if (state.playing) stop()
  const current = JSON.stringify(state.project)
  const snap = state.undoStack.pop()
  state.redoStack.push(current)
  state.project = JSON.parse(snap)
  if (state.selection && !selectionExists()) state.selection = null
  state.timeMs = clamp(state.timeMs, 0, Math.max(0, state.project.duration_ms - 1))
  state.dirty = true
  updateUndoButtons()
  refreshAfterProjectChange({ inspector: true })
  scheduleSave(0)
}

async function redo() {
  if (!state.redoStack.length || !state.project || gestureSnapshot !== null) return
  if (state.playing) stop()
  const current = JSON.stringify(state.project)
  const snap = state.redoStack.pop()
  state.undoStack.push(current)
  state.project = JSON.parse(snap)
  if (state.selection && !selectionExists()) state.selection = null
  state.timeMs = clamp(state.timeMs, 0, Math.max(0, state.project.duration_ms - 1))
  state.dirty = true
  updateUndoButtons()
  refreshAfterProjectChange({ inspector: true })
  scheduleSave(0)
}

// ---------- server edit ops ----------

async function applyOps(ops, { before = undefined, select = undefined, showError = true, refreshInspector: wantInspector = true } = {}) {
  if (!state.projectId || !state.project) return { ok: false, error: new Error('No project open') }
  const snapshot = before ?? gestureSnapshot ?? JSON.stringify(state.project)
  try {
    const res = await api.applyOps(state.projectId, ops)
    pushUndo(snapshot)
    gestureSnapshot = null
    gestureDirty = false
    cancelSaveTimer()
    state.project = res.project
    state.lastServerJson = JSON.stringify(res.project)
    state.summary = res.summary
    state.dirty = false
    state.saveError = null
    if (select) state.selection = select
    if (state.selection && !selectionExists()) state.selection = null
    clampTime()
    refreshAfterProjectChange({ inspector: wantInspector })
    return { ok: true, project: res.project, summary: res.summary }
  } catch (err) {
    if (before !== undefined || gestureSnapshot !== null) {
      state.project = JSON.parse(snapshot)
      gestureSnapshot = null
      gestureDirty = false
      if (state.selection && !selectionExists()) state.selection = null
      clampTime()
      refreshAfterProjectChange({ inspector: wantInspector })
    }
    if (showError) toastError(err)
    return { ok: false, error: err }
  }
}

function refreshAfterProjectChange({ inspector = true } = {}) {
  updateHeader()
  updateTransport()
  updateTimeline()
  updateScenePanel()
  updateMediaPanel()
  updateUndoButtons()
  updateSaveState()
  scheduleRender()
  if (inspector) refreshInspector()
}

function updateHeader() {
  if (!state.project) return
  $('#project-name').textContent = state.project.name || 'Untitled'
  document.title = `${state.project.name || 'Untitled'} — Hemocut`
}

function updateTimelineMetaOnly() {
  const s = state.summary
  if (!s) return
  $('#timeline-meta').textContent = `${s.tracks} tracks · ${s.clips} clips · ${s.objects} 3D`
  $('#timeline-ends').textContent = `END ${fmtSecs(s.duration_ms)}`
}

// ---------- timeline rendering ----------

function clipBackground(clip) {
  if (clip.kind === 'color') {
    return `background: linear-gradient(135deg, ${esc(clip.color)}, ${esc(clip.color2)});`
  }
  if ((clip.kind === 'image' || clip.kind === 'video') && clip.src && state.projectId) {
    const url = `/api/projects/${encodeURIComponent(state.projectId)}/media/${encodeURIComponent(clip.src)}/poster.jpg`
    return `background-image: url('${url}');`
  }
  return ''
}

function renderClipHtml(clip, selected) {
  const pps = state.pxPerSec
  const pxPerMs = pps / 1000
  const left = clip.start_ms * pxPerMs
  const width = Math.max(10, clip.dur_ms * pxPerMs)
  const label = clipKindLabel(clip)
  const sub = `${fmtSecs(clip.start_ms)} – ${fmtSecs(clip.start_ms + clip.dur_ms)}`
  const iconName = clip.kind === 'text' ? 'text' : clip.kind === 'color' ? 'film' : clip.kind === 'video' ? 'film' : 'image'
  let kfs = ''
  if (clip.keyframes?.length) {
    const marks = clip.keyframes
      .map((k) => {
        const x = clamp(k.t_ms * pxPerMs, 4, Math.max(4, width - 4))
        return `<span class="kf" style="left:${x.toFixed(1)}px"></span>`
      })
      .join('')
    kfs = `<div class="clip-kfs">${marks}</div>`
  }
  return `<div class="clip kind-${esc(clip.kind)}${selected ? ' is-selected' : ''}" data-clip-id="${esc(clip.id)}" role="button" tabindex="0" aria-label="${esc(label)} on ${esc(sub)}" style="left:${left.toFixed(1)}px;width:${width.toFixed(1)}px;${clipBackground(clip)}">
    <span class="trim l" data-edge="l"></span><span class="trim r" data-edge="r"></span>
    <div class="clip-label">${icon(iconName)}<span class="clip-name">${esc(label)}</span></div>
    <div class="clip-sub">${esc(sub)}</div>${kfs}
  </div>`
}

function renderObjectBarHtml(obj, selected, index) {
  const project = state.project
  const pxPerMs = state.pxPerSec / 1000
  const start = clamp(obj.start_ms, 0, project.duration_ms)
  const end = clamp(obj.start_ms + obj.dur_ms, 0, project.duration_ms)
  const left = start * pxPerMs
  const width = Math.max(18, (end - start) * pxPerMs)
  if (end <= start) return ''
  const top = 4 + (index || 0) * 16
  return `<div class="obj-bar${selected ? ' is-selected' : ''}" data-object-id="${esc(obj.id)}" role="button" tabindex="0" title="Inspect ${esc(obj.name || obj.id)}" style="left:${left.toFixed(1)}px;width:${width.toFixed(1)}px;top:${top}px">
    <span class="obj-dot" style="background:${esc(obj.color)}"></span>${icon(obj.kind === 'plane' ? 'plane' : 'cube')}<span>${esc(obj.name || obj.id)}</span>
  </div>`
}

function renderRulerHtml(durationMs) {
  const pps = state.pxPerSec
  const pxPerMs = pps / 1000
  const steps = [1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000]
  let step = steps[steps.length - 1]
  for (const s of steps) {
    if (s * pxPerMs >= 62) { step = s; break }
  }
  const minor = step / 5
  const span = Math.max(durationMs, (durationMs * 1.05)) + step
  const out = []
  const maxTicks = 900
  let count = 0
  for (let t = 0; t <= span && count < maxTicks; t += minor) {
    const x = t * pxPerMs
    const major = Math.abs(t / step - Math.round(t / step)) < 1e-6
    out.push(`<span class="tick${major ? ' major' : ''}" style="left:${x.toFixed(1)}px"></span>`)
    if (major) out.push(`<span class="tick-label${t === 0 ? ' first' : ''}" style="left:${x.toFixed(1)}px">${fmtRuler(t)}</span>`)
    count++
  }
  return out.join('')
}

function updateTimeline() {
  const project = state.project
  if (!project) return
  const pps = state.pxPerSec
  const pxPerMs = pps / 1000
  const laneW = Math.max(project.duration_ms * pxPerMs + 140, 300)
  const inner = $('#timeline-inner')
  inner.style.width = `${labelWidth() + laneW + 2}px`

  const ruler = $('#ruler')
  ruler.style.width = `${laneW}px`
  ruler.innerHTML = renderRulerHtml(project.duration_ms)

  const sel = state.selection
  const rows = []
  const overlayTracks = project.tracks.filter((t) => t.kind === 'overlay').reverse()
  const videoTracks = project.tracks.filter((t) => t.kind !== 'overlay').reverse()
  const objects = project.scene?.objects || []

  const trackRow = (track, cls, ic) => {
    const clips = [...(track.clips || [])].sort((a, b) => a.start_ms - b.start_ms)
    const body = clips.length
      ? clips.map((c) => renderClipHtml(c, sel && sel.type === 'clip' && sel.id === c.id)).join('')
      : `<span class="lane-empty">Empty ${esc(track.kind)} track · use Add</span>`
    const kindWord = track.kind === 'overlay' ? 'text' : 'video'
    return `<div class="track-row ${cls}" data-track-id="${esc(track.id)}">
      <div class="row-label"><span class="tname">${esc(track.name || track.id)}</span><span class="tkind ticon">${icon(ic)}${esc(kindWord)}</span></div>
      <div class="lane" data-track="${esc(track.id)}" style="width:${laneW}px">${body}</div>
    </div>`
  }

  for (const track of overlayTracks) rows.push(trackRow(track, 'is-overlay', 'text'))

  const sceneBody = objects.length
    ? objects.map((o, i) => renderObjectBarHtml(o, sel && sel.type === 'object' && sel.id === o.id, i)).join('')
    : `<span class="lane-empty">No 3D objects · add one from Scene</span>`
  const sceneH = objects.length ? 6 + objects.length * 16 : 42
  rows.push(`<div class="track-row is-scene" style="--h:${sceneH}px">
    <div class="row-label"><span class="tname">3D layer</span><span class="tkind ticon">${icon('cube')}${objects.length} obj</span></div>
    <div class="lane" data-scene-lane="1" style="width:${laneW}px">${sceneBody}</div>
  </div>`)

  for (const track of videoTracks) rows.push(trackRow(track, '', 'film'))
  $('#tracks').innerHTML = rows.join('')

  const clipCount = project.tracks.reduce((n, t) => n + (t.clips?.length || 0), 0)
  $('#timeline-meta').textContent = `${project.tracks.length} tracks · ${clipCount} clips · ${objects.length} 3D`
  $('#timeline-ends').textContent = `END ${fmtSecs(project.duration_ms)}`
  $('#btn-delete').disabled = !state.selection
  updateTransport()
}

function setZoom(next) {
  const pps = clamp(next, 16, 320)
  if (pps === state.pxPerSec) return
  state.pxPerSec = pps
  updateTimeline()
  ensurePlayheadVisible(true)
}

function zoomStep(dir) {
  const idx = ZOOMS.findIndex((z) => z >= state.pxPerSec - 0.5)
  const base = idx < 0 ? ZOOMS.length - 1 : idx
  setZoom(ZOOMS[clamp(base + dir, 0, ZOOMS.length - 1)])
}

// timeline pointer interactions
let drag = null
let seekDrag = null

function timeFromEvent(clientX, laneEl) {
  const rect = laneEl.getBoundingClientRect()
  const t = (clientX - rect.left) / (state.pxPerSec / 1000)
  return clamp(t, 0, Math.max(0, state.project.duration_ms - 1))
}

function snapToFrame(ms) {
  const fps = state.project.fps
  return Math.round(Math.round((ms * fps) / 1000) * (1000 / fps))
}

function onTimelinePointerDown(e) {
  if (!state.project) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  const target = e.target
  const objEl = target.closest('.obj-bar')
  if (objEl) {
    selectObject(objEl.dataset.objectId, { open: true })
    return
  }
  const clipEl = target.closest('.clip')
  const lane = target.closest('.lane')
  const ruler = target.closest('.ruler')

  if (clipEl) {
    const id = clipEl.dataset.clipId
    const info = clipById(id)
    if (!info) return
    const rect = clipEl.getBoundingClientRect()
    const localX = e.clientX - rect.left
    const trimEl = target.closest('.trim')
    let mode = 'move'
    if (trimEl) mode = trimEl.dataset.edge === 'l' ? 'trim-l' : 'trim-r'
    else if (localX <= 8 && rect.width > 20) mode = 'trim-l'
    else if (localX >= rect.width - 8 && rect.width > 20) mode = 'trim-r'
    drag = {
      pointerId: e.pointerId,
      mode,
      id,
      clipEl,
      startX: e.clientX,
      startY: e.clientY,
      origStart: info.clip.start_ms,
      origDur: info.clip.dur_ms,
      origTrim: info.clip.trim_in_ms || 0,
      origKeys: structuredClone(info.clip.keyframes || []),
      origKind: info.clip.kind,
      snapshot: JSON.stringify(state.project),
      moved: false,
      newStart: info.clip.start_ms,
      newDur: info.clip.dur_ms,
    }
    if (state.playing) stop()
    window.addEventListener('pointermove', onDragMove, { passive: false })
    window.addEventListener('pointerup', onDragEnd)
    window.addEventListener('pointercancel', onDragCancel)
    return
  }

  if (ruler) {
    seekDrag = { lane: ruler, pointerId: e.pointerId }
    setTime(snapToFrame(timeFromEvent(e.clientX, ruler)))
    window.addEventListener('pointermove', onSeekMove)
    window.addEventListener('pointerup', onSeekEnd)
    window.addEventListener('pointercancel', onSeekEnd)
    return
  }

  if (lane) {
    if (!target.closest('.clip')) {
      // clicking empty timeline space deselects
      if (state.selection) {
        state.selection = null
        updateTimeline()
        updateScenePanel()
      }
    }
    seekDrag = { lane, pointerId: e.pointerId }
    setTime(snapToFrame(timeFromEvent(e.clientX, lane)))
    window.addEventListener('pointermove', onSeekMove)
    window.addEventListener('pointerup', onSeekEnd)
    window.addEventListener('pointercancel', onSeekEnd)
  }
}

function onDragMove(e) {
  if (!drag) return
  const dx = e.clientX - drag.startX
  const dy = e.clientY - drag.startY
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 6) return
    drag.moved = true
    if (state.playing) stop()
    // select the dragged clip visually without opening the inspector
    state.selection = { type: 'clip', id: drag.id }
    for (const el of $$('#tracks .clip.is-selected')) el.classList.remove('is-selected')
    drag.clipEl.classList.add('is-selected')
    drag.clipEl.classList.add('is-dragging')
    $('#btn-delete').disabled = false
  }
  e.preventDefault?.()
  const pxPerMs = state.pxPerSec / 1000
  const project = state.project
  const leftPx = drag.origStart * pxPerMs
  if (drag.mode === 'move') {
    const raw = drag.origStart + dx / pxPerMs
    let next = snapToFrame(clamp(raw, 0, project.duration_ms - drag.origDur))
    next = clamp(next, 0, Math.max(0, project.duration_ms - drag.origDur))
    drag.newStart = Math.round(next)
    drag.clipEl.style.left = `${drag.newStart * pxPerMs}px`
  } else if (drag.mode === 'trim-l') {
    const end = drag.origStart + drag.origDur
    let next = snapToFrame(clamp(drag.origStart + dx / pxPerMs, 0, end - MIN_CLIP_MS))
    next = clamp(next, 0, end - MIN_CLIP_MS)
    drag.newStart = Math.round(next)
    drag.newDur = Math.round(end - next)
    drag.clipEl.style.left = `${drag.newStart * pxPerMs}px`
    drag.clipEl.style.width = `${Math.max(10, drag.newDur * pxPerMs)}px`
  } else {
    const maxDur = Math.max(MIN_CLIP_MS, project.duration_ms - drag.origStart)
    let next = snapToFrame(clamp(drag.origDur + dx / pxPerMs, MIN_CLIP_MS, maxDur))
    next = clamp(next, MIN_CLIP_MS, maxDur)
    drag.newDur = Math.round(next)
    drag.clipEl.style.width = `${Math.max(10, drag.newDur * pxPerMs)}px`
  }
  void leftPx
}

function finishDragCleanup() {
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', onDragEnd)
  window.removeEventListener('pointercancel', onDragCancel)
  const d = drag
  drag = null
  return d
}

function onDragCancel() {
  const d = finishDragCleanup()
  if (!d) return
  if (d.moved) {
    state.project = JSON.parse(d.snapshot)
    state.selection = selectionExists() ? state.selection : null
    updateTimeline()
    updateTransport()
    scheduleRender()
  }
}

function onDragEnd(e) {
  const d = finishDragCleanup()
  if (!d) return
  if (!d.moved) {
    selectClip(d.id, { open: true })
    return
  }
  const info = clipById(d.id)
  if (!info) return
  const project = state.project
  const clip = info.clip
  // Drop onto another compatible track when released over a different lane.
  let targetTrack = info.track
  let movedTrack = false
  const under = document.elementFromPoint(e.clientX, e.clientY)
  const laneEl = under?.closest?.('.lane')
  if (laneEl && laneEl.dataset.track && laneEl.dataset.track !== info.track.id) {
    const candidate = project.tracks.find((t) => t.id === laneEl.dataset.track)
    const fits = candidate && (candidate.kind === 'overlay') === (clip.kind === 'text')
    if (fits) {
      targetTrack = candidate
      movedTrack = true
    }
  }
  const proposedStart = d.mode === 'move' ? clamp(d.newStart, 0, Math.max(0, project.duration_ms - d.origDur)) : d.mode === 'trim-l' ? d.newStart : d.origStart
  const proposedDur = d.mode === 'trim-l' || d.mode === 'trim-r' ? d.newDur : d.origDur
  if (trackClash(targetTrack, d.id, proposedStart, proposedDur)) {
    state.project = JSON.parse(d.snapshot)
    state.selection = { type: 'clip', id: d.id }
    updateTimeline()
    updateTransport()
    updateScenePanel()
    scheduleRender()
    showToast('Clips cannot overlap on the same track — drop it on another track or leave a gap', 'info', 3800)
    return
  }
  gestureSnapshot = d.snapshot
  gestureDirty = true
  if (d.mode === 'move') {
    clip.start_ms = proposedStart
  } else if (d.mode === 'trim-l') {
    const delta = d.newStart - d.origStart
    clip.start_ms = d.newStart
    clip.dur_ms = d.newDur
    if (clip.kind === 'video') clip.trim_in_ms = Math.max(0, d.origTrim + delta)
    clip.keyframes = d.origKeys.filter((k) => k.t_ms >= delta).map((k) => ({ ...k, t_ms: k.t_ms - delta }))
  } else {
    clip.dur_ms = d.newDur
    clip.keyframes = d.origKeys.filter((k) => k.t_ms <= d.newDur)
  }
  if (movedTrack) {
    info.track.clips.splice(info.ci, 1)
    targetTrack.clips.push(clip)
  }
  state.selection = { type: 'clip', id: d.id }
  commitLocalGesture(0, { timeline: true })
  refreshInspector()
  scheduleRender()
  void movedTrack
}

function onSeekMove(e) {
  if (!seekDrag || !state.project) return
  setTime(snapToFrame(timeFromEvent(e.clientX, seekDrag.lane)))
}

function onSeekEnd() {
  seekDrag = null
  window.removeEventListener('pointermove', onSeekMove)
  window.removeEventListener('pointerup', onSeekEnd)
  window.removeEventListener('pointercancel', onSeekEnd)
}

function onPlayheadPointerDown(e) {
  if (!state.project) return
  const ruler = $('#ruler')
  seekDrag = { lane: ruler }
  setTime(snapToFrame(timeFromEvent(e.clientX, ruler)))
  window.addEventListener('pointermove', onSeekMove)
  window.addEventListener('pointerup', onSeekEnd)
  window.addEventListener('pointercancel', onSeekEnd)
}

function onTracksKeydown(e) {
  if (e.key !== 'Enter' && e.key !== ' ') return
  const clipEl = e.target.closest('.clip')
  const objEl = e.target.closest('.obj-bar')
  if (clipEl) {
    e.preventDefault()
    selectClip(clipEl.dataset.clipId, { open: true })
  } else if (objEl) {
    e.preventDefault()
    selectObject(objEl.dataset.objectId, { open: true })
  }
}

// ---------- selection ----------

function selectClip(id, { open = false } = {}) {
  if (!clipById(id)) return
  state.selection = { type: 'clip', id }
  updateTimeline()
  if (open) openInspector({ type: 'clip', id })
}

function selectObject(id, { open = false } = {}) {
  if (!objectById(id)) return
  state.selection = { type: 'object', id }
  updateTimeline()
  updateScenePanel()
  if (open) openInspector({ type: 'object', id })
}

function clearSelection() {
  state.selection = null
  updateTimeline()
  updateScenePanel()
}

function openInspector(target) {
  if (!target || !target.id) return
  state.selection = { type: target.type, id: target.id }
  state.sheet = { type: 'inspector', target: { type: target.type, id: target.id } }
  renderInspector()
  updateTimeline()
  updateScenePanel()
}

// ---------- project structure actions ----------

function findOrCreateFreeTrack(kind, start, dur, ops) {
  const targetKind = kind === 'overlay' ? 'overlay' : 'video'
  const tracks = state.project.tracks.filter((t) => t.kind === targetKind)
  for (const t of tracks) {
    const clash = t.clips.some((c) => start < c.start_ms + c.dur_ms && c.start_ms < start + dur)
    if (!clash) return t.id
  }
  const id = uid('t')
  const n = tracks.length + 1
  ops.push({ op: 'add_track', kind: targetKind, id, name: targetKind === 'overlay' ? `Titles ${n}` : `Footage ${n}` })
  return id
}

function trackClash(track, excludeClipId, start, dur) {
  return track.clips.some((c) => c.id !== excludeClipId && start < c.start_ms + c.dur_ms && c.start_ms < start + dur)
}

async function addText() {
  const ops = []
  const id = uid('c')
  const p = state.project
  const start = Math.round(clamp(state.timeMs, 0, Math.max(0, p.duration_ms - 1)))
  const dur = 2500
  const trackId = findOrCreateFreeTrack('overlay', start, dur, ops)
  const y = -Math.round(p.height * 0.17)
  const scale = 5
  const fade = Math.min(350, Math.round(dur / 4))
  ops.push(
    { op: 'add_clip', track: trackId, kind: 'text', id, name: 'Title', text: 'YOUR TITLE', color: '#ffffff', at_ms: start, dur_ms: dur, x: 0, y, scale },
    { op: 'key_clip', clip: id, at_ms: start, x: 0, y, scale, opacity: 0 },
    { op: 'key_clip', clip: id, at_ms: start + fade, x: 0, y, scale, opacity: 1 },
    { op: 'key_clip', clip: id, at_ms: start + dur - fade, x: 0, y, scale, opacity: 1 },
    { op: 'key_clip', clip: id, at_ms: start + dur, x: 0, y, scale, opacity: 0 },
  )
  const res = await applyOps(ops, { select: { type: 'clip', id } })
  if (res.ok) {
    setTime(start)
    openInspector({ type: 'clip', id })
  }
}

async function addColorCard() {
  const ops = []
  const id = uid('c')
  const palette = CARD_PALETTES[Math.floor(Math.random() * CARD_PALETTES.length)]
  const start = Math.round(clamp(state.timeMs, 0, Math.max(0, state.project.duration_ms - 1)))
  const trackId = findOrCreateFreeTrack('video', start, 3000, ops)
  ops.push({ op: 'add_clip', track: trackId, kind: 'color', id, name: 'Color card', color: palette[0], color2: palette[1], at_ms: start, dur_ms: 3000 })
  const res = await applyOps(ops, { select: { type: 'clip', id } })
  if (res.ok) {
    ensurePlayheadVisible(true)
    showToast('Color card added at playhead', 'ok')
  }
}

async function addMediaClip(media, { open = false } = {}) {
  if (!media) return
  const ops = []
  const id = uid('c')
  const at = Math.round(clamp(state.timeMs, 0, Math.max(0, state.project.duration_ms - 1)))
  const dur = media.kind === 'video' ? Math.max(300, media.durationMs) : 3000
  const trackId = findOrCreateFreeTrack('video', at, dur, ops)
  ops.push({
    op: 'add_clip',
    track: trackId,
    kind: media.kind,
    id,
    name: media.name,
    at_ms: at,
    dur_ms: dur,
    src: media.id,
    src_kind: media.kind,
    src_w: media.width,
    src_h: media.height,
    src_fps: media.kind === 'video' ? media.fps : 0,
    src_frames: media.frames,
  })
  const res = await applyOps(ops, { select: { type: 'clip', id }, refreshInspector: open })
  if (res.ok) {
    if (open) openInspector({ type: 'clip', id })
    showToast(`${media.kind === 'video' ? 'Video' : 'Image'} added at playhead`, 'ok')
  }
}

async function addBox() {
  const id = uid('o')
  const color = BOX_COLORS[Math.floor(Math.random() * BOX_COLORS.length)]
  const res = await applyOps([{ op: 'add_object', kind: 'box', id, name: 'Box', x: 0, y: 0, z: 0, sx: 1.2, sy: 1.2, sz: 1.2, rx: 12, ry: 24, color }], { select: { type: 'object', id } })
  if (res.ok) openInspector({ type: 'object', id })
}

async function addPlane() {
  const id = uid('o')
  const res = await applyOps([{ op: 'add_object', kind: 'plane', id, name: 'Plane', x: 0, y: -1.3, z: 0, rx: -90, ry: 0, sx: 6, sy: 4.5, sz: 1, color: '#3b2a6b' }], { select: { type: 'object', id } })
  if (res.ok) openInspector({ type: 'object', id })
}

async function addTrack(kind) {
  const n = state.project.tracks.filter((t) => t.kind === kind).length + 1
  const res = await applyOps([{ op: 'add_track', kind, name: kind === 'overlay' ? `Titles ${n}` : `Footage ${n}` }])
  if (res.ok) showToast(`${kind === 'overlay' ? 'Overlay' : 'Video'} track added`, 'ok')
}

async function deleteSelection() {
  const sel = state.selection
  if (!sel) return
  if (sel.type === 'clip') {
    const res = await applyOps([{ op: 'remove_clip', clip: sel.id }], { refreshInspector: false })
    if (res.ok) {
      state.selection = null
      closeSheetIfInspector()
      refreshAfterProjectChange({ inspector: false })
      showToast('Clip deleted', 'ok')
    }
  } else {
    const res = await applyOps([{ op: 'remove_object', object: sel.id }], { refreshInspector: false })
    if (res.ok) {
      state.selection = null
      closeSheetIfInspector()
      refreshAfterProjectChange({ inspector: false })
      showToast('3D object removed', 'ok')
    }
  }
}

function duplicateSelection() {
  const sel = state.selection
  if (!sel || !state.project) return
  const next = structuredClone(state.project)
  if (sel.type === 'clip') {
    const found = clipById(sel.id)
    if (!found) return
    pushUndo()
    const sourceTrack = next.tracks[found.ti]
    const copy = structuredClone(sourceTrack.clips[found.ci])
    copy.id = uid('c')
    copy.name = `${copy.name || clipKindLabel(copy)} copy`
    let start = copy.start_ms + copy.dur_ms
    let target = sourceTrack
    if (trackClash(sourceTrack, null, start, copy.dur_ms)) {
      // No room after the original: drop the copy on a fresh track at the same time.
      start = copy.start_ms
      target = { id: uid('t'), name: `${sourceTrack.name || (sourceTrack.kind === 'overlay' ? 'Titles' : 'Footage')} copy`, kind: sourceTrack.kind, clips: [] }
      next.tracks.push(target)
    }
    copy.start_ms = start
    const end = start + copy.dur_ms
    if (end > next.duration_ms) next.duration_ms = Math.min(MAX_DURATION_MS, end)
    target.clips.push(copy)
    state.project = next
    state.selection = { type: 'clip', id: copy.id }
  } else {
    const found = objectById(sel.id)
    if (!found) return
    pushUndo()
    const copy = structuredClone(next.scene.objects[found.oi])
    copy.id = uid('o')
    copy.name = `${copy.name || 'Object'} copy`
    copy.x = (copy.x || 0) + 0.4
    next.scene.objects.push(copy)
    state.project = next
    state.selection = { type: 'object', id: copy.id }
  }
  state.dirty = true
  refreshAfterProjectChange({ inspector: true })
  scheduleSave(0)
  showToast('Duplicated', 'ok')
}

async function splitAtPlayhead() {
  if (!state.project) return
  const t = Math.round(state.timeMs)
  let target = null
  if (state.selection?.type === 'clip') {
    const found = clipById(state.selection.id)
    if (found && t > found.clip.start_ms && t < found.clip.start_ms + found.clip.dur_ms) target = found.clip
  }
  if (!target) {
    for (let ti = state.project.tracks.length - 1; ti >= 0 && !target; ti--) {
      for (const clip of state.project.tracks[ti].clips) {
        if (t > clip.start_ms && t < clip.start_ms + clip.dur_ms) {
          if (!target || clip.start_ms > target.start_ms) target = clip
        }
      }
    }
  }
  if (!target) {
    showToast('Move the playhead inside a clip to split it', 'info')
    return
  }
  const oldId = target.id
  const res = await applyOps([{ op: 'split_clip', clip: oldId, at_ms: t }], { refreshInspector: false })
  if (!res.ok) return
  // find the right-hand clip: same track as old clip, start at t, id != oldId
  let right = null
  for (const track of res.project.tracks) {
    for (const clip of track.clips) {
      if (clip.id !== oldId && clip.start_ms === t && track.clips.some((c) => c.id === oldId)) right = clip
    }
  }
  if (right) selectClip(right.id, { open: false })
  refreshAfterProjectChange({ inspector: false })
  showToast('Split at playhead', 'ok')
}

// ---------- scene panel ----------

const cameraControls = new Map()
const CAMERA_FIELDS = [
  { key: 'fov', label: 'Field of view', min: 20, max: 100, step: 1, fmt: (v) => `${Math.round(v)}°` },
  { key: 'x', label: 'Camera X', min: -8, max: 8, step: 0.1, fmt: (v) => trimNum(v, 1) },
  { key: 'y', label: 'Camera Y', min: -2, max: 8, step: 0.1, fmt: (v) => trimNum(v, 1) },
  { key: 'z', label: 'Camera Z', min: 1, max: 15, step: 0.1, fmt: (v) => trimNum(v, 1) },
  { key: 'rx', label: 'Pitch (rx)', min: -80, max: 80, step: 1, fmt: (v) => `${Math.round(v)}°` },
  { key: 'ry', label: 'Yaw (ry)', min: -180, max: 180, step: 1, fmt: (v) => `${Math.round(v)}°` },
]

function makeRange({ label, min, max, step, value, format, initialDisplay, onInput, onChange }) {
  const root = document.createElement('div')
  root.className = 'control'
  const head = document.createElement('div')
  head.className = 'control-head'
  const lab = document.createElement('span')
  lab.className = 'control-label'
  lab.textContent = label
  const val = document.createElement('span')
  val.className = 'control-val'
  head.append(lab, val)
  const row = document.createElement('div')
  row.className = 'control-row'
  const input = document.createElement('input')
  input.type = 'range'
  input.className = 'rng'
  input.min = String(min)
  input.max = String(max)
  input.step = String(step)
  input.value = String(clamp(Number(value), min, max))
  input.setAttribute('aria-label', label)
  row.append(input)
  root.append(head, row)
  const paint = (v, displayText) => {
    val.textContent = displayText ?? (format ? format(v) : String(Math.round(v * 100) / 100))
    const p = ((Number(input.value) - min) / (max - min)) * 100
    input.style.setProperty('--p', `${clamp(p, 0, 100)}%`)
  }
  paint(Number(input.value), initialDisplay)
  input.addEventListener('input', () => {
    const v = Number(input.value)
    paint(v)
    onInput?.(v)
  })
  input.addEventListener('change', () => {
    onChange?.(Number(input.value))
  })
  return { root, input, setValue: (v, display) => { input.value = String(clamp(Number(v), min, max)); paint(Number(input.value), display) }, setDisplay: (text) => { val.textContent = text } }
}

function buildCameraControls() {
  const wrap = $('#camera-controls')
  wrap.innerHTML = ''
  cameraControls.clear()
  const cam = state.project?.scene?.camera
  if (!cam) return
  for (const f of CAMERA_FIELDS) {
    const ctrl = makeRange({
      label: f.label,
      min: f.min,
      max: f.max,
      step: f.step,
      value: cam[f.key],
      format: f.fmt,
      onInput: (v) => {
        const camera = state.project?.scene?.camera
        if (!camera) return
        if (gestureSnapshot === null) beginGesture()
        camera[f.key] = v
        gestureDirty = true
        scheduleRender()
        updateCameraSummary()
      },
      onChange: () => {
        commitLocalGesture(0, { timeline: false })
      },
    })
    cameraControls.set(f.key, ctrl)
    wrap.append(ctrl.root)
  }
}

function syncCameraControls() {
  const cam = state.project?.scene?.camera
  if (!cam) return
  if (cameraControls.size === 0) buildCameraControls()
  for (const f of CAMERA_FIELDS) {
    const ctrl = cameraControls.get(f.key)
    if (!ctrl) continue
    if (document.activeElement !== ctrl.input) ctrl.setValue(cam[f.key])
  }
  updateCameraSummary()
}

function updateCameraSummary() {
  const cam = state.project?.scene?.camera
  if (!cam) return
  $('#camera-summary').textContent = `fov ${Math.round(cam.fov)}° · (${trimNum(cam.x, 1)}, ${trimNum(cam.y, 1)}, ${trimNum(cam.z, 1)})`
}

function updateScenePanel() {
  const project = state.project
  if (!project) return
  const objects = project.scene?.objects || []
  const wrap = $('#scene-objects')
  if (!objects.length) {
    wrap.innerHTML = `<div class="empty-note">The scene is empty. Add a box or a plane and light it up.</div>`
  } else {
    wrap.innerHTML = objects
      .map((o) => {
        const selected = state.selection?.type === 'object' && state.selection.id === o.id
        const keys = o.keyframes?.length || 0
        return `<button class="obj-row${selected ? ' is-selected' : ''}" type="button" data-object-id="${esc(o.id)}">
          <span class="obj-swatch" style="background:${esc(o.color)}"></span>
          <span class="obj-info"><span class="obj-name">${esc(o.name || o.id)}</span><span class="obj-sub">${esc(o.kind)} · ${keys} key${keys === 1 ? '' : 's'}</span></span>
          ${icon(o.kind === 'plane' ? 'plane' : 'cube')}
        </button>`
      })
      .join('')
  }
  syncCameraControls()
}

// camera preset change resets controls if project switched
function resetCameraControls() {
  cameraControls.clear()
  buildCameraControls()
}

// ---------- media panel & upload ----------

function updateMediaPanel() {
  const wrap = $('#media-list')
  if (!wrap) return
  const favs = state.media.filter((m) => m.favorite)
  const allCount = $('#media-count-all')
  const favCount = $('#media-count-fav')
  if (allCount) allCount.textContent = String(state.media.length)
  if (favCount) favCount.textContent = String(favs.length)
  for (const btn of document.querySelectorAll('[data-media-filter]')) {
    const on = btn.dataset.mediaFilter === state.mediaFilter
    btn.classList.toggle('is-active', on)
    btn.setAttribute('aria-pressed', on ? 'true' : 'false')
  }
  if (!state.media.length) {
    wrap.innerHTML = `<div class="media-empty">Nothing here yet. Upload a photo or a short video — it lands on the timeline at the playhead.</div>`
    return
  }
  const shown = state.mediaFilter === 'favorites' ? favs : state.media
  if (!shown.length) {
    wrap.innerHTML = `<div class="media-empty">No favorites yet. Tap the star on a media card to keep your best shots one tap away.</div>`
    return
  }
  wrap.innerHTML = shown
    .map((m) => {
      const poster = state.projectId ? `/api/projects/${encodeURIComponent(state.projectId)}/media/${encodeURIComponent(m.id)}/poster.jpg` : ''
      const meta = `${m.kind} · ${m.width}×${m.height}${m.kind === 'video' ? ` · ${fmtSecs(m.durationMs)}` : ''}`
      const fav = Boolean(m.favorite)
      const favLabel = fav ? 'Remove from favorites' : 'Add to favorites'
      return `<div class="media-card${fav ? ' is-favorite' : ''}">
        <div class="media-thumb-wrap">
          <img class="media-thumb" src="${poster}" alt="${esc(m.name)}" loading="lazy" decoding="async">
          <button class="media-star${fav ? ' is-on' : ''}" type="button" data-fav-id="${esc(m.id)}" aria-pressed="${fav ? 'true' : 'false'}" aria-label="${favLabel}: ${esc(m.name)}" title="${favLabel}"><svg><use href="#i-star"/></svg></button>
        </div>
        <div class="media-info">
          <div class="media-name" title="${esc(m.name)}">${esc(m.name)}</div>
          <div class="media-meta">${esc(meta)}</div>
          <button class="media-add" type="button" data-media-id="${esc(m.id)}">${icon('plus')}Add at playhead</button>
        </div>
      </div>`
    })
    .join('')
}

async function toggleMediaFavorite(id) {
  if (!state.projectId) return
  const item = state.media.find((m) => m.id === id)
  if (!item) return
  const next = !item.favorite
  try {
    const res = await api.setMediaFavorite(state.projectId, id, next)
    const idx = state.media.findIndex((m) => m.id === id)
    if (idx >= 0) state.media[idx] = { ...state.media[idx], ...(res.media || {}), favorite: next }
    updateMediaPanel()
    showToast(next ? `Starred ${item.name}` : `Removed ${item.name} from favorites`, 'ok', 1800)
  } catch (err) {
    toastError(`Could not update favorite: ${err?.message || 'request failed'}`)
  }
}

async function uploadFiles(files) {
  if (!state.projectId) return
  const list = Array.from(files || []).filter(Boolean)
  if (!list.length) return
  if (!state.config?.tools?.ffmpeg) {
    toastError('ffmpeg is not available on the server, so media import is disabled.')
    return
  }
  for (const file of list) {
    if (file.size > 512 * 1024 * 1024) {
      toastError(`${file.name} is larger than 512 MB.`)
      continue
    }
    showToast(`Importing ${file.name}…`, 'info', 0)
    try {
      const res = await api.uploadMedia(state.projectId, file)
      const media = res.media
      state.media.push(media)
      updateMediaPanel()
      showToast(`Imported ${media.name} (${media.kind}, ${media.width}×${media.height}${media.kind === 'video' ? `, ${media.frames} frames` : ''})`, 'ok', 3800)
      await addMediaClip(media)
    } catch (err) {
      toastError(`${file.name}: ${err?.message || 'import failed'}`)
    }
  }
}

// ---------- inspector ----------

function closeSheetIfInspector() {
  if (state.sheet?.type === 'inspector') closeSheet()
}

function makeField(labelText, inputEl) {
  const field = document.createElement('label')
  field.className = 'field'
  const span = document.createElement('span')
  span.textContent = labelText
  field.append(span, inputEl)
  return field
}

function makeSection(title) {
  const sec = document.createElement('div')
  sec.className = 'insp-section'
  const h = document.createElement('h3')
  h.textContent = title
  sec.append(h)
  return { sec, h }
}

function makeColorField(labelText, value, { onInput, onChange }) {
  const field = document.createElement('div')
  field.className = 'field'
  const span = document.createElement('span')
  span.textContent = labelText
  const row = document.createElement('div')
  row.className = 'color-row'
  const input = document.createElement('input')
  input.type = 'color'
  input.value = /^#[0-9a-fA-F]{6}$/.test(value || '') ? value : '#ffffff'
  const code = document.createElement('span')
  code.className = 'hex-code'
  code.textContent = input.value
  row.append(input, code)
  field.append(span, row)
  input.addEventListener('input', () => {
    code.textContent = input.value
    onInput?.(input.value)
  })
  input.addEventListener('change', () => onChange?.(input.value))
  return { field, input, code }
}

function makeTextInput({ value, placeholder = '', multiline = false, maxLength = 200 }) {
  let input
  if (multiline) {
    input = document.createElement('textarea')
    input.rows = 3
    input.maxLength = maxLength
  } else {
    input = document.createElement('input')
    input.type = 'text'
    input.maxLength = maxLength
  }
  input.value = value ?? ''
  input.placeholder = placeholder
  input.spellcheck = false
  return input
}

function poseFieldsForClip(clip) {
  const rel = clamp(state.timeMs, clip.start_ms, clip.start_ms + clip.dur_ms) - clip.start_ms
  return sampleClipPose(clip, rel)
}

function poseFieldsForObject(obj) {
  const rel = clamp(state.timeMs, obj.start_ms, obj.start_ms + obj.dur_ms) - obj.start_ms
  return sampleObjectPose(obj, rel)
}

function upsertKey(list, key) {
  const i = list.findIndex((k) => k.t_ms === key.t_ms)
  if (i >= 0) list[i] = key
  else {
    list.push(key)
    list.sort((a, b) => a.t_ms - b.t_ms)
  }
}

function patchClipLocal(clip, patch) {
  const hasKeys = (clip.keyframes?.length || 0) > 0
  const abs = Math.round(clamp(state.timeMs, clip.start_ms, clip.start_ms + clip.dur_ms))
  if (hasKeys) {
    const rel = abs - clip.start_ms
    const pose = sampleClipPose(clip, rel)
    const key = { t_ms: rel, ...pose, ...patch }
    if (!clip.keyframes) clip.keyframes = []
    upsertKey(clip.keyframes, { t_ms: rel, x: key.x, y: key.y, scale: key.scale, rotation: key.rotation, opacity: key.opacity })
    return { keyed: true, atMs: abs }
  }
  Object.assign(clip, patch)
  return { keyed: false, atMs: abs }
}

function patchObjectLocal(obj, patch) {
  const hasKeys = (obj.keyframes?.length || 0) > 0
  const abs = Math.round(clamp(state.timeMs, obj.start_ms, obj.start_ms + obj.dur_ms))
  if (hasKeys) {
    const rel = abs - obj.start_ms
    const pose = sampleObjectPose(obj, rel)
    const key = { t_ms: rel, ...pose, ...patch }
    if (!obj.keyframes) obj.keyframes = []
    upsertKey(obj.keyframes, { t_ms: rel, x: key.x, y: key.y, z: key.z, rx: key.rx, ry: key.ry, rz: key.rz, sx: key.sx, sy: key.sy, sz: key.sz })
    return { keyed: true, atMs: abs }
  }
  Object.assign(obj, patch)
  return { keyed: false, atMs: abs }
}

function poseInputHandler(kind, id, patch) {
  const target = kind === 'clip' ? clipById(id)?.clip : objectById(id)?.obj
  if (!target) return
  if (gestureSnapshot === null) beginGesture()
  if (kind === 'clip') {
    patchClipLocal(target, patch)
  } else if (Object.prototype.hasOwnProperty.call(patch, 'opacity')) {
    // 3D object opacity is a base property; keyframes only animate the transform.
    target.opacity = patch.opacity
  } else {
    patchObjectLocal(target, patch)
  }
  gestureDirty = true
  updateTimeline()
  scheduleRender()
}

async function poseChangeHandler(kind, id, patch) {
  if (gestureSnapshot === null || !gestureDirty) {
    cancelGestureSnapshot()
    return
  }
  const target = kind === 'clip' ? clipById(id)?.clip : objectById(id)?.obj
  if (!target) {
    cancelGestureSnapshot()
    return
  }
  const baseOnly = kind === 'object' && Object.prototype.hasOwnProperty.call(patch, 'opacity')
  const hasKeys = (target.keyframes?.length || 0) > 0
  if (hasKeys && !baseOnly) {
    const abs = Math.round(clamp(state.timeMs, target.start_ms, target.start_ms + target.dur_ms))
    const snapshot = gestureSnapshot
    gestureDirty = false
    const op = kind === 'clip' ? { op: 'key_clip', clip: id, at_ms: abs, ...patch } : { op: 'key_object', object: id, at_ms: abs, ...patch }
    await applyOps([op], { before: snapshot, refreshInspector: true })
  } else {
    commitLocalGesture(0, { timeline: kind === 'clip' })
  }
}

function makePoseRange(kind, id, { label, field, min, max, step, value, format }) {
  return makeRange({
    label,
    min,
    max,
    step,
    value,
    format,
    initialDisplay: format ? format(Number(value)) : String(value),
    onInput: (v) => poseInputHandler(kind, id, { [field]: v }),
    onChange: (v) => poseChangeHandler(kind, id, { [field]: v }),
  })
}

function targetKeys(target) {
  return Array.isArray(target.keyframes) ? target.keyframes : []
}

function renderInspector() {
  if (state.sheet?.type !== 'inspector') return
  const target = state.sheet.target
  if (!target || !selectionExists()) {
    closeSheet()
    return
  }
  if (target.type === 'clip') renderClipInspector(target.id)
  else renderObjectInspector(target.id)
}

function refreshInspector() {
  if (state.sheet?.type === 'inspector') renderInspector()
}

function renderClipInspector(id) {
  const found = clipById(id)
  if (!found) {
    closeSheet()
    return
  }
  const { clip, track } = found
  const project = state.project
  const body = document.createElement('div')
  body.className = 'inspector'

  const meta = document.createElement('div')
  meta.className = 'insp-meta'
  meta.innerHTML = `<span class="badge kind-${esc(clip.kind)}">${esc(clip.kind)}</span><span class="badge">${esc(clip.id)}</span><span class="badge">${esc(track.name || track.id)}</span>`
  body.append(meta)

  const isText = clip.kind === 'text'
  const isColor = clip.kind === 'color'
  const isMedia = clip.kind === 'image' || clip.kind === 'video'

  // Content section
  const content = makeSection(isText ? 'Content' : isColor ? 'Card' : 'Media')
  if (isText) {
    const ta = makeTextInput({ value: clip.text, multiline: true, maxLength: 400, placeholder: 'Title text — use new lines for multiple lines' })
    ta.addEventListener('input', () => {
      const c = clipById(id)?.clip
      if (!c) return
      if (gestureSnapshot === null) beginGesture()
      c.text = ta.value
      gestureDirty = true
      updateTimeline()
      scheduleRender()
    })
    ta.addEventListener('change', () => commitLocalGesture(0, { timeline: true }))
    const f = document.createElement('div')
    f.className = 'field'
    const s = document.createElement('span')
    s.textContent = 'Text'
    f.append(s, ta)
    content.sec.append(f)
  }
  if (isMedia) {
    const stats = [clip.src, `${clip.src_w}×${clip.src_h}`, clip.kind === 'video' ? `${clip.src_fps} fps` : null, `${clip.src_frames} frame${clip.src_frames === 1 ? '' : 's'}`].filter(Boolean).join(' · ')
    const info = document.createElement('p')
    info.className = 'hint'
    info.style.marginBottom = '10px'
    info.textContent = `Source: ${stats}. Proxy frames are read by the Blood engine from local storage.`
    content.sec.append(info)
    if (clip.kind === 'video') {
      const trim = document.createElement('input')
      trim.type = 'number'
      trim.min = '0'
      trim.step = '50'
      trim.className = 'text-input'
      trim.value = String(clip.trim_in_ms || 0)
      trim.addEventListener('input', () => {
        const c = clipById(id)?.clip
        if (!c) return
        if (gestureSnapshot === null) beginGesture()
        c.trim_in_ms = Math.max(0, Math.round(Number(trim.value) || 0))
        gestureDirty = true
        scheduleRender()
      })
      trim.addEventListener('change', () => commitLocalGesture(0, { timeline: false }))
      content.sec.append(makeField('Trim in (ms)', trim))
    }
  }
  const nameInput = makeTextInput({ value: clip.name || '', placeholder: 'Layer name', maxLength: 80 })
  nameInput.addEventListener('input', () => {
    const c = clipById(id)?.clip
    if (!c) return
    if (gestureSnapshot === null) beginGesture()
    c.name = nameInput.value
    gestureDirty = true
    updateTimeline()
  })
  nameInput.addEventListener('change', () => commitLocalGesture(0, { timeline: true }))
  content.sec.append(makeField('Name', nameInput))

  const colField = makeColorField(isText ? 'Text colour' : 'Colour A', clip.color, {
    onInput: (v) => {
      const c = clipById(id)?.clip
      if (!c) return
      if (gestureSnapshot === null) beginGesture()
      c.color = v
      gestureDirty = true
      updateTimeline()
      scheduleRender()
    },
    onChange: () => commitLocalGesture(0, { timeline: true }),
  })
  content.sec.append(colField.field)
  if (isColor) {
    const col2 = makeColorField('Colour B (bottom of gradient)', clip.color2, {
      onInput: (v) => {
        const c = clipById(id)?.clip
        if (!c) return
        if (gestureSnapshot === null) beginGesture()
        c.color2 = v
        gestureDirty = true
        updateTimeline()
        scheduleRender()
      },
      onChange: () => commitLocalGesture(0, { timeline: true }),
    })
    content.sec.append(col2.field)
  }
  body.append(content.sec)

  // Transform / pose section
  const pose = poseFieldsForClip(clip)
  const hasKeys = targetKeys(clip).length > 0
  const transform = makeSection(isColor ? 'Opacity' : 'Transform')
  if (hasKeys) {
    const note = document.createElement('p')
    note.className = 'note'
    note.style.marginBottom = '8px'
    const t = Math.round(clamp(state.timeMs, clip.start_ms, clip.start_ms + clip.dur_ms))
    note.textContent = `Keyframed. Sliders edit the pose at ${fmtSecs(t - clip.start_ms)} into the clip (project time ${fmtSecs(t)}).`
    transform.sec.append(note)
  }
  const projectW = project.width
  const xyRange = Math.max(600, Math.round(projectW * 0.85))
  if (!isColor) {
    transform.sec.append(
      makePoseRange('clip', id, { label: 'Position X', field: 'x', min: -xyRange, max: xyRange, step: 10, value: pose.x, format: (v) => `${Math.round(v)} px` }).root,
      makePoseRange('clip', id, { label: 'Position Y', field: 'y', min: -Math.round(xyRange * 0.75), max: Math.round(xyRange * 0.75), step: 10, value: pose.y, format: (v) => `${Math.round(v)} px` }).root,
    )
    if (!isText) {
      transform.sec.append(makePoseRange('clip', id, { label: 'Scale', field: 'scale', min: 0.05, max: 8, step: 0.05, value: pose.scale, format: (v) => `${trimNum(v, 2)}×` }).root)
      transform.sec.append(makePoseRange('clip', id, { label: 'Rotation', field: 'rotation', min: -180, max: 180, step: 1, value: pose.rotation, format: (v) => `${Math.round(v)}°` }).root)
    } else {
      transform.sec.append(makePoseRange('clip', id, { label: 'Scale', field: 'scale', min: 0.5, max: 16, step: 0.1, value: pose.scale, format: (v) => `${trimNum(v, 1)}×` }).root)
    }
  }
  transform.sec.append(makePoseRange('clip', id, { label: 'Opacity', field: 'opacity', min: 0, max: 1, step: 0.01, value: pose.opacity, format: (v) => trimNum(v, 2) }).root)
  body.append(transform.sec)

  // Timing + keyframes
  const timing = makeSection('Timing & keyframes')
  const row = document.createElement('div')
  row.className = 'field-row'
  const startInput = document.createElement('input')
  startInput.type = 'number'
  startInput.step = '50'
  startInput.min = '0'
  startInput.className = 'text-input'
  startInput.value = String(clip.start_ms)
  const durInput = document.createElement('input')
  durInput.type = 'number'
  durInput.step = '50'
  durInput.min = String(MIN_CLIP_MS)
  durInput.className = 'text-input'
  durInput.value = String(clip.dur_ms)
  const applyTiming = () => {
    const c = clipById(id)?.clip
    if (!c) return
    const startVal = Math.max(0, Math.round(Number(startInput.value) || 0))
    const durVal = Math.max(MIN_CLIP_MS, Math.round(Number(durInput.value) || MIN_CLIP_MS))
    if (startVal === c.start_ms && durVal === c.dur_ms) return
    pushUndo()
    c.start_ms = startVal
    c.dur_ms = durVal
    c.keyframes = targetKeys(c).filter((k) => k.t_ms <= durVal)
    if (c.start_ms + c.dur_ms > project.duration_ms) project.duration_ms = Math.min(MAX_DURATION_MS, c.start_ms + c.dur_ms)
    state.dirty = true
    refreshAfterProjectChange({ inspector: true })
    scheduleSave(0)
  }
  startInput.addEventListener('change', applyTiming)
  durInput.addEventListener('change', applyTiming)
  const sf = document.createElement('div')
  sf.className = 'field'
  const sfl = document.createElement('span')
  sfl.textContent = 'Start (ms)'
  sf.append(sfl, startInput)
  const df = document.createElement('div')
  df.className = 'field'
  const dfl = document.createElement('span')
  dfl.textContent = 'Duration (ms)'
  df.append(dfl, durInput)
  row.append(sf, df)
  timing.sec.append(row)

  const keys = targetKeys(clip)
  if (keys.length) {
    const chips = document.createElement('div')
    chips.className = 'keys'
    for (const k of [...keys].sort((a, b) => a.t_ms - b.t_ms)) {
      const absT = clip.start_ms + k.t_ms
      const chip = document.createElement('span')
      chip.className = 'key-chip'
      chip.textContent = fmtSecs(absT)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.title = 'Remove keyframe'
      btn.setAttribute('aria-label', `Remove keyframe at ${fmtSecs(absT)}`)
      btn.innerHTML = icon('x')
      btn.addEventListener('click', async () => {
        const res = await applyOps([{ op: 'remove_key', clip: id, at_ms: absT }], { refreshInspector: true })
        if (res.ok) refreshInspector()
      })
      chip.append(btn)
      chips.append(chip)
    }
    timing.sec.append(chips)
  } else {
    const p = document.createElement('p')
    p.className = 'empty-keys'
    p.textContent = 'No keyframes yet. Add one at the playhead, then move the playhead and change a slider to animate.'
    timing.sec.append(p)
  }
  const actions = document.createElement('div')
  actions.className = 'insp-actions'
  const keyBtn = document.createElement('button')
  keyBtn.type = 'button'
  keyBtn.className = 'btn btn-primary btn-sm'
  keyBtn.innerHTML = `${icon('key')}Key at playhead`
  keyBtn.addEventListener('click', async () => {
    const c = clipById(id)?.clip
    if (!c) return
    const t = Math.round(state.timeMs)
    if (t < c.start_ms || t > c.start_ms + c.dur_ms) {
      showToast('Move the playhead inside the clip first', 'info')
      return
    }
    const res = await applyOps([{ op: 'key_clip', clip: id, at_ms: t }], { refreshInspector: true })
    if (res.ok) refreshInspector()
  })
  actions.append(keyBtn)
  if (keys.length) {
    const clearBtn = document.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'btn btn-ghost btn-sm'
    clearBtn.textContent = 'Clear keys'
    clearBtn.addEventListener('click', async () => {
      const res = await applyOps([{ op: 'clear_keys', clip: id }], { refreshInspector: true })
      if (res.ok) refreshInspector()
    })
    actions.append(clearBtn)
  }
  const dupBtn = document.createElement('button')
  dupBtn.type = 'button'
  dupBtn.className = 'btn btn-ghost btn-sm'
  dupBtn.innerHTML = `${icon('copy')}Duplicate`
  dupBtn.addEventListener('click', () => {
    duplicateSelection()
  })
  actions.append(dupBtn)
  const delBtn = document.createElement('button')
  delBtn.type = 'button'
  delBtn.className = 'btn btn-ghost btn-sm'
  delBtn.innerHTML = `${icon('trash')}Delete`
  delBtn.addEventListener('click', () => deleteSelection())
  actions.append(delBtn)
  timing.sec.append(actions)
  body.append(timing.sec)

  const label = isText ? 'Title clip' : isColor ? 'Color clip' : clip.kind === 'video' ? 'Video clip' : 'Image clip'
  showSheet({ eyebrow: `INSPECT · ${clip.id}`, title: label, body, type: 'inspector', target: { type: 'clip', id } })
}

function renderObjectInspector(id) {
  const found = objectById(id)
  if (!found) {
    closeSheet()
    return
  }
  const { obj } = found
  const body = document.createElement('div')
  body.className = 'inspector'
  const meta = document.createElement('div')
  meta.className = 'insp-meta'
  meta.innerHTML = `<span class="badge kind-${esc(obj.kind)}">${esc(obj.kind)}</span><span class="badge">${esc(obj.id)}</span><span class="badge">3D object</span>`
  body.append(meta)

  const content = makeSection('Surface')
  const nameInput = makeTextInput({ value: obj.name || '', placeholder: 'Object name', maxLength: 80 })
  nameInput.addEventListener('input', () => {
    const o = objectById(id)?.obj
    if (!o) return
    if (gestureSnapshot === null) beginGesture()
    o.name = nameInput.value
    gestureDirty = true
    updateTimeline()
  })
  nameInput.addEventListener('change', () => commitLocalGesture(0, { timeline: true }))
  content.sec.append(makeField('Name', nameInput))
  const col = makeColorField('Colour', obj.color, {
    onInput: (v) => {
      const o = objectById(id)?.obj
      if (!o) return
      if (gestureSnapshot === null) beginGesture()
      o.color = v
      gestureDirty = true
      updateTimeline()
      scheduleRender()
    },
    onChange: () => commitLocalGesture(0, { timeline: true }),
  })
  content.sec.append(col.field)
  content.sec.append(
    makeRange({
      label: 'Opacity',
      min: 0, max: 1, step: 0.01, value: obj.opacity ?? 1, format: (v) => trimNum(v, 2),
      onInput: (v) => poseInputHandler('object', id, { opacity: v }),
      onChange: (v) => poseChangeHandler('object', id, { opacity: v }),
    }).root,
  )
  body.append(content.sec)

  const pose = poseFieldsForObject(obj)
  const keys = targetKeys(obj)
  const hasKeys = keys.length > 0
  const transform = makeSection('Transform')
  if (hasKeys) {
    const note = document.createElement('p')
    note.className = 'note'
    note.style.marginBottom = '8px'
    const t = Math.round(clamp(state.timeMs, obj.start_ms, obj.start_ms + obj.dur_ms))
    note.textContent = `Keyframed. Sliders edit the pose at project time ${fmtSecs(t)}.`
    transform.sec.append(note)
  }
  const grid3 = (items) => {
    for (const item of items) {
      const wrap = document.createElement('div')
      wrap.className = 'control'
      const head = document.createElement('div')
      head.className = 'control-head'
      const lab = document.createElement('span')
      lab.className = 'control-label'
      lab.textContent = item.label
      const val = document.createElement('span')
      val.className = 'control-val'
      val.textContent = item.display ?? item.format(item.value)
      head.append(lab, val)
      const row = document.createElement('div')
      row.className = 'control-row'
      const ctrl = makePoseRange('object', id, { label: item.label, field: item.field, min: item.min, max: item.max, step: item.step, value: item.value, format: item.format })
      row.append(ctrl.input)
      wrap.append(head, row)
      transform.sec.append(wrap)
    }
  }
  const posFmt = (v) => trimNum(v, 2)
  const rotFmt = (v) => `${Math.round(v)}°`
  const sclFmt = (v) => `${trimNum(v, 2)}×`
  grid3([
    { label: 'X', field: 'x', min: -6, max: 6, step: 0.05, value: pose.x, format: posFmt },
    { label: 'Y', field: 'y', min: -6, max: 6, step: 0.05, value: pose.y, format: posFmt },
    { label: 'Z', field: 'z', min: -6, max: 6, step: 0.05, value: pose.z, format: posFmt },
  ])
  grid3([
    { label: 'Rot X', field: 'rx', min: -360, max: 360, step: 1, value: pose.rx, format: rotFmt },
    { label: 'Rot Y', field: 'ry', min: -720, max: 720, step: 1, value: pose.ry, format: rotFmt },
    { label: 'Rot Z', field: 'rz', min: -360, max: 360, step: 1, value: pose.rz, format: rotFmt },
  ])
  grid3([
    { label: 'Size X', field: 'sx', min: 0.05, max: 8, step: 0.05, value: pose.sx, format: sclFmt },
    { label: 'Size Y', field: 'sy', min: 0.05, max: 8, step: 0.05, value: pose.sy, format: sclFmt },
    { label: 'Size Z', field: 'sz', min: 0.05, max: 8, step: 0.05, value: pose.sz, format: sclFmt },
  ])
  body.append(transform.sec)

  const timing = makeSection('Timing & keyframes')
  const row = document.createElement('div')
  row.className = 'field-row'
  const startInput = document.createElement('input')
  startInput.type = 'number'
  startInput.step = '100'
  startInput.min = '0'
  startInput.className = 'text-input'
  startInput.value = String(obj.start_ms)
  const durInput = document.createElement('input')
  durInput.type = 'number'
  durInput.step = '100'
  durInput.min = '1'
  durInput.className = 'text-input'
  durInput.value = String(obj.dur_ms)
  const applyTiming = () => {
    const o = objectById(id)?.obj
    if (!o) return
    const startVal = Math.max(0, Math.round(Number(startInput.value) || 0))
    const durVal = Math.max(1, Math.round(Number(durInput.value) || 1))
    if (startVal === o.start_ms && durVal === o.dur_ms) return
    if (durVal !== o.dur_ms && keys.some((k) => k.t_ms > durVal)) {
      showToast('A keyframe sits past that duration. Remove it first.', 'error')
      return
    }
    pushUndo()
    o.start_ms = startVal
    o.dur_ms = durVal
    state.dirty = true
    refreshAfterProjectChange({ inspector: true })
    scheduleSave(0)
  }
  startInput.addEventListener('change', applyTiming)
  durInput.addEventListener('change', applyTiming)
  const sf = document.createElement('div')
  sf.className = 'field'
  const sfl = document.createElement('span')
  sfl.textContent = 'Start (ms)'
  sf.append(sfl, startInput)
  const df = document.createElement('div')
  df.className = 'field'
  const dfl = document.createElement('span')
  dfl.textContent = 'Duration (ms)'
  df.append(dfl, durInput)
  row.append(sf, df)
  timing.sec.append(row)

  if (keys.length) {
    const chips = document.createElement('div')
    chips.className = 'keys'
    for (const k of [...keys].sort((a, b) => a.t_ms - b.t_ms)) {
      const absT = obj.start_ms + k.t_ms
      const chip = document.createElement('span')
      chip.className = 'key-chip'
      chip.textContent = fmtSecs(absT)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.title = 'Remove keyframe'
      btn.setAttribute('aria-label', `Remove keyframe at ${fmtSecs(absT)}`)
      btn.innerHTML = icon('x')
      btn.addEventListener('click', async () => {
        const res = await applyOps([{ op: 'remove_key', object: id, at_ms: absT }], { refreshInspector: true })
        if (res.ok) refreshInspector()
      })
      chip.append(btn)
      chips.append(chip)
    }
    timing.sec.append(chips)
    const note = document.createElement('p')
    note.className = 'empty-keys'
    note.textContent = `Keys are stored relative to the object's start (${fmtSecs(obj.start_ms)}).`
    timing.sec.append(note)
  } else {
    const p = document.createElement('p')
    p.className = 'empty-keys'
    p.textContent = 'No keyframes yet. Tap “Key transform”, move the playhead, then change a slider — the change becomes a new key.'
    timing.sec.append(p)
  }
  const actions = document.createElement('div')
  actions.className = 'insp-actions'
  const keyBtn = document.createElement('button')
  keyBtn.type = 'button'
  keyBtn.className = 'btn btn-primary btn-sm'
  keyBtn.innerHTML = `${icon('key')}Key transform`
  keyBtn.addEventListener('click', async () => {
    const o = objectById(id)?.obj
    if (!o) return
    const t = Math.round(state.timeMs)
    if (t < o.start_ms || t > o.start_ms + o.dur_ms) {
      showToast('Move the playhead into the object’s time range first', 'info')
      return
    }
    const res = await applyOps([{ op: 'key_object', object: id, at_ms: t }], { refreshInspector: true })
    if (res.ok) refreshInspector()
  })
  actions.append(keyBtn)
  if (keys.length) {
    const clearBtn = document.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'btn btn-ghost btn-sm'
    clearBtn.textContent = 'Clear keys'
    clearBtn.addEventListener('click', async () => {
      const res = await applyOps([{ op: 'clear_keys', object: id }], { refreshInspector: true })
      if (res.ok) refreshInspector()
    })
    actions.append(clearBtn)
  }
  const delBtn = document.createElement('button')
  delBtn.type = 'button'
  delBtn.className = 'btn btn-ghost btn-sm'
  delBtn.innerHTML = `${icon('trash')}Delete`
  delBtn.addEventListener('click', () => deleteSelection())
  actions.append(delBtn)
  timing.sec.append(actions)
  body.append(timing.sec)

  showSheet({ eyebrow: `INSPECT · ${obj.id}`, title: obj.name || (obj.kind === 'plane' ? 'Plane' : 'Box'), body, type: 'inspector', target: { type: 'object', id } })
}

// ---------- sheets & modals ----------

let sheetHideTimer = 0
let modalHideTimer = 0

function showScrim() {
  const scrim = $('#scrim')
  scrim.hidden = false
  requestAnimationFrame(() => scrim.classList.add('is-open'))
}

function maybeHideScrim() {
  if (state.sheet || state.modal) return
  const scrim = $('#scrim')
  scrim.classList.remove('is-open')
  setTimeout(() => {
    if (!state.sheet && !state.modal) scrim.hidden = true
  }, 200)
}

function updateBodyLock() {
  document.body.classList.toggle('sheet-open', Boolean(state.sheet || state.modal))
}

function showSheet({ eyebrow = '', title = '', body, type = 'sheet', target = null }) {
  clearTimeout(sheetHideTimer)
  const sheet = $('#sheet')
  $('#sheet-eyebrow').textContent = eyebrow
  $('#sheet-title').textContent = title
  const host = $('#sheet-body')
  host.innerHTML = ''
  if (body) host.append(body)
  host.scrollTop = 0
  state.sheet = { type, target }
  sheet.hidden = false
  requestAnimationFrame(() => sheet.classList.add('is-open'))
  showScrim()
  updateBodyLock()
}

function closeSheet() {
  const sheet = $('#sheet')
  if (!state.sheet && sheet.hidden) return
  state.sheet = null
  sheet.classList.remove('is-open')
  clearTimeout(sheetHideTimer)
  sheetHideTimer = setTimeout(() => {
    if (!state.sheet) sheet.hidden = true
  }, 240)
  maybeHideScrim()
  updateBodyLock()
}

function showModal({ eyebrow = 'HEMOCUT', title = '', body, type = 'modal' }) {
  clearTimeout(modalHideTimer)
  const modal = $('#modal')
  $('#modal-eyebrow').textContent = eyebrow
  $('#modal-title').textContent = title
  const host = $('#modal-body')
  host.innerHTML = ''
  if (body) host.append(body)
  host.scrollTop = 0
  state.modal = { type }
  modal.hidden = false
  requestAnimationFrame(() => modal.classList.add('is-open'))
  showScrim()
  updateBodyLock()
}

function closeModal() {
  const modal = $('#modal')
  if (!state.modal && modal.hidden) return
  const closingType = state.modal?.type
  state.modal = null
  modal.classList.remove('is-open')
  clearTimeout(modalHideTimer)
  modalHideTimer = setTimeout(() => {
    if (!state.modal) {
      modal.hidden = true
      $('#modal-body').innerHTML = ''
    }
  }, 220)
  if (closingType === 'export') state.exportToken++ // stop updating a closed export modal (job keeps running server-side)
  maybeHideScrim()
  updateBodyLock()
}

// ---------- Director ----------

function currentModelMeta() {
  return state.models.find((m) => m.id === state.modelId) || null
}

function modelSupportsImage() {
  return Boolean(currentModelMeta()?.image)
}

function populateModelSelect() {
  const sel = $('#model-select')
  if (!sel) return
  const models = [...state.models]
  if (!models.find((m) => m.id === state.modelId) && state.modelId) {
    models.unshift({ id: state.modelId, name: state.modelId, image: false, video: false, missing: true })
  }
  sel.innerHTML = models
    .map((m) => {
      const tags = [m.image ? 'vision' : null, m.video ? 'video' : null, m.missing ? 'unavailable' : null].filter(Boolean).join(' · ')
      return `<option value="${esc(m.id)}">${esc(m.name || m.id)}${tags ? ` — ${esc(tags)}` : ''}</option>`
    })
    .join('')
  sel.value = state.modelId
}

function updateAttachState() {
  const chip = $('#attach-chip')
  const box = $('#attach-frame')
  const supported = modelSupportsImage()
  chip.classList.toggle('is-disabled', !supported)
  chip.title = supported
    ? 'Attach the current preview frame so vision models can see your composition'
    : 'This model is text-only on OpenCode Go. Pick a vision model to attach your frame.'
  box.disabled = !supported
  chip.classList.toggle('is-on', supported && state.chat.attachFrame)
}

function updateDirectorChrome() {
  const configured = Boolean(state.config?.ai?.configured)
  $('#director-setup').hidden = configured
  $('#prompt-chips').hidden = !configured
  $('#chat-form').hidden = !configured
  $('.director-model-row').hidden = !configured
  $('#chat').hidden = !configured
  const meta = currentModelMeta()
  const shortName = meta?.name || state.modelId || 'OpenCode Go'
  $('#director-model-label').textContent = `OPENCODE GO · ${shortName}`
  populateModelSelect()
  updateAttachState()
  updateUsageBars()
}

function usageItem(label, meter) {
  if (!meter) return ''
  const pct = clamp(Math.round(Number(meter.percent) || 0), 0, 100)
  const cls = pct >= 95 ? ' full' : pct >= 75 ? ' warn' : ''
  const status = meter.status === 'rate-limited' ? 'rate limited' : meter.status || 'ok'
  const reset = meter.resetsAt ? ` · resets ${new Date(meter.resetsAt).toLocaleString()}` : ''
  return `<div class="usage-item${cls}" title="${esc(`${label}: ${pct}% used (${status})${reset}`)}"><div class="u-label"><span>${esc(label)}</span><span>${pct}%</span></div><div class="u-track"><span class="u-fill" style="width:${pct}%"></span></div></div>`
}

function updateUsageBars() {
  const wrap = $('#usage-bars')
  if (!wrap) return
  if (!state.config?.ai?.configured) {
    wrap.innerHTML = `<span class="usage-empty">NO KEY</span>`
    return
  }
  if (state.chat.usageError) {
    wrap.innerHTML = `<span class="usage-empty" title="${esc(state.chat.usageError)}">USAGE N/A</span>`
    return
  }
  const u = state.chat.usage
  if (!u) {
    wrap.innerHTML = `<span class="usage-empty">USAGE —</span>`
    return
  }
  wrap.innerHTML = usageItem('5h', u.rolling) + usageItem('Wk', u.weekly) + usageItem('Mo', u.monthly) || `<span class="usage-empty">USAGE —</span>`
}

async function refreshUsage() {
  if (!state.config?.ai?.configured) return
  try {
    const data = await api.getUsage()
    state.chat.usage = data.usage || null
    state.chat.usageError = null
  } catch (err) {
    state.chat.usageError = err?.message || 'Could not read usage'
  }
  updateUsageBars()
  refreshSettingsUsage()
}

function welcomeHtml() {
  return `<div class="welcome">
    <h3>What are we cutting?</h3>
    <p>Tell me the feeling you want. I can retime cuts, fade titles, and choreograph 3D beats — then you decide when to apply.</p>
    <ul>
      <li><b>I read the whole project</b> — tracks, clips, keys and 3D objects.</li>
      <li><b>You approve the plan</b> — nothing changes until you tap Apply.</li>
      <li><b>The Blood engine applies it</b> — validated atomically, one undo away.</li>
    </ul>
  </div>`
}

function describeOp(op) {
  const parts = []
  const add = (k, v) => { if (v !== undefined && v !== null && v !== '') parts.push(`${k}:${v}`) }
  switch (op.op) {
    case 'add_track': add('kind', op.kind); add('id', op.id); add('name', op.name); break
    case 'remove_track': add('track', op.track); break
    case 'add_clip': add('kind', op.kind); add('id', op.id); add('→', op.track); add('at', op.at_ms); add('dur', op.dur_ms); if (op.text) add('text', JSON.stringify(String(op.text).slice(0, 18))); break
    case 'remove_clip': add('clip', op.clip); break
    case 'split_clip': add('clip', op.clip); add('at', op.at_ms); break
    case 'move_clip': add('clip', op.clip); add('→', op.at_ms); if (op.track) add('track', op.track); break
    case 'set_clip_start': add('clip', op.clip); add('→', op.at_ms); break
    case 'resize_clip': add('clip', op.clip); add('dur', op.dur_ms); break
    case 'set_text': add('clip', op.clip); add('text', JSON.stringify(String(op.text ?? '').slice(0, 22))); break
    case 'set_color': add('clip', op.clip); add('color', op.color); add('color2', op.color2); break
    case 'set_clip_transform': add('clip', op.clip); if (op.x !== undefined) add('x', op.x); if (op.y !== undefined) add('y', op.y); if (op.scale !== undefined) add('scale', op.scale); if (op.rotation !== undefined) add('rot', op.rotation); if (op.opacity !== undefined) add('opacity', op.opacity); break
    case 'key_clip': add('clip', op.clip); add('at', op.at_ms); if (op.opacity !== undefined) add('opacity', op.opacity); if (op.x !== undefined) add('x', op.x); if (op.y !== undefined) add('y', op.y); if (op.scale !== undefined) add('scale', op.scale); break
    case 'set_project': add('name', op.name); add('duration', op.duration_ms); add('fps', op.fps); add('bg', op.background); add('bg2', op.background2); break
    case 'add_object': add('kind', op.kind); add('id', op.id); add('name', op.name); if (op.x !== undefined) add('x', op.x); if (op.y !== undefined) add('y', op.y); if (op.z !== undefined) add('z', op.z); break
    case 'set_object': add('object', op.object); if (op.x !== undefined) add('x', op.x); if (op.y !== undefined) add('y', op.y); if (op.z !== undefined) add('z', op.z); if (op.ry !== undefined) add('ry', op.ry); if (op.color !== undefined) add('color', op.color); break
    case 'key_object': add('object', op.object); add('at', op.at_ms); if (op.ry !== undefined) add('ry', op.ry); if (op.x !== undefined) add('x', op.x); if (op.y !== undefined) add('y', op.y); if (op.rx !== undefined) add('rx', op.rx); break
    case 'remove_object': add('object', op.object); break
    case 'set_camera': add('x', op.x); add('y', op.y); add('z', op.z); add('fov', op.fov); add('rx', op.rx); add('ry', op.ry); break
    case 'remove_key': add('clip', op.clip); add('object', op.object); add('at', op.at_ms); break
    case 'clear_keys': add('clip', op.clip); add('object', op.object); break
    default: add('target', op.clip || op.object || op.track)
  }
  return parts.join(' ') || '—'
}

function planCardHtml(msg) {
  const plan = msg.plan
  if (!plan || msg.dismissed) return msg.dismissed ? `<div class="plan-dismissed">Plan dismissed</div>` : ''
  const ops = plan.ops || []
  const shown = ops.slice(0, 8)
  const extra = ops.length - shown.length
  const rows = shown.map((op, i) => `<li><span class="op-i">${i + 1}</span><span class="op-name">${esc(op.op)}</span><span class="op-arg">${esc(describeOp(op))}</span></li>`).join('')
  const action = msg.applied
    ? `<div class="plan-applied">${icon('check')}Applied · ${ops.length} edit${ops.length === 1 ? '' : 's'}</div>`
    : `<button class="btn btn-primary btn-sm" type="button" data-plan-apply="${esc(msg.id)}" ${state.chat.applying === msg.id ? 'disabled' : ''}>${state.chat.applying === msg.id ? 'Applying…' : 'Apply plan'}</button><button class="btn btn-ghost btn-sm" type="button" data-plan-dismiss="${esc(msg.id)}">Dismiss</button>`
  return `<div class="plan-card">
    <div class="plan-head"><span>Edit plan · ${ops.length} op${ops.length === 1 ? '' : 's'}</span><span class="plan-engine">Blood engine</span></div>
    <ol class="plan-ops">${rows}</ol>
    ${extra > 0 ? `<div class="plan-more">+ ${extra} more op${extra === 1 ? '' : 's'}</div>` : ''}
    <div class="plan-actions">${action}</div>
  </div>`
}

function messageHtml(msg) {
  if (msg.role === 'user') {
    const frame = msg.frameAttached ? `<span class="msg-note">${icon('eye')} frame attached</span>` : ''
    return `<div class="msg user" data-msg-id="${esc(msg.id)}"><div class="msg-user-bubble">${esc(msg.content)}</div>${frame}</div>`
  }
  const isError = Boolean(msg.error)
  const role = isError ? 'Director · error' : 'Director'
  const bodyText = isError ? msg.error : msg.content || ''
  const streaming = msg.streaming ? ' streaming' : ''
  const bodyHtml = bodyText
    ? `<div class="msg-assistant-body${streaming}">${esc(bodyText)}</div>`
    : streaming
      ? `<div class="msg-assistant-body streaming"></div>`
      : ''
  let note = ''
  if (!msg.streaming && !isError) {
    const bits = []
    if (msg.model) bits.push(msg.model)
    if (msg.frameAttached) bits.push('frame seen')
    if (msg.applied) bits.push('plan applied')
    if (msg.stopped) bits.push('stopped')
    if (bits.length) note = `<div class="msg-note">${esc(bits.join(' · '))}</div>`
  }
  return `<div class="msg assistant${isError ? ' is-error' : ''}" data-msg-id="${esc(msg.id)}">
    <div class="msg-role">${esc(role)}</div>
    ${bodyHtml}
    ${!isError ? planCardHtml(msg) : ''}
    ${note}
  </div>`
}

function renderChat() {
  const chat = $('#chat')
  if (!chat) return
  if (!state.chat.messages.length) {
    chat.innerHTML = welcomeHtml()
    return
  }
  chat.innerHTML = state.chat.messages.map(messageHtml).join('')
}

function scrollChatToBottom() {
  const chat = $('#chat')
  if (chat) chat.scrollTop = chat.scrollHeight
}

let streamScrollQueued = false
function updateStreamingEl(msg) {
  const el = document.querySelector(`.msg[data-msg-id="${CSS.escape(msg.id)}"] .msg-assistant-body`)
  if (el) {
    el.classList.add('streaming')
    el.textContent = msg.content || ''
  }
  if (!streamScrollQueued) {
    streamScrollQueued = true
    requestAnimationFrame(() => {
      streamScrollQueued = false
      scrollChatToBottom()
    })
  }
}

function setComposerStreaming(streaming) {
  const btn = $('#chat-send')
  btn.classList.toggle('is-stop', streaming)
  btn.innerHTML = `<svg aria-hidden="true"><use href="#i-${streaming ? 'stop' : 'arrow-up'}"/></svg>`
  btn.title = streaming ? 'Stop the Director' : 'Send to the Director'
  btn.setAttribute('aria-label', streaming ? 'Stop' : 'Send')
  $('#chat-send').disabled = false
}

function updateComposer() {
  const configured = Boolean(state.config?.ai?.configured)
  $('#chat-send').disabled = !configured && !state.chat.streaming
  setComposerStreaming(state.chat.streaming)
  if (!state.chat.streaming && !configured) $('#chat-send').disabled = true
}

function buildHistory() {
  const out = []
  for (const m of state.chat.messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content })
    else if (m.role === 'assistant' && !m.error) out.push({ role: 'assistant', content: m.content || (m.plan ? 'Plan ready.' : '') })
  }
  return out.slice(-8)
}

function newChatId() {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return 'hc_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function sendChat(text) {
  const message = String(text || '').trim()
  if (!message) return
  if (!state.config?.ai?.configured) {
    openSettings()
    return
  }
  if (state.chat.streaming || !state.projectId) return
  if (!state.chat.sessionId) state.chat.sessionId = newChatId()
  const history = buildHistory()
  const meta = currentModelMeta()
  let image = null
  if (state.chat.attachFrame && meta?.image) {
    try {
      image = canvas.toDataURL('image/jpeg', 0.72)
      if (image.length > 2_500_000) image = null
    } catch {
      image = null
    }
  }
  const userMsg = { id: uid('m'), role: 'user', content: message, frameAttached: Boolean(image) }
  const assistant = { id: uid('m'), role: 'assistant', content: '', streaming: true, plan: null, applied: false, model: state.modelId, frameAttached: Boolean(image) }
  state.chat.messages.push(userMsg, assistant)
  state.chat.streaming = true
  const controller = new AbortController()
  state.chat.abort = controller
  const input = $('#chat-input')
  input.value = ''
  autosizeComposer()
  renderChat()
  updateComposer()
  scrollChatToBottom()
  let finished = false
  try {
    await streamChat(
      { projectId: state.projectId, message, model: state.modelId, history, image, sessionId: state.chat.sessionId },
      {
        signal: controller.signal,
        onEvent: (evt) => {
          if (finished) return
          if (evt.type === 'delta') {
            assistant.content += evt.text || ''
            updateStreamingEl(assistant)
          } else if (evt.type === 'done') {
            finished = true
            assistant.streaming = false
            assistant.content = evt.say ?? ''
            assistant.plan = evt.plan || null
            assistant.model = evt.model || assistant.model
            assistant.usage = evt.usage || null
            assistant.frameAttached = Boolean(evt.imageAttached)
            assistant.error = null
          } else if (evt.type === 'error') {
            finished = true
            assistant.streaming = false
            assistant.error = evt.message || 'The Director could not finish.'
          }
        },
      },
    )
    if (!finished) {
      assistant.streaming = false
      if (!assistant.content) assistant.error = 'The Director connection ended early.'
    }
  } catch (err) {
    assistant.streaming = false
    if (err?.name === 'AbortError') {
      assistant.stopped = true
      if (!assistant.content) assistant.content = 'Stopped.'
    } else {
      assistant.error = err?.message || 'Could not reach the Director.'
      if (err?.code === 'ai_not_configured') {
        await loadConfig()
      }
    }
  } finally {
    state.chat.streaming = false
    state.chat.abort = null
    assistant.streaming = false
    updateComposer()
    renderChat()
    scrollChatToBottom()
    refreshUsage().catch(() => {})
    updateDirectorChrome()
  }
}

function stopChat() {
  if (state.chat.abort) state.chat.abort.abort()
}

async function handleChatSubmit(e) {
  e?.preventDefault?.()
  if (state.chat.streaming) {
    stopChat()
    return
  }
  const input = $('#chat-input')
  const text = input.value
  if (!text.trim()) {
    input.focus()
    return
  }
  await sendChat(text)
}

async function applyPlan(msgId, button) {
  const msg = state.chat.messages.find((m) => m.id === msgId)
  if (!msg?.plan || msg.applied || state.chat.applying) return
  state.chat.applying = msgId
  if (button) {
    button.disabled = true
    button.textContent = 'Applying…'
  }
  const res = await applyOps(msg.plan.ops, { refreshInspector: true })
  state.chat.applying = null
  if (res.ok) {
    msg.applied = true
    renderChat()
    scrollChatToBottom()
    const n = msg.plan.ops.length
    showToast(`Director plan applied · ${n} edit${n === 1 ? '' : 's'} · Undo is one tap away`, 'ok', 4200)
    if (window.matchMedia('(max-width: 1099.98px)').matches && state.view === 'director') {
      // stay in chat so the user can keep directing
    }
  } else {
    renderChat()
  }
}

// quick prompt chips + composer
function autosizeComposer() {
  const input = $('#chat-input')
  if (!input) return
  input.style.height = 'auto'
  input.style.height = `${Math.min(132, Math.max(42, input.scrollHeight))}px`
}

// ---------- projects ----------

async function refreshProjects() {
  try {
    const data = await api.listProjects()
    state.projects = data.projects || []
  } catch {
    state.projects = state.projects || []
  }
}

async function loadProject(id) {
  const data = await api.getProject(id)
  state.projectId = data.id
  state.project = data.project
  state.summary = data.summary
  state.media = data.media || []
  state.mediaFilter = 'all'
  state.lastServerJson = JSON.stringify(data.project)
  state.timeMs = 0
  state.selection = null
  state.undoStack = []
  state.redoStack = []
  state.dirty = false
  state.saving = false
  state.saveError = null
  state.exportJob = null
  state.exportToken++
  state.chat.messages = []
  state.chat.streaming = false
  state.chat.abort = null
  state.chat.sessionId = null
  state.chat.usageError = null
  gestureSnapshot = null
  gestureDirty = false
  cancelSaveTimer()
  images.clear()
  try { localStorage.setItem('hemocut.projectId', id) } catch {}
  applyAspect()
  resetCameraControls()
  refreshAfterProjectChange({ inspector: false })
  if (state.sheet?.type === 'inspector') closeSheet()
  renderChat()
  updateComposer()
  updateDirectorChrome()
  updateSaveState()
  requestAnimationFrame(() => {
    ensurePlayheadVisible(false)
    if ($('#timeline-scroll')) $('#timeline-scroll').scrollLeft = 0
  })
  refreshUsage().catch(() => {})
}

async function openProject(id) {
  if (state.projectId === id) return
  if (state.dirty && state.projectId) {
    try { await saveNow() } catch {}
  }
  if (state.playing) stop()
  await loadProject(id)
}

async function createProject(name) {
  const data = await api.createProject((name || '').trim().slice(0, 80))
  await refreshProjects()
  await openProject(data.id)
  return data.id
}

async function deleteProject(id, { confirmed = false } = {}) {
  if (!confirmed) return false
  if (state.projectId === id) {
    if (state.playing) stop()
    state.projectId = null
    state.project = null
  }
  await api.deleteProject(id)
  await refreshProjects()
  if (!state.projectId) {
    if (state.projects.length) {
      await openProject(state.projects[0].id)
    } else {
      await createProject('My First Cut')
    }
  }
  return true
}

function projectSummaryLine(s, updatedAt) {
  const bits = []
  if (s) bits.push(`${s.clips} clip${s.clips === 1 ? '' : 's'}`, `${s.objects} 3D`, `${s.tracks} tracks`, fmtSecs(s.duration_ms))
  if (updatedAt) bits.push(fmtRelative(updatedAt))
  return bits.join(' · ')
}

function openProjectsSheet() {
  const body = document.createElement('div')
  const p = state.project
  body.innerHTML = `
    <div class="sheet-section-title">New project</div>
    <form class="new-project" id="new-project-form">
      <input class="text-input" id="new-project-name" type="text" maxlength="60" placeholder="e.g. Summer Drop" autocomplete="off">
      <button class="btn btn-primary" type="submit">Create</button>
    </form>
    <p class="hint" style="margin:-4px 0 4px">New projects start at <strong>4K UHD · 60 fps</strong>. Change it under Current project any time.</p>
    <div class="sheet-section-title">Current project</div>
    <form class="project-form" id="project-form" autocomplete="off">
      <div class="field"><span>Project name</span><input id="pf-name" type="text" maxlength="80" value="${esc(p?.name || '')}"></div>
      <div class="field-row">
        <div class="field"><span>Duration (s)</span><input id="pf-duration" type="number" min="0.5" step="0.5" value="${trimNum((p?.duration_ms || 1000) / 1000, 1)}"></div>
        <div class="field"><span>Frame rate</span><select id="pf-fps">${[...new Set([...FPS_PRESETS, p?.fps || 60].filter(Boolean))].sort((a, b) => a - b).map((f) => `<option value="${f}" ${p?.fps === f ? 'selected' : ''}>${f} fps</option>`).join('')}</select></div>
      </div>
      <div class="field"><span>Resolution</span>
        <select id="pf-res">${(() => {
          const cur = `${p?.width || 1920}x${p?.height || 1080}`
          const has = RES_PRESETS.some((r) => `${r.w}x${r.h}` === cur)
          const opts = RES_PRESETS.map((r) => `<option value="${r.w}x${r.h}" ${`${r.w}x${r.h}` === cur ? 'selected' : ''}>${r.label}</option>`)
          if (!has) opts.unshift(`<option value="${cur}" selected>Current · ${p.width}×${p.height}</option>`)
          return opts.join('')
        })()}</select>
      </div>
      <p class="hint" id="pf-res-hint" style="margin:-4px 0 10px"></p>
      <div class="field"><span>Backdrop gradient (top → bottom)</span>
        <div class="color-row">
          <input type="color" id="pf-bg1" value="${esc(p?.background || '#0b0b14')}"><span class="hex-code" id="pf-bg1-code">${esc(p?.background || '#0b0b14')}</span>
          <input type="color" id="pf-bg2" value="${esc(p?.background2 || '#1c1030')}"><span class="hex-code" id="pf-bg2-code">${esc(p?.background2 || '#1c1030')}</span>
        </div>
      </div>
      <button class="btn btn-ghost btn-sm" type="submit">Save project settings</button>
    </form>
    <div class="sheet-section-title">All projects</div>
    <div id="project-list"></div>
  `

  const list = $('#project-list', body)
  const renderList = () => {
    if (!state.projects.length) {
      list.innerHTML = `<div class="project-list-empty">No projects yet.</div>`
      return
    }
    list.innerHTML = state.projects
      .map((proj) => {
        const current = proj.id === state.projectId
        return `<div class="project-item${current ? ' is-current' : ''}" data-project-id="${esc(proj.id)}" role="button" tabindex="0">
          <div class="project-main"><div class="project-name">${esc(proj.name)}</div><div class="project-meta">${esc(projectSummaryLine(proj.summary, proj.updatedAt))}</div></div>
          ${current ? `<span class="badge ok">open</span>` : ''}
          <button class="icon-btn project-delete" type="button" data-delete-project="${esc(proj.id)}" title="Delete project" aria-label="Delete ${esc(proj.name)}">${icon('trash')}</button>
        </div>`
      })
      .join('')
  }

  const refreshBody = async () => {
    await refreshProjects()
    renderList()
  }

  const newForm = $('#new-project-form', body)
  newForm.addEventListener('submit', async (e) => {
    e.preventDefault()
    const input = $('#new-project-name', body)
    const btn = newForm.querySelector('button')
    btn.disabled = true
    try {
      const name = input.value.trim() || 'Untitled Cut'
      showToast('Creating project…', 'info', 1500)
      await createProject(name)
      closeSheet()
      showToast(`“${name}” created`, 'ok')
    } catch (err) {
      toastError(err)
      btn.disabled = false
    }
  })

  const pf = $('#project-form', body)
  const bg1 = $('#pf-bg1', body)
  const bg2 = $('#pf-bg2', body)
  const resSel = $('#pf-res', body)
  const fpsSel = $('#pf-fps', body)
  const resHint = $('#pf-res-hint', body)
  const updateResHint = () => {
    const [rw, rh] = resSel.value.split('x').map(Number)
    const changed = state.project && (rw !== state.project.width || rh !== state.project.height)
    const fps = Number(fpsSel.value)
    if (changed) {
      resHint.textContent = 'Resolution change rescales 2D clip offsets and keyframes to keep your composition in place. 3D is resolution-independent.'
    } else if (rw >= 3840 && rh >= 2160 && fps >= 60) {
      resHint.textContent = '4K UHD at 60 fps: full master export runs the Blood engine at 3840×2160 for every frame.'
    } else {
      resHint.textContent = ''
    }
  }
  resSel.addEventListener('change', updateResHint)
  fpsSel.addEventListener('change', updateResHint)
  updateResHint()
  bg1.addEventListener('input', () => { $('#pf-bg1-code', body).textContent = bg1.value })
  bg2.addEventListener('input', () => { $('#pf-bg2-code', body).textContent = bg2.value })
  pf.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!state.project) return
    const current = state.project
    const next = structuredClone(current)
    const name = $('#pf-name', body).value.trim() || 'Untitled'
    const seconds = Number($('#pf-duration', body).value)
    const fps = Number(fpsSel.value)
    const [rw, rh] = resSel.value.split('x').map(Number)
    if (!Number.isFinite(seconds) || seconds <= 0) {
      showToast('Duration must be at least 0.5 seconds', 'error')
      return
    }
    if (!(rw >= 16 && rw <= 4096 && rh >= 16 && rh <= 4096)) {
      showToast('Resolution is out of range', 'error')
      return
    }
    if (rw !== current.width || rh !== current.height) {
      rescaleProject2D(next, rw / current.width, rh / current.height)
    }
    next.name = name
    next.duration_ms = clamp(Math.round(seconds * 1000), 500, MAX_DURATION_MS)
    next.fps = fps
    next.width = rw
    next.height = rh
    next.background = bg1.value
    next.background2 = bg2.value
    const before = JSON.stringify(current)
    const btn = pf.querySelector('button[type=submit]')
    btn.disabled = true
    try {
      const res = await api.saveProject(state.projectId, next)
      pushUndo(before)
      state.project = res.project
      state.lastServerJson = JSON.stringify(res.project)
      state.summary = res.summary
      state.dirty = false
      state.saveError = null
      clampTime()
      refreshAfterProjectChange({ inspector: true })
      updateSaveState()
      await refreshBody()
      showToast(`Saved · ${rw}×${rh} @ ${fps} fps`, 'ok')
      updateResHint()
    } catch (err) {
      toastError(err)
    } finally {
      btn.disabled = false
    }
  })

  list.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-delete-project]')
    if (delBtn) {
      e.stopPropagation()
      const id = delBtn.dataset.deleteProject
      if (!delBtn.classList.contains('confirm')) {
        for (const b of $$('.project-delete.confirm', list)) { b.classList.remove('confirm'); b.innerHTML = icon('trash') }
        delBtn.classList.add('confirm')
        delBtn.innerHTML = 'Delete?'
        setTimeout(() => {
          if (delBtn.classList.contains('confirm')) {
            delBtn.classList.remove('confirm')
            delBtn.innerHTML = icon('trash')
          }
        }, 2600)
        return
      }
      delBtn.disabled = true
      const current = id === state.projectId
      if (current && state.dirty) { try { await saveNow() } catch {} }
      try {
        if (current) {
          state.dirty = false
          await deleteProject(id, { confirmed: true })
          closeSheet()
          showToast('Project deleted', 'ok')
        } else {
          await api.deleteProject(id)
          await refreshBody()
          showToast('Project deleted', 'ok')
        }
      } catch (err) {
        toastError(err)
        delBtn.disabled = false
      }
      return
    }
    const item = e.target.closest('[data-project-id]')
    if (!item) return
    const id = item.dataset.projectId
    if (id === state.projectId) {
      closeSheet()
      return
    }
    try {
      await openProject(id)
      await refreshProjects()
      closeSheet()
    } catch (err) {
      toastError(err)
    }
  })
  list.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const item = e.target.closest('[data-project-id]')
    if (!item || e.target.closest('[data-delete-project]')) return
    e.preventDefault()
    item.click()
  })

  renderList()
  showSheet({ eyebrow: 'PROJECTS', title: 'Your cuts', body, type: 'projects' })
  refreshBody().catch(() => {})
}

function openAddSheet() {
  const options = [
    { action: 'text', iconName: 'text', title: 'Text title', desc: 'Bold bitmap title at the playhead, with a built-in fade', accent: 'cyan' },
    { action: 'card', iconName: 'film', title: 'Color card', desc: 'Full-frame gradient card — great as a base for titles' },
    { action: 'media', iconName: 'upload', title: 'Photo or video', desc: 'Upload, proxy locally, and drop at the playhead' },
    { action: 'box', iconName: 'cube', title: '3D box', desc: 'Lit, flat-shaded cube in the scene layer' },
    { action: 'plane', iconName: 'plane', title: '3D plane', desc: 'Double-sided plane — floors, backdrops, cards' },
    { action: 'track-video', iconName: 'film', title: 'New video track', desc: 'Add an empty footage layer' },
    { action: 'track-overlay', iconName: 'layers', title: 'New overlay track', desc: 'Add an empty title layer' },
  ]
  const body = document.createElement('div')
  body.className = 'add-options'
  body.innerHTML =
    options
      .map(
        (o) => `<button class="add-option${o.accent ? ' accent' : ''}" type="button" data-add-action="${esc(o.action)}">
          <span class="add-icon">${icon(o.iconName)}</span>
          <span class="add-text"><strong>${esc(o.title)}</strong><small>${esc(o.desc)}</small></span>
          ${icon('arrow-right', 'add-arrow')}
        </button>`,
      )
      .join('') + `<p class="note" style="margin-top:4px">Clips are added at the playhead (${fmtSecs(Math.round(state.timeMs))}). Empty space beyond the current duration extends the project automatically.</p>`
  body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add-action]')
    if (!btn) return
    const action = btn.dataset.addAction
    closeSheet()
    runAddAction(action)
  })
  showSheet({ eyebrow: 'ADD TO TIMELINE', title: 'What are we adding?', body, type: 'add' })
}

async function runAddAction(action) {
  if (action === 'text') return addText()
  if (action === 'card') return addColorCard()
  if (action === 'media') return $('#media-input')?.click()
  if (action === 'box') return addBox()
  if (action === 'plane') return addPlane()
  if (action === 'track-video') return addTrack('video')
  if (action === 'track-overlay') return addTrack('overlay')
}

// ---------- settings modal ----------

function refreshSettingsUsage() {
  const el = document.getElementById('settings-usage')
  if (!el) return
  if (!state.config?.ai?.configured) {
    el.innerHTML = `<p class="hint" style="margin:0">Add a key above to see your OpenCode Go allowance (5-hour, weekly, monthly).</p>`
    return
  }
  if (state.chat.usageError) {
    el.innerHTML = `<p class="hint" style="margin:0">Could not read usage: ${esc(state.chat.usageError)}</p>`
    return
  }
  const u = state.chat.usage
  if (!u) {
    el.innerHTML = `<p class="hint" style="margin:0">Loading usage…</p>`
    return
  }
  const rows = [['5-hour window', u.rolling], ['Weekly', u.weekly], ['Monthly', u.monthly]]
    .filter(([, m]) => m)
    .map(([label, m]) => {
      const pct = clamp(Math.round(Number(m.percent) || 0), 0, 100)
      const cls = pct >= 95 ? 'full' : pct >= 75 ? 'warn' : ''
      const reset = m.resetsAt ? new Date(m.resetsAt).toLocaleString() : ''
      const status = m.status === 'rate-limited' ? 'rate limited' : 'ok'
      return `<div class="usage-row"><div class="usage-row-head"><span>${esc(label)}</span><span>${pct}% · ${esc(status)}</span></div><div class="u-track"><span class="u-fill" style="width:${pct}%"></span></div>${reset ? `<div class="usage-reset">resets ${esc(reset)}</div>` : ''}</div>`
    })
    .join('')
  el.innerHTML = rows || `<p class="hint" style="margin:0">No usage meters returned.</p>`
}

async function openSettings() {
  const cfg = state.config
  const body = document.createElement('div')
  const aiConfigured = Boolean(cfg.ai.configured)
  const keySource = cfg.ai.keySource
  const modelOpts = [...state.models]
  if (!modelOpts.find((m) => m.id === state.modelId) && state.modelId) modelOpts.unshift({ id: state.modelId, name: state.modelId })
  body.innerHTML = `
    <section class="form-section">
      <h3>OpenCode Go</h3>
      <p class="hint">Hemocut's Director runs on your own <strong>OpenCode Go</strong> subscription. The key is stored server-side in <code>data/config.json</code> (mode 0600) and is never sent back to this browser. Requests identify Hemocut and send a stable session id.</p>
      <div class="status-row">
        <span class="badge ${aiConfigured ? 'ok' : 'warn'}">${aiConfigured ? 'key configured' : 'no key yet'}</span>
        ${keySource ? `<span class="badge">source: ${esc(keySource === 'env' ? 'environment variable' : 'config file')}</span>` : ''}
        <span class="badge">models: ${esc(state.modelsSource || '…')}</span>
      </div>
      <label class="field"><span>API key</span>
        <input id="set-key" type="password" autocomplete="off" spellcheck="false" placeholder="${aiConfigured ? '••••••••••••  leave blank to keep' : 'oc_sk_…'}">
      </label>
      <div class="inline-actions">
        <button type="button" id="set-key-clear" class="btn btn-ghost btn-sm" ${keySource === 'env' ? 'disabled' : ''}>${keySource === 'file' ? 'Remove saved key' : keySource === 'env' ? 'Key comes from environment' : 'No saved key'}</button>
        <span class="hint" style="margin:0">Create a key in the OpenCode Console → API keys.</span>
      </div>
      <label class="field"><span>Default Director model</span>
        <select id="set-model">${modelOpts.map((m) => `<option value="${esc(m.id)}" ${m.id === state.modelId ? 'selected' : ''}>${esc(m.name || m.id)}${m.image ? ' — vision' : ''}${m.video ? ' · video input' : ''}</option>`).join('')}</select>
      </label>
      <button type="button" id="set-save" class="btn btn-primary">Save AI settings</button>
    </section>
    <section class="form-section">
      <h3>Go usage</h3>
      <div id="settings-usage"></div>
      <div class="inline-actions" style="margin:10px 0 0"><button type="button" id="usage-refresh" class="btn btn-ghost btn-sm">${icon('refresh')}Refresh usage</button></div>
    </section>
    <section class="form-section">
      <h3>Runtime</h3>
      <dl class="facts">
        <dt>Studio</dt><dd>hemocut ${esc(cfg.version)} · zero-dependency Node server</dd>
        <dt>Engine</dt><dd>${esc(cfg.engine.available ? `hemocut-engine ${cfg.engine.version} (Blood)` : cfg.engine.hint || 'not available')}</dd>
        <dt>ffmpeg</dt><dd>${cfg.tools.ffmpeg ? 'available — media import and MP4 export ready' : 'missing — install ffmpeg to import media and export'}</dd>
        <dt>Inference</dt><dd>${esc(cfg.inferenceBase)}</dd>
      </dl>
    </section>
  `
  showModal({ eyebrow: 'HEMOCUT · SETTINGS', title: 'Settings', body, type: 'settings' })
  refreshSettingsUsage()
  refreshUsage().catch(() => {})

  const keyInput = $('#set-key', body)
  const saveBtn = $('#set-save', body)
  const doSave = async (patch, okMessage) => {
    saveBtn.disabled = true
    try {
      const updated = await api.putConfig(patch)
      state.config = updated
      state.modelId = updated.model
      await refreshModels()
      updateDirectorChrome()
      updateComposer()
      refreshUsage().catch(() => {})
      showToast(okMessage, 'ok')
      return true
    } catch (err) {
      toastError(err)
      return false
    } finally {
      saveBtn.disabled = false
    }
  }
  saveBtn.addEventListener('click', async () => {
    const patch = {}
    const key = keyInput.value.trim()
    const model = $('#set-model', body).value
    if (key) patch.opencodeApiKey = key
    if (model && model !== state.modelId) patch.model = model
    if (!Object.keys(patch).length) {
      showToast('Nothing to save — enter a key or pick a different model', 'info')
      return
    }
    const ok = await doSave(patch, key ? 'OpenCode Go key saved on the server' : 'Default model saved')
    if (ok) {
      keyInput.value = ''
      openSettings()
    }
  })
  $('#set-key-clear', body).addEventListener('click', async () => {
    if (keySource === 'env') return
    const ok = await doSave({ opencodeApiKey: '' }, 'Saved key removed')
    if (ok) openSettings()
  })
  $('#usage-refresh', body).addEventListener('click', async () => {
    const btn = $('#usage-refresh', body)
    btn.classList.add('is-busy')
    btn.querySelector('svg')?.classList.add('spin')
    await refreshUsage()
    refreshSettingsUsage()
    btn.querySelector('svg')?.classList.remove('spin')
    btn.classList.remove('is-busy')
  })
  setTimeout(() => keyInput?.focus(), 220)
}

// ---------- export & engine frame ----------

function evenInt(n) {
  return Math.max(2, Math.round(n / 2) * 2)
}

function mediaPlanSummary(job) {
  const plan = job.mediaPlan || []
  if (!plan.length) return ''
  const masters = plan.filter((p) => p.quality === 'master')
  const proxies = plan.filter((p) => p.quality === 'proxy')
  const bits = []
  if (masters.length) {
    const res = [...new Set(masters.map((m) => `${m.width}×${m.height}`))].slice(0, 2).join(', ')
    bits.push(`${masters.length} master${masters.length === 1 ? '' : 's'} (${res})`)
  }
  if (proxies.length) bits.push(`${proxies.length} proxy fallback${proxies.length === 1 ? '' : 's'}`)
  return `Media: ${bits.join(' · ')}`
}

function paintExportJob(body, job) {
  const progressEl = $('#ex-progress', body)
  const barEl = $('#ex-bar', body)
  const statusEl = $('#ex-status', body)
  const resultEl = $('#ex-result', body)
  const startBtn = $('#ex-start', body)
  if (!progressEl || !barEl || !statusEl || !resultEl) return
  const active = job.status === 'preparing' || job.status === 'running'
  progressEl.hidden = false
  const pct = Math.round((job.progress || 0) * 100)
  barEl.style.width = `${pct}%`
  if (active) {
    const stage = job.stage || (job.status === 'preparing' ? 'Preparing media' : 'Rendering with the Blood engine')
    statusEl.textContent = `${stage} · ${pct}% · ${job.width}×${job.height} @ ${job.fps} fps`
    resultEl.hidden = true
    resultEl.innerHTML = ''
    if (startBtn) startBtn.disabled = true
  } else if (job.status === 'done') {
    const media = mediaPlanSummary(job)
    statusEl.textContent = `Done · ${job.frames} frames · ${fmtBytes(job.bytes)}${media ? ' · ' + media : ''}`
    resultEl.hidden = false
    resultEl.innerHTML = `<a class="btn btn-primary" href="/api/jobs/${encodeURIComponent(job.id)}/file" download="${esc(job.filename || 'hemocut-export.mp4')}">${icon('export')}Download MP4</a><span class="mono">${esc(job.filename || '')} · ${fmtBytes(job.bytes)}</span>`
    if (startBtn) startBtn.disabled = false
  } else if (job.status === 'failed') {
    statusEl.textContent = `Export failed: ${job.error || 'unknown error'}`
    resultEl.hidden = false
    resultEl.innerHTML = `<div class="export-error">${esc(job.error || 'Export failed')}</div>`
    if (startBtn) startBtn.disabled = false
  }
}

function openExport() {
  if (!state.project) return
  const p = state.project
  const pid = state.projectId
  const body = document.createElement('div')
  const presetHeights = EXPORT_HEIGHTS.map((x) => x.h)
  const defaultH = presetHeights.includes(p.height) ? p.height : presetHeights.find((h) => h <= p.height) || 360
  const defaultFps = EXPORT_FPS.find((f) => f <= p.fps) || 12
  body.innerHTML = `
    <section class="form-section">
      <h3>Export MP4</h3>
      <p class="hint">Every frame is composited by the <strong>Blood engine</strong> (<code>hemocut-engine render-seq</code>) at the output resolution and encoded to H.264 by ffmpeg. ${esc(state.config?.tools?.ffmpeg ? 'Uploaded photos and videos are re-rendered from your originals for the export when the temp budget allows, otherwise their proxies are used. Video only in v0 — audio mixing is on the roadmap.' : 'ffmpeg is missing on the server, so export is disabled.')}</p>
      <div class="field-row">
        <label class="field"><span>Resolution</span><select id="ex-height">${EXPORT_HEIGHTS.map((o) => `<option value="${o.h}" ${o.h === defaultH ? 'selected' : ''}>${o.label}</option>`).join('')}</select></label>
        <label class="field"><span>Frame rate</span><select id="ex-fps">${EXPORT_FPS.map((f) => `<option value="${f}" ${f === defaultFps ? 'selected' : ''}>${f} fps</option>`).join('')}</select></label>
      </div>
      <p class="hint" id="ex-estimate"></p>
      <div class="inline-actions">
        <button type="button" id="ex-start" class="btn btn-primary" ${state.config?.tools?.ffmpeg ? '' : 'disabled'}>${icon('export')}Render &amp; export</button>
      </div>
      <div class="progress" id="ex-progress" hidden><div class="progress-bar"><i id="ex-bar"></i></div><div class="progress-status" id="ex-status"></div></div>
      <div class="export-result" id="ex-result" hidden></div>
    </section>`
  showModal({ eyebrow: 'EXPORT', title: 'Render with the Blood engine', body, type: 'export' })

  const heightSel = $('#ex-height', body)
  const fpsSel = $('#ex-fps', body)
  const startBtn = $('#ex-start', body)
  const estimate = () => {
    let h = Number(heightSel.value)
    const fps = Number(fpsSel.value)
    let w = evenInt((h * p.width) / p.height)
    if (w > 3840) {
      w = 3840
      h = evenInt((w * p.height) / p.width)
    }
    const frames = Math.max(1, Math.ceil((p.duration_ms * fps) / 1000))
    const heavy = h >= 1440 || fps > 30
    const tag = h >= 2160 && fps > 30 ? '4K UHD at 60 fps master' : heavy ? 'high-resolution master' : 'fast render'
    $('#ex-estimate', body).textContent = `${w}×${h} · ${frames} frames · ${fmtSecs(p.duration_ms)} · ${tag}. ${heavy ? 'The engine renders every frame at full resolution, so this can take a few minutes.' : ''}`
  }
  estimate()
  heightSel.addEventListener('change', estimate)
  fpsSel.addEventListener('change', estimate)

  const token = ++state.exportToken
  const activeJob = state.exportJob && state.exportJob.projectId === pid ? state.exportJob : null
  if (activeJob) {
    paintExportJob(body, activeJob)
    if (activeJob.status === 'preparing' || activeJob.status === 'running') pollExport(activeJob.id, token, body)
  }

  startBtn.addEventListener('click', async () => {
    if (!state.project) return
    startBtn.disabled = true
    $('#ex-result', body).hidden = true
    try {
      if (state.playing) stop()
      const res = await api.startExport(pid, { height: Number(heightSel.value), fps: Number(fpsSel.value) })
      state.exportJob = res.job
      paintExportJob(body, res.job)
      pollExport(res.job.id, token, body)
    } catch (err) {
      startBtn.disabled = false
      toastError(err)
    }
  })
}

async function pollExport(jobId, token, body) {
  const tick = async () => {
    if (state.exportToken !== token) return
    let job
    try {
      const res = await api.getJob(jobId)
      job = res.job
    } catch (err) {
      if (document.body.contains(body)) {
        const statusEl = $('#ex-status', body)
        if (statusEl) statusEl.textContent = `Could not read export status: ${err.message}`
      }
      return
    }
    if (state.exportJob && state.exportJob.id === jobId) state.exportJob = job
    if (document.body.contains(body) && state.exportToken === token && state.modal?.type === 'export' && state.exportJob?.id === jobId) {
      paintExportJob(body, job)
    }
    if (job.status === 'preparing' || job.status === 'running') {
      setTimeout(tick, 500)
    } else if (job.status === 'done') {
      showToast('Export finished', 'ok')
      refreshUsage().catch(() => {})
    } else {
      toastError(`Export failed: ${job.error || 'unknown error'}`)
    }
  }
  setTimeout(tick, 300)
}

function openEngineFrame() {
  if (!state.project) return
  const body = document.createElement('div')
  body.innerHTML = `<div class="frame-loading">Rendering this frame with the Blood engine…</div>`
  showModal({ eyebrow: 'BLOOD ENGINE · FRAME CHECK', title: 'Engine frame', body, type: 'engine' })
  let url = null
  const load = async () => {
    body.innerHTML = `<div class="frame-loading">Rendering this frame with the Blood engine…</div>`
    try {
      const t = Math.round(state.timeMs)
      const blob = await api.renderFrame(state.projectId, t, 960)
      if (state.modal?.type !== 'engine' || !document.body.contains(body)) return
      if (url) URL.revokeObjectURL(url)
      url = URL.createObjectURL(blob)
      const h = evenInt((960 * state.project.height) / state.project.width)
      body.innerHTML = `<img class="frame-img" src="${url}" alt="Frame rendered by hemocut-engine at ${esc(fmtTC(t, state.project.fps))}">
        <p class="frame-caption">Composited by <strong>hemocut-engine</strong> (Blood) at ${esc(fmtTC(t, state.project.fps))} · 960×${h} PNG. The live preview mirrors the same compositor in your browser for instant scrubbing — exports always use the engine.</p>
        <div class="inline-actions" style="margin:12px 0 0"><button type="button" class="btn btn-ghost btn-sm" id="frame-refresh">${icon('refresh')}Render current playhead again</button></div>`
      $('#frame-refresh', body)?.addEventListener('click', load)
    } catch (err) {
      if (state.modal?.type !== 'engine' || !document.body.contains(body)) return
      body.innerHTML = `<div class="export-error">${esc(err?.message || 'The engine could not render this frame.')}</div>`
    }
  }
  load()
}

// ---------- config / models boot ----------

async function loadConfig() {
  try {
    state.config = await api.getConfig()
  } catch (err) {
    throw new Error(err?.message || 'Cannot reach the Hemocut server')
  }
  if (!state.modelId) state.modelId = state.config.model || state.config.defaultModel || ''
}

async function refreshModels({ fresh = false } = {}) {
  let source = 'error'
  try {
    const data = await api.getModels(fresh)
    state.models = data.models || []
    state.modelsSource = data.source || 'live'
    source = state.modelsSource
  } catch {
    state.models = []
    state.modelsSource = 'error'
  }
  // Keep the chosen model if it exists; otherwise fall back to the default or first available.
  if (state.models.length && !state.models.some((m) => m.id === state.modelId)) {
    const fallback = state.models.find((m) => m.id === state.config?.defaultModel) || state.models[0]
    state.modelId = fallback.id
    try {
      state.config = await api.putConfig({ model: state.modelId })
    } catch {}
  }
  populateModelSelect()
  updateAttachState()
  updateDirectorChrome()
  updateComposer()
  return source
}

// ---------- global events ----------

function switchView(view) {
  if (!['stage', 'timeline', 'scene', 'director'].includes(view)) return
  state.view = view
  document.body.dataset.view = view
  if (view === 'scene' || view === 'director') {
    state.tool = view
    document.body.dataset.tool = view
  }
  for (const btn of $$('.mobilenav-btn')) {
    const active = btn.dataset.view === view
    btn.classList.toggle('is-active', active)
    btn.setAttribute('aria-current', active ? 'page' : 'false')
  }
  for (const tab of $$('.tool-tab')) {
    tab.setAttribute('aria-selected', tab.dataset.tool === state.tool ? 'true' : 'false')
  }
  if (view === 'scene') buildCameraControlsIfNeeded()
  if (view === 'timeline') requestAnimationFrame(() => ensurePlayheadVisible(false))
}

function setTool(tool) {
  if (!['director', 'scene', 'media'].includes(tool)) return
  state.tool = tool
  document.body.dataset.tool = tool
  for (const tab of $$('.tool-tab')) tab.setAttribute('aria-selected', tab.dataset.tool === tool ? 'true' : 'false')
  if (window.matchMedia('(max-width: 1099.98px)').matches) {
    if (tool === 'director') switchView('director')
    else if (tool === 'scene') switchView('scene')
    else {
      // media lives in desktop rail; on mobile the Media panel is reached through quick actions
      // so surface it by showing the scene shell? Keep the desktop rail behavior only.
    }
  }
}

function buildCameraControlsIfNeeded() {
  if (cameraControls.size === 0 || cameraControls.size !== CAMERA_FIELDS.length) buildCameraControls()
}

// admin: keyboard shortcuts
function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function onKeyDown(e) {
  if (e.key === 'Escape') {
    if (state.modal) {
      closeModal()
      e.preventDefault()
    } else if (state.sheet) {
      closeSheet()
      e.preventDefault()
    }
    return
  }
  if (isTypingTarget(e.target)) return
  const mod = e.metaKey || e.ctrlKey
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    if (e.shiftKey) redo()
    else undo()
    return
  }
  if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault()
    redo()
    return
  }
  if (state.sheet || state.modal) return
  if (e.code === 'Space') {
    e.preventDefault()
    togglePlay()
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    stepFrame(e.shiftKey ? -10 : -1)
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    stepFrame(e.shiftKey ? 10 : 1)
  } else if (e.key === 's' || e.key === 'S') {
    if (!mod) {
      e.preventDefault()
      splitAtPlayhead()
    }
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (state.selection) {
      e.preventDefault()
      deleteSelection()
    }
  } else if (e.key === 'Home') {
    e.preventDefault()
    setTime(0)
  } else if (e.key === 'End') {
    e.preventDefault()
    setTime(Math.max(0, state.project.duration_ms - 1))
  }
}

let dragDepth = 0
function bindGlobalEvents() {
  // top bar
  $('#btn-projects').addEventListener('click', openProjectsSheet)
  $('#btn-project-name').addEventListener('click', openProjectsSheet)
  $('#btn-undo').addEventListener('click', undo)
  $('#btn-redo').addEventListener('click', redo)
  $('#btn-export').addEventListener('click', openExport)
  $('#btn-settings').addEventListener('click', openSettings)

  // stage
  $('#btn-play').addEventListener('click', togglePlay)
  $('#btn-step-back').addEventListener('click', () => stepFrame(-1))
  $('#btn-step-fwd').addEventListener('click', () => stepFrame(1))
  $('#scrub').addEventListener('input', (e) => {
    if (state.playing) stop()
    setTime(Number(e.target.value))
    ensurePlayheadVisible(true)
  })
  $('#btn-loop').addEventListener('click', (e) => {
    state.loop = !state.loop
    e.currentTarget.classList.toggle('is-on', state.loop)
    e.currentTarget.setAttribute('aria-pressed', String(state.loop))
  })
  $('#btn-engine-frame').addEventListener('click', openEngineFrame)
  $('#stage-view').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick]')
    if (!btn) return
    const q = btn.dataset.quick
    if (q === 'text') addText()
    else if (q === 'media') $('#media-input')?.click()
    else if (q === 'box') addBox()
    else if (q === 'split') splitAtPlayhead()
    else if (q === 'director') {
      if (window.matchMedia('(max-width: 1099.98px)').matches) switchView('director')
      $('#chat-input')?.focus()
    }
  })

  // timeline
  const tracksEl = $('#tracks')
  tracksEl.addEventListener('pointerdown', onTimelinePointerDown)
  tracksEl.addEventListener('keydown', onTracksKeydown)
  $('#ruler').addEventListener('pointerdown', (e) => {
    if (!state.project) return
    if (state.playing) stop()
    seekDrag = { lane: $('#ruler') }
    setTime(snapToFrame(timeFromEvent(e.clientX, $('#ruler'))))
    window.addEventListener('pointermove', onSeekMove)
    window.addEventListener('pointerup', onSeekEnd)
    window.addEventListener('pointercancel', onSeekEnd)
  })
  $('#playhead').addEventListener('pointerdown', onPlayheadPointerDown)
  $('#btn-split').addEventListener('click', splitAtPlayhead)
  $('#btn-delete').addEventListener('click', deleteSelection)
  $('#btn-add').addEventListener('click', openAddSheet)
  $('#btn-zoom-in').addEventListener('click', () => zoomStep(1))
  $('#btn-zoom-out').addEventListener('click', () => zoomStep(-1))

  // tool tabs
  for (const tab of $$('.tool-tab')) tab.addEventListener('click', () => setTool(tab.dataset.tool))
  for (const btn of $$('.mobilenav-btn')) btn.addEventListener('click', () => switchView(btn.dataset.view))

  // scene
  $('#btn-add-box').addEventListener('click', addBox)
  $('#btn-add-plane').addEventListener('click', addPlane)
  $('#scene-objects').addEventListener('click', (e) => {
    const row = e.target.closest('[data-object-id]')
    if (row) selectObject(row.dataset.objectId, { open: true })
  })

  // media
  $('#media-input').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    uploadFiles(files)
  })
  $('#media-list').addEventListener('click', (e) => {
    const favBtn = e.target.closest('[data-fav-id]')
    if (favBtn) return toggleMediaFavorite(favBtn.dataset.favId)
    const btn = e.target.closest('[data-media-id]')
    if (!btn) return
    const media = state.media.find((m) => m.id === btn.dataset.mediaId)
    if (media) addMediaClip(media)
  })
  $('#media-filter')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-media-filter]')
    if (!btn) return
    state.mediaFilter = btn.dataset.mediaFilter === 'favorites' ? 'favorites' : 'all'
    updateMediaPanel()
  })
  const drop = $('#media-drop')
  for (const evt of ['dragenter', 'dragover']) {
    drop.addEventListener(evt, (e) => {
      e.preventDefault()
      drop.classList.add('is-drag')
    })
  }
  for (const evt of ['dragleave', 'drop']) {
    drop.addEventListener(evt, (e) => {
      e.preventDefault()
      drop.classList.remove('is-drag')
    })
  }
  drop.addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer?.files || [])
    if (files.length) uploadFiles(files)
  })
  // whole-window drop overlay
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files') || !state.projectId) return
    e.preventDefault()
    dragDepth++
    $('#drop-overlay').hidden = false
  })
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files') || !state.projectId) return
    e.preventDefault()
  })
  window.addEventListener('dragleave', (e) => {
    if (!state.projectId) return
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) $('#drop-overlay').hidden = true
  })
  window.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragDepth = 0
    $('#drop-overlay').hidden = true
    if (e.target.closest?.('#media-drop') || e.target.closest?.('#media-panel')) return
    const files = Array.from(e.dataTransfer.files || [])
    if (files.length) uploadFiles(files)
  })

  // director
  $('#chat-form').addEventListener('submit', handleChatSubmit)
  $('#chat-input').addEventListener('input', autosizeComposer)
  $('#chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(min-width: 720px)').matches) {
      e.preventDefault()
      handleChatSubmit()
    }
  })
  $('#attach-frame').addEventListener('change', (e) => {
    state.chat.attachFrame = e.target.checked
    updateAttachState()
  })
  $('#attach-chip').addEventListener('click', (e) => {
    if (!modelSupportsImage()) {
      e.preventDefault()
      showToast('Pick a vision model (marked “vision” in the model list) to attach frames.', 'info', 3600)
    }
  })
  $('#model-select').addEventListener('change', async (e) => {
    state.modelId = e.target.value
    updateDirectorChrome()
    try {
      state.config = await api.putConfig({ model: state.modelId })
    } catch (err) {
      toastError(err)
    }
  })
  $('#prompt-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-prompt]')
    if (!chip || state.chat.streaming) return
    sendChat(chip.dataset.prompt)
  })
  $('#chat').addEventListener('click', (e) => {
    const applyBtn = e.target.closest('[data-plan-apply]')
    if (applyBtn) {
      applyPlan(applyBtn.dataset.planApply, applyBtn)
      return
    }
    const dismissBtn = e.target.closest('[data-plan-dismiss]')
    if (dismissBtn) {
      const msg = state.chat.messages.find((m) => m.id === dismissBtn.dataset.planDismiss)
      if (msg) {
        msg.dismissed = true
        renderChat()
      }
    }
  })
  $('#btn-open-settings').addEventListener('click', openSettings)
  $('#director-setup').addEventListener('click', (e) => {
    if (e.target.closest('#btn-open-settings')) openSettings()
  })

  // sheets & modals
  $('#sheet-close').addEventListener('click', closeSheet)
  $('#modal-close').addEventListener('click', closeModal)
  $('#scrim').addEventListener('click', () => {
    if (state.modal) closeModal()
    else if (state.sheet) closeSheet()
  })
  // click on the scrim area outside the modal card
  $('#modal').addEventListener('pointerdown', (e) => {
    if (e.target === $('#modal')) closeModal()
  })

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('resize', () => {
    sizeStageForDesktop()
    ensurePlayheadVisible(false)
  })
  window.addEventListener('load', () => {
    sizeStageForDesktop()
  })
  window.addEventListener('beforeunload', (e) => {
    if (state.dirty && state.projectId) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.dirty && gestureSnapshot === null) saveNow().catch(() => {})
  })
}

// ---------- boot ----------

function showFatal(message, hint) {
  state.bootError = message
  document.body.dataset.view = 'stage'
  $('#stage-view').classList.remove('view')
  $('#stage-view').style.display = 'flex'
  $('#timeline-view').style.display = 'none'
  $('#tool-view').style.display = 'none'
  $('.mobilenav').style.display = 'none'
  $('.top-actions').style.display = 'none'
  const card = $('#stage-view')
  card.innerHTML = `<div class="fatal">
    <div class="mono dim" style="letter-spacing:.16em;font-size:9px">HEMOCUT · STARTUP</div>
    <h2>Couldn't open the edit bay</h2>
    <p>${esc(message)}</p>
    ${hint ? `<pre class="fatal-hint">${esc(hint)}</pre>` : ''}
    <button class="btn btn-primary" type="button" onclick="location.reload()">Try again</button>
  </div>`
}

async function boot() {
  bindGlobalEvents()
  document.body.dataset.view = state.view
  document.body.dataset.tool = state.tool
  for (const btn of $$('.mobilenav-btn')) btn.classList.toggle('is-active', btn.dataset.view === state.view)
  if (window.matchMedia('(max-width: 520px)').matches) state.pxPerSec = 44
  try {
    await loadConfig()
    if (!state.config.engine.available) {
      showFatal('The Hemocut Blood engine binary is not available.', state.config.engine.hint || 'Build the engine, then reload.')
      return
    }
    state.modelId = state.config.model || state.config.defaultModel
    await refreshModels()
    await refreshProjects()
    let last = null
    try { last = localStorage.getItem('hemocut.projectId') } catch {}
    const target = state.projects.find((p) => p.id === last) || state.projects[0]
    if (target) {
      await openProject(target.id)
    } else {
      await createProject('My First Cut')
    }
    switchView(window.matchMedia('(max-width: 1099.98px)').matches ? 'stage' : 'stage')
    if (!state.config.ai.configured) {
      // keep the Director setup card one tap away without blocking the stage
      updateDirectorChrome()
    }
  } catch (err) {
    showFatal(err?.message || 'Startup failed', state.config?.engine?.hint || '')
  }
}

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

window.__hemocut = { state, api }

boot()
