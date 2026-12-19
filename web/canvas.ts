import { $, button, download, el, fileLabel, ink, layer, picture, toast, type Box, type Board, type Item } from './ui'

type Point = { x: number; y: number }
type Action = {
  text: (at: Point) => void
  preview: (obj: Item) => void
  stroke: (mark: object) => void
  move: (obj: Item, to: Point) => void
  remove: (obj: Item) => void
}
const view = $('viewport'), world = $('world')
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function canvas(actions: Action) {
  let data: Board | undefined, selected = '', tool = 'select'
  let tx = 0, ty = 0, zoom = 1, color = '#ed404c', size = 4
  let pending = false, first = true
  let gesture: { move: (p: Point) => void; finish?: () => void } | undefined
  const pointers = new Map<number, Point>()
  const current = (id: string) => data?.objects.find(o => o.id === id)
  const roots = () => data?.objects.filter(o => !o.parent) ?? []
  const coordinates = (p: Point) => ({ x: (p.x - tx) / zoom, y: (p.y - ty) / zoom })
  const center = () => ({ x: view.clientWidth / 2, y: (view.clientHeight - 70) / 2 })
  function screen(e: MouseEvent) {
    const rect = view.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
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
  function select(id = '') {
    selected = id
    $<HTMLButtonElement>('remove').disabled = !current(id)
    world.querySelectorAll('[data-id]').forEach(node => node.classList.toggle('selected', node.getAttribute('data-id') === id))
  }
  function setTool(next: string) {
    tool = next
    view.dataset.tool = next
    document.querySelectorAll<HTMLElement>('[data-tool]').forEach(b => {
      if (b.tagName === 'BUTTON') b.classList.toggle('active', b.dataset.tool === tool)
    })
    $('penOptions').hidden = next !== 'pen'
    if (next !== 'select') select()
    $('empty').classList.toggle('drawingMode', next === 'pen' || next === 'text')
  }
  function remove() {
    const obj = current(selected)
    if (obj) actions.remove(obj)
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
        pic.ondblclick = () => { if (tool === 'select') actions.preview(obj) }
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
        controls.append(button('Trash2', '删除', () => actions.remove(obj)))
        card.append(controls)
      }
      world.append(card)
    }
    select(current(selected) ? selected : '')
    if (first && roots().length) { fit(); first = false }
  }
  function update(board?: Board) {
    data = board
    if (!board) {
      pointers.clear()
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

  function draw(start: Point, target?: Item) {
    const image = target?.type === 'image' ? target : undefined
    const svg = image ? world.querySelector<SVGSVGElement>('[data-id="' + image.id + '"] .ink')! : layer()
    if (!image) world.append(svg)
    const points: number[][] = []
    const path = ink({ color, size, points })
    svg.append(path)
    const move = (p: Point) => {
      const { x, y } = coordinates(p)
      const a = +(image ? (x - image.x) * image.baseW / image.w : x).toFixed(2)
      const b = +(image ? (y - image.y) * image.baseH / image.h : y).toFixed(2)
      const last = points.at(-1)
      if (last && (points.length >= 8000 || Math.hypot(last[0] - a, last[1] - b) * zoom < 1.2)) return
      points.push([a, b])
      path.setAttribute('d', 'M' + points.join(' L') + ' l0.01 0')
    }
    move(start)
    return { move, finish() {
      const xs = points.map(p => p[0]), ys = points.map(p => p[1])
      const x = image ? 0 : Math.min(...xs), y = image ? 0 : Math.min(...ys)
      actions.stroke({ type: 'stroke', parent: image?.id, color, size, x, y,
        w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y),
        points: points.map(([a, b]) => [a - x, b - y]) })
    } }
  }
  function pinch() {
    const [a, b] = Array.from(pointers.values())
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    return { mid, d: Math.max(1, distance(a, b)) }
  }
  view.onpointerdown = e => {
    if (!data || e.button === 2) return
    const node = e.target as Element
    if (node.closest('a,button:not(.move)') && tool === 'select') return
    const p = screen(e)
    const card = node.closest<HTMLElement>('.object')
    const obj = current(card?.dataset.id || '')
    const hit = node.closest<SVGElement>('path[data-id]')
    if (!pointers.size && tool === 'select' && node.closest('.textBody')) { select(obj?.id); return }
    e.preventDefault()
    view.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, p)
    if (pointers.size >= 2) {
      gesture = undefined
      render()
      const { mid, d } = pinch(), anchor = coordinates(mid), initial = zoom
      gesture = { move() {
        const next = pinch()
        zoomAt(initial * next.d / d, next.mid, anchor)
      } }
      return
    }
    if (tool === 'text') {
      actions.text(coordinates(p))
      setTool('select')
    } else if (tool === 'pen') {
      gesture = draw(p, obj)
    } else if (tool === 'hand' || !obj || e.button === 1) {
      select()
      const x = tx, y = ty
      gesture = { move(to) { tx = x + to.x - p.x; ty = y + to.y - p.y; transform() } }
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
    } else if (hit) {
      select(hit.dataset.id)
    } else if (card) {
      select(obj.id)
      let pos: Point | undefined
      gesture = { move(to) {
        if (distance(p, to) < 3 && !pos) return
        pos = { x: obj.x + (to.x - p.x) / zoom, y: obj.y + (to.y - p.y) / zoom }
        card.style.left = pos.x + 'px'
        card.style.top = pos.y + 'px'
      }, finish() { if (pos) actions.move(obj, pos) } }
    }
  }
  view.onpointermove = e => {
    if (!pointers.has(e.pointerId)) return
    const p = screen(e)
    pointers.set(e.pointerId, p)
    gesture?.move(p)
  }
  view.onlostpointercapture = e => {
    if (!pointers.delete(e.pointerId)) return
    const done = gesture
    gesture = undefined
    done?.finish?.()
    if (pending) render()
  }
  view.onpointercancel = () => { pointers.clear(); gesture = undefined; render() }
  view.onwheel = e => {
    if ((e.target as Element).closest('.textBody') && !e.ctrlKey) return
    e.preventDefault()
    zoomAt(zoom * Math.exp(-e.deltaY * .002), screen(e))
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
    for (const c of ['#ed404c', '#6355db', '#16845f', '#242530']) {
      const b = el('button', c === color ? 'chosen' : '')
      b.setAttribute('aria-label', '颜色 ' + c)
      b.style.setProperty('--color', c)
      b.onclick = () => { color = c; pens() }
      options.append(b)
    }
    options.append(el('b'))
    for (const n of [2, 4, 8]) {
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
  return { update, render, place, remove, setTool, fit, at: (e: MouseEvent) => coordinates(screen(e)),
    focus(obj: Item, pen: boolean) { fit([obj], 2); setTool(pen ? 'pen' : 'select'); if (!pen) select(obj.id) },
    reset() { setTool('select'); select() } }
}
