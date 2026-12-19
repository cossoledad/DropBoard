import {
  createElement, ChevronDown, CloudCheck, RefreshCw, QrCode, LayoutDashboard, List,
  Upload, Type, MousePointer2, Hand, Pencil, Paperclip, Trash2, Minus, Plus, Scan,
  X, FileText, Copy, Download, Image, Move, Expand, Clock3, ArrowRight, Loader,
  TriangleAlert, ClipboardPaste, Folder, CloudOff, LockKeyhole
} from 'lucide'

const icons = { ChevronDown, CloudCheck, RefreshCw, QrCode, LayoutDashboard, List,
  Upload, Type, MousePointer2, Hand, Pencil, Paperclip, Trash2, Minus, Plus, Scan,
  X, FileText, Copy, Download, Image, Move, Expand, Clock3, ArrowRight, Loader,
  TriangleAlert, ClipboardPaste, Folder, CloudOff, LockKeyhole }

type Icon = keyof typeof icons
export const icon = (name: Icon) => createElement(icons[name], { 'aria-hidden': 'true' })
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
export function close() {
  dialog.close()
  $('panel').replaceChildren()
}
export function modal(title: string, cls = '', dismiss = true) {
  const panel = $('panel')
  dialog.className = cls
  dialog.oncancel = e => { if (!dismiss) e.preventDefault() }
  dialog.onclick = e => { if (dismiss && e.target === dialog) close() }
  panel.replaceChildren()
  const head = el('div', 'modalHead')
  head.append(el('h2', '', title))
  if (dismiss) head.append(button('X', '关闭', close))
  panel.append(head)
  if (!dialog.open) dialog.showModal()
  return panel
}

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
export type Item = Box & {
  id: string; type: 'image' | 'file' | 'stroke' | 'text'; created: number; revision: number
  name: string; bytes: number; text: string; attachment: string
  parent?: string; points: number[][]; color: string; size: number; baseW: number; baseH: number
}
export type Board = {
  slug: string; created: number; version: number; objects: Item[]; used: number; quota: number; fileLimit: number
  expires: number | null; share: string | null; owner: boolean; hosts: string[]; serverTime: number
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
export function ink(obj: Pick<Item, 'points'|'color'|'size'>, id?: string) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', 'M' + obj.points.join(' L') + ' l0.01 0')
  path.setAttribute('stroke', obj.color)
  path.setAttribute('stroke-width', String(obj.size))
  if (id) path.dataset.id = id
  return path
}
// Keep decoded previews in this board only. Downloads always go back through the server.
const previews = new Map<string, HTMLImageElement>()
export function pruneImages(board?: Board) {
  const live = new Set(board?.objects.filter(o => o.type === 'image').map(o => attachmentPath(board.slug, o)))
  for (const key of previews.keys()) if (!live.has(key)) previews.delete(key)
}
export function picture(board: Board, obj: Item, modal = false) {
  const wrap = el('div', 'picture')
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
  svg.setAttribute('viewBox', '0 0 ' + obj.baseW + ' ' + obj.baseH)
  svg.setAttribute('preserveAspectRatio', 'none')
  for (const mark of board.objects) {
    if (mark.parent === obj.id) svg.append(ink(mark, mark.id))
  }
  wrap.append(img, svg)
  return wrap
}

export class Failure extends Error {
  constructor(message: string, public status: number) { super(message) }
}
export async function api<T = { slug: string }>(path: string, method = 'GET', data?: unknown,
  headers: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method, headers: { 'X-DropBoard': '1', ...headers }, signal, cache: 'no-store',
    body: JSON.stringify(data)
  })
  const result = await res.json()
  if (!res.ok) throw new Failure(result.error, res.status)
  return result
}
export function operation() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2, '0')).join('')
}

export function sendFile(path: string, file: File, headers: Record<string, string>, progress: (n: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', path)
    xhr.responseType = 'json'
    xhr.timeout = 120000
    xhr.setRequestHeader('X-DropBoard', '1')
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
    xhr.upload.onprogress = e => { if (e.lengthComputable && e.total) progress(Math.round(100 * e.loaded / e.total)) }
    xhr.onload = () => {
      if (xhr.status === 201 && xhr.response?.id) resolve()
      else reject(new Failure(xhr.response?.error || '上传未确认，请重试', xhr.status))
    }
    xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new Error('上传中断'))
    xhr.send(file)
  })
}
