import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildMessages, buildSystemPrompt, extractPlan, stripPlanBlock } from '../lib/director.mjs'

const project = {
  version: 1,
  name: 'Demo',
  fps: 30,
  width: 1920,
  height: 1080,
  duration_ms: 12000,
  tracks: [{ id: 't2', name: 'Titles', kind: 'overlay', clips: [] }],
  scene: { camera: {}, objects: [] },
}

test('extractPlan reads a fenced plan block and strips it from the reply', () => {
  const reply = 'Done — I added a title that fades in.\n\n```plan\n{"ops":[{"op":"add_clip","track":"t2","kind":"text","text":"HI"},{"op":"key_clip","clip":"c1","at_ms":0,"opacity":0}]}\n```'
  const plan = extractPlan(reply)
  assert.ok(plan)
  assert.equal(plan.ops.length, 2)
  assert.equal(plan.ops[0].op, 'add_clip')
  assert.equal(stripPlanBlock(reply), 'Done — I added a title that fades in.')
})

test('extractPlan accepts ```json fences and bare JSON objects with ops', () => {
  assert.equal(extractPlan('Sure.\n```json\n{"ops":[{"op":"set_camera","fov":40}]}\n```').ops[0].op, 'set_camera')
  const raw = extractPlan('Here you go: {"ops":[{"op":"set_project","background":"#000000"}]} — enjoy!')
  assert.equal(raw.ops[0].op, 'set_project')
})

test('extractPlan ignores malformed blocks, non-plans and empty op arrays', () => {
  assert.equal(extractPlan('```plan\n{"ops":[ broken\n```'), null)
  assert.equal(extractPlan('```json\n{"hello":"world"}\n```'), null)
  assert.equal(extractPlan('{"ops":[]}'), null)
  assert.equal(extractPlan('{"ops":[{"nope":1},{"op":"add_track"}]}').ops.length, 1)
  // The last valid fenced plan wins.
  const multi = '```plan\n{"ops":[{"op":"first"}]}\n```\ntext\n```plan\n{"ops":[{"op":"second"}]}\n```'
  assert.equal(extractPlan(multi).ops[0].op, 'second')
})

test('extractPlan caps oversized plans at 64 ops', () => {
  const ops = Array.from({ length: 90 }, () => ({ op: 'add_track' }))
  const plan = extractPlan('```plan\n' + JSON.stringify({ ops }) + '\n```')
  assert.equal(plan.ops.length, 64)
})

test('buildSystemPrompt embeds the project, media library and op vocabulary', () => {
  const prompt = buildSystemPrompt(project, [
    { id: 'm_abc', name: 'clip.mp4', kind: 'video', width: 640, height: 360, fps: 12, frames: 36, durationMs: 3000 },
  ])
  assert.match(prompt, /"name":"Demo"/)
  assert.match(prompt, /"id":"m_abc"/)
  assert.match(prompt, /"src_fps":12/)
  assert.match(prompt, /key_clip/)
  assert.match(prompt, /```plan/)
  assert.match(prompt, /apply plan|at most 24 ops/i)
})

test('buildMessages keeps recent history and attaches images only for vision models', () => {
  const history = [
    { role: 'system', content: 'ignored' },
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'reply' },
    { role: 'user', content: '' },
  ]
  const noImage = buildMessages({ project, history, message: 'fade it', imageDataUrl: 'data:image/png;base64,AAAA', supportsImage: false })
  assert.equal(noImage.imageAttached, false)
  assert.equal(noImage.messages[0].role, 'system')
  assert.equal(noImage.messages.at(-1).content, 'fade it')
  assert.equal(noImage.messages.length, 2 + 2)

  const withImage = buildMessages({ project, history, message: 'look at this', imageDataUrl: 'data:image/jpeg;base64,AAAA', supportsImage: true })
  assert.equal(withImage.imageAttached, true)
  const last = withImage.messages.at(-1)
  assert.ok(Array.isArray(last.content))
  assert.equal(last.content[0].text, 'look at this')
  assert.equal(last.content[1].image_url.url, 'data:image/jpeg;base64,AAAA')

  const badImage = buildMessages({ project, history, message: 'x', imageDataUrl: 'data:text/html;base64,AAAA', supportsImage: true })
  assert.equal(badImage.imageAttached, false)
})
