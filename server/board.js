import { createHash, randomBytes } from 'node:crypto'

export class Problem extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
export function check(ok, message = '参数不正确', status = 400) {
  if (!ok) throw new Problem(status, message)
}

export const randomSlug = () => randomBytes(24).toString('base64url')
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const validSlug = slug => typeof slug === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(slug)

export function settings(env = process.env) {
  function number(name, fallback) {
    const value = Number(env[name] ?? fallback)
    check(Number.isSafeInteger(value) && value > 0, '无效的配置 ' + name)
    return value
  }
  return {
    dir: env.DATA_DIR || 'data',
    fileBytes: number('FILE_BYTES', 5 * 1024 ** 2),
    boardBytes: number('BOARD_BYTES', 200 * 1024 ** 2),
    tempBytes: number('TEMP_BYTES', 50 * 1024 ** 2),
    totalBytes: number('TOTAL_BYTES', 2 * 1024 ** 3),
    ttl: number('TEMP_TTL_SECONDS', 86400) * 1000
  }
}

function coord(n) {
  check(Number.isFinite(n) && Math.abs(n) <= 1e6, '坐标超出范围')
  return Math.round(n * 1000) / 1000
}
// Preserve the original outer group fields so existing boards need no migration.
export function groupPath(obj) {
  return obj.group ? [{ id: obj.group, angle: obj.groupAngle ?? 0 }, ...(obj.subgroups ?? [])] : []
}
export function groupFields(groups) {
  check(Array.isArray(groups) && groups.length <= 32, '最多支持 32 层编组')
  const seen = new Set()
  const path = groups.map(entry => {
    check(typeof entry?.id === 'string' && /^[a-f0-9]{32}$/.test(entry.id) && !seen.has(entry.id) &&
      Number.isFinite(entry.angle), '编组无效')
    seen.add(entry.id)
    return { id: entry.id, angle: coord((entry.angle % 360 + 360) % 360) % 360 }
  })
  return { group: path[0]?.id ?? null, groupAngle: path[0]?.angle ?? 0, subgroups: path.slice(1) }
}

function strokeStyle(input, brush) {
  const { color, size, fill, dash } = input
  const valid = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)
  check(valid(color) && Number.isInteger(size) && size >= 1 && size <= 32, '描边无效')
  const style = { color, size }
  if (fill !== undefined) {
    check(['rect', 'ellipse'].includes(brush) && (fill === null || valid(fill)), '填充无效')
    style.fill = fill
  }
  if (dash !== undefined) {
    check(brush !== 'pen' && ['solid', 'dashed', 'dotted'].includes(dash), '线型无效')
    style.dash = dash
  }
  return style
}
export function geometry(input, old) {
  const { x, y, w, h } = { ...old, ...input }
  check(w >= 1 && w <= 10000 && h >= 1 && h <= 10000, '无效尺寸')
  const box = { x: coord(x), y: coord(y), w: coord(w), h: coord(h) }
  if (input.angle !== undefined) {
    check(old && !old.parent && Number.isFinite(input.angle), '角度无效')
    box.angle = coord((input.angle % 360 + 360) % 360) % 360
  }
  if (input.scale !== undefined) {
    check(old && !old.parent && old.type !== 'image' && Number.isFinite(input.scale) &&
      input.scale >= .01 && input.scale <= 100, '缩放比例无效')
    box.scale = input.scale
  }
  if (input.groups !== undefined) {
    check(!old?.parent && !input.parent, '标注跟随原图编组')
    Object.assign(box, groupFields(input.groups))
  } else if (input.group !== undefined) {
    check(old && !old.parent)
    Object.assign(box, groupFields(input.group === null ? [] : [{ id: input.group, angle: 0 }]))
  } else if (input.groupAngle !== undefined) {
    check(old?.group && Number.isFinite(input.groupAngle))
    box.groupAngle = coord((input.groupAngle % 360 + 360) % 360) % 360
  }
  if (input.locked !== undefined) {
    check(old && !old.parent && typeof input.locked === 'boolean', '锁定状态无效')
    box.locked = input.locked
  }
  if (old?.type === 'stroke') Object.assign(box, strokeStyle({ ...old, ...input }, old.brush))
  if (input.mirror !== undefined) {
    check(old?.type === 'image' && typeof input.mirror === 'boolean', '图片方向无效')
    box.mirror = input.mirror
  }
  if (input.level !== undefined) {
    check(!old?.parent && Number.isSafeInteger(input.level), '层级无效')
    box.level = input.level
  }
  if (input.crop !== undefined) {
    const c = input.crop
    check(old?.type === 'image' && (c === null || (
      [c.x, c.y, c.w, c.h].every(Number.isFinite) && c.x >= 0 && c.y >= 0 &&
      c.w >= .0001 && c.h >= .0001 && c.x + c.w <= 1.0000001 && c.y + c.h <= 1.0000001
    )), '裁剪范围无效')
    box.crop = c && { x: c.x, y: c.y, w: c.w, h: c.h }
  }
  if (old?.type === 'text') Object.assign(box, typography(input))
  return box
}

function typography(input) {
  const style = {}
  for (const key of ['bold', 'italic', 'underline']) {
    if (input[key] === undefined) continue
    check(typeof input[key] === 'boolean')
    style[key] = input[key]
  }
  if (input.fontSize !== undefined) {
    check(Number.isInteger(input.fontSize) && input.fontSize >= 8 && input.fontSize <= 144, '字号无效')
    style.fontSize = input.fontSize
  }
  if (input.color !== undefined) {
    check(typeof input.color === 'string' && /^#[0-9a-f]{6}$/i.test(input.color), '颜色无效')
    style.color = input.color
  }
  return style
}

export function validateText(text) {
  check(typeof text === 'string' && text.trim() && text.length <= 50000, '文字不能为空或超过 50000 字')
  return text
}

export function newObject(input) {
  const box = geometry(input)
  if (input.type === 'text') {
    return { ...box, ...typography(input), type: 'text', text: validateText(input.text) }
  }
  const { points, parent, brush = 'line', seed } = input
  if (seed !== undefined) check(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, '笔触参数无效')
  check(['line', 'pen', 'rect', 'ellipse', 'arrow'].includes(brush))
  check(input.type === 'stroke' && Array.isArray(points) && points.length > 0 && points.length <= 8000, '笔迹无效或过长')
  if (brush === 'ellipse') check(points.length === 2, '椭圆需要两个端点')
  check(parent == null || typeof parent === 'string')
  return {
    ...box, type: 'stroke', parent: parent || null, ...strokeStyle(input, brush), brush, seed,
    points: points.map(p => {
      check(Array.isArray(p) && (p.length === 2 || (brush === 'pen' && p.length === 3 && p[2] >= 0 && p[2] <= 1)))
      return p.map(coord)
    })
  }
}

// Only allow raster formats with a matching signature in inline responses.
function raster(b) {
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png'
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg'
  if (/^GIF8[79]a/.test(b.subarray(0, 6).toString())) return 'image/gif'
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
  const brand = b.subarray(4, 12).toString()
  if (brand === 'ftypavif') return 'image/avif'
  if (['ftypheic', 'ftypheix'].includes(brand)) return 'image/heic'
  return null
}

export function upload(input, name, bytes) {
  check(name && name.length <= 255 && !/[\x00-\x1f\x7f/\\]/.test(name) && !['.', '..'].includes(name), '文件名无效')
  const mime = raster(bytes)
  const box = geometry(input)
  return {
    ...box, type: mime ? 'image' : 'file', name,
    ...(mime ? { baseW: box.w, baseH: box.h } : {}),
    bytes: bytes.length, mime, hash: digest(bytes)
  }
}
