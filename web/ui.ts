import { full, bounds, type Orientation } from './geometry'
import { icon, type Icon } from './icons'
import type { Group } from './groups'
import { hatching, retrace } from './sketch'
import { trace, dashPattern, type LineStyle, type Mark, type Brush } from './pen'
export { icon }
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const node = document.createElement(tag)
  node.className = cls
  node.textContent = text
  return node
}
export function button(name: Icon, label: string, action: () => void, withText = false) {
  const b = el('button')
  b.type = 'button'
  b.title = label
  b.setAttribute('aria-label', label)
  b.append(icon(name))
  if (withText) b.append(label)
  b.onclick = action
  return b
}
document.querySelectorAll<HTMLElement>('[data-i]').forEach(i => i.replaceWith(icon(i.dataset.i as Icon)))

const dialog = $<HTMLDialogElement>('modal')
let anchor: HTMLElement | null = null
export function close() {
  anchor = null
  dialog.close()
  dialog.removeAttribute('style')
  $('panel').replaceChildren()
}
export function modal(title: string, cls = '', dismiss = true) {
  close()
  const panel = $('panel')
  dialog.className = cls
  dialog.oncancel = e => { if (!dismiss) e.preventDefault() }
  dialog.onclick = e => { if (dismiss && e.target === dialog) close() }
  const head = el('div', 'modalHead')
  head.append(el('h2', '', title))
  if (dismiss) head.append(button('X', '关闭', close))
  panel.append(head)
  dialog.showModal()
  return panel
}

// Transient tools share one non-modal surface. Clicking the board still works.
export function togglePanel(target: HTMLElement, open: () => void) {
  if (anchor === target && dialog.open) close()
  else open()
}
export function popover(target: HTMLElement, cls: string) {
  close()
  anchor = target
  dialog.className = 'popover ' + cls
  dialog.oncancel = dialog.onclick = null
  dialog.show()
  const panel = $('panel')
  queueMicrotask(() => {
    if (!dialog.open || anchor !== target) return
    const rect = target.getBoundingClientRect()
    const x = rect.left + (rect.width - dialog.offsetWidth) / 2
    const below = rect.bottom + 8
    const above = rect.top - dialog.offsetHeight - 8
    const y = below + dialog.offsetHeight < innerHeight ? below : above
    dialog.style.left = Math.max(8, Math.min(innerWidth - dialog.offsetWidth - 8, x)) + 'px'
    dialog.style.top = Math.max(8, Math.min(innerHeight - dialog.offsetHeight - 8, y)) + 'px'
  })
  return panel
}
document.addEventListener('pointerdown', e => {
  const node = e.target as Node
  if (dialog.open && anchor && !dialog.contains(node) && !anchor.contains(node)) close()
}, true)
document.addEventListener('keydown', e => {
  if (dialog.open && anchor && e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    const trigger = anchor
    close()
    trigger.focus({ preventScroll: true })
  }
}, true)
window.addEventListener('resize', () => { if (anchor && !dialog.contains(document.activeElement)) close() })

let timer = 0
export function toast(message: string) {
  const box = $('toast')
  box.textContent = message
  box.hidden = false
  clearTimeout(timer)
  timer = window.setTimeout(() => box.hidden = true, 3200)
}

export function formatSize(n: number) {
  if (n < 1024) return n + ' B'
  if (n < 1048576) return +(n / 1024).toFixed(1) + ' KB'
  return +(n / 1048576).toFixed(2) + ' MB'
}

export async function copy(text: string, source: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text)
    toast('已复制')
  } catch {
    if (source instanceof HTMLInputElement) { source.focus(); source.select() }
    else {
      const range = document.createRange()
      range.selectNodeContents(source)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
    let ok = false
    try { ok = document.execCommand('copy') } catch {}
    if (dialogOpen()) {
      const hint = $('panel').querySelector('.copyHint') ?? el('p', 'note copyHint')
      hint.textContent = ok ? '已复制' : '请长按选中的链接复制'
      $('panel').append(hint)
    } else toast(ok ? '已复制' : '请手动复制选中的文字')
  }
}
export const dialogOpen = () => dialog.open

export type Box = { x: number; y: number; w: number; h: number }
export type Typography = { fontSize?: number; bold?: boolean; italic?: boolean; underline?: boolean; color?: string }
export type Item = Box & Orientation & Typography & {
  locked?: boolean; subgroups?: Group[]; fill?: string | null; dash?: LineStyle
  level?: number; crop?: Box | null; group?: string | null; groupAngle?: number
  id: string; type: 'image' | 'file' | 'stroke' | 'text'; created: number; revision: number
  name: string; bytes: number; text: string; attachment: string
  parent?: string; seed?: number; brush?: Brush; points: number[][]; color: string; size: number; baseW: number; baseH: number
}
export type Board = {
  slug: string; created: number; version: number; objects: Item[]; used: number; quota: number; fileLimit: number
  expires: number | null; hosts: string[]; serverTime: number
}

export const pathFor = (slug: string) => '/api/boards/' + slug
export const attachmentPath = (slug: string, obj: Item) => pathFor(slug) + '/attachments/' + obj.attachment
export function download(slug: string, obj: Item, label = '') {
  const a = el('a', 'download')
  a.href = attachmentPath(slug, obj)
  a.download = obj.name
  a.title = obj.type === 'image' ? '下载原图' : '下载文件'
  a.setAttribute('aria-label', a.title)
  a.append(icon('Download'), label)
  return a
}
export function fileLabel(obj: Item) {
  const label = el('div', 'fileLabel')
  label.append(icon('FileText'))
  const detail = el('div')
  detail.append(el('strong', '', obj.name), el('small', '', formatSize(obj.bytes)))
  label.append(detail)
  return label
}

export function layer() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'ink')
  return svg
}
export function ink(obj: Mark, id?: string) {
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  group.append(path)
  if (obj.brush === 'pen') path.setAttribute('fill', obj.color)
  else {
    path.setAttribute('stroke', obj.color)
    path.setAttribute('stroke-width', String(obj.size))
    if (obj.fill) path.setAttribute('fill', obj.fill)
    if (obj.dash && obj.dash !== 'solid') path.setAttribute('stroke-dasharray', dashPattern(obj).join(' '))
  }
  if (id) group.dataset.id = id
  paintInk(group, obj)
  // A transparent hit area follows the true geometry, including the gaps
  // between dashes. The sketch itself never changes alignment or hit testing.
  if (obj.points.length > 1 && obj.brush !== 'pen') {
    const oval = obj.brush === 'ellipse'
    const hit = document.createElementNS(group.namespaceURI, oval ? 'ellipse' : 'polyline')
    if (oval) {
      const [[x, y], [u, v]] = obj.points
      hit.setAttribute('cx', String((x + u) / 2))
      hit.setAttribute('cy', String((y + v) / 2))
      hit.setAttribute('rx', String(Math.abs(x - u) / 2))
      hit.setAttribute('ry', String(Math.abs(y - v) / 2))
    } else hit.setAttribute('points', obj.points.join(' '))
    hit.setAttribute('class', 'pick')
    hit.setAttribute('stroke', 'transparent')
    hit.setAttribute('stroke-width', String(obj.size + 7))
    group.prepend(hit)
  }
  return group
}

export function paintInk(group: SVGGElement, obj: Mark) {
  let last: Element = group.querySelector('path')!
  last.setAttribute('d', trace(obj))
  const details = [retrace(obj), hatching(obj)]
  for (const detail of details) {
    if (!detail?.d) continue
    let line = last.nextElementSibling
    if (!line) {
      line = document.createElementNS(group.namespaceURI, 'path')
      line.setAttribute('class', 'retrace')
      line.setAttribute('stroke', obj.color)
      group.append(line)
    }
    line.setAttribute('stroke-width', String(detail.width))
    line.setAttribute('opacity', String(detail.opacity))
    line.setAttribute('d', detail.d)
    last = line
  }
  while (last.nextElementSibling) last.nextElementSibling.remove()
}
// Keep decoded previews in this board only. Downloads always go back through the server.
const previews = new Map<string, HTMLImageElement>()
export function pruneImages(board?: Board) {
  const live = new Set(board?.objects.filter(o => o.type === 'image').map(o => attachmentPath(board.slug, o)))
  for (const key of previews.keys()) if (!live.has(key)) previews.delete(key)
}
export function picture(board: Board, obj: Item, modal = false) {
  const wrap = el('div', 'picture')
  if (obj.mirror) wrap.style.transform = 'scaleX(-1)'
  const key = attachmentPath(board.slug, obj)
  let img = modal ? undefined : previews.get(key)
  if (!img) {
    img = el('img')
    img.draggable = false
    img.alt = obj.name
    img.src = key + '/preview'
    if (!modal) previews.set(key, img)
  }
  img.onerror = () => {
    if (!modal) previews.delete(key)
    wrap.classList.add('broken')
    wrap.append(el('span', 'note', '此设备无法预览，请下载原图'))
  }
  const svg = layer()
  const c = obj.crop ?? full
  Object.assign(img.style, { width: 100 / c.w + '%', height: 100 / c.h + '%',
    left: -100 * c.x / c.w + '%', top: -100 * c.y / c.h + '%' })
  svg.setAttribute('viewBox', [c.x * obj.baseW, c.y * obj.baseH, c.w * obj.baseW, c.h * obj.baseH].join(' '))
  svg.setAttribute('preserveAspectRatio', 'none')
  for (const mark of board.objects) {
    if (mark.parent === obj.id) svg.append(ink(mark, mark.id))
  }
  wrap.append(img, svg)
  return wrap
}

// Fit the rotated picture and its annotations into the list or full preview.
export function galleryPicture(board: Board, obj: Item, preview = false) {
  const stage = el('div', 'photoStage')
  const frame = el('div', 'frame')
  const { w, h } = bounds(obj)
  stage.style.aspectRatio = w + ' / ' + h
  stage.style.setProperty('--ratio', String(w / h))
  frame.style.width = obj.w / w * 100 + '%'
  frame.style.height = obj.h / h * 100 + '%'
  frame.style.transform = 'translate(-50%, -50%) rotate(' + (obj.angle ?? 0) + 'deg)'
  frame.append(picture(board, obj, preview))
  stage.append(frame)
  return stage
}

export class Failure extends Error {
  constructor(message: string, public status: number) { super(message) }
}
export async function api<T = { slug: string }>(path: string, method = 'GET', data?: unknown,
  headers: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method, headers, signal, cache: 'no-store',
    body: JSON.stringify(data)
  })
  const result = await res.json()
  if (!res.ok) throw new Failure(result.error, res.status)
  return result
}
export function operation() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2, '0')).join('')
}

export type Result = { ids?: string[]; id: string; undo: string | null }
export function sendFile(path: string, file: File, headers: Record<string, string>, progress: (n: number) => void) {
  return new Promise<Result>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', path)
    xhr.responseType = 'json'
    xhr.timeout = 120000
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
    xhr.upload.onprogress = e => { if (e.lengthComputable && e.total) progress(Math.round(100 * e.loaded / e.total)) }
    xhr.onload = () => {
      if (xhr.status === 201 && xhr.response?.id) resolve(xhr.response)
      else reject(new Failure(xhr.response?.error || '上传未确认，请重试', xhr.status))
    }
    xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new Error('上传中断'))
    xhr.send(file)
  })
}
