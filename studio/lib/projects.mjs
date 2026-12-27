// File-backed project store. Projects live in data/projects/<id>/project.json,
// media proxies in data/media/<id>/<mediaId>/. All edits go through the Blood engine.
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

export class ProjectError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'ProjectError'
    this.status = status
  }
}

export const PROJECT_ID_RE = /^p_[a-z0-9]{6,16}$/
export const MEDIA_ID_RE = /^m_[a-z0-9]{4,16}$/

export function createProjectStore({ projectsDir, mediaDir, engine }) {
  mkdirSync(projectsDir, { recursive: true, mode: 0o700 })
  mkdirSync(mediaDir, { recursive: true, mode: 0o700 })

  function checkId(id) {
    if (typeof id !== 'string' || !PROJECT_ID_RE.test(id)) throw new ProjectError('Project not found', 404)
    return id
  }

  function projectDir(id) {
    return join(projectsDir, checkId(id))
  }

  function projectFile(id) {
    return join(projectDir(id), 'project.json')
  }

  function readMeta(id) {
    try {
      return JSON.parse(readFileSync(join(projectDir(id), 'meta.json'), 'utf8'))
    } catch {
      return {}
    }
  }

  function writeMeta(id, meta) {
    writeFileSync(join(projectDir(id), 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
  }

  function touch(id) {
    const meta = readMeta(id)
    meta.updatedAt = new Date().toISOString()
    writeMeta(id, meta)
  }

  function readProject(id) {
    const file = projectFile(id)
    if (!existsSync(file)) throw new ProjectError('Project not found', 404)
    try {
      return JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      throw new ProjectError('Project file is unreadable', 500)
    }
  }

  function writeProject(id, project) {
    const dir = projectDir(id)
    mkdirSync(dir, { recursive: true })
    const tmp = join(dir, `.project.${process.pid}.${Date.now()}.tmp`)
    writeFileSync(tmp, JSON.stringify(project) + '\n')
    renameSync(tmp, projectFile(id))
  }

  async function summarize(project) {
    try {
      return await engine.info(project)
    } catch {
      return { name: project.name, fps: project.fps, width: project.width, height: project.height, duration_ms: project.duration_ms, total_frames: 0, tracks: project.tracks?.length ?? 0, clips: 0, objects: project.scene?.objects?.length ?? 0, content_end_ms: 0 }
    }
  }

  async function list() {
    const entries = readdirSync(projectsDir, { withFileTypes: true })
    const out = []
    for (const ent of entries) {
      if (!ent.isDirectory() || !PROJECT_ID_RE.test(ent.name)) continue
      if (!existsSync(projectFile(ent.name))) continue
      let project
      try {
        project = readProject(ent.name)
      } catch {
        continue
      }
      const meta = readMeta(ent.name)
      const summary = await summarize(project)
      out.push({
        id: ent.name,
        name: project.name || 'Untitled',
        createdAt: meta.createdAt || null,
        updatedAt: meta.updatedAt || null,
        summary,
      })
    }
    out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    return out
  }

  async function create({ name, template } = {}) {
    let project
    if (template && typeof template === 'object') {
      // Custom minimal template documents are validated by the engine like any other project.
      project = template
      if (name && String(name).trim()) project.name = String(name).trim().slice(0, 80)
      await engine.info(project)
    } else {
      project = await engine.template()
      if (name && String(name).trim()) project.name = String(name).trim().slice(0, 80)
    }
    const id = 'p_' + randomBytes(5).toString('hex')
    mkdirSync(projectDir(id), { recursive: true })
    mkdirSync(join(mediaDir, id), { recursive: true })
    const now = new Date().toISOString()
    writeProject(id, project)
    writeMeta(id, { id, createdAt: now, updatedAt: now })
    return { id, project, summary: await engine.info(project) }
  }

  async function get(id) {
    const project = readProject(id)
    return { id, project, summary: await engine.info(project) }
  }

  async function save(id, project) {
    if (!project || typeof project !== 'object' || Array.isArray(project)) {
      throw new ProjectError('Body must include a project object', 400)
    }
    checkId(id)
    readProject(id) // 404 first
    await engine.info(project) // validates; throws EngineError with the first problem
    writeProject(id, project)
    touch(id)
    return { id, project, summary: await engine.info(project) }
  }

  async function apply(id, ops) {
    const project = readProject(id)
    const next = await engine.apply(project, ops)
    writeProject(id, next)
    touch(id)
    return { id, project: next, summary: await engine.info(next) }
  }

  function remove(id) {
    checkId(id)
    if (!existsSync(projectDir(id))) throw new ProjectError('Project not found', 404)
    rmSync(projectDir(id), { recursive: true, force: true })
    rmSync(join(mediaDir, id), { recursive: true, force: true })
  }

  function mediaDirFor(id) {
    checkId(id)
    return join(mediaDir, id)
  }

  function ensureMediaDir(id) {
    const dir = mediaDirFor(id)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  async function listMedia(id) {
    const dir = mediaDirFor(id)
    if (!existsSync(dir)) return []
    const out = []
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory() || !MEDIA_ID_RE.test(ent.name)) continue
      try {
        const meta = JSON.parse(readFileSync(join(dir, ent.name, 'meta.json'), 'utf8'))
        out.push(meta)
      } catch {
        // skip incomplete imports
      }
    }
    out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    return out
  }

  function mediaMetaFile(id, mid) {
    checkId(id)
    if (typeof mid !== 'string' || !MEDIA_ID_RE.test(mid)) throw new ProjectError('Media not found', 404)
    return join(mediaDir, id, mid, 'meta.json')
  }

  function setMediaFavorite(id, mid, favorite) {
    const file = mediaMetaFile(id, mid)
    if (!existsSync(file)) throw new ProjectError('Media not found', 404)
    let meta
    try {
      meta = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      throw new ProjectError('Media metadata is unreadable', 500)
    }
    meta.favorite = Boolean(favorite)
    meta.updatedAt = new Date().toISOString()
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, JSON.stringify(meta, null, 2) + '\n')
    renameSync(tmp, file)
    return meta
  }

  function newMediaId() {
    return 'm_' + randomBytes(4).toString('hex')
  }

  function exportsDir(id) {
    const dir = join(projectDir(id), 'exports')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  return {
    list,
    create,
    get,
    readProject,
    save,
    apply,
    remove,
    mediaDirFor,
    ensureMediaDir,
    listMedia,
    setMediaFavorite,
    newMediaId,
    exportsDir,
    projectDir,
  }
}
