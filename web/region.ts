import { full, localPoint, reframe, type Point } from './geometry'
import { exportPng, resolution } from './export'
import { $, button, el, toast, type Board, type Box, type Item } from './ui'

export function region(board: Board, image: Item | undefined, zoom: number, world: (p: Point) => Point,
  done: (box?: ReturnType<typeof reframe>) => void) {
  const view = $('viewport')
  const mask = el('div', 'mask')
  const bar = el('div', 'regionBar')
  const hint = el('span', '', image ? '拖动裁剪图片' : '拖动框选区域')
  const output = el('span')
  const fields = el('div')
  fields.hidden = true
  const scale = el('select'), bg = el('select')
  scale.setAttribute('aria-label', '导出倍率')
  bg.setAttribute('aria-label', '背景')
  for (const n of [1, 2, 4]) scale.add(new Option(n + '×', String(n)))
  scale.value = '2'
  bg.add(new Option('白底', '#ffffff'))
  bg.add(new Option('纸色', '#f8f7f1'))
  bg.add(new Option('透明', ''))
  const host = image ? view.querySelector<HTMLElement>('[data-id="' + image.id + '"] .picture')! : view
  host.append(mask)
  mask.hidden = true
  let area: Box | undefined
  function apply() {
    if (!area || !image) return
    const c = image.crop ?? full
    const crop = { x: c.x + area.x / image.w * c.w, y: c.y + area.y / image.h * c.h,
      w: area.w / image.w * c.w, h: area.h / image.h * c.h }
    if (Math.min(crop.w, crop.h) < .0001) return toast('裁剪范围太小')
    done(reframe(image, crop))
  }
  async function save(copy: boolean) {
    if (!area || image) return
    if (await exportPng(board, { ...world(area), w: area.w / zoom, h: area.h / zoom }, copy, +scale.value, bg.value)
      && bar.isConnected) done()
  }
  if (image?.crop) bar.append(button('RefreshCw', '还原裁剪', () => done(reframe(image, null))))
  if (image) fields.append(button('Check', '确认裁剪', apply, true))
  else fields.append(scale, bg, button('Copy', '复制截图', () => save(true)), button('Download', '下载 PNG', () => save(false)))
  bar.append(hint, output, fields, button('X', '取消', () => done()))
  view.append(bar)
  function update() {
    if (!area) return
    const { x, y, w, h } = area
    const dims = image ? { width: Math.round(w), height: Math.round(h) } : resolution({ x, y, w: w / zoom, h: h / zoom }, +scale.value)
    output.textContent = dims.width + ' × ' + dims.height
    mask.hidden = false
    hint.hidden = true
    output.hidden = false
    Object.assign(mask.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' })
  }
  scale.onchange = update
  function point(p: Point) {
    if (!image) return p
    const q = localPoint(image, world(p))
    return { x: Math.max(0, Math.min(image.w, q.x)), y: Math.max(0, Math.min(image.h, q.y)) }
  }
  function drag(start: Point) {
    const p = point(start)
    fields.hidden = true
    area = undefined
    output.hidden = mask.hidden = true
    return { move(to: Point) {
      const q = point(to)
      area = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) }
      update()
    }, finish() {
      if (!area || Math.min(area.w, area.h) < (image ? Math.max(1, 3 / zoom) : 3)) return done()
      fields.hidden = false
    } }
  }
  return { drag, close() { mask.remove(); bar.remove() }, submit() { if (image) apply(); else save(false) } }
}
