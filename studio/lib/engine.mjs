// Thin JSON-lines bridge to the Hemocut Blood engine CLI.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

export class EngineError extends Error {
  constructor(message, detail = '', status = 422) {
    super(message)
    this.name = 'EngineError'
    this.detail = detail
    this.status = status
  }
}

function engineMessage(stderr, fallback) {
  const lines = String(stderr || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const line = lines.find((l) => l.startsWith('hemocut-engine:')) || lines[lines.length - 1]
  if (!line) return fallback
  return line.replace(/^hemocut-engine:\s*/, '')
}

export function createEngine({ bin, env = process.env }) {
  let cachedStatus = null

  function status({ fresh = false } = {}) {
    if (cachedStatus && !fresh) return cachedStatus
    if (!existsSync(bin)) {
      cachedStatus = {
        available: false,
        path: bin,
        version: null,
        hint: 'Build the engine: cd engine && blood build hemocut.main -o ../bin/hemocut-engine',
      }
      return cachedStatus
    }
    const r = spawnSync(bin, ['version'], { encoding: 'utf8', timeout: 5000, env })
    if (r.error || r.status !== 0) {
      cachedStatus = {
        available: false,
        path: bin,
        version: null,
        hint: r.error ? `Cannot run engine: ${r.error.message}` : engineMessage(r.stderr, 'engine version failed'),
      }
      return cachedStatus
    }
    const m = /hemocut-engine\s+(\S+)/.exec(r.stdout || '')
    cachedStatus = { available: true, path: bin, version: m ? m[1] : 'unknown', hint: null }
    return cachedStatus
  }

  function requireAvailable() {
    const s = status()
    if (!s.available) throw new EngineError(s.hint || 'Hemocut engine is not available', '', 503)
  }

  function execJson(command, input, { timeoutMs = 45_000 } = {}) {
    return new Promise((resolvePromise, rejectPromise) => {
      let settled = false
      const finish = (fn, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fn(value)
      }
      let child
      try {
        child = spawn(bin, [command], { env, stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (err) {
        rejectPromise(new EngineError(`Cannot start engine at ${bin}: ${err.message}`))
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
      })
      child.on('error', (e) => finish(rejectPromise, new EngineError(`Cannot start engine at ${bin}: ${e.message}`)))
      child.on('close', (code, signal) => {
        if (timedOut) return finish(rejectPromise, new EngineError(`Engine ${command} timed out after ${timeoutMs}ms`))
        if (code !== 0) {
          return finish(rejectPromise, new EngineError(engineMessage(err, `Engine ${command} failed (${signal || code})`), err))
        }
        try {
          finish(resolvePromise, JSON.parse(Buffer.concat(out).toString('utf8')))
        } catch (e) {
          finish(rejectPromise, new EngineError(`Engine returned invalid JSON for ${command}: ${e.message}`, err))
        }
      })
      child.stdin.on('error', () => {})
      child.stdin.end(JSON.stringify(input ?? {}))
    })
  }

  async function template() {
    requireAvailable()
    return execJson('template', {})
  }

  async function info(project) {
    requireAvailable()
    return execJson('info', project)
  }

  async function apply(project, ops) {
    requireAvailable()
    if (!Array.isArray(ops)) throw new EngineError('ops must be an array')
    if (ops.length > 64) throw new EngineError('A plan may contain at most 64 ops')
    return execJson('apply', { project, ops })
  }

  function renderPpm(project, { width, height, timeMs, mediaRoot, timeoutMs = 120_000 }) {
    return new Promise((resolvePromise, rejectPromise) => {
      requireAvailable()
      const args = ['render', String(width), String(height), String(timeMs), mediaRoot || '.']
      let child
      try {
        child = spawn(bin, args, { env, stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (err) {
        rejectPromise(new EngineError(`Cannot start engine at ${bin}: ${err.message}`))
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
        if (size > 128 * 1024 * 1024) child.kill('SIGKILL')
        else out.push(d)
      })
      child.stderr.on('data', (d) => {
        err += d.toString('utf8')
      })
      child.on('error', (e) => {
        clearTimeout(timer)
        rejectPromise(new EngineError(`Cannot start engine at ${bin}: ${e.message}`))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (timedOut) return rejectPromise(new EngineError('Render timed out'))
        if (code !== 0) return rejectPromise(new EngineError(engineMessage(err, 'Render failed'), err))
        const buf = Buffer.concat(out)
        if (buf.length < 10 || buf[0] !== 0x50 || buf[1] !== 0x36) {
          return rejectPromise(new EngineError('Engine did not return a PPM frame'))
        }
        resolvePromise(buf)
      })
      child.stdin.on('error', () => {})
      child.stdin.end(JSON.stringify(project))
    })
  }

  /**
   * Spawn `render-seq` and return the child plus a promise for its completion.
   * stdout is left flowing for the caller to pipe (e.g. into ffmpeg).
   */
  function renderSeq(project, { width, height, fps, start = 0, count, mediaRoot }) {
    requireAvailable()
    const args = ['render-seq', String(width), String(height), String(fps), String(start), String(count), mediaRoot || '.']
    const child = spawn(bin, args, { env, stdio: ['pipe', 'pipe', 'pipe'] })
    let err = ''
    child.stderr.on('data', (d) => {
      err += d.toString('utf8')
      if (err.length > 64_000) err = err.slice(-32_000)
    })
    const done = new Promise((resolvePromise, rejectPromise) => {
      child.on('error', (e) => rejectPromise(new EngineError(`Cannot start engine at ${bin}: ${e.message}`)))
      child.on('close', (code, signal) => {
        if (code === 0) resolvePromise()
        else rejectPromise(new EngineError(engineMessage(err, `Engine render-seq failed (${signal || code})`), err))
      })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(project))
    return { child, done }
  }

  return { bin, status, execJson, template, info, apply, renderPpm, renderSeq }
}
