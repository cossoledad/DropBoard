import { shape, trace, type Brush } from './pen'
import { $, button, download, el, fileLabel, ink, layer, picture, type Box, type Board, type Item } from './ui'

type Point = { x: number; y: number; pressure?: number; snap?: boolean }
type Action = {
  text: (at: Point) => void
  preview: (obj: Item) => void
  stroke: (mark: object) => void
  move: (obj: Item, to: Point) => void
  remove: (objects: Item[]) => void
  shift: (objects: Item[], dx: number, dy: number) => void
  menu: (e: PointerEvent, objects: Item[], at: Point) => void
  edit: (obj: Item) => void
}
const view = $('viewport'), world = $('world')
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function canvas(actions: Action) {
  let data: Board | undefined, selection = new Set<string>(), space = false, tool = 'select'
  let tx = 0, ty = 0, zoom = 1, color = '#283833', size = 4
  let pending = false, first = true
  let gesture: { move: (p: Point) => void; finish?: () => void } | undefined
  const pointers = new Map<number, Point>()
  const current = (id: string) => data?.objects.find(o => o.id === id)
  const roots = () => data?.objects.filter(o => !o.parent) ?? []
  const coordinates = (p: Point) => ({ x: (p.x - tx) / zoom, y: (p.y - ty) / zoom })
  const center = () => ({ x: view.clientWidth / 2, y: (view.clientHeight - 70) / 2 })
  const isDrawing = () => ['pen', 'rect', 'arrow'].includes(tool)
  function screen(e: MouseEvent) {
    const rect = view.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top, snap: e.shiftKey,
      pressure: 'pointerType' in e && e.pointerType === 'pen' ? (e as PointerEvent).pressure : undefined }
  }
  function transform() {
    world.style.transform = `translate(${tx}px,${ty}px) scale(${zoom})`
    world.style.setProperty('--inverse', String(1 / zoom))
    $('scale').textContent = Math.round(zoom * 100) + '%'
  }
  function zoomAt(level: number, target = center(), anchor = coordinates(target)) {
    zoom = clamp(level, .03, 6)
    tx = target.x - anchor.x * zoom
    ty = target.y - anchor.y * zoom
    transform()
  }
  function fit(objects = roots(), limit = 1) {
    if (!objects.length || view.hidden) return
    const minX = Math.min(...objects.map(o => o.x)), minY = Math.min(...objects.map(o => o.y))
    const w = Math.max(...objects.map(o => o.x + o.w)) - minX
    const h = Math.max(...objects.map(o => o.y + o.h)) - minY
    const z = Math.min(limit, (view.clientWidth - 44) / w, (view.clientHeight - 174) / h)
    zoomAt(z, center(), { x: minX + w / 2, y: minY + h / 2 })
  }
  const chosen = () => data?.objects.filter(o => selection.has(o.id)) ?? []
  function select(ids: string | string[] = []) {
    const candidates = new Set(typeof ids === 'string' ? [ids] : ids)
    selection = new Set(data?.objects.filter(o => candidates.has(o.id)).map(o => o.id))
    $<HTMLButtonElement>('remove').disabled = !selection.size
    world.classList.toggle('multiple', selection.size > 1)
    world.querySelectorAll('[data-id]').forEach(node => node.classList.toggle('selected', selection.has(node.getAttribute('data-id')!)))
  }
  function setTool(next: string) {
    tool = next
    view.dataset.tool = next
    document.querySelectorAll<HTMLElement>('[data-tool]').forEach(b => {
      if (b.tagName === 'BUTTON') b.classList.toggle('active', b.dataset.tool === tool)
    })
    $('penOptions').hidden = !isDrawing()
    $('nib').hidden = true
    if (next !== 'select') select()
    $('empty').classList.toggle('drawingMode', isDrawing() || next === 'text')
  }
  function remove() {
    if (selection.size) actions.remove(chosen())
  }
  function render() {
    if (gesture) { pending = true; return }
    pending = false
    world.replaceChildren()
    if (!data || view.hidden) return
    const board = data
    for (const obj of roots()) {
      const card = el('div', 'object ' + obj.type)
      card.dataset.id = obj.id
      Object.assign(card.style, { left: obj.x + 'px', top: obj.y + 'px', width: obj.w + 'px', height: obj.h + 'px' })
      if (obj.type === 'stroke') {
        const svg = layer()
        svg.append(ink(obj))
        card.append(svg)
      } else if (obj.type === 'image') {
        const pic = picture(board, obj)
        card.append(pic)
      } else if (obj.type === 'file') {
        card.append(fileLabel(obj), download(board.slug, obj))
      } else {
        card.append(el('div', 'textBody', obj.text))
      }
      if (obj.type !== 'stroke') {
        const controls = el('div', 'controls')
        const move = button('Move', '移动', () => {})
        move.className = 'move'
        controls.append(move)
        if (obj.type === 'image') {
          controls.append(button('Expand', '预览', () => actions.preview(obj)), download(board.slug, obj))
          const handle = el('div', 'resize')
          handle.title = '拖动调整图片大小'
          card.append(handle)
        }
        if (obj.type === 'text') controls.append(button('Edit', '编辑文字', () => actions.edit(obj)))
        controls.append(button('Trash2', '删除', () => actions.remove([obj])))
        card.append(controls)
      }
      world.append(card)
    }
    select([...selection])
    if (first) { fit(); first = false }
  }
  function update(board?: Board) {
    data = board
    if (!board) {
      cancel()
      hold(false)
      gesture = undefined
      first = true
      tx = ty = 0
      zoom = 1
      transform()
      setTool('select')
      select()
    }
    render()
  }

  function draw(start: Point, brush: Brush, target?: Item) {
    const image = target?.type === 'image' ? target : undefined
    const svg = image ? world.querySelector<SVGSVGElement>('[data-id="' + image.id + '"] .ink')! : layer()
    if (!image) world.append(svg)
    const mark = { points: [] as number[][], color, size, brush }
    const path = ink(mark)
    path.classList.add('live')
    svg.append(path)
    let frame = 0
    const paint = () => { frame = 0; path.setAttribute('d', trace(mark)) }
    const move = (p: Point) => {
      const { x, y } = coordinates(p)
      const a = +(image ? (x - image.x) * image.baseW / image.w : x).toFixed(2)
      const b = +(image ? (y - image.y) * image.baseH / image.h : y).toFixed(2)
      const last = mark.points.at(-1)
      const point = [a, b]
      if (last && (brush === 'rect' || brush === 'arrow')) {
        mark.points = shape(brush, mark.points[0], point, mark.size, !!p.snap)
      } else {
        if (last && (mark.points.length >= 8000 || Math.hypot(last[0] - a, last[1] - b) * zoom < .65)) return
        if (p.pressure !== undefined && brush === 'pen') point.push(p.pressure)
        mark.points.push(point)
      }
      if (!frame) frame = requestAnimationFrame(paint)
    }
    move(start)
    return { move, finish() {
      cancelAnimationFrame(frame)
      paint()
      const { points } = mark
      if (points.length === 1 && brush !== 'pen') { path.remove(); return }
      const xs = points.map(p => p[0]), ys = points.map(p => p[1])
      const x = image ? 0 : Math.min(...xs), y = image ? 0 : Math.min(...ys)
      actions.stroke({ ...mark, type: 'stroke', parent: image?.id, x, y,
        w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y),
        points: points.map(([a, b, ...pressure]) => [a - x, b - y, ...pressure]) })
    } }
  }
  function pinch() {
    const [a, b] = Array.from(pointers.values())
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    return { mid, d: Math.max(1, distance(a, b)) }
  }
  const pan = (p: Point) => {
    const x = tx, y = ty
    return { move(to: Point) { tx = x + to.x - p.x; ty = y + to.y - p.y; transform() } }
  }
  function marquee(p: Point, extend: boolean) {
    const initial = extend ? chosen().filter(o => !o.parent).map(o => o.id) : []
    const rect = $('marquee')
    select(initial)
    return { move(to: Point) {
      const left = Math.min(p.x, to.x), top = Math.min(p.y, to.y)
      const width = Math.abs(p.x - to.x), height = Math.abs(p.y - to.y)
      rect.hidden = false
      Object.assign(rect.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' })
      const a = coordinates({ x: left, y: top }), b = coordinates({ x: left + width, y: top + height })
      select([...initial, ...roots().filter(o => o.x < b.x && o.y < b.y && o.x + o.w > a.x && o.y + o.h > a.y).map(o => o.id)])
    }, finish() { rect.hidden = true } }
  }
  function drag(p: Point, obj: Item) {
    if (!selection.has(obj.id)) select(obj.id)
    const moving = chosen().map(o => ({ o, card: world.querySelector<HTMLElement>('.object[data-id="' + o.id + '"]')! }))
    let dx = 0, dy = 0
    return { move(to: Point) {
      if (distance(p, to) < 3 && !dx && !dy) return
      dx = (to.x - p.x) / zoom
      dy = (to.y - p.y) / zoom
      for (const { o, card } of moving) {
        card.style.left = o.x + dx + 'px'
        card.style.top = o.y + dy + 'px'
      }
    }, finish() { if (dx || dy) actions.shift(moving.map(m => m.o), dx, dy) } }
  }
  function erase(start: Point) {
    const marked = new Map<string, Item>()
    const rect = view.getBoundingClientRect()
    let prev = start
    function move(to: Point) {
      const steps = Math.max(1, Math.ceil(distance(prev, to) / 2))
      for (let i = 1; i <= steps; i++) {
        const x = rect.left + prev.x + (to.x - prev.x) * i / steps
        const y = rect.top + prev.y + (to.y - prev.y) * i / steps
        const path = document.elementFromPoint(x, y)?.closest<SVGPathElement>('.ink path')
        const obj = path && hitAt(path)
        if (path && obj?.type === 'stroke') {
          marked.set(obj.id, obj)
          path.style.visibility = 'hidden'
        }
      }
      prev = to
    }
    move(start)
    return { move, finish() { if (marked.size) actions.remove([...marked.values()]) } }
  }
  const hitAt = (node: Element) => current(node.closest('[data-id]')?.getAttribute('data-id') || '')
  view.oncontextmenu = e => e.preventDefault()
  view.ondblclick = e => {
    if (!data || tool !== 'select' || space) return
    const node = document.elementFromPoint(e.clientX, e.clientY)
    if (!node || node.closest('button,a,.textBody')) return
    const obj = hitAt(node)
    if (obj?.type === 'image') fit([obj], 2)
    else if (!obj) actions.text(coordinates(screen(e)))
  }
  view.onpointerdown = e => {
    if (!data || (pointers.size && e.pointerType !== 'touch')) return
    const node = e.target as Element
    const p = screen(e)
    const card = node.closest<HTMLElement>('.object')
    const obj = current(card?.dataset.id || '')
    const hit = hitAt(node)
    const right = e.button === 2
    const panning = space || e.button === 1 || tool === 'hand'
    if (!right && !panning && tool === 'select') {
      if (node.closest('a,button:not(.move)')) return
      if (!pointers.size && node.closest('.textBody') && !e.shiftKey) { select(obj?.id); return }
    }
    e.preventDefault()
    view.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, p)
    if (pointers.size >= 2) {
      $('marquee').hidden = true
      gesture = undefined
      render()
      const { mid, d } = pinch(), anchor = coordinates(mid), initial = zoom
      gesture = { move() {
        const next = pinch()
        zoomAt(initial * next.d / d, next.mid, anchor)
      } }
      return
    }
    if (right) {
      const dragPan = pan(p)
      let moved = false
      gesture = { move(to) {
        if (distance(p, to) > 4) moved = true
        if (moved) dragPan.move(to)
      }, finish() {
        if (moved) return
        if (tool !== 'select') setTool('select')
        if (!hit || !selection.has(hit.id)) select(hit?.id)
        actions.menu(e, chosen(), coordinates(p))
      } }
    } else if (panning) {
      gesture = pan(p)
    } else if (tool === 'text') {
      actions.text(coordinates(p))
      setTool('select')
    } else if (tool === 'erase') {
      gesture = erase(p)
    } else if (isDrawing()) {
      gesture = draw(p, tool as Brush, obj)
    } else if (!obj) {
      gesture = marquee(p, e.shiftKey)
    } else if (hit?.parent) {
      select(hit.id)
    } else if (e.shiftKey) {
      const ids = new Set(chosen().filter(o => !o.parent).map(o => o.id))
      if (!ids.delete(obj.id)) ids.add(obj.id)
      select([...ids])
    } else if (card && node.closest('.resize')) {
      let next: Box | undefined
      gesture = { move(to) {
        const dx = to.x - p.x, dy = to.y - p.y
        const factor = 1 + (dx * obj.w + dy * obj.h) / (zoom * (obj.w ** 2 + obj.h ** 2))
        const ratio = clamp(factor, Math.max(1 / Math.min(obj.w, obj.h), 32 / Math.max(obj.w, obj.h)), 4000 / Math.max(obj.w, obj.h))
        next = { x: obj.x, y: obj.y, w: obj.w * ratio, h: obj.h * ratio }
        card.style.width = next.w + 'px'
        card.style.height = next.h + 'px'
      }, finish() { if (next) actions.move(obj, next) } }
    } else if (card) gesture = drag(p, obj)
  }
  view.onpointerleave = () => { $('nib').hidden = true }
  view.onpointermove = e => {
    const p = screen(e)
    if (tool === 'pen' && !space && e.pointerType !== 'touch') {
      const nib = $('nib')
      nib.hidden = false
      const diameter = Math.max(4, size * zoom)
      Object.assign(nib.style, { left: p.x + 'px', top: p.y + 'px', width: diameter + 'px', height: diameter + 'px', background: color })
    }
    if (!pointers.has(e.pointerId)) return
    pointers.set(e.pointerId, p)
    const samples = tool === 'pen' && pointers.size === 1 && e.getCoalescedEvents?.()
    if (samples && samples.length) for (const sample of samples) gesture?.move(screen(sample))
    else gesture?.move(p)
  }
  view.onlostpointercapture = e => {
    if (!pointers.delete(e.pointerId)) return
    const done = gesture
    gesture = undefined
    done?.finish?.()
    if (pending) render()
  }
  function cancel() {
    pointers.clear()
    gesture = undefined
    $('marquee').hidden = $('nib').hidden = true
    render()
  }
  function hold(on: boolean) {
    space = on
    view.classList.toggle('panning', on)
    if (on) $('nib').hidden = true
  }
  view.onpointercancel = cancel
  view.onwheel = e => {
    const text = (e.target as Element).closest('.textBody')
    if (text && text.scrollHeight > text.clientHeight && !e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) zoomAt(zoom * Math.exp(-e.deltaY * .002), screen(e))
    else {
      tx -= e.shiftKey ? e.deltaY : e.deltaX
      ty -= e.shiftKey ? 0 : e.deltaY
      transform()
    }
  }
  $('minus').onclick = () => zoomAt(zoom / 1.2)
  $('plus').onclick = () => zoomAt(zoom * 1.2)
  $('scale').onclick = () => zoomAt(1)
  $('fit').onclick = () => fit()
  $('remove').onclick = remove
  document.querySelectorAll<HTMLButtonElement>('button[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool!))
  const options = $('penOptions')
  function pens() {
    options.replaceChildren()
    for (const c of ['#283833', '#bf492e', '#286c83', '#497843', '#c78a32']) {
      const b = el('button', c === color ? 'chosen' : '')
      b.setAttribute('aria-label', '颜色 ' + c)
      b.style.setProperty('--color', c)
      b.onclick = () => { color = c; pens() }
      options.append(b)
    }
    options.append(el('b'))
    for (const n of [2, 4, 8, 12]) {
      const b = el('button', n === size ? 'active' : '')
      b.setAttribute('aria-label', n + ' 像素')
      b.style.setProperty('--dot', n + 2 + 'px')
      b.onclick = () => { size = n; pens() }
      options.append(b)
    }
  }
  pens()
  setTool('select')
  function place(w: number, h: number, at?: Point, reserved: Box[] = []) {
    const c = view.hidden ? { x: 0, y: 0 } : coordinates(center())
    const box = { x: at?.x ?? c.x - w / 2, y: at?.y ?? c.y - h / 2, w, h }
    if (!at) {
      const taken = [...roots(), ...reserved]
      for (let i = 0; i < taken.length; i++) {
        const collision = taken.find(o => box.x < o.x + o.w + 18 && box.x + w + 18 > o.x && box.y < o.y + o.h + 18 && box.y + h + 18 > o.y)
        if (!collision) break
        if (collision.y + collision.h + h - c.y > 500) {
          box.x = collision.x + collision.w + 24
          box.y = c.y - h / 2
        } else box.y = collision.y + collision.h + 24
      }
    }
    return box
  }
  return { update, render, place, remove, setTool, fit, hold, chosen,
    busy: () => !!gesture, selectAll() { setTool('select'); select(roots().map(o => o.id)) },
    weight(step: number) { size = clamp(size + step, 1, 32); pens(); return size },
    zoomBy(step: number) { zoomAt(step ? zoom * step : 1) }, at: (e: MouseEvent) => coordinates(screen(e)),
    focus(obj: Item, pen: boolean) { fit([obj], 2); setTool(pen ? 'pen' : 'select'); if (!pen) select(obj.id) },
    reset() { if (gesture) cancel(); hold(false); setTool('select'); select() } }
}
