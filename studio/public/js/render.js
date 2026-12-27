// Client-side preview compositor. It mirrors engine/render.blood so scrubbing is
// instant; the Blood engine remains the authoritative renderer for exports and
// engine frames. Layer order: background, video tracks, 3D scene, overlay tracks.
import { FONT8_HEX } from './font8.js'

const FONT = new Uint8Array(95 * 8)
for (let i = 0; i < FONT.length; i++) FONT[i] = parseInt(FONT8_HEX.slice(i * 2, i * 2 + 2), 16)

const NEAR = 0.1
const LIGHT = normalize({ x: 0.35, y: 0.82, z: 0.55 })

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

export function clamp01(v) {
  return clamp(v, 0, 1)
}

export function iround(x) {
  return Math.floor(x + 0.5)
}

export function hexToRgb(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return { r: 255, g: 0, b: 255 }
  return { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) }
}

export function smooth(t) {
  const x = clamp01(t)
  return x * x * (3 - 2 * x)
}

export function lerp(a, b, w) {
  return a + (b - a) * w
}

function keySpan(times, relMs) {
  let prev = null
  let next = null
  for (let i = 0; i < times.length; i++) {
    const kt = times[i]
    if (kt <= relMs && (prev === null || kt >= times[prev])) prev = i
    if (kt >= relMs && (next === null || kt <= times[next])) next = i
  }
  const p = prev ?? next ?? 0
  const n = next ?? p
  return [p, n]
}

function keyWeight(times, p, n, relMs) {
  const ta = times[p]
  const tb = times[n]
  if (tb <= ta) return 1
  return smooth((relMs - ta) / (tb - ta))
}

export function sampleClipPose(clip, relMs) {
  const ks = clip.keyframes || []
  if (!ks.length) {
    return { x: clip.x || 0, y: clip.y || 0, scale: clip.scale ?? 1, rotation: clip.rotation || 0, opacity: clip.opacity ?? 1 }
  }
  const times = ks.map((k) => k.t_ms)
  const [p, n] = keySpan(times, relMs)
  const w = keyWeight(times, p, n, relMs)
  const a = ks[p]
  const b = ks[n]
  return {
    x: lerp(a.x ?? 0, b.x ?? 0, w),
    y: lerp(a.y ?? 0, b.y ?? 0, w),
    scale: lerp(a.scale ?? 1, b.scale ?? 1, w),
    rotation: lerp(a.rotation ?? 0, b.rotation ?? 0, w),
    opacity: lerp(a.opacity ?? 1, b.opacity ?? 1, w),
  }
}

export function sampleObjectPose(obj, relMs) {
  const ks = obj.keyframes || []
  if (!ks.length) {
    return {
      x: obj.x || 0, y: obj.y || 0, z: obj.z || 0,
      rx: obj.rx || 0, ry: obj.ry || 0, rz: obj.rz || 0,
      sx: obj.sx ?? 1, sy: obj.sy ?? 1, sz: obj.sz ?? 1,
    }
  }
  const times = ks.map((k) => k.t_ms)
  const [p, n] = keySpan(times, relMs)
  const w = keyWeight(times, p, n, relMs)
  const a = ks[p]
  const b = ks[n]
  const L = (field, d) => lerp(a[field] ?? d, b[field] ?? d, w)
  return {
    x: L('x', 0), y: L('y', 0), z: L('z', 0),
    rx: L('rx', 0), ry: L('ry', 0), rz: L('rz', 0),
    sx: L('sx', 1), sy: L('sy', 1), sz: L('sz', 1),
  }
}

// ---------- 3D math ----------

const deg = (d) => (d * Math.PI) / 180

function rotateX(v, d) {
  const a = deg(d), c = Math.cos(a), s = Math.sin(a)
  return { x: v.x, y: v.y * c - v.z * s, z: v.y * s + v.z * c }
}
function rotateY(v, d) {
  const a = deg(d), c = Math.cos(a), s = Math.sin(a)
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c }
}
function rotateZ(v, d) {
  const a = deg(d), c = Math.cos(a), s = Math.sin(a)
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c, z: v.z }
}
function rotateEuler(v, rx, ry, rz) {
  return rotateZ(rotateY(rotateX(v, rx), ry), rz)
}
function normalize(v) {
  const len = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
  if (len <= 0) return { x: 0, y: 0, z: 0 }
  return { x: v.x / len, y: v.y / len, z: v.z / len }
}
function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}
function place(local, pose) {
  const r = rotateEuler(local, pose.rx, pose.ry, pose.rz)
  return { x: r.x + pose.x, y: r.y + pose.y, z: r.z + pose.z }
}
function worldToCam(v, cam) {
  const rel = { x: v.x - cam.x, y: v.y - cam.y, z: v.z - cam.z }
  return rotateX(rotateY(rel, -cam.ry), -cam.rx)
}
function quadCenter(a, b, c, d) {
  return { x: (a.x + b.x + c.x + d.x) * 0.25, y: (a.y + b.y + c.y + d.y) * 0.25, z: (a.z + b.z + c.z + d.z) * 0.25 }
}
function clipNear(poly) {
  const out = []
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % n]
    const aIn = a.z <= -NEAR
    const bIn = b.z <= -NEAR
    if (aIn) out.push(a)
    if (aIn !== bIn) {
      const t = (-NEAR - a.z) / (b.z - a.z)
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: -NEAR })
    }
  }
  return out
}

function addFace(faces, cam, focal, W, H, verts, normal, center, color, opacity, doubleSided) {
  const camPos = { x: cam.x, y: cam.y, z: cam.z }
  const toCam = { x: camPos.x - center.x, y: camPos.y - center.y, z: camPos.z - center.z }
  let n = normal
  if (dot(n, toCam) <= 0) {
    if (!doubleSided) return
    n = { x: -normal.x, y: -normal.y, z: -normal.z }
    if (dot(n, toCam) <= 0) return
  }
  const diffuse = Math.max(0, dot(n, LIGHT))
  const intensity = Math.min(1, 0.3 + 0.72 * diffuse)
  const projected = clipNear(verts.map((v) => worldToCam(v, cam)))
  if (projected.length < 3) return
  let depth = 0
  const pts = projected.map((v) => {
    const d = -v.z
    depth += d
    return { x: W * 0.5 + (v.x * focal) / d, y: H * 0.5 - (v.y * focal) / d }
  })
  depth /= projected.length
  faces.push({
    depth,
    pts,
    fill: `rgba(${Math.round(color.r * intensity)},${Math.round(color.g * intensity)},${Math.round(color.b * intensity)},${clamp01(opacity)})`,
  })
}

function addBoxFaces(faces, cam, focal, W, H, pose, color, opacity) {
  const hx = pose.sx * 0.5, hy = pose.sy * 0.5, hz = pose.sz * 0.5
  const v0 = place({ x: -hx, y: -hy, z: -hz }, pose)
  const v1 = place({ x: hx, y: -hy, z: -hz }, pose)
  const v2 = place({ x: hx, y: hy, z: -hz }, pose)
  const v3 = place({ x: -hx, y: hy, z: -hz }, pose)
  const v4 = place({ x: -hx, y: -hy, z: hz }, pose)
  const v5 = place({ x: hx, y: -hy, z: hz }, pose)
  const v6 = place({ x: hx, y: hy, z: hz }, pose)
  const v7 = place({ x: -hx, y: hy, z: hz }, pose)
  const nx = rotateEuler({ x: 1, y: 0, z: 0 }, pose.rx, pose.ry, pose.rz)
  const ny = rotateEuler({ x: 0, y: 1, z: 0 }, pose.rx, pose.ry, pose.rz)
  const nz = rotateEuler({ x: 0, y: 0, z: 1 }, pose.rx, pose.ry, pose.rz)
  addFace(faces, cam, focal, W, H, [v4, v5, v6, v7], nz, quadCenter(v4, v5, v6, v7), color, opacity, false)
  addFace(faces, cam, focal, W, H, [v1, v0, v3, v2], { x: -nz.x, y: -nz.y, z: -nz.z }, quadCenter(v1, v0, v3, v2), color, opacity, false)
  addFace(faces, cam, focal, W, H, [v5, v1, v2, v6], nx, quadCenter(v5, v1, v2, v6), color, opacity, false)
  addFace(faces, cam, focal, W, H, [v0, v4, v7, v3], { x: -nx.x, y: -nx.y, z: -nx.z }, quadCenter(v0, v4, v7, v3), color, opacity, false)
  addFace(faces, cam, focal, W, H, [v7, v6, v2, v3], ny, quadCenter(v7, v6, v2, v3), color, opacity, false)
  addFace(faces, cam, focal, W, H, [v0, v1, v5, v4], { x: -ny.x, y: -ny.y, z: -ny.z }, quadCenter(v0, v1, v5, v4), color, opacity, false)
}

function addPlaneFaces(faces, cam, focal, W, H, pose, color, opacity) {
  const hx = pose.sx * 0.5, hy = pose.sy * 0.5
  const v0 = place({ x: -hx, y: -hy, z: 0 }, pose)
  const v1 = place({ x: hx, y: -hy, z: 0 }, pose)
  const v2 = place({ x: hx, y: hy, z: 0 }, pose)
  const v3 = place({ x: -hx, y: hy, z: 0 }, pose)
  const nz = rotateEuler({ x: 0, y: 0, z: 1 }, pose.rx, pose.ry, pose.rz)
  addFace(faces, cam, focal, W, H, [v0, v1, v2, v3], nz, quadCenter(v0, v1, v2, v3), color, opacity, true)
}

function drawScene(ctx, project, tMs, W, H) {
  const scene = project.scene || {}
  const objects = scene.objects || []
  if (!objects.length) return
  const cam = { x: 0.6, y: 1.8, z: 6.4, rx: -10, ry: 8, fov: 50, ...(scene.camera || {}) }
  const focal = (H * 0.5) / Math.tan(deg(cam.fov) * 0.5)
  const faces = []
  for (const obj of objects) {
    const start = obj.start_ms ?? 0
    const dur = obj.dur_ms ?? 3600000
    if (tMs < start || tMs >= start + dur) continue
    const opacity = clamp01(obj.opacity ?? 1)
    if (opacity <= 0) continue
    const pose = sampleObjectPose(obj, tMs - start)
    const color = hexToRgb(obj.color || '#e85d75')
    if (obj.kind === 'plane') addPlaneFaces(faces, cam, focal, W, H, pose, color, opacity)
    else addBoxFaces(faces, cam, focal, W, H, pose, color, opacity)
  }
  faces.sort((a, b) => b.depth - a.depth)
  for (const face of faces) {
    ctx.beginPath()
    ctx.moveTo(face.pts[0].x, face.pts[0].y)
    for (let i = 1; i < face.pts.length; i++) ctx.lineTo(face.pts[i].x, face.pts[i].y)
    ctx.closePath()
    ctx.fillStyle = face.fill
    ctx.fill()
  }
}

// ---------- 2D layers ----------

function drawText(ctx, project, clip, pose, W, H) {
  const a = clamp01(pose.opacity)
  if (a <= 0 || pose.scale <= 0) return
  const sc = W / project.width
  let cell = Math.floor(pose.scale * (H / 360) + 0.5)
  if (cell < 1) return
  cell = Math.min(cell, 2048)
  const c = hexToRgb(clip.color)
  ctx.fillStyle = `rgba(${c.r},${c.g},${c.b},${a})`
  const centerX = W * 0.5 + pose.x * sc
  const centerY = H * 0.5 + pose.y * sc
  const lines = String(clip.text ?? '').split('\n')
  const nlines = lines.length
  if (!nlines) return
  const top = iround(centerY - ((nlines * 10 - 2) * cell) / 2)
  for (let li = 0; li < nlines; li++) {
    const chars = Array.from(lines[li])
    if (!chars.length) continue
    const lineW = chars.length * 8 * cell
    const xLeft = iround(centerX - lineW / 2)
    const yLine = top + li * 10 * cell
    for (let gi = 0; gi < chars.length; gi++) {
      let code = chars[gi].codePointAt(0)
      if (code < 32 || code > 126) code = 63
      const base = (code - 32) * 8
      const gx = xLeft + gi * 8 * cell
      for (let row = 0; row < 8; row++) {
        const bits = FONT[base + row]
        if (!bits) continue
        for (let col = 0; col < 8; col++) {
          if ((bits >> col) & 1) ctx.fillRect(gx + col * cell, yLine + row * cell, cell, cell)
        }
      }
    }
  }
}

export function mediaUrlFor(projectId, clip, relMs) {
  if (!projectId || !clip.src) return null
  const frames = clip.src_frames ?? 1
  const fps = clip.src_fps ?? 0
  if (clip.kind === 'video' && frames > 1 && fps > 0) {
    let idx = Math.floor(((clip.trim_in_ms || 0) + relMs) * fps / 1000)
    if (idx >= frames) idx = frames - 1
    if (idx < 0) idx = 0
    return `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(clip.src)}/${String(idx).padStart(5, '0')}.jpg`
  }
  return `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(clip.src)}/poster.jpg`
}

function drawMedia(ctx, project, projectId, clip, pose, relMs, W, H, getImage) {
  const opacity = clamp01(pose.opacity)
  if (opacity <= 0 || pose.scale <= 0) return
  if (!projectId || typeof getImage !== 'function') return
  const url = mediaUrlFor(projectId, clip, relMs)
  if (!url) return
  const img = getImage(url)
  if (!img || !img.complete || !img.naturalWidth) return
  const sc = W / project.width
  const cx = W * 0.5 + pose.x * sc
  const cy = H * 0.5 + pose.y * sc
  const iw = img.naturalWidth
  const ih = img.naturalHeight
  const sa = iw / ih
  const fa = W / H
  let sx = 0, sy = 0, sw = iw, sh = ih
  if (sa > fa) {
    sw = ih * fa
    sx = (iw - sw) / 2
  } else {
    sh = iw / fa
    sy = (ih - sh) / 2
  }
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.translate(cx, cy)
  ctx.rotate(deg(pose.rotation))
  ctx.scale(pose.scale, pose.scale)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, sx, sy, sw, sh, -W / 2, -H / 2, W, H)
  ctx.restore()
}

function drawClip(ctx, project, projectId, clip, tMs, W, H, getImage) {
  const start = clip.start_ms ?? 0
  const dur = clip.dur_ms ?? 0
  if (tMs < start || tMs >= start + dur) return
  const rel = tMs - start
  const pose = sampleClipPose(clip, rel)
  if (clip.kind === 'color') {
    const a = clamp01(pose.opacity)
    if (a <= 0) return
    const c1 = hexToRgb(clip.color)
    const c2 = hexToRgb(clip.color2 || '#000000')
    const g = ctx.createLinearGradient(0, 0, 0, H)
    g.addColorStop(0, `rgba(${c1.r},${c1.g},${c1.b},${a})`)
    g.addColorStop(1, `rgba(${c2.r},${c2.g},${c2.b},${a})`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  } else if (clip.kind === 'text') {
    drawText(ctx, project, clip, pose, W, H)
  } else if (clip.kind === 'image' || clip.kind === 'video') {
    drawMedia(ctx, project, projectId, clip, pose, rel, W, H, getImage)
  }
}

/** Draw the whole project at `timeMs` onto a 2D canvas context. */
export function drawFrame(ctx, project, timeMs, { projectId = null, getImage = null } = {}) {
  const W = ctx.canvas.width
  const H = ctx.canvas.height
  const bg1 = hexToRgb(project.background || '#0b0b14')
  const bg2 = hexToRgb(project.background2 || '#1c1030')
  const g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, `rgb(${bg1.r},${bg1.g},${bg1.b})`)
  g.addColorStop(1, `rgb(${bg2.r},${bg2.g},${bg2.b})`)
  ctx.save()
  ctx.globalAlpha = 1
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  const tracks = project.tracks || []
  for (const track of tracks) {
    if (track.kind !== 'video') continue
    for (const clip of track.clips || []) drawClip(ctx, project, projectId, clip, timeMs, W, H, getImage)
  }
  drawScene(ctx, project, timeMs, W, H)
  for (const track of tracks) {
    if (track.kind !== 'overlay') continue
    for (const clip of track.clips || []) drawClip(ctx, project, projectId, clip, timeMs, W, H, getImage)
  }
  ctx.restore()
}

/**
 * Cached Image loader for preview frames. `onLoad` fires when a new URL has
 * finished decoding so the caller can schedule a repaint.
 */
export function createImageCache(onLoad) {
  const cache = new Map()
  function get(url) {
    let entry = cache.get(url)
    if (entry) return entry.img
    const img = new Image()
    entry = { img }
    cache.set(url, entry)
    img.decoding = 'async'
    img.onload = () => onLoad && onLoad(url)
    img.onerror = () => {
      // Keep the failed entry so we do not hammer the server; a project reload clears the cache.
      entry.failed = true
    }
    img.src = url
    return img
  }
  return { get, clear: () => cache.clear() }
}
