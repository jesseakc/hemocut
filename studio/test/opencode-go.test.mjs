import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { chatStream, fetchModels, fetchUsage, GoApiError, USER_AGENT } from '../lib/opencode-go.mjs'
import { FALLBACK_MODELS } from '../lib/fallback-models.mjs'

const requests = []
let modelStatus = 200
let usageStatus = 200
let chatMode = 'ok'

const stub = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8')
    requests.push({ url: req.url, method: req.method, headers: req.headers, body })
    if (req.url === '/v1/models') {
      res.writeHead(modelStatus, { 'Content-Type': 'application/json' })
      if (modelStatus !== 200) return res.end(JSON.stringify({ error: { message: 'nope' } }))
      return res.end(JSON.stringify({
        object: 'list',
        data: [
          { id: 'model-a', type: 'chat', name: 'Model A', modalities: { input: ['text', 'image/png'], output: ['text'] }, limit: { context: 1000, output: 100 }, api: { 'chat-completions': {} }, go: { monthly_usage: { go: 100 }, zdr: true, training: false, featured: true } },
          { id: 'model-b', type: 'chat', name: 'Model B no chat api', api: { responses: {} } },
          { id: 'model-c', type: 'embedding', name: 'Embed', api: { embeddings: {} } },
          { id: 'model-d', type: 'chat', name: 'Model D', modalities: { input: ['text', 'video/mp4'], output: ['text'] }, api: { 'chat-completions': {} }, go: { monthly_usage: { go: 15 }, zdr: false, training: false, featured: false } },
        ],
      }))
    }
    if (req.url === '/openai/v1/chat/completions') {
      if (chatMode === 'error429') {
        res.writeHead(429, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ error: { message: 'Go limit reached, resets tomorrow' } }))
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(': keep-alive\n\n')
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'world' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0, opencode: { allowance: 0.01 } } })}\n\n`)
      res.write('data: [DONE]\n\n')
      return res.end()
    }
    if (req.url === '/v1/usage') {
      res.writeHead(usageStatus, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify(usageStatus === 200 ? { usage: { rolling: { percent: 10 }, weekly: { percent: 20 }, monthly: { percent: 30 } } } : { error: { message: 'bad key' } }))
    }
    if (req.url === '/openai/v1/chat/completions-error') {
      res.writeHead(200)
      return res.end()
    }
    res.writeHead(404)
    res.end()
  })
})

await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve))
const baseUrl = `http://127.0.0.1:${stub.address().port}`
after(() => new Promise((resolve) => stub.close(resolve)))

test('fetchModels filters to chat-completions models and maps metadata', async () => {
  const result = await fetchModels({ apiKey: 'oc_sk_test', baseUrl })
  assert.equal(result.source, 'live')
  assert.deepEqual(result.models.map((m) => m.id), ['model-a', 'model-d'])
  const a = result.models[0]
  assert.equal(a.image, true)
  assert.equal(a.video, false)
  assert.equal(a.monthlyUsage, 100)
  assert.equal(a.featured, true)
  assert.equal(result.models[1].video, true)
  const req = requests.find((r) => r.url === '/v1/models')
  assert.equal(req.headers.authorization, 'Bearer oc_sk_test')
  assert.equal(req.headers['user-agent'], USER_AGENT)
})

test('fetchModels falls back to the bundled snapshot when the catalog fails', async () => {
  modelStatus = 500
  const result = await fetchModels({ apiKey: '', baseUrl })
  modelStatus = 200
  assert.equal(result.source, 'fallback')
  assert.ok(result.models.length >= 10)
  assert.equal(result.models.length, FALLBACK_MODELS.length)
  assert.ok(result.warning)
  assert.ok(result.models.some((m) => m.id === 'deepseek-v4.1-flash'))
})

test('chatStream streams deltas, sends session + UA headers and returns usage', async () => {
  const deltas = []
  const result = await chatStream({
    apiKey: 'oc_sk_test',
    baseUrl,
    model: 'model-a',
    messages: [{ role: 'user', content: 'hi' }],
    sessionId: 'hc_session123',
    onDelta: (t) => deltas.push(t),
  })
  assert.equal(result.text, 'Hello world')
  assert.deepEqual(deltas, ['Hello ', 'world'])
  assert.equal(result.usage.opencode.allowance, 0.01)
  assert.equal(result.finishReason, 'stop')
  const req = requests.filter((r) => r.url === '/openai/v1/chat/completions').at(-1)
  assert.equal(req.headers['x-opencode-session'], 'hc_session123')
  assert.equal(req.headers.authorization, 'Bearer oc_sk_test')
  assert.equal(req.headers['user-agent'], USER_AGENT)
  assert.match(req.headers.accept, /text\/event-stream/)
  const body = JSON.parse(req.body)
  assert.equal(body.model, 'model-a')
  assert.equal(body.stream, true)
  assert.equal(body.stream_options.include_usage, true)
})

test('chatStream maps upstream limits and missing keys to helpful errors', async () => {
  chatMode = 'error429'
  await assert.rejects(
    () => chatStream({ apiKey: 'oc_sk_test', baseUrl, model: 'model-a', messages: [], sessionId: 's' }),
    (err) => err instanceof GoApiError && err.status === 429 && /Go limit reached/.test(err.message),
  )
  chatMode = 'ok'
  await assert.rejects(
    () => chatStream({ apiKey: '', baseUrl, model: 'model-a', messages: [], sessionId: 's' }),
    (err) => err instanceof GoApiError && err.status === 401 && /No OpenCode Go API key/.test(err.message),
  )
})

test('fetchUsage returns meters and surfaces bad keys', async () => {
  const data = await fetchUsage({ apiKey: 'oc_sk_test', baseUrl })
  assert.equal(data.usage.rolling.percent, 10)
  usageStatus = 401
  await assert.rejects(() => fetchUsage({ apiKey: 'bad', baseUrl }), (err) => err instanceof GoApiError && err.status === 401)
  usageStatus = 200
})
