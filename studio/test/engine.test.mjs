import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createEngine, EngineError } from '../lib/engine.mjs'
import { REPO_ROOT } from '../lib/config.mjs'

const bin = join(REPO_ROOT, 'bin', 'hemocut-engine')
const skip = existsSync(bin) ? false : 'bin/hemocut-engine is not built (run: cd engine && blood build hemocut.main -o ../bin/hemocut-engine)'
const engine = createEngine({ bin })

test('engine reports its version and template summary', { skip }, async () => {
  const s = engine.status({ fresh: true })
  assert.equal(s.available, true)
  assert.match(s.version, /^\d+\.\d+\.\d+$/)
  const project = await engine.template()
  assert.equal(project.name, 'Hemo Demo')
  assert.equal(project.width, 3840)
  assert.equal(project.height, 2160)
  assert.equal(project.fps, 60)
  assert.equal(project.tracks.length, 3)
  const info = await engine.info(project)
  assert.equal(info.clips, 5)
  assert.equal(info.objects, 4)
  assert.equal(info.total_frames, 720)
})

test('engine apply adds, splits and validates clips atomically', { skip }, async () => {
  const p = await engine.template()
  const ops = [
    { op: 'add_track', kind: 'overlay', id: 't_ai', name: 'AI' },
    { op: 'add_clip', track: 't_ai', kind: 'text', id: 'c_ai', text: 'HELLO', at_ms: 1000, dur_ms: 1000, scale: 4 },
    { op: 'key_clip', clip: 'c_ai', at_ms: 1000, opacity: 0 },
    { op: 'key_clip', clip: 'c_ai', at_ms: 1250, opacity: 1 },
  ]
  const out = await engine.apply(p, ops)
  const track = out.tracks.find((t) => t.id === 't_ai')
  assert.ok(track)
  const clip = track.clips.find((c) => c.id === 'c_ai')
  assert.equal(clip.keyframes.length, 2)
  assert.equal(clip.keyframes[0].opacity, 0)

  await assert.rejects(
    () => engine.apply(p, [{ op: 'add_clip', track: 't_ai', kind: 'text' }]),
    (err) => err instanceof EngineError && err.status === 422 && /track not found/.test(err.message),
  )
  await assert.rejects(() => engine.apply(p, [{ op: 'not_real' }]), /unknown op/)
  await assert.rejects(() => engine.apply(p, 'nope'), /ops must be an array/)
})

test('engine render returns a PPM frame and rejects missing media', { skip }, async () => {
  const p = await engine.template()
  const ppm = await engine.renderPpm(p, { width: 160, height: 90, timeMs: 3000, mediaRoot: '/tmp' })
  assert.equal(ppm.subarray(0, 2).toString(), 'P6')
  assert.equal(ppm.length, Buffer.byteLength('P6\n160 90\n255\n') + 160 * 90 * 3)
  const bad = structuredClone(p)
  bad.tracks.push({ id: 't_missing', name: 'Missing', kind: 'video', clips: [{ id: 'c_missing', kind: 'image', start_ms: 0, dur_ms: 500, src: 'missing', src_kind: 'image', src_w: 10, src_h: 10, src_frames: 1, color: '#ffffff', color2: '#000000' }] })
  await assert.rejects(() => engine.renderPpm(bad, { width: 64, height: 36, timeMs: 100, mediaRoot: '/tmp' }), /cannot read media frame/)
})
