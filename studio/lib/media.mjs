// Media ingest and export helpers. ffmpeg/ffprobe own codec I/O; the Blood
// engine owns composition and rendering.
import { spawn } from 'node:child_process'
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, writeSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const PROXY_FPS = 12
export const PROXY_MAX_W = 640
export const PROXY_MAX_H = 360
export const MAX_VIDEO_SECONDS = 120
export const MAX_IMAGE_PIXELS = 100_000_000

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff', 'avif', 'gif'])
const VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', '3gp', 'ts'])

export class MediaError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'MediaError'
    this.status = status
  }
}

export function fitWithin(w, h, maxW, maxH) {
  const ratio = Math.min(maxW / w, maxH / h, 1)
  const even = (n) => Math.max(2, Math.round(n / 2) * 2)
  return { width: even(w * ratio), height: even(h * ratio) }
}

function run(bin, args, { timeoutMs = 180_000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    let child
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      rejectPromise(new MediaError(`Cannot start ${bin}: ${err.message}`, 500))
      return
    }
    const out = []
    let err = ''
    let size = 0
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    child.stdout.on('data', (d) => {
      size += d.length
      if (size > 64 * 1024 * 1024) child.kill('SIGKILL')
      else out.push(d)
    })
    child.stderr.on('data', (d) => {
      err += d.toString('utf8')
      if (err.length > 32_000) err = err.slice(-16_000)
    })
    child.on('error', (e) => {
      clearTimeout(timer)
      rejectPromise(new MediaError(`Cannot start ${bin}: ${e.message}`, 500))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (timedOut) return rejectPromise(new MediaError('Media command timed out', 504))
      if (code !== 0) return rejectPromise(new MediaError(err.trim().split('\n').slice(-2).join(' ') || `${bin} exited ${code}`, 422))
      resolvePromise({ stdout: Buffer.concat(out), stderr: err })
    })
  })
}

export async function checkTool(bin, args = ['-version']) {
  try {
    const r = await run(bin, args, { timeoutMs: 8000 })
    return r.stdout.toString('utf8').split('\n')[0] || 'available'
  } catch {
    return null
  }
}

export async function probe({ ffprobePath, file }) {
  const { stdout } = await run(ffprobePath, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file])
  let info
  try {
    info = JSON.parse(stdout.toString('utf8'))
  } catch {
    throw new MediaError('ffprobe returned invalid JSON', 422)
  }
  const streams = Array.isArray(info.streams) ? info.streams : []
  const video = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1)
  if (!video) throw new MediaError('No video or image stream found in that file.')
  const duration = Number(info.format?.duration ?? video.duration ?? 0)
  let fps = 0
  if (typeof video.r_frame_rate === 'string' && video.r_frame_rate.includes('/')) {
    const [a, b] = video.r_frame_rate.split('/').map(Number)
    if (b > 0) fps = a / b
  }
  return {
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
    durationSeconds: Number.isFinite(duration) ? duration : 0,
    fps: Number.isFinite(fps) ? fps : 0,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    videoCodec: video.codec_name || '',
    formatName: info.format?.format_name || '',
  }
}

/**
 * Convert an uploaded file into Hemocut proxy media inside `<mediaRoot>/<id>/`:
 *   meta.json, poster.jpg, NNNNN.rgba frames (640x360 max raw RGBA),
 *   NNNNN.jpg preview frames for videos.
 */
export async function importMedia({ ffmpegPath, ffprobePath, sourcePath, originalName, id, mediaRoot, onProgress }) {
  const ext = String(originalName || '').toLowerCase().split('.').pop() || ''
  const info = await probe({ ffprobePath, file: sourcePath })
  if (!info.width || !info.height) throw new MediaError('Could not read the media dimensions.')
  const isImage = IMAGE_EXTS.has(ext) && !(ext === 'gif' && info.durationSeconds > 0.2)
  const isVideo = !isImage && (VIDEO_EXTS.has(ext) || info.durationSeconds > 0.05)
  if (!isImage && !isVideo) throw new MediaError(`Unsupported file type "${ext || 'unknown'}". Use an image or a common video format.`)
  if (isImage && info.width * info.height > MAX_IMAGE_PIXELS) throw new MediaError('That image is too large.')

  const proxy = fitWithin(info.width, info.height, PROXY_MAX_W, PROXY_MAX_H)
  const finalDir = join(mediaRoot, id)
  const tempDir = join(mediaRoot, `.tmp-${id}`)
  await mkdir(tempDir, { recursive: true })
  const report = (p) => onProgress?.(Math.max(0, Math.min(1, p)))

  try {
    let frames = 1
    let durationMs = 0
    let fps = 0
    if (isImage) {
      await run(ffmpegPath, [
        '-nostdin', '-y', '-loglevel', 'error', '-i', sourcePath,
        '-frames:v', '1', '-vf', `scale=${proxy.width}:${proxy.height}`,
        '-f', 'rawvideo', '-pix_fmt', 'rgba', join(tempDir, '00000.rgba'),
      ])
      await run(ffmpegPath, [
        '-nostdin', '-y', '-loglevel', 'error', '-i', sourcePath,
        '-frames:v', '1', '-vf', `scale=${proxy.width}:${proxy.height}`, '-q:v', '4', join(tempDir, 'poster.jpg'),
      ])
      await rm(join(tempDir, '00000.jpg'), { force: true })
    } else {
      if (info.durationSeconds > MAX_VIDEO_SECONDS) {
        throw new MediaError(`Videos longer than ${MAX_VIDEO_SECONDS}s are not supported yet (this one is ${info.durationSeconds.toFixed(1)}s).`, 413)
      }
      durationMs = Math.max(1, Math.round(info.durationSeconds * 1000))
      fps = PROXY_FPS
      const frameBytes = proxy.width * proxy.height * 4
      let count = 0
      const expectedFrames = Math.max(1, Math.round((durationMs * PROXY_FPS) / 1000))
      await new Promise((resolvePromise, rejectPromise) => {
        const ff = spawn(ffmpegPath, [
          '-nostdin', '-y', '-loglevel', 'error', '-i', sourcePath,
          '-vf', `fps=${PROXY_FPS},scale=${proxy.width}:${proxy.height}`,
          '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
        ], { stdio: ['ignore', 'pipe', 'pipe'] })
        let pending = Buffer.alloc(0)
        let fd = -1
        let err = ''
        let failed = false
        const fail = (e) => {
          if (failed) return
          failed = true
          if (fd >= 0) {
            try { closeSync(fd) } catch {}
            fd = -1
          }
          ff.kill('SIGKILL')
          rejectPromise(e)
        }
        ff.stderr.on('data', (d) => { err += d.toString('utf8') })
        ff.on('error', (e) => fail(new MediaError(`Cannot start ffmpeg: ${e.message}`, 500)))
        ff.stdout.on('data', (chunk) => {
          try {
            pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
            while (pending.length >= frameBytes) {
              if (fd < 0) fd = openSync(join(tempDir, `${String(count).padStart(5, '0')}.rgba`), 'w')
              writeSync(fd, pending, 0, frameBytes)
              closeSync(fd)
              fd = -1
              pending = pending.subarray(frameBytes)
              count++
              if (count > MAX_VIDEO_SECONDS * PROXY_FPS + 24) throw new Error('too many frames')
              if (count % 6 === 0) report(Math.min(0.8, (count / expectedFrames) * 0.8))
            }
          } catch (e) {
            fail(e instanceof MediaError ? e : new MediaError(`Frame extraction failed: ${e.message}`, 422))
          }
        })
        ff.on('close', (code) => {
          if (failed) return
          if (code !== 0) return rejectPromise(new MediaError(err.trim().split('\n').slice(-2).join(' ') || `ffmpeg exited ${code}`, 422))
          if (count < 1) return rejectPromise(new MediaError('No video frames could be decoded.', 422))
          resolvePromise()
        })
      })
      frames = count
      report(0.85)
      // JPEG proxies for the browser preview and timeline thumbnails.
      await run(ffmpegPath, [
        '-nostdin', '-y', '-loglevel', 'error', '-i', sourcePath,
        '-vf', `fps=${PROXY_FPS},scale=${proxy.width}:${proxy.height}`,
        '-q:v', '5', '-start_number', '0', join(tempDir, '%05d.jpg'),
      ], { timeoutMs: 240_000 })
      const jpgs = (await readdir(tempDir)).filter((f) => /^\d{5}\.jpg$/.test(f)).sort()
      if (jpgs.length) await copyFile(join(tempDir, jpgs[0]), join(tempDir, 'poster.jpg'))
      else throw new MediaError('Could not build preview frames.', 500)
      report(0.97)
    }

    const meta = {
      id,
      kind: isImage ? 'image' : 'video',
      name: String(originalName || (isImage ? 'image' : 'video')).slice(0, 120),
      width: proxy.width,
      height: proxy.height,
      sourceWidth: info.width,
      sourceHeight: info.height,
      fps,
      frames,
      durationMs: isImage ? 0 : durationMs,
      hasAudio: info.hasAudio,
      createdAt: new Date().toISOString(),
    }
    await writeFile(join(tempDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
    await rm(finalDir, { recursive: true, force: true })
    await rename(tempDir, finalDir)
    report(1)
    return meta
  } catch (err) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
    throw err
  }
}

export async function readMediaMeta(mediaDir) {
  try {
    return JSON.parse(await readFile(join(mediaDir, 'meta.json'), 'utf8'))
  } catch {
    return null
  }
}

/**
 * Render the whole timeline with the Blood engine (`render-seq`) and encode it
 * to H.264 MP4 through ffmpeg. Progress is derived from PPM bytes received.
 */
export function exportVideo({ engine, ffmpegPath, project, mediaRoot, outPath, width, height, fps, onProgress }) {
  const total = Math.max(1, Math.ceil((project.duration_ms * fps) / 1000))
  const headerBytes = Buffer.byteLength(`P6\n${width} ${height}\n255\n`)
  const frameBytes = headerBytes + width * height * 3
  const { child: eng, done: engineDone } = engine.renderSeq(project, { width, height, fps, start: 0, count: total, mediaRoot })
  const ff = spawn(ffmpegPath, [
    '-nostdin', '-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-vcodec', 'ppm', '-framerate', String(fps), '-i', 'pipe:0',
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', '-r', String(fps), outPath,
  ], { stdio: ['pipe', 'ignore', 'pipe'] })
  let ffErr = ''
  ff.stderr.on('data', (d) => {
    ffErr += d.toString('utf8')
    if (ffErr.length > 32_000) ffErr = ffErr.slice(-16_000)
  })
  let got = 0
  eng.stdout.on('data', (chunk) => {
    got += chunk.length
    if (onProgress) onProgress(Math.min(0.99, got / (frameBytes * total)))
  })
  eng.stdout.pipe(ff.stdin)
  ff.stdin.on('error', () => {})
  const ffDone = new Promise((resolvePromise, rejectPromise) => {
    ff.on('error', (e) => rejectPromise(new MediaError(`Cannot start ffmpeg: ${e.message}`, 500)))
    ff.on('close', (code) => {
      if (code === 0) resolvePromise()
      else rejectPromise(new MediaError(ffErr.trim().split('\n').slice(-3).join(' ') || `ffmpeg exited ${code}`, 500))
    })
  })
  return Promise.all([engineDone, ffDone]).then(
    () => {
      if (onProgress) onProgress(1)
      return { frames: total, bytes: got }
    },
    (err) => {
      eng.kill('SIGKILL')
      ff.kill('SIGKILL')
      throw err
    },
  )
}

/** Convert one PPM frame to PNG by piping through ffmpeg. */
export async function ppmToPng({ ffmpegPath, ppm }) {
  return new Promise((resolvePromise, rejectPromise) => {
    let child
    try {
      child = spawn(ffmpegPath, [
        '-nostdin', '-y', '-loglevel', 'error', '-f', 'image2pipe', '-vcodec', 'ppm', '-i', 'pipe:0',
        '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1',
      ], { stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      rejectPromise(new MediaError(`Cannot start ffmpeg: ${err.message}`, 500))
      return
    }
    const out = []
    let err = ''
    let size = 0
    child.stdout.on('data', (d) => {
      size += d.length
      if (size > 64 * 1024 * 1024) child.kill('SIGKILL')
      else out.push(d)
    })
    child.stderr.on('data', (d) => { err += d.toString('utf8') })
    child.on('error', (e) => rejectPromise(new MediaError(`Cannot start ffmpeg: ${e.message}`, 500)))
    child.on('close', (code) => {
      if (code !== 0) return rejectPromise(new MediaError(err.trim().split('\n').slice(-2).join(' ') || `ffmpeg exited ${code}`, 500))
      resolvePromise(Buffer.concat(out))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(ppm)
  })
}


// ---------- export-time master media (true 4K / 60 fps detail from originals) ----------

/** Extract raw RGBA frames from a source video into `outDir` as 00000.rgba, 00001.rgba, ... */
function extractRawFrames({ ffmpegPath, sourcePath, outDir, startSec, durSec, fps, width, height, maxFrames, onFrame }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const frameBytes = width * height * 4
    const args = [
      '-nostdin', '-y', '-loglevel', 'error',
      '-ss', String(startSec), '-i', sourcePath, '-t', String(durSec),
      '-vf', `fps=${fps},scale=${width}:${height}:flags=lanczos`,
      '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ]
    let ff
    try {
      ff = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      rejectPromise(new MediaError(`Cannot start ffmpeg: ${err.message}`, 500))
      return
    }
    let pending = Buffer.alloc(0)
    let count = 0
    let fd = -1
    let stderr = ''
    let failed = false
    const closeFd = () => {
      if (fd >= 0) {
        try { closeSync(fd) } catch {}
        fd = -1
      }
    }
    const fail = (err) => {
      if (failed) return
      failed = true
      clearTimeout(timer)
      closeFd()
      ff.kill('SIGKILL')
      rejectPromise(err)
    }
    const timer = setTimeout(() => fail(new MediaError('Master frame extraction timed out', 504)), Math.max(180_000, Math.min(3_600_000, durSec * 10_000)))
    ff.stderr.on('data', (d) => {
      stderr += d.toString('utf8')
      if (stderr.length > 16_000) stderr = stderr.slice(-8000)
    })
    ff.on('error', (e) => fail(new MediaError(`Cannot start ffmpeg: ${e.message}`, 500)))
    ff.stdout.on('data', (chunk) => {
      if (failed) return
      try {
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
        while (pending.length >= frameBytes) {
          if (count >= maxFrames) {
            fail(new MediaError('Master frame extraction produced more frames than expected', 422))
            return
          }
          if (fd < 0) fd = openSync(join(outDir, `${String(count).padStart(5, '0')}.rgba`), 'w')
          let off = 0
          while (off < frameBytes) off += writeSync(fd, pending, off, frameBytes - off)
          closeFd()
          pending = pending.subarray(frameBytes)
          count++
          onFrame?.(count)
        }
      } catch (e) {
        fail(e instanceof MediaError ? e : new MediaError(`Master frame write failed: ${e.message}`, 500))
      }
    })
    ff.on('close', (code) => {
      if (failed) return
      clearTimeout(timer)
      closeFd()
      if (code !== 0) {
        rejectPromise(new MediaError(stderr.trim().split('\n').slice(-2).join(' ') || `ffmpeg exited ${code}`, 422))
        return
      }
      resolvePromise(count)
    })
  })
}

function evenFloor(n) {
  return Math.max(2, Math.floor(n / 2) * 2)
}

function linkDir(target, linkPath) {
  try {
    symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
  } catch {
    cpSync(target, linkPath, { recursive: true, filter: (src) => !src.endsWith('/source') && !src.endsWith('\\source') && !src.includes('/.uploads') })
  }
}

/**
 * Build the per-export media workspace. Exports always render from the same alias root:
 *  - photos: a master raw frame is extracted from the kept original at up to export resolution,
 *  - videos: master raw frames are extracted from the original at the export fps/resolution
 *    for just the clip's source range, choosing the full tier or a half-resolution tier that
 *    fits the temp byte budget; otherwise the proxy is used,
 *  - proxy fallbacks: the proxy directory is linked under the alias.
 * `cleanup()` removes the whole workspace (master frames included).
 */
export async function prepareExportMedia({ ffmpegPath, project, mediaRoot, width, height, fps, jobId, budgetBytes = 6144 * 1024 * 1024, mode = 'auto', onProgress }) {
  const exportProject = structuredClone(project)
  const workRoot = join(mediaRoot, `.export-${jobId}`)
  rmSync(workRoot, { recursive: true, force: true })
  mkdirSync(workRoot, { recursive: true })
  const cleanup = () => {
    try { rmSync(workRoot, { recursive: true, force: true }) } catch {}
  }
  const plan = []
  const clips = []
  for (const track of exportProject.tracks) {
    for (const clip of track.clips) {
      if ((clip.kind === 'image' || clip.kind === 'video') && clip.src) clips.push(clip)
    }
  }
  if (!clips.length) return { exportProject, mediaRoot: workRoot, plan, cleanup }

  let remaining = Math.max(0, budgetBytes)
  let aliasN = 0
  try {
    for (let ci = 0; ci < clips.length; ci++) {
      const clip = clips[ci]
      const originalSrc = clip.src
      const mediaDir = join(mediaRoot, originalSrc)
      let meta = null
      try { meta = JSON.parse(readFileSync(join(mediaDir, 'meta.json'), 'utf8')) } catch {}
      const sourcePath = join(mediaDir, 'source')
      const hasSource = existsSync(sourcePath)
      const canMaster = mode !== 'proxy' && hasSource && meta && Number(meta.sourceWidth) > 0 && Number(meta.sourceHeight) > 0
      const alias = `x${aliasN++}`
      const linkPath = join(workRoot, alias)
      let done = false
      const report = (fraction) => onProgress?.((ci + Math.min(1, Math.max(0, fraction))) / clips.length)

      if (canMaster && clip.kind === 'image') {
        const dims = fitWithin(Number(meta.sourceWidth), Number(meta.sourceHeight), Math.min(3840, width), Math.min(2160, height))
        const bytes = dims.width * dims.height * 4
        if (bytes <= remaining) {
          try {
            mkdirSync(linkPath, { recursive: true })
            await run(ffmpegPath, [
              '-nostdin', '-y', '-loglevel', 'error', '-i', sourcePath, '-frames:v', '1',
              '-vf', `scale=${dims.width}:${dims.height}:flags=lanczos`,
              '-f', 'rawvideo', '-pix_fmt', 'rgba', join(linkPath, '00000.rgba'),
            ])
            remaining -= bytes
            clip.src = alias
            clip.src_w = dims.width
            clip.src_h = dims.height
            clip.src_frames = 1
            clip.src_fps = 0
            clip.trim_in_ms = 0
            plan.push({ clipId: clip.id, mediaId: originalSrc, kind: 'image', quality: 'master', width: dims.width, height: dims.height, frames: 1 })
            done = true
          } catch {
            rmSync(linkPath, { recursive: true, force: true })
          }
        }
      }

      if (canMaster && clip.kind === 'video' && !done) {
        const durMs = Math.max(1, clip.dur_ms)
        const expectedFrames = Math.max(1, Math.ceil((durMs * fps) / 1000) + 1)
        const full = fitWithin(Number(meta.sourceWidth), Number(meta.sourceHeight), Math.min(3840, width), Math.min(2160, height))
        const half = { width: evenFloor(full.width / 2), height: evenFloor(full.height / 2) }
        const tiers = [{ tier: 'full', ...full }]
        if (half.width < full.width || half.height < full.height) tiers.push({ tier: 'half', ...half })
        for (const tier of tiers) {
          const estBytes = expectedFrames * tier.width * tier.height * 4
          if (estBytes > remaining) continue
          try {
            mkdirSync(linkPath, { recursive: true })
            const extracted = await extractRawFrames({
              ffmpegPath,
              sourcePath,
              outDir: linkPath,
              startSec: Math.max(0, (clip.trim_in_ms || 0) / 1000),
              durSec: durMs / 1000,
              fps,
              width: tier.width,
              height: tier.height,
              maxFrames: expectedFrames + 2,
              onFrame: (n) => report(n / expectedFrames),
            })
            if (extracted < 1) throw new MediaError('No frames could be extracted from the original', 422)
            remaining -= extracted * tier.width * tier.height * 4
            clip.src = alias
            clip.src_w = tier.width
            clip.src_h = tier.height
            clip.src_fps = fps
            clip.src_frames = extracted
            clip.trim_in_ms = 0
            plan.push({ clipId: clip.id, mediaId: originalSrc, kind: 'video', quality: 'master', tier: tier.tier, width: tier.width, height: tier.height, fps, frames: extracted })
            done = true
            break
          } catch {
            rmSync(linkPath, { recursive: true, force: true })
          }
        }
      }

      if (!done) {
        linkDir(mediaDir, linkPath)
        clip.src = alias
        plan.push({
          clipId: clip.id,
          mediaId: originalSrc,
          kind: clip.kind,
          quality: 'proxy',
          width: clip.src_w,
          height: clip.src_h,
          frames: clip.src_frames,
          reason: mode === 'proxy' ? 'fast proxy export requested' : !hasSource ? 'original not kept for this media' : 'master frames would exceed the temp budget',
        })
      }
      report(1)
    }
    return { exportProject, mediaRoot: workRoot, plan, cleanup }
  } catch (err) {
    cleanup()
    throw err
  }
}
