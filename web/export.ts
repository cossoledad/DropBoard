import { bounds, full } from './geometry'
import { ordered } from './layout'
import { hatching, retrace } from './sketch'
import { dashPattern, trace } from './pen'
import { $, attachmentPath, el, formatSize, toast, type Board, type Box, type Item } from './ui'

type Context = CanvasRenderingContext2D
export function resolution(box: Box, scale: number) {
  const ratio = Math.min(scale, 8192 / Math.max(box.w, box.h), Math.sqrt(16000000 / (box.w * box.h)))
  return { width: Math.max(1, Math.round(box.w * ratio)), height: Math.max(1, Math.round(box.h * ratio)) }
}
function stroke(ctx: Context, obj: Item) {
  const path = new Path2D(trace(obj))
  ctx.fillStyle = ctx.strokeStyle = obj.color
  ctx.lineWidth = obj.size
  ctx.lineCap = ctx.lineJoin = 'round'
  if (obj.brush === 'pen') ctx.fill(path)
  else {
    if (obj.fill) { ctx.fillStyle = obj.fill; ctx.fill(path) }
    ctx.setLineDash(dashPattern(obj))
    ctx.stroke(path)
    ctx.setLineDash([])
    for (const detail of [retrace(obj), hatching(obj)]) {
      if (!detail?.d) continue
      ctx.save()
      ctx.globalAlpha = detail.opacity
      ctx.lineWidth = detail.width
      ctx.stroke(new Path2D(detail.d))
      ctx.restore()
    }
  }
}
function clip(ctx: Context, obj: Item) {
  ctx.beginPath()
  ctx.rect(0, 0, obj.w, obj.h)
  ctx.clip()
}
function photo(ctx: Context, obj: Item, img: HTMLImageElement, marks: Item[]) {
  ctx.translate(obj.w / 2, obj.h / 2)
  ctx.rotate((obj.angle ?? 0) * Math.PI / 180)
  if (obj.mirror) ctx.scale(-1, 1)
  ctx.translate(-obj.w / 2, -obj.h / 2)
  clip(ctx, obj)
  const c = obj.crop ?? full
  ctx.drawImage(img, c.x * img.naturalWidth, c.y * img.naturalHeight, c.w * img.naturalWidth,
    c.h * img.naturalHeight, 0, 0, obj.w, obj.h)
  ctx.scale(obj.w / (obj.baseW * c.w), obj.h / (obj.baseH * c.h))
  ctx.translate(-c.x * obj.baseW, -c.y * obj.baseH)
  for (const mark of marks) stroke(ctx, mark)
}

// Read the browser's actual line breaks, then typeset each line at output resolution.
function text(ctx: Context, obj: Item) {
  const source = $('world').querySelector<HTMLElement>('[data-id="' + obj.id + '"] .textBody')
  if (!source?.firstChild) throw new Error('文字已变更')
  // Measure before rotation. Screen-space glyph positions aren't ordered by
  // line once a group has been turned.
  const body = source.cloneNode(true) as HTMLElement
  body.classList.add('measure')
  Object.assign(body.style, { transform: 'none', width: source.clientWidth + 'px', height: 'auto' })
  document.body.append(body)
  try { typeset(ctx, obj, body, source.scrollTop) }
  finally { body.remove() }
}
function typeset(ctx: Context, obj: Item, body: HTMLElement, scroll: number) {
  const style = getComputedStyle(body)
  ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ')
  ctx.fillStyle = style.color
  ctx.textBaseline = 'middle'
  clip(ctx, obj)
  const line = parseFloat(style.lineHeight)
  const range = document.createRange(), node = body.firstChild!
  function top(i: number) {
    range.setStart(node, i)
    range.setEnd(node, i + 1)
    return range.getBoundingClientRect().top
  }
  const str = node.textContent!
  let y = 8 + line / 2 - scroll
  for (let start = 0; start < str.length && y < obj.h + line / 2;) {
    const base = top(start)
    let low = start + 1, high = str.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (top(mid) < base + line / 2) low = mid + 1
      else high = mid
    }
    if (y > -line / 2) {
      const part = str.slice(start, low).replace(/\n$/, '')
      ctx.fillText(part, 10, y)
      if (obj.underline) ctx.fillRect(10, y + line * .34, ctx.measureText(part).width, Math.max(1, line / 30))
    }
    start = low
    y += line
  }
}
function file(ctx: Context, obj: Item) {
  clip(ctx, obj)
  ctx.fillStyle = '#fffef9'
  ctx.fillRect(0, 0, obj.w, obj.h)
  ctx.strokeStyle = '#dcdad1'
  ctx.strokeRect(.5, .5, obj.w - 1, obj.h - 1)
  ctx.strokeStyle = '#264e42'
  ctx.lineWidth = 2
  ctx.stroke(new Path2D('M22 27H36L44 35V55H22Z M36 27V35H44 M27 41H39 M27 47H37'))
  ctx.font = 'bold 14px sans-serif'
  ctx.fillStyle = '#282f29'
  let name = obj.name
  while (name.length && ctx.measureText(name + '…').width > obj.w - 80) name = name.slice(0, -1)
  ctx.fillText(name + (name === obj.name ? '' : '…'), 60, 39)
  ctx.fillStyle = '#787569'
  ctx.font = '12px sans-serif'
  ctx.fillText(formatSize(obj.bytes), 60, 57)
}

async function render(board: Board, box: Box, scale: number, bg: string, single?: Item, withInk = true) {
  const items = single ? [single] : ordered(board.objects).filter(o => {
    const b = bounds(o), pad = o.size ? (o.size * 2 + 6) * (o.scale ?? 1) : 0
    return b.x - pad < box.x + box.w && b.y - pad < box.y + box.h &&
      b.x + b.w + pad > box.x && b.y + b.h + pad > box.y
  })
  const images = new Map<string, HTMLImageElement>()
  await Promise.all(items.filter(o => o.type === 'image').map(async o => {
    const img = new Image()
    img.src = attachmentPath(board.slug, o) + '/preview'
    await img.decode()
    images.set(o.id, img)
    if (single) scale = img.naturalWidth * (o.crop ?? full).w / o.w
  }))
  const out = el('canvas')
  const { width, height } = resolution(box, scale)
  out.width = width
  out.height = height
  try {
    const ctx = out.getContext('2d')!
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height) }
    ctx.imageSmoothingQuality = 'high'
    ctx.scale(width / box.w, height / box.h)
    ctx.translate(-box.x, -box.y)
    for (const o of items) {
      ctx.save()
      ctx.translate(o.x, o.y)
      if (o.type !== 'image' && (o.angle || o.scale)) {
        ctx.translate(o.w / 2, o.h / 2)
        ctx.rotate((o.angle ?? 0) * Math.PI / 180)
        ctx.scale(o.scale ?? 1, o.scale ?? 1)
        ctx.translate(-o.w / 2, -o.h / 2)
      }
      if (o.type === 'stroke') stroke(ctx, o)
      if (o.type === 'text') text(ctx, o)
      if (o.type === 'file') file(ctx, o)
      if (o.type === 'image') photo(ctx, o, images.get(o.id)!, withInk ? board.objects.filter(m => m.parent === o.id) : [])
      ctx.restore()
    }
    return await new Promise<Blob>((resolve, reject) => out.toBlob(blob => blob ? resolve(blob) : reject(), 'image/png'))
  } finally { out.width = out.height = 0 }
}

export async function exportPng(board: Board, box: Box, copy: boolean, scale = 2, bg = '#ffffff', single?: Item, withInk = true) {
  const result = render(board, box, scale, bg, single, withInk)
  // Safari requires starting the clipboard write during the activating click.
  if (copy && navigator.clipboard?.write && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': result })])
      toast('已复制图片')
      return true
    } catch { /* fall back to a PNG download */ }
  }
  try {
    const blob = await result
    const link = el('a')
    link.href = URL.createObjectURL(blob)
    link.download = (single ? single.name.replace(/\.[^.]+$/, '') + (withInk ? '-标注' : '') : board.slug) + '.png'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    if (copy) toast('无法访问剪贴板，已改为下载 PNG')
    return true
  } catch {
    toast('导出失败，请检查图片或缩小区域')
    return false
  }
}
export function imagePng(board: Board, obj: Item, copy: boolean, withInk = true) {
  return exportPng(board, bounds(obj), copy, 1, '', obj, withInk)
}
