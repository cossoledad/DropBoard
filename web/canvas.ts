import { centerOf, groupAt, groupPath, scaleLimits, selectionFrame, transformMembers, units } from './groups'
import { alignments, magnets, ordered, type Match } from './layout'
import { region } from './region'
import { formatBar, styleText } from './typography'
import { envelope, full, bounds, localPoint, resized, type Orientation } from './geometry'
import { closed, paintBar } from './paint'
import { shape, type Paint, type Brush } from './pen'
import { $, button, download, el, fileLabel, ink, paintInk, layer, picture, type Box, type Board, type Item, type Typography } from './ui'

type Point = { x: number; y: number; pressure?: number; snap?: boolean; bypass?: boolean; copy?: boolean }
type Action = {
  format: (objects: Item[], style: Typography) => void
  align: (objects: Item[], mode: number) => void
  duplicate: (objects: Item[], delta?: Point) => void
  group: (objects: Item[], release: boolean) => void
  commit: (changes: object[]) => void
  lock: (items: Item[]) => void
  text: (at: Point) => void
  preview: (obj: Item) => void
  stroke: (mark: object) => void
  move: (obj: Item, to: Box | Orientation | Partial<Paint>) => void
  remove: (objects: Item[]) => void
  shift: (objects: Item[], dx: number, dy: number) => void
  menu: (e: MouseEvent, objects: Item[], at: Point) => void
  edit: (obj: Item) => void
}
const view = $('viewport'), world = $('world')
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function canvas(actions: Action) {
  let data: Board | undefined, selection = new Set<string>(), space = false, tool = 'select'
  let tx = 0, ty = 0, zoom = 1, color = '#283833', size = 4
  const scope: string[] = []
  const inside = (item: Item) => scope.every((id, i) => groupAt(item, i) === id)
  const members = () => roots().filter(inside)
  const into = () => scope.length ? groupPath(members()[0]).slice(0, scope.length) : []
  const nextGroup = (item: Item) => groupAt(item, scope.length)
  const exit = button('ArrowRight', '退出编组', () => leave())
  exit.className = 'scopeExit'
  exit.hidden = true
  view.append(exit)
  function enter(item: Item) {
    const id = nextGroup(item)
    if (!id || !inside(item)) return
    scope.push(id)
    select(item.id)
  }
  function leave() {
    if (!scope.length) return false
    const children = members()
    scope.pop()
    setTool('select')
    select(children.map(o => o.id))
    return true
  }
  let pending = false, first = true
  let gesture: { move: (p: Point) => void; finish?: () => void } | undefined
  const pointers = new Map<number, Point>()
  let index = new Map<string, Item>()
  const current = (id: string) => index.get(id)
  const roots = () => ordered(data?.objects ?? [])
  const coordinates = (p: Point) => ({ x: (p.x - tx) / zoom, y: (p.y - ty) / zoom })
  const compact = matchMedia('(max-width: 960px)')
  // Narrow layouts put undo and zoom above the workspace.
  const topInset = () => compact.matches ? 56 : 8
  const center = () => ({ x: view.clientWidth / 2, y: (view.clientHeight - 78 + topInset()) / 2 })
  const isDrawing = () => ['pen', 'rect', 'ellipse', 'line', 'arrow'].includes(tool)
  function screen(e: MouseEvent) {
    const rect = view.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top, snap: e.shiftKey, bypass: e.ctrlKey || e.metaKey, copy: e.altKey,
      pressure: 'pointerType' in e && e.pointerType === 'pen' ? (e as PointerEvent).pressure : undefined }
  }
  function transform() {
    world.style.transform = `translate(${tx}px,${ty}px) scale(${zoom})`
    world.style.setProperty('--inverse', String(1 / zoom))
    $('writing').style.transform = world.style.transform
    positionControls()
    $('scale').textContent = Math.round(zoom * 100) + '%'
  }
  function zoomAt(level: number, target = center(), anchor = coordinates(target)) {
    if (regionTool) setTool('select')
    zoom = clamp(level, .03, 6)
    tx = target.x - anchor.x * zoom
    ty = target.y - anchor.y * zoom
    transform()
  }
  function fit(objects = roots(), limit = 1) {
    if (!objects.length || view.hidden) return
    const boxes = objects.map(bounds)
    const minX = Math.min(...boxes.map(o => o.x)), minY = Math.min(...boxes.map(o => o.y))
    const w = Math.max(...boxes.map(o => o.x + o.w)) - minX
    const h = Math.max(...boxes.map(o => o.y + o.h)) - minY
    const z = Math.min(limit, (view.clientWidth - 44) / w, (view.clientHeight - 166 - topInset()) / h)
    zoomAt(z, center(), { x: minX + w / 2, y: minY + h / 2 })
  }
  const chosen = () => data?.objects.filter(o => selection.has(o.id)) ?? []
  function more() {
    const trigger = button('More', '更多操作', () => {})
    trigger.className = 'more'
    trigger.onclick = e => actions.menu(e, chosen(), coordinates(screen(e)))
    return trigger
  }
  const multi = el('div', 'controls multiBar')
  const mover = button('Move', '移动所选', () => {})
  mover.className = 'move'
  const bind = button('Group', '编组', () => actions.group(chosen(), false))
  const release = button('Ungroup', '取消编组', () => actions.group(chosen(), true))
  const outline = el('div', 'selectionBounds')
  const handle = el('div', 'resize'), turn = el('div', 'turn')
  handle.title = '整体缩放'
  turn.title = '整体旋转'
  outline.append(handle, turn)
  const enterGroup = button('Expand', '进入编组', () => enter(chosen()[0]))
  const unlockGroup = button('Unlock', '解锁', () => actions.lock(chosen()))
  multi.append(mover, bind, release)
  const alignmentButtons = alignments.map(([name, label], i) => button(name, label, () => actions.align(chosen(), i)))
  const distribute = alignmentButtons.slice(6)
  multi.append(...alignmentButtons)
  multi.append(button('Copy', '创建副本', () => actions.duplicate(chosen())), enterGroup, unlockGroup, more())
  const strokeBar = el('div', 'controls strokeBar')
  let regionTool: ReturnType<typeof region> | undefined
  function positionControls() {
    const group = selection.size > 1
    const panel = group ? multi : strokeBar.isConnected ? strokeBar : world.querySelector<HTMLElement>('.object.selected .controls')
    if (!panel) return
    const items = chosen(), obj = items[0]
    if (!obj) return
    const box = obj.parent ? bounds(current(obj.parent)!) : envelope(items)
    const frame = outline.isConnected ? selectionFrame(items, scope.length) : obj
    if (outline.isConnected) {
      Object.assign(outline.style, { left: frame.x + 'px', top: frame.y + 'px', width: frame.w + 'px',
        height: frame.h + 'px', transform: 'rotate(' + (frame.angle ?? 0) + 'deg)' })
    }
    const floating = group || panel === strokeBar
    const left = floating ? tx : tx + obj.x * zoom, top = floating ? ty : ty + obj.y * zoom
    const cx = tx + (box.x + box.w / 2) * zoom
    const x = clamp(cx - panel.offsetWidth / 2, 8, view.clientWidth - panel.offsetWidth - 8)
    const turnAbove = Math.cos((frame.angle ?? 0) * Math.PI / 180) < -.8
    const y = clamp(ty + box.y * zoom - panel.offsetHeight - (turnAbove ? 46 : 10),
      topInset(), view.clientHeight - panel.offsetHeight - 90)
    panel.style.left = (x - left) / zoom + 'px'
    panel.style.top = (y - top) / zoom + 'px'
  }
  window.addEventListener('resize', positionControls)
  function select(ids: string | string[] = []) {
    const candidates = new Set(typeof ids === 'string' ? [ids] : ids)
    const eligible = (o: Item) => inside(o.parent ? current(o.parent)! : o) && !(o.parent && current(o.parent)?.locked)
    const groups = new Set(data?.objects.filter(o => eligible(o) && candidates.has(o.id) && nextGroup(o)).map(nextGroup))
    selection = new Set(data?.objects.filter(o => eligible(o) && (candidates.has(o.id) || groups.has(nextGroup(o)))).map(o => o.id))
    const items = chosen(), locked = items.some(o => o.locked || (o.parent && current(o.parent)?.locked))
    const shapeSelected = items.length === 1 && items[0].type === 'stroke' && !items[0].parent && !locked
    $<HTMLButtonElement>('remove').disabled = !selection.size || locked
    exit.hidden = !scope.length
    exit.dataset.depth = String(scope.length)
    world.classList.toggle('multiple', selection.size > 1)
    world.classList.toggle('frozen', locked)
    for (const card of world.querySelectorAll<HTMLElement>('.object[data-id]')) {
      const item = current(card.dataset.id!)
      card.classList.toggle('outside', !!item && !inside(item))
    }
    strokeBar.remove()
    if (items.length === 1 && items[0].type === 'stroke' && !locked) {
      const mark = items[0]
      strokeBar.replaceChildren(paintBar(mark, mark.brush ?? 'line', style => actions.move(mark, style)),
        button('Trash2', '删除', () => actions.remove([mark])))
      if (!mark.parent) {
        const move = button('Move', '移动', () => {})
        move.className = 'move'
        strokeBar.prepend(move)
        strokeBar.append(more())
      }
      world.append(strokeBar)
    }
    world.querySelectorAll('[data-id]').forEach(node => node.classList.toggle('selected', selection.has(node.getAttribute('data-id')!)))
    const text = !locked && selection.size === 1 ? world.querySelector<HTMLElement>('.object.text.selected') : null
    const previous = world.querySelector('.formatBar')
    if (previous && !text?.contains(previous)) previous.remove()
    if (text && !text.querySelector('.formatBar')) {
      const obj = current(text.dataset.id!)!
      const format = el('div', 'formatBar')
      formatBar(format, obj, style => actions.format([obj], style))
      text.querySelector('.move')!.after(format)
    }
    if (selection.size > 1) {
      const count = units(items, scope.length).length
      enterGroup.hidden = count !== 1
      unlockGroup.hidden = !locked
      bind.hidden = count === 1
      release.hidden = !items.some(nextGroup)
      for (const b of alignmentButtons) b.hidden = count === 1 || (count < 3 && distribute.includes(b))
      outline.classList.toggle('bound', count === 1)
      if (!multi.isConnected) world.append(outline, multi)
    } else {
      multi.remove()
      outline.classList.remove('bound')
      if (shapeSelected) world.append(outline)
      else outline.remove()
    }
    world.classList.toggle('shapeSelected', shapeSelected)
    positionControls()
  }
  function setTool(next: string, image?: Item) {
    regionTool?.close()
    regionTool = undefined
    if (data && (next === 'capture' || next === 'crop')) {
      regionTool = region(data, image, zoom, coordinates, box => {
        setTool('select')
        if (image) {
          select(image.id)
          if (box) actions.move(image, box)
        }
      })
    }
    tool = next
    view.dataset.tool = next
    document.querySelectorAll<HTMLElement>('[data-tool]').forEach(b => {
      if (b.tagName === 'BUTTON') b.classList.toggle('active', b.dataset.tool === tool)
    })
    $('penOptions').hidden = !isDrawing()
    if (isDrawing()) pens()
    $('nib').hidden = true
    if (next !== 'select') select()
    $('empty').classList.toggle('drawingMode', isDrawing() || next === 'text' || next === 'capture')
  }
  function remove() {
    if (selection.size && !chosen().some(o => o.locked)) actions.remove(chosen())
  }
  function render() {
    if (gesture) { pending = true; return }
    pending = false
    if (regionTool) setTool('select')
    world.replaceChildren()
    outline.style.translate = ''
    outline.classList.remove('turning')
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
        const frame = el('div', 'frame')
        frame.style.transform = 'rotate(' + (obj.angle ?? 0) + 'deg)'
        const handle = el('div', 'resize')
        handle.title = '等比缩放'
        const turn = el('div', 'turn')
        turn.title = '拖动旋转 · Shift 吸附'
        frame.append(picture(board, obj), handle, turn)
        card.append(frame)
      } else if (obj.type === 'file') {
        const face = el('div', 'fileFace')
        face.append(fileLabel(obj), download(board.slug, obj))
        card.append(face)
      } else {
        card.append(styleText(el('div', 'textBody', obj.text), obj))
        card.classList.toggle('editing', $('writing').dataset.edit === obj.id)
      }
      if (obj.type !== 'image') {
        const face = card.firstElementChild as HTMLElement | SVGSVGElement
        face.classList.add('face')
        if (obj.angle || obj.scale) face.style.transform = 'rotate(' + (obj.angle ?? 0) + 'deg) scale(' + (obj.scale ?? 1) + ')'
        face.style.setProperty('--itemScale', String(obj.scale ?? 1))
      }
      if (obj.locked) {
        card.classList.add('locked')
        const controls = el('div', 'controls')
        controls.append(button('Unlock', '解锁', () => actions.lock([obj]), true), more())
        card.append(controls)
      } else if (obj.type !== 'stroke') {
        const controls = el('div', 'controls')
        const move = button('Move', '移动', () => {})
        move.className = 'move'
        controls.append(move)
        if (obj.type === 'image') {
          controls.append(
            button('Crop', '裁剪', () => setTool('crop', obj)),
            button('Rotate', '右转 90°', () => actions.move(obj, { angle: (obj.angle ?? 0) + 90 })),
            button('Mirror', '水平翻转', () => actions.move(obj, { mirror: !obj.mirror })),
            button('Expand', '预览', () => actions.preview(obj)), download(board.slug, obj))
        }
        if (obj.type === 'text') {
          controls.append(button('Edit', '编辑文字', () => actions.edit(obj)))
        }
        controls.append(button('Trash2', '删除', () => actions.remove([obj])), more())
        card.append(controls)
      }
      world.append(card)
    }
    while (scope.length && !members().length) scope.pop()
    select([...selection])
    if (first) { fit(); first = false }
  }
  function update(board?: Board) {
    data = board
    index = new Map(board?.objects.map(o => [o.id, o]))
    if (!board) {
      scope.length = 0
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
    const mark = { points: [] as number[][], color, size, brush,
      ...(brush !== 'pen' ? { seed: crypto.getRandomValues(new Uint32Array(1))[0] } : {}),
      ...(closed(brush) ? { fill: shapeStyle.fill } : {}), ...(brush !== 'pen' ? { dash: shapeStyle.dash } : {}) }
    const snap = brush !== 'pen' && !image ? snapper() : undefined
    const stroke = ink(mark)
    stroke.firstElementChild!.classList.add('live')
    svg.append(stroke)
    let frame = 0
    const paint = () => { frame = 0; paintInk(stroke, mark) }
    const move = (p: Point) => {
      const worldPoint = coordinates(p)
      if (snap) {
        clearGuides()
        if (!p.bypass && !p.snap) {
          const endpoint = { ...worldPoint, w: 0, h: 0 }
          const [x, y] = snap.point(endpoint)
          worldPoint.x += x?.delta ?? 0
          worldPoint.y += y?.delta ?? 0
          showGuides(snap, { ...worldPoint, w: 0, h: 0 }, x, y)
        }
      }
      const { x, y } = image ? localPoint(image, worldPoint) : worldPoint
      const c = image?.crop ?? full
      const a = +(image ? (c.x + x / image.w * c.w) * image.baseW : x).toFixed(2)
      const b = +(image ? (c.y + y / image.h * c.h) * image.baseH : y).toFixed(2)
      const last = mark.points.at(-1)
      const point = [a, b]
      if (last && brush !== 'pen') {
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
      if (brush !== 'pen' && (points.length === 1 || (closed(brush) &&
        [0, 1].some(axis => points.every(pt => pt[axis] === points[0][axis]))))) { stroke.remove(); return }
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
      select([...initial, ...members().filter(item => {
        const o = bounds(item)
        return o.x < b.x && o.y < b.y && o.x + o.w > a.x && o.y + o.h > a.y
      }).map(o => o.id)])
    }, finish() { rect.hidden = true } }
  }
  const guides = el('div', 'guides')
  function clearGuides() {
    guides.replaceChildren()
    multi.style.visibility = strokeBar.style.visibility = ''
  }
  function showGuides(snap: ReturnType<typeof magnets>, box: Box, ...matches: (Match | undefined)[]) {
    if (!guides.isConnected) view.append(guides)
    for (const match of matches) {
      if (!match || match.spacing) continue
      const vertical = match.axis === 'x'
      const line = el('div', 'guide ' + match.axis)
      const { from, to } = snap.extent(box, match)
      line.style[vertical ? 'left' : 'top'] = Math.round((vertical ? tx : ty) + match.position * zoom) + 'px'
      line.style[vertical ? 'top' : 'left'] = Math.round((vertical ? ty : tx) + from * zoom) - 8 + 'px'
      line.style[vertical ? 'height' : 'width'] = Math.round((to - from) * zoom) + 16 + 'px'
      guides.append(line)
    }
    if (!box.w || !box.h) return
    for (const axis of ['x', 'y'] as const) {
      for (const { from, to, cross, equal } of snap.intervals(box, axis)) {
        const pixels = (to - from) * zoom
        if (pixels < 1 || (!equal && pixels > 360)) continue
        const horizontal = axis === 'x'
        const line = el('div', 'interval ' + axis + (equal ? ' equal' : ''))
        line.style.left = Math.round(tx + (horizontal ? from : cross) * zoom) + 'px'
        line.style.top = Math.round(ty + (horizontal ? cross : from) * zoom) + 'px'
        line.style[horizontal ? 'width' : 'height'] = Math.round(pixels) + 'px'
        const value = Math.round((to - from) * 10) / 10
        line.append(el('span', '', value + ' px'))
        guides.append(line)
      }
    }
  }
  function snapper(includeSource = false) {
    const targets = units(members().filter(o => includeSource || !selection.has(o.id)), scope.length).map(envelope).filter(b =>
      tx + b.x * zoom < view.clientWidth && tx + (b.x + b.w) * zoom > 0 &&
      ty + b.y * zoom < view.clientHeight && ty + (b.y + b.h) * zoom > 0)
    return magnets(targets, 5 / zoom)
  }
  function selectedCards(items: Item[]) {
    return items.map(o => ({ o, card: world.querySelector<HTMLElement>('.object[data-id="' + o.id + '"]')! }))
  }
  function drag(p: Point, obj: Item) {
    if (!selection.has(obj.id)) select(obj.id)
    const items = chosen(), moving = selectedCards(items)
    if (items.some(o => o.locked) && !p.copy) return
    const group = envelope(items), snap = snapper(p.copy)
    const ghosts: HTMLElement[] = []
    let dx = 0, dy = 0, started = false
    return { move(to: Point) {
      if (!started) {
        if (distance(p, to) < 3) return
        started = true
        if (p.copy) for (const { card } of moving) {
          const ghost = card.cloneNode(true) as HTMLElement
          ghost.classList.remove('selected')
          ghost.querySelectorAll('.controls,.turn,.resize').forEach(el => el.remove())
          ghost.removeAttribute('data-id')
          ghost.querySelectorAll('[data-id]').forEach(el => el.removeAttribute('data-id'))
          card.before(ghost)
          ghosts.push(ghost)
        }
      }
      dx = (to.x - p.x) / zoom
      dy = (to.y - p.y) / zoom
      const horizontal = to.snap && Math.abs(dx) >= Math.abs(dy)
      const vertical = to.snap && !horizontal
      if (horizontal) dy = 0
      if (vertical) dx = 0
      clearGuides()
      if (!to.bypass) {
        const matches = snap.drag({ ...group, x: group.x + dx, y: group.y + dy })
        const x = vertical ? undefined : matches[0], y = horizontal ? undefined : matches[1]
        dx += x?.delta ?? 0
        dy += y?.delta ?? 0
        showGuides(snap, { ...group, x: group.x + dx, y: group.y + dy }, x, y)
      }
      if (outline.isConnected) {
        multi.style.visibility = strokeBar.style.visibility = 'hidden'
        outline.style.translate = dx + 'px ' + dy + 'px'
      }
      for (const { o, card } of moving) {
        card.style.left = o.x + dx + 'px'
        card.style.top = o.y + dy + 'px'
      }
    }, finish() {
      outline.style.translate = ''
      if (p.copy) {
        ghosts.forEach(g => g.remove())
        render()
        if (dx || dy) actions.duplicate(items, { x: dx, y: dy })
      } else if (dx || dy) actions.shift(items, dx, dy)
    } }
  }
  function transformSelection(p: Point, turning: boolean) {
    const items = chosen(), cards = selectedCards(items)
    const start = selectionFrame(items, scope.length), pivot = centerOf(start)
    const snap = snapper(), limits = scaleLimits(items)
    const bearing = (q: Point) => Math.atan2(q.y - pivot.y, q.x - pivot.x) * 180 / Math.PI
    const initial = bearing(coordinates(p))
    let degrees = 0, end: Box = start
    return { move(to: Point) {
      clearGuides()
      multi.style.visibility = strokeBar.style.visibility = 'hidden'
      if (turning) {
        const step = to.snap ? 15 : 1
        const base = start.angle ?? 0
        let angle = Math.round((base + bearing(coordinates(to)) - initial) / step) * step
        const right = Math.round(angle / 90) * 90
        if (!to.bypass && Math.abs(angle - right) <= 3) angle = right
        degrees = angle - base
        outline.dataset.degrees = ((angle % 360 + 360) % 360) + '°'
        outline.classList.add('turning')
      } else {
        const delta = { x: (to.x - p.x) / zoom, y: (to.y - p.y) / zoom }
        end = resized(start, delta, limits)
        if (!to.bypass) {
          const result = snap.resize(start, end)
          const scale = result.box.w / start.w
          if (scale >= limits.min && scale <= limits.max) {
            end = result.box
            showGuides(snap, bounds({ ...end, angle: start.angle }), result.best)
          }
        }
      }
      const center = centerOf(end), scale = end.w / start.w
      const motion = 'rotate(' + degrees + 'deg) scale(' + scale + ')'
      for (const { o, card } of cards) {
        card.style.transformOrigin = (pivot.x - o.x) + 'px ' + (pivot.y - o.y) + 'px'
        card.style.transform = 'translate(' + (center.x - pivot.x) + 'px,' + (center.y - pivot.y) + 'px) ' + motion
      }
      Object.assign(outline.style, { left: end.x + 'px', top: end.y + 'px', width: end.w + 'px',
        height: end.h + 'px', transform: 'rotate(' + ((start.angle ?? 0) + degrees) + 'deg)' })
    }, finish() {
      outline.classList.remove('turning')
      if (degrees || start.w !== end.w) actions.commit(transformMembers(items, start, end, degrees, scope.length))
      else render()
    } }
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
        const stroke = document.elementFromPoint(x, y)?.closest<SVGGElement>('.ink g')
        const obj = stroke && hitAt(stroke)
        const owner = obj?.parent ? current(obj.parent) : obj
        if (stroke && obj?.type === 'stroke' && owner && !owner.locked && inside(owner) && !nextGroup(owner)) {
          marked.set(obj.id, obj)
          stroke.style.visibility = 'hidden'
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
    if (!node || node.closest('button,a,.editor,.selectionBounds,.controls,.turn,.resize')) return
    const obj = current(node.closest<HTMLElement>('.object')?.dataset.id ?? '')
    if (obj && nextGroup(obj)) { enter(obj); return }
    if (obj?.locked) return
    if (obj?.type === 'text') actions.edit(obj)
    else if (obj?.type === 'image') fit([obj], 2)
    else if (!obj) actions.text(coordinates(screen(e)))
  }
  view.onpointerdown = e => {
    if (!data || (pointers.size && e.pointerType !== 'touch')) return
    const node = e.target as Element
    if (node.closest('.editor,.regionBar,.scopeExit')) return
    if (node.closest('.controls') && !node.closest('.move')) return
    if (node.closest('.outside')) return
    if (regionTool && (e.button !== 0 || pointers.size > 0)) { cancel(); setTool('select'); return }
    const p = screen(e)
    const card = node.closest<HTMLElement>('.object')
    const obj = node.closest('.multiBar .move,.strokeBar .move') ? chosen()[0] : current(card?.dataset.id || '')
    const hit = hitAt(node)
    const right = e.button === 2
    const panning = space || e.button === 1 || tool === 'hand'
    if (!right && !panning && tool === 'select') {
      if (node.closest('a,button:not(.move)')) return
    }
    if (!right && !panning) getSelection()?.removeAllRanges()
    e.preventDefault()
    view.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, p)
    if (pointers.size >= 2) {
      $('marquee').hidden = true
      clearGuides()
      gesture = undefined
      render()
      const { mid, d } = pinch(), anchor = coordinates(mid), initial = zoom
      gesture = { move() {
        const next = pinch()
        zoomAt(initial * next.d / d, next.mid, anchor)
      } }
      return
    }
    if (regionTool) {
      gesture = regionTool.drag(p, node)
    } else if (right) {
      const dragPan = pan(p)
      let moved = false
      gesture = { move(to) {
        if (distance(p, to) > 4) moved = true
        if (moved) dragPan.move(to)
      }, finish() {
        if (moved) return
        if (tool !== 'select') setTool('select')
        const target = hit?.parent && (!selection.has(hit.id) || obj?.locked) ? obj : hit
        if (!target || !selection.has(target.id)) select(target?.id)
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
      if (!obj?.locked && !(obj && nextGroup(obj))) gesture = draw(p, tool as Brush, obj)
      else { setTool('select'); select(obj.id) }
    } else if (node.closest('.selectionBounds')) {
      gesture = transformSelection(p, !!node.closest('.turn'))
    } else if (!obj) {
      gesture = marquee(p, e.shiftKey)
    } else if (hit?.parent && !e.shiftKey && !p.copy && !nextGroup(obj) && !obj.locked && selection.size <= 1) {
      // A tap edits the mark. Dragging an already selected photo still moves the photo.
      if (!selection.has(obj.id)) select(hit.id)
      else {
        const movePhoto = drag(p, obj)
        let moved = false
        gesture = { move(to) {
          if (distance(p, to) >= 3) moved = true
          if (moved) movePhoto?.move(to)
        }, finish() { if (moved) movePhoto?.finish(); else select(hit.id) } }
      }
    } else if (e.shiftKey && !node.closest('.turn,.resize')) {
      const ids = new Set(chosen().filter(o => !o.parent).map(o => o.id))
      if (ids.has(obj.id)) {
        ids.delete(obj.id)
        if (nextGroup(obj)) for (const o of chosen()) if (nextGroup(o) === nextGroup(obj)) ids.delete(o.id)
      } else ids.add(obj.id)
      select([...ids])
    } else if (obj.locked && !p.copy) {
      select(obj.id)
    } else if (card && node.closest('.turn')) {
      const frame = card.querySelector<HTMLElement>('.frame')!
      const cx = tx + (obj.x + obj.w / 2) * zoom, cy = ty + (obj.y + obj.h / 2) * zoom
      const bearing = (point: Point) => Math.atan2(point.y - cy, point.x - cx) * 180 / Math.PI
      const initial = bearing(p)
      let angle = obj.angle ?? 0
      card.classList.add('turning')
      gesture = { move(to) {
        const step = to.snap ? 15 : 1
        angle = (Math.round(((obj.angle ?? 0) + bearing(to) - initial) / step) * step + 360) % 360
        const rightAngle = Math.round(angle / 90) * 90
        if (!to.bypass && Math.abs(angle - rightAngle) <= 3) angle = rightAngle % 360
        frame.style.transform = 'rotate(' + angle + 'deg)'
        card.dataset.degrees = angle + '°'
      }, finish() {
        card.classList.remove('turning')
        if (angle !== (obj.angle ?? 0)) actions.move(obj, { angle })
      } }
    } else if (card && node.closest('.resize')) {
      const snap = snapper()
      let next: Box | undefined
      gesture = { move(to) {
        next = resized(obj, { x: (to.x - p.x) / zoom, y: (to.y - p.y) / zoom })
        clearGuides()
        if (!to.bypass) {
          const result = snap.resize(obj, next)
          next = result.box
          showGuides(snap, bounds({ ...next, angle: obj.angle }), result.best)
        }
        card.style.left = next.x + 'px'
        card.style.top = next.y + 'px'
        card.style.width = next.w + 'px'
        card.style.height = next.h + 'px'
      }, finish() { if (next) actions.move(obj, next) } }
    } else gesture = drag(p, obj)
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
    clearGuides()
    const done = gesture
    gesture = undefined
    done?.finish?.()
    if (pending) render()
  }
  function cancel() {
    clearGuides()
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
    if (gesture || regionTool || $('writing').childElementCount) return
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
  const shapeStyle: Partial<Paint> = { fill: null, dash: 'solid' }
  function pens() {
    options.replaceChildren()
    if (tool !== 'pen') {
      options.append(paintBar({ ...shapeStyle, size, color }, tool as Brush, style => {
        if (style.color) color = style.color
        if (style.size) size = style.size
        Object.assign(shapeStyle, style)
        pens()
      }))
      return
    }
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
      const taken = [...roots().map(bounds), ...reserved]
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
  function editBox(at?: Point, item?: Item): Box {
    select()
    setTool('select')
    const anchor = at ?? item ?? coordinates(center())
    if (zoom < .85 || zoom > 2) zoomAt(1, center(), anchor)
    const w = item?.w ?? Math.min(310, (view.clientWidth - 24) / zoom)
    const box = item ?? { x: at?.x ?? anchor.x - w / 2, y: at?.y ?? anchor.y - 20, w, h: 48 }
    const x = box.x * zoom + tx, y = box.y * zoom + ty
    tx += clamp(x, 12, Math.max(12, view.clientWidth - w * zoom - 12)) - x
    ty += clamp(y, topInset() + 4, Math.max(topInset() + 4, view.clientHeight - 190)) - y
    transform()
    return { x: box.x, y: box.y, w: box.w, h: box.h }
  }
  function revealEditor(el: HTMLElement) {
    const bottom = view.getBoundingClientRect().bottom - 112
    const rect = el.getBoundingClientRect()
    const offset = Math.min(rect.bottom - bottom, rect.top - view.getBoundingClientRect().top - topInset())
    if (offset > 0) { ty -= offset; transform() }
  }
  return { select, into, enter, leave, depth: () => scope.length, members, region: () => regionTool, update, render, editBox, revealEditor, place, remove, setTool, fit, hold, chosen,
    busy: () => !!gesture, selectAll() { setTool('select'); select(members().map(o => o.id)) },
    weight(step: number) {
      const items = chosen()
      if (items.length === 1 && items[0].type === 'stroke' && !items[0].locked) {
        const width = clamp(items[0].size + step, 1, 32)
        if (width !== items[0].size) actions.move(items[0], { size: width })
        return width
      }
      size = clamp(size + step, 1, 32)
      pens()
      return size
    },
    zoomBy(step: number) { zoomAt(step ? zoom * step : 1) }, at: (e: MouseEvent) => coordinates(screen(e)),
    focus(obj: Item, pen: boolean) {
      scope.splice(0, scope.length, ...groupPath(obj).map(g => g.id))
      fit([obj], 2)
      setTool(pen ? 'pen' : 'select')
      if (!pen) select(obj.id)
    },
    reset(all = false) { if (all) scope.length = 0; if (gesture) cancel(); hold(false); setTool('select'); select() } }
}
