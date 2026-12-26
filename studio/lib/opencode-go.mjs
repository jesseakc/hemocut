// Minimal OpenCode Go client (chat completions via SSE, model list, usage).
// Docs: https://opencode.ai/docs/console/go/ and /console/api/inference/
import { FALLBACK_MODELS } from './fallback-models.mjs'

export const USER_AGENT = 'hemocut/0.1 (+https://github.com/jesseakc/hemocut)'

export class GoApiError extends Error {
  constructor(message, { status = 0, body = '' } = {}) {
    super(message)
    this.name = 'GoApiError'
    this.status = status
    this.body = body
  }
}

function baseHeaders(apiKey, extra = {}) {
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', ...extra }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  return headers
}

function errorFromResponse(status, text) {
  let message = ''
  try {
    const parsed = JSON.parse(text)
    message = parsed?.error?.message || parsed?.message || ''
  } catch {
    message = String(text || '').slice(0, 300)
  }
  if (status === 401) return new GoApiError('OpenCode Go rejected the API key (401). Check the key in Settings.', { status, body: text })
  if (status === 402) return new GoApiError('OpenCode balance is empty (402). Add credit or use Go models within your plan limits.', { status, body: text })
  if (status === 403) return new GoApiError(message || 'This key is not covered by an active OpenCode Go subscription (403).', { status, body: text })
  if (status === 429) return new GoApiError(message || 'OpenCode Go usage limit reached (429). Try again when the window resets, or pick another allowed model.', { status, body: text })
  return new GoApiError(message || `OpenCode Go request failed (${status})`, { status, body: text })
}

function modelSummary(m) {
  const input = Array.isArray(m.modalities?.input) ? m.modalities.input : ['text']
  return {
    id: m.id,
    name: m.name || m.id,
    context: m.limit?.context ?? 0,
    output: m.limit?.output ?? 0,
    input,
    image: input.some((x) => x.startsWith('image/')),
    video: input.some((x) => x.startsWith('video/')),
    audio: input.some((x) => x.startsWith('audio/')),
    monthlyUsage: m.go?.monthly_usage?.go ?? null,
    zdr: m.go?.zdr ?? null,
    training: m.go?.training ?? null,
    featured: m.go?.featured ?? false,
  }
}

function sortModels(models) {
  return [...models].sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name))
}

/** Fetch the Go model catalog (chat-completions models only). Falls back to a snapshot. */
export async function fetchModels({ apiKey, baseUrl, fetchImpl = fetch, timeoutMs = 10_000 }) {
  try {
    const res = await fetchImpl(`${baseUrl}/v1/models`, {
      headers: baseHeaders(apiKey),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw errorFromResponse(res.status, text)
    }
    const data = await res.json()
    const models = (data?.data || [])
      .filter((m) => m && m.type === 'chat' && m.api && m.api['chat-completions'])
      .map(modelSummary)
    if (!models.length) throw new Error('model list was empty')
    return { models: sortModels(models), source: 'live' }
  } catch (err) {
    return {
      models: sortModels(FALLBACK_MODELS.map(modelSummary)),
      source: 'fallback',
      warning: err instanceof Error ? err.message : String(err),
    }
  }
}

/**
 * Stream one chat completion. Calls `onDelta(text)` per token chunk and resolves
 * with `{ text, usage, finishReason }`. `sessionId` is sent as x-opencode-session.
 */
export async function chatStream({
  apiKey,
  baseUrl,
  model,
  messages,
  sessionId,
  signal,
  fetchImpl = fetch,
  onDelta,
  extraBody = {},
}) {
  if (!apiKey) throw new GoApiError('No OpenCode Go API key is configured. Add one in Settings.', { status: 401 })
  const body = {
    model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    ...extraBody,
  }
  const headers = baseHeaders(apiKey, {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'x-opencode-session': sessionId || 'hemocut-session',
  })
  let res
  try {
    res = await fetchImpl(`${baseUrl}/openai/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new GoApiError(`Could not reach OpenCode Go: ${err?.message || err}`)
  }
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '')
    throw errorFromResponse(res.status, text)
  }

  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let usage = null
  let finishReason = null

  const handleLine = (rawLine) => {
    const line = rawLine.replace(/\r$/, '')
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return
    let evt
    try {
      evt = JSON.parse(data)
    } catch {
      return
    }
    if (evt.error) {
      throw new GoApiError(evt.error.message || 'The model returned an error mid-stream.', { status: 502 })
    }
    if (evt.usage) usage = evt.usage
    const choice = evt.choices?.[0]
    if (!choice) return
    if (choice.finish_reason) finishReason = choice.finish_reason
    let delta = choice.delta?.content
    if (Array.isArray(delta)) {
      delta = delta.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('')
    }
    if (typeof delta === 'string' && delta) {
      text += delta
      if (onDelta) onDelta(delta)
    }
  }

  for await (const chunk of res.body) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    buffer += decoder.decode(chunk, { stream: true })
    let idx
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 1)
      handleLine(line)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) handleLine(buffer.trim())
  return { text, usage, finishReason }
}

/** Remaining Go allowance meters, or throws on failure. */
export async function fetchUsage({ apiKey, baseUrl, fetchImpl = fetch, timeoutMs = 10_000 }) {
  if (!apiKey) throw new GoApiError('No OpenCode Go API key is configured.', { status: 401 })
  const res = await fetchImpl(`${baseUrl}/v1/usage`, {
    headers: baseHeaders(apiKey),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw errorFromResponse(res.status, text)
  }
  return res.json()
}
