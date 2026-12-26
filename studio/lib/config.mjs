// Path and configuration resolution for the Hemocut studio server.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const STUDIO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const REPO_ROOT = resolve(STUDIO_DIR, '..')
export const DEFAULT_BASE_URL = 'https://opencode.ai/inference/go'
export const DEFAULT_MODEL = 'deepseek-v4.1-flash'

export function resolvePaths(env = process.env) {
  const dataDir = resolve(env.BLOODCUT_DATA_DIR || join(REPO_ROOT, 'data'))
  return {
    repoRoot: REPO_ROOT,
    studioDir: STUDIO_DIR,
    publicDir: join(STUDIO_DIR, 'public'),
    dataDir,
    projectsDir: join(dataDir, 'projects'),
    mediaDir: join(dataDir, 'media'),
    configFile: join(dataDir, 'config.json'),
    engineBin: resolve(env.BLOODCUT_ENGINE || join(REPO_ROOT, 'bin', 'hemocut-engine')),
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
    ffprobePath: env.FFPROBE_PATH || 'ffprobe',
    baseUrl: (env.BLOODCUT_OPENCODE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    port: Number(env.BLOODCUT_PORT || env.PORT || 8787),
    host: env.BLOODCUT_HOST || '127.0.0.1',
    // Temp budget for export-time raw master frames (4K60 raw RGBA is ~25 MB per frame).
    masterBudgetBytes: (() => {
      const mb = Number(env.BLOODCUT_MASTER_TMP_BUDGET_MB ?? 6144)
      return Number.isFinite(mb) && mb >= 0 ? Math.round(mb * 1024 * 1024) : 6144 * 1024 * 1024
    })(),
  }
}

/**
 * Reads/writes `data/config.json` (mode 0600). The API key never leaves the
 * server: environment variables win over the file, and the file wins over nothing.
 */
export function createConfigStore({ configFile, env = process.env }) {
  let memory = null

  function readFileConfig() {
    try {
      const parsed = JSON.parse(readFileSync(configFile, 'utf8'))
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }

  function writeFileConfig(cfg) {
    mkdirSync(dirname(configFile), { recursive: true, mode: 0o700 })
    writeFileSync(configFile, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 })
    try {
      chmodSync(configFile, 0o600)
    } catch {
      // best effort on platforms without POSIX modes
    }
    memory = cfg
  }

  function fileConfig() {
    if (!existsSync(configFile)) return {}
    return memory ?? readFileConfig()
  }

  function apiKey() {
    return env.BLOODCUT_OPENCODE_API_KEY || env.OPENCODE_API_KEY || fileConfig().opencodeApiKey || ''
  }

  function keySource() {
    if (env.BLOODCUT_OPENCODE_API_KEY || env.OPENCODE_API_KEY) return 'env'
    if (fileConfig().opencodeApiKey) return 'file'
    return null
  }

  function model() {
    return fileConfig().model || env.BLOODCUT_MODEL || DEFAULT_MODEL
  }

  function update(patch) {
    const next = { ...fileConfig() }
    let changed = false
    if (Object.prototype.hasOwnProperty.call(patch, 'opencodeApiKey')) {
      const key = typeof patch.opencodeApiKey === 'string' ? patch.opencodeApiKey.trim() : ''
      if (key === '') delete next.opencodeApiKey
      else {
        if (!/^[\x21-\x7e]{8,512}$/.test(key)) throw new Error('That does not look like an API key.')
        next.opencodeApiKey = key
      }
      changed = true
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'model')) {
      const m = typeof patch.model === 'string' ? patch.model.trim() : ''
      if (m === '') delete next.model
      else {
        if (!/^[A-Za-z0-9._-]{1,80}$/.test(m)) throw new Error('Invalid model id.')
        next.model = m
      }
      changed = true
    }
    if (changed) writeFileConfig(next)
    return next
  }

  return { apiKey, keySource, model, update, read: () => ({ ...fileConfig() }) }
}
