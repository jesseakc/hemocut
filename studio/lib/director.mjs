// The Hemocut AI Director: turns a natural-language request into validated
// Hemocut engine ops. The model only proposes a plan; the Blood engine remains
// the authority that validates and applies it.

const OP_REFERENCE = `
OPS (field names are exact; unknown fields are ignored; omitted optional fields keep defaults):
- {"op":"add_track","kind":"video"|"overlay","name":"...","id":"optional_id"} -> use kind "overlay" for text tracks, "video" for footage/color tracks.
- {"op":"remove_track","track":"t1"} (removes its clips too)
- {"op":"add_clip","track":"t1","kind":"color"|"image"|"video"|"text","id":"optional_id","name":"...","at_ms":START,"dur_ms":LEN,"text":"...","color":"#rrggbb","color2":"#rrggbb","x":px,"y":px,"scale":n,"rotation":deg,"opacity":0..1}
  * color: full-frame vertical gradient from color (top) to color2 (bottom); ignore x/y/scale/rotation.
  * text: bitmap-font overlay drawn in color. x,y = offset in PROJECT PIXELS from frame centre (x right, y down). Projects are often 4K UHD (3840×2160; see the project JSON), so scale offsets to the frame: a top title is around y ≈ -0.18 × height (-390 on 4K 16:9, -195 on 1080p), a lower third around y ≈ +0.3 × height, and a centred title y = 0. scale is resolution-independent: glyph cell = round(scale * frameHeight / 360), so scale 4-6 is a big title and 1.2-1.8 a caption. rotation is ignored for text. Use "\\n" for line breaks.
  * image/video: full-frame media with pan/zoom/rotate. Copy src, src_kind, src_w, src_h, src_fps, src_frames from the MEDIA list (for image src_fps=0). trim_in_ms offsets into the source.
- {"op":"remove_clip","clip":"c2"}
- {"op":"split_clip","clip":"c2","at_ms":PROJECT_TIME} (must be strictly inside the clip; creates a second clip with a new id)
- {"op":"move_clip","clip":"c2","at_ms":NEW_START,"track":"optional_new_track","trim_in_ms":optional}
- {"op":"set_clip_start","clip":"c2","at_ms":NEW_START}
- {"op":"resize_clip","clip":"c2","dur_ms":NEW_LEN}
- {"op":"set_text","clip":"c2","text":"new text"}
- {"op":"set_color","clip":"c2","color":"#rrggbb","color2":"optional"} (text color, or color/clip gradient)
- {"op":"set_clip_transform","clip":"c2","x":px,"y":px,"scale":n,"rotation":deg,"opacity":0..1} (patches only the fields you include; ignored while the clip has keyframes)
- {"op":"key_clip","clip":"c2","at_ms":PROJECT_TIME,"x":px,"y":px,"scale":n,"rotation":deg,"opacity":0..1} (adds/replaces a keyframe; omitted fields use the value currently sampled at that time)
- {"op":"set_project","name":"...","fps":30,"width":1920,"height":1080,"duration_ms":12000,"background":"#rrggbb","background2":"#rrggbb"}
- {"op":"add_object","kind":"box"|"plane","id":"optional_id","name":"...","x":n,"y":n,"z":n,"rx":deg,"ry":deg,"rz":deg,"sx":n,"sy":n,"sz":n,"color":"#rrggbb","opacity":0..1,"at_ms":START,"dur_ms":LEN}
- {"op":"set_object","object":"o1", ...same optional fields plus "name","start_ms","dur_ms"} (patches the base transform)
- {"op":"key_object","object":"o1","at_ms":PROJECT_TIME,"x":n,"y":n,"z":n,"rx":deg,"ry":deg,"rz":deg,"sx":n,"sy":n,"sz":n} (adds/replaces a keyframe; omitted fields keep the sampled pose)
- {"op":"remove_object","object":"o1"}
- {"op":"remove_key","clip":"c2","at_ms":PROJECT_TIME} or {"op":"remove_key","object":"o1","at_ms":PROJECT_TIME} (deletes the key at that time)
- {"op":"clear_keys","clip":"c2"} or {"op":"clear_keys","object":"o1"} (removes all keys on the clip/object)
- {"op":"set_camera","x":n,"y":n,"z":n,"rx":deg,"ry":deg,"fov":deg} (fov is vertical, 10..120)

RULES:
- Project times are integer milliseconds (at_ms, dur_ms, start_ms); they do not depend on fps. Read width, height and fps from the project JSON — the starter template is 4K UHD (3840×2160) at 60 fps, while older or custom projects may be 1080p or vertical. Clips must stay within duration_ms; adding or moving a clip grows duration_ms automatically.
- Clips on the SAME track must not overlap in time. To place a title over existing footage or text, put it on another track: add a new overlay track with an explicit id (e.g. "t_ai_title") or reuse a free existing track. Keyframes do not affect overlap. Use add_clip's at_ms as the start time and dur_ms as the length.
- A keyframe's at_ms is ABSOLUTE project time. Internally keys are relative to the clip/object start.
- Once a clip or object has ANY keyframes, its base transform is ignored and the keyframes fully define its pose. Keyframes ease with smoothstep and clamp outside their time range. Always include the fields you want in keys (key ops fill omitted fields from the sampled pose).
- Text clips can only live on overlay tracks; color/image/video clips only on video tracks. Adding a clip to a new track in the same plan is fine if you give the track an explicit id.
- Ids you invent must start with a letter or underscore and contain only letters, digits, _ or - (e.g. "t_ai", "c_title", "o_gem"), and must not collide with ids already in the project.
- 3D world: +X right, +Y up, +Z toward the viewer. The camera orbits from +Z looking toward -Z. Boxes are 1x1x1 times sx/sy/sz; planes lie in the XY plane (use rx:-90 for a floor) and are double-sided. Euler rotation order is X then Y then Z.
- Colors are "#rrggbb". Keep opacity in 0..1. "plane" and "box" objects are lit by a fixed upper-right-front light, flat shaded, painter-sorted.
- Only use ops you need. Prefer editing existing clips/objects when the user says "this", "the title", "the cube", etc.
`

const REPLY_RULES = `
REPLY FORMAT:
1. One or two short sentences for the user (plain text, no markdown headings).
2. If (and only if) edits are needed, append exactly one fenced block tagged plan containing valid JSON:
\`\`\`plan
{"ops": [ ... ]}
\`\`\`
The block must contain only that JSON object (an "ops" array, at most 24 ops). No comments, no trailing commas, no extra keys. If no edit is needed, omit the block.
`

const EXAMPLE = `
EXAMPLE (fade a title in and out on a 4K UHD 16:9 project; on a 1920×1080 project use y:-195 and otherwise the same plan):
{"ops":[
  {"op":"add_track","kind":"overlay","name":"Titles","id":"t_titles"},
  {"op":"add_clip","track":"t_titles","kind":"text","id":"c_title","text":"SUMMER CUT","at_ms":500,"dur_ms":2500,"x":0,"y":-390,"scale":5,"color":"#ffffff"},
  {"op":"key_clip","clip":"c_title","at_ms":500,"opacity":0},
  {"op":"key_clip","clip":"c_title","at_ms":900,"opacity":1},
  {"op":"key_clip","clip":"c_title","at_ms":2600,"opacity":1},
  {"op":"key_clip","clip":"c_title","at_ms":3000,"opacity":0}
]}
`

/** System prompt for one turn; includes the current project (and media) JSON. */
export function buildSystemPrompt(project, media = []) {
  const mediaList = (media || []).map((m) => ({
    id: m.id,
    name: m.name,
    kind: m.kind,
    src_w: m.width,
    src_h: m.height,
    src_fps: m.kind === 'video' ? m.fps : 0,
    src_frames: m.frames,
    duration_ms: m.durationMs,
  }))
  return [
    'You are the Hemocut Director, a senior video editor and 3D motion designer embedded in a mobile video + 3D editor.',
    'The project below is a JSON document. Your edits are applied by the Blood engine; a plan is validated and applied atomically, so an invalid op rejects the whole plan.',
    OP_REFERENCE.trim(),
    EXAMPLE.trim(),
    REPLY_RULES.trim(),
    'CURRENT PROJECT:\n' + JSON.stringify(project),
    'MEDIA LIBRARY:\n' + JSON.stringify(mediaList),
    'If the user attached the current preview frame, use it for layout, colour and composition feedback.',
  ].join('\n\n')
}

/** Build the OpenAI-style message list for a turn. */
export function buildMessages({ project, media = [], history = [], message, imageDataUrl = null, supportsImage = false }) {
  const messages = [{ role: 'system', content: buildSystemPrompt(project, media) }]
  const recent = Array.isArray(history) ? history.slice(-8) : []
  for (const item of recent) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue
    const content = typeof item.content === 'string' ? item.content : ''
    if (!content.trim()) continue
    messages.push({ role: item.role, content: content.slice(0, 4000) })
  }
  const text = String(message ?? '').slice(0, 4000)
  const imageOk =
    supportsImage &&
    typeof imageDataUrl === 'string' &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imageDataUrl) &&
    imageDataUrl.length <= 2_500_000
  if (imageOk) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: imageDataUrl } },
      ],
    })
  } else {
    messages.push({ role: 'user', content: text })
  }
  return { messages, imageAttached: imageOk }
}

function balancedEnd(text, openIndex) {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

function sanitizePlan(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (!Array.isArray(value.ops)) return null
  const ops = value.ops
    .filter((op) => op && typeof op === 'object' && !Array.isArray(op) && typeof op.op === 'string' && op.op.length <= 40)
    .slice(0, 64)
  if (!ops.length) return null
  return { ...value, ops }
}

/**
 * Pull the edit plan out of a model reply. Accepts fenced ```plan / ```json blocks
 * first, then falls back to the last balanced JSON object containing "ops".
 */
export function extractPlan(replyText) {
  const text = String(replyText || '')
  const fence = /```(?:plan|json)?[ \t]*\r?\n([\s\S]*?)```/gi
  let match
  let plan = null
  while ((match = fence.exec(text)) !== null) {
    try {
      const candidate = sanitizePlan(JSON.parse(match[1].trim()))
      if (candidate) plan = candidate
    } catch {
      // try the next block
    }
  }
  if (plan) return plan
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue
    const end = balancedEnd(text, i)
    if (end < 0) continue
    const slice = text.slice(i, end + 1)
    if (!slice.includes('"ops"')) continue
    try {
      const candidate = sanitizePlan(JSON.parse(slice))
      if (candidate) {
        plan = candidate
        i = end
      }
    } catch {
      // keep scanning
    }
  }
  return plan
}

/** Plain-text part of the reply without the plan block, trimmed for chat display. */
export function stripPlanBlock(replyText) {
  return String(replyText || '')
    .replace(/```(?:plan|json)?[ \t]*\r?\n[\s\S]*?```/gi, '')
    .trim()
}
