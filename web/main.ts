import { groupAt, groupPath, isGroup } from './groups'
import { envelope, reframe } from './geometry'
import { align, ordered, reorder } from './layout'
import { imagePng } from './export'
import { measureText, styleText } from './typography'
import QRCode from 'qrcode'
import { canvas } from './canvas'
import {
  $, api, button, close, copy, dialogOpen, download, el, Failure, fileLabel, formatSize,
  icon, modal, popover, togglePanel, operation, pathFor, galleryPicture, pruneImages, sendFile, toast, type Board, type Box, type Item, type Result, type Typography
} from './ui'

type Session = {
  slug: string; board?: Board; reading?: AbortController; expiry?: number
  undo: string[]; redo: string[]; queued: Side[]
  jobs: Set<HTMLElement>; reserved: Box[]; offline?: boolean; fit?: boolean
}
const mobile = matchMedia('(max-width: 700px), (pointer: coarse)')
let recent = mobile.matches
let active: Session
const pad = canvas({
  format, duplicate, group, lock, commit, align: (items, mode) => commit(align(items, mode, pad.depth())),
  text: at => textInput(at), preview, remove, menu, shift, edit: obj => textInput(undefined, obj),
  move: (obj, to) => change(obj, to),
  stroke: mark => create(mark)
})
function status() {
  const { jobs, board, offline } = active
  $<HTMLButtonElement>('upload').disabled = $<HTMLButtonElement>('add').disabled = !board
  const failed = Array.from(jobs).some(j => j.classList.contains('failed'))
  for (const side of ['undo', 'redo'] as const) {
    $<HTMLButtonElement>(side).disabled = !board || !!jobs.size || !active[side].length
  }
  const state = $('status')
  state.className = failed || offline ? 'warning' : ''
  if (editor && !failed && !offline && !jobs.size) {
    state.replaceChildren(icon('Edit'), '编辑中')
    return
  }
  state.replaceChildren(icon(failed ? 'TriangleAlert' : jobs.size ? 'Loader' : offline ? 'CloudOff' : board ? 'CloudCheck' : 'Loader'),
    failed ? '保存失败' : jobs.size ? '保存中' : offline ? '刷新失败' : board ? '已保存' : '加载中')
}
function show(recentMode: boolean) {
  editor?.save()
  recent = recentMode
  $('listTab').classList.toggle('active', recent)
  $('canvasTab').classList.toggle('active', !recent)
  $('list').hidden = $('add').hidden = !recent
  $('viewport').hidden = $('tools').hidden = $('zoom').hidden = recent
  $('hint').textContent = recent ? '暂无内容' : '双击写字 · 粘贴或拖入文件'
  pad.reset(true)
  render()
}
function render() {
  const { board } = active
  pruneImages(board)
  $('empty').hidden = !board || board.objects.length > 0 || !!active.jobs.size
  $('empty').classList.toggle('recent', recent)
  $('rows').replaceChildren()
  if (board && recent) renderList(board)
  pad.update(board)
  if (active.fit && !recent && board) { pad.fit(); active.fit = false }
  status()
}

function renderList(board: Board) {
  const list = $('rows')
  const rows = board.objects.filter(o => !o.parent).reverse()
  for (const obj of rows) {
    const row = el('article', 'row ' + obj.type)
    const tools = el('div', 'rowActions')
    const time = el('time', '', new Date(obj.created).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))
    tools.append(time)
    if (obj.type === 'text') {
      const body = styleText(el('div', 'textBody', obj.text), obj)
      row.append(body)
      if (!obj.locked) tools.append(button('Edit', '编辑文字', () => textInput(undefined, obj)))
      tools.append(button('Copy', '复制', () => copy(obj.text, body), true))
    } else if (obj.type === 'file') {
      row.append(fileLabel(obj))
      tools.append(download(board.slug, obj, '下载'))
    } else if (obj.type === 'image') {
      const pic = galleryPicture(board, obj)
      pic.onclick = () => preview(obj)
      row.append(pic)
      if (!obj.locked) tools.append(button('Rotate', '右转 90°', () => rotateImage(obj, 90)), button('Pencil', '标注', () => focus(obj, true), true))
      tools.append(download(board.slug, obj, '原图'))
    } else {
      const brush = obj.brush ?? 'pen'
      row.append(el('strong', '', { rect: '矩形', ellipse: '椭圆', line: '直线', arrow: '箭头', pen: '自由笔迹' }[brush]))
      tools.append(button('Scan', '在画布查看', () => focus(obj), true))
    }
    const trash = button('Trash2', '删除', () => remove([obj], trash))
    tools.append(obj.locked ? button('Unlock', '解锁', () => lock([obj])) : trash)
    row.append(tools)
    list.append(row)
  }
}
function focus(obj: Item, pen = false) {
  close()
  show(false)
  pad.focus(obj, pen)
}
function preview(obj: Item) {
  const board = active.board!
  const panel = modal(obj.name, 'preview')
  const pic = galleryPicture(board, obj, true)
  panel.parentElement!.style.setProperty('--image-ratio', pic.style.getPropertyValue('--ratio'))
  const footer = el('div', 'footer')
  if (!obj.locked) footer.append(button('Pencil', '标注', () => focus(obj, true), true))
  footer.append(
    button('Copy', '复制含标注图片', () => imagePng(board, obj, true)),
    button('Download', '下载含标注图片', () => imagePng(board, obj, false)), download(board.slug, obj, '下载原图'))
  panel.append(pic, footer)
}

function navigate(slug: string, push = true) {
  editor?.cancel()
  if (active) {
    active.reading?.abort()
    clearTimeout(active.expiry)
  }
  if (push) history.pushState(null, '', '/b/' + slug)
  const session: Session = { slug, undo: [], redo: [], queued: [], jobs: new Set(), reserved: [] }
  active = session
  hideMenu()
  close()
  $('tasks').replaceChildren()
  $('drop').hidden = $('toast').hidden = true
  $('slug').textContent = slug
  document.title = slug + ' · DropBoard'
  show(mobile.matches)
  if (location.hash) history.replaceState(null, '', location.pathname)
  sync(session)
}
function unavailable(msg: string) {
  editor?.cancel()
  active.board = undefined
  render()
  const panel = modal(msg, '', false)
  panel.append(button('ArrowRight', '打开 desk', () => navigate('desk'), true))
}
async function sync(session = active) {
  if (active !== session) return
  session.reading?.abort()
  const controller = new AbortController()
  session.reading = controller
  try {
    const board = await api<Board>(pathFor(session.slug), 'GET', undefined, {}, controller.signal)
    if (active !== session || controller.signal.aborted) return
    session.offline = false
    const changed = session.board?.version !== board.version || session.board?.created !== board.created
    session.board = board
    if (board.expires) {
      clearTimeout(session.expiry)
      const left = board.expires - board.serverTime
      session.expiry = window.setTimeout(() => {
        if (session === active) {
          if (left <= 2147483647) unavailable('临时板已过期')
          else sync(session)
        }
      }, Math.min(2147483647, Math.max(0, left)))
    }
    $('slug').textContent = board.expires ? '临时板' : board.slug
    if (changed || session.fit) render()
    else status()
  } catch (err) {
    if (active !== session || controller.signal.aborted) return
    if (err instanceof Failure && err.status === 410) {
      unavailable('临时板已过期')
    } else if (err instanceof Failure && err.status === 404 && !session.board) {
      try {
        await api('/api/boards', 'POST', { slug: session.slug }, {}, controller.signal)
      } catch (createError) {
        if (controller.signal.aborted || session !== active) return
        if (!(createError instanceof Failure && createError.status === 409)) return unavailable('无法创建此板')
      }
      sync(session)
    } else {
      session.offline = true
      status()
      toast('暂时无法连接，请刷新重试')
    }
  }
}
type Side = 'undo' | 'redo'
function reverse(side: Side) {
  const session = active
  if (pad.busy()) return
  if (session.jobs.size) {
    if ([...session.jobs].some(job => job.classList.contains('failed'))) return
    if (session.queued.length < 100) session.queued.push(side)
    return
  }
  const token = session[side].at(-1)
  if (!token) { session.queued.length = 0; return }
  task(session, side === 'undo' ? '撤销中' : '重做中',
    () => api<Result>(pathFor(session.slug) + '/history', 'POST', { token }), false, undefined, side)
}

function task(session: Session, label: string, work: (progress: (n: number) => void) => Promise<Result>, refit = false, box?: Box, side?: Side) {
  const row = el('div', 'job')
  if (label.startsWith('上传')) row.classList.add('upload')
  $('tasks').append(row)
  session.jobs.add(row)
  if (box) session.reserved.push(box)
  function done() {
    row.remove()
    session.jobs.delete(row)
    session.reserved = session.reserved.filter(b => b !== box)
    status()
  }
  async function attempt() {
    row.classList.remove('failed')
    const detail = el('span', '', label)
    row.replaceChildren(icon('Loader'), detail)
    status()
    $('empty').hidden = true
    try {
      const result = await work(percent => { detail.textContent = percent === 100 ? '等待保存确认' : percent + '% · ' + label })
      if (session !== active) return
      if (side) session[side].pop()
      else session.redo.length = 0
      const stack = side === 'undo' ? session.redo : session.undo
      if (result.undo) {
        stack.push(result.undo)
        if (stack.length > 100) stack.shift()
      } else toast('已保存，此操作无法撤销')
      if (refit) session.fit = true
      await sync(session)
      if (session !== active) return
      done()
      if (result.ids && !recent) {
        pad.setTool('select')
        pad.select(result.ids)
      }
      if (!session.jobs.size) {
        if (session.board?.objects.length === 0) $('empty').hidden = false
        const next = session.queued.shift()
        if (next) reverse(next)
      }
    } catch (err) {
      if (session !== active) return
      session.queued.length = 0
      if (err instanceof Failure && [404, 409, 410].includes(err.status)) {
        if (side) session[side].pop()
        done()
        toast(err.message)
        await sync(session)
        if (session === active) render()
        return
      }
      row.classList.add('failed')
      row.replaceChildren(icon('TriangleAlert'), el('span', '', err instanceof Failure ? err.message : label + '失败'),
        button('RefreshCw', '重试', attempt, true), button('X', '放弃', () => { done(); render() }))
      status()
    }
  }
  attempt()
}
function create(obj: object, box?: Box, refit = !!box) {
  const session = active, op = operation()
  if (pad.depth() && !('parent' in obj && obj.parent)) obj = { ...obj, groups: pad.into() }
  task(session, '保存中', () => api<Result>(pathFor(session.slug) + '/objects', 'POST', obj, { 'X-Operation': op }), refit, box)
}
function rotateImage(obj: Item, degrees: number) {
  change(obj, { angle: (obj.angle ?? 0) + degrees })
}
function change(obj: Item, pos: Partial<Item>) {
  const session = active
  task(session, '保存中', () => api<Result>(pathFor(session.slug) + '/objects/' + obj.id,
    'PATCH', { ...pos, revision: obj.revision }))
}
function batch(objects: Item[], delta?: Point) {
  const changes = objects.map(({ id, revision, x, y }) => ({
    id, revision, ...(delta ? { x: x + delta.x, y: y + delta.y } : { remove: true })
  }))
  commit(changes)
}
function format(objects: Item[], style: Typography) {
  commit(objects.filter(o => o.type === 'text').map(o => ({
    id: o.id, revision: o.revision, ...style, h: measureText(o.text, o.w, { ...o, ...style })
  })))
}
function lock(items: Item[]) {
  const locked = !items.some(o => o.locked)
  commit(items.filter(o => !o.parent && !!o.locked !== locked).map(({ id, revision }) => ({ id, revision, locked })))
}
function group(objects: Item[], release: boolean) {
  const depth = pad.depth()
  if (objects.some(o => o.locked)) return
  if (!release && (objects.length < 2 || isGroup(objects, depth))) return
  if (!release && objects.some(o => groupPath(o).length >= 32)) return toast('最多支持 32 层编组')
  const id = operation()
  commit(objects.filter(o => !release || groupAt(o, depth)).map(o => {
    const groups = groupPath(o)
    if (release) groups.splice(depth, 1)
    else groups.splice(depth, 0, { id, angle: 0 })
    return { id: o.id, revision: o.revision, groups }
  }))
}
function layerOrder(objects: Item[], up: boolean, end: boolean) {
  if (objects.some(o => o.locked)) return
  commit(reorder(pad.members().filter(o => !o.locked), objects, up, end))
}
function commit(changes: object[]) {
  if (!changes.length) return
  const session = active
  task(session, '保存中', () => api<Result>(pathFor(session.slug) + '/batch', 'POST', { changes }))
}
function shift(objects: Item[], dx: number, dy: number) {
  batch(objects, { x: dx, y: dy })
}
function remove(objects: Item[], source?: HTMLElement) {
  if (!objects.length || objects.some(o => o.locked)) return
  if (objects.every(o => o.type === 'stroke') || (objects.length === 1 && objects[0].type === 'text')) return batch(objects)
  const trigger = source ?? document.querySelector<HTMLElement>('#world:not(.multiple) .selected .controls button[title="删除"]') ?? $('remove')
  const panel = popover(trigger, 'confirm')
  const confirm = button('Trash2', '确认删除', () => { close(); batch(objects) }, true)
  confirm.className = 'danger'
  panel.append(el('span', '', objects.length > 1 ? '删除 ' + objects.length + ' 项？' : '删除此项？'), button('X', '取消', close), confirm)
}
type Point = { x: number; y: number }
function textItem(text: string, at?: Point) {
  if (!text.trim() || !active.board) return
  const box = pad.place(310, measureText(text, 310), at, active.reserved)
  create({ ...box, text, type: 'text' }, box)
}
let editor: { save: () => void; cancel: () => void; field: HTMLTextAreaElement } | undefined

function textInput(at?: Point, obj?: Item) {
  if (!active.board) return
  close()
  editor?.save()
  const session = active
  const host = recent ? $('composer') : $('writing')
  const box = recent ? undefined : pad.editBox(at, obj)
  const wrap = el('div', 'editor')
  const field = el('textarea')
  field.setAttribute('aria-label', obj ? '编辑文字' : '添加文字')
  field.placeholder = '输入文字…'
  field.maxLength = 50000
  field.value = obj?.text ?? ''
  field.rows = 1
  if (obj) styleText(field, obj)
  if (box) {
    Object.assign(wrap.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px' })
    if (obj) {
      host.dataset.edit = obj.id
      document.querySelector('[data-id="' + obj.id + '"]')?.classList.add('editing')
    }
  } else $('list').scrollTop = 0
  function finish(commit: boolean) {
    if (editor?.field !== field) return
    const text = field.value
    const height = measureText(text, obj?.w ?? box?.w ?? 310, obj)
    editor = undefined
    delete host.dataset.edit
    document.querySelector('.object.editing')?.classList.remove('editing')
    wrap.remove()
    $('empty').classList.remove('writing')
    status()
    if (!commit || !text.trim() || session !== active || !session.board) return
    if (obj) {
      if (text !== obj.text) change(obj, { text, h: height })
    } else if (box) {
      const placed = { ...box, h: height }
      create({ ...placed, text, type: 'text' }, placed, false)
    } else textItem(text)
  }
  const save = () => finish(true), cancel = () => finish(false)
  editor = { save, cancel, field }
  status()
  const actions = el('div', 'editActions')
  actions.append(button('X', '取消', cancel), button('Check', obj ? '保存修改' : '添加到白板', save))
  actions.onpointerdown = e => e.preventDefault()
  wrap.onkeydown = e => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') { e.preventDefault(); cancel() }
    if (e.target === field && e.key === 'Enter' && (e.ctrlKey || e.metaKey || (!mobile.matches && !e.shiftKey))) {
      e.preventDefault()
      save()
    }
  }
  field.onblur = e => {
    if (!wrap.contains(e.relatedTarget as Node | null) && document.hasFocus()) save()
  }
  function grow() {
    field.style.height = 'auto'
    field.style.height = Math.min(340, field.scrollHeight) + 'px'
    if (box) pad.revealEditor(wrap)
  }
  field.oninput = grow
  wrap.append(field, actions)
  host.append(wrap)
  $('empty').classList.add('writing')
  grow()
  field.focus({ preventScroll: true })
  if (obj) field.setSelectionRange(field.value.length, field.value.length)
}

async function dimensions(file: File) {
  const img = new Image()
  img.src = URL.createObjectURL(file)
  try {
    await img.decode()
    const scale = Math.min(1, 480 / img.naturalWidth, 420 / img.naturalHeight)
    return [Math.max(1, img.naturalWidth * scale), Math.max(1, img.naturalHeight * scale)]
  } catch { return [300, 82] }
  finally { URL.revokeObjectURL(img.src) }
}
async function files(input: File[], at?: Point) {
  const session = active
  if (!session.board) { toast('白板尚未加载，请稍后重试'); return }
  const groups = pad.into()
  for (const file of input) {
    if (file.size > session.board.fileLimit) { toast('文件超过 ' + formatSize(session.board.fileLimit)); continue }
    const [w, h] = /^image\/(png|jpeg|gif|webp|avif|heic)$/i.test(file.type) ? await dimensions(file) : [300, 82]
    if (active !== session) return
    const box = pad.place(w, h, at, session.reserved)
    const headers = { 'X-Operation': operation(), 'X-File-Name': encodeURIComponent(file.name), 'X-Geometry': JSON.stringify(groups.length ? { ...box, groups } : box) }
    task(session, '上传中 · ' + file.name, progress => sendFile(pathFor(session.slug) + '/uploads', file, headers, progress), true, box)
    if (at) at = { x: at.x, y: at.y + h + 20 }
  }
}

function boardPicker() {
  const session = active
  const board = active.board
  if (!board) return
  const panel = popover($('board'), 'boards')
  panel.append(el('p', 'note', formatSize(board.used) + ' / ' + formatSize(board.quota) +
    (board.expires ? ' · ' + new Date(board.expires).toLocaleString() + ' 到期' : '')))
  const form = el('form', 'inline')
  const name = el('input')
  name.placeholder = '输入板名，如 desk'
  name.pattern = '[a-zA-Z0-9_\\-]{1,64}'
  name.required = true
  const submit = el('button', 'primary', '打开或创建')
  const hint = el('p', 'note')
  name.title = '英文字母、数字、短横线或下划线'
  async function open(temporary: boolean) {
    const slug = name.value.trim()
    try {
      const result = await api('/api/boards', 'POST', { slug, temporary })
      if (active === session && form.isConnected && dialogOpen()) navigate(result.slug)
    } catch (err) {
      if (err instanceof Failure && err.status === 409 && !temporary && active === session && form.isConnected && dialogOpen()) navigate(slug)
      else hint.textContent = '无法打开，请检查板名和网络。'
    }
  }
  form.onsubmit = e => { e.preventDefault(); open(false) }
  form.append(name, submit)
  panel.append(form, hint, button('Clock3', '新建临时板', () => open(true), true))
  name.focus()
}

function share() {
  const b = active.board
  if (!b) return
  const panel = popover($('share'), 'share')
  const host = el('select')
  for (const address of [...b.hosts, location.hostname]) host.add(new Option(address, address))
  const qr = el('canvas')
  const url = el('input')
  url.readOnly = true
  url.onclick = () => url.select()
  const update = () => {
    const link = new URL(location.href)
    link.hostname = host.value
    url.value = link.href
    QRCode.toCanvas(qr, link.href, { width: 216, margin: 2, color: { dark: '#201f30' } })
  }
  host.onchange = update
  update()
  const note = el('p', 'note', b.expires ? new Date(b.expires).toLocaleString() + ' 到期。' : '知道地址即可读写。')
  const bar = el('div', 'inline')
  bar.append(url, button('Copy', '复制链接', () => copy(url.value, url)))
  panel.append(qr, note)
  if (b.hosts.length) panel.append(host)
  else if (['127.0.0.1', 'localhost'].includes(location.hostname)) note.textContent += ' 当前仅本机。'
  panel.append(bar)
}
function choose(id: string) { close(); $(id).click() }
function addMenu() {
  const panel = popover($('add'), 'addMenu')
  panel.append(button('ClipboardPaste', '粘贴或输入文字', () => textInput(), true),
    button('Image', '从相册选择', () => choose('photos'), true), button('Folder', '选择文件', () => choose('files'), true))
}
$('add').onclick = () => togglePanel($('add'), addMenu)
$('upload').onclick = () => choose('files')
$('board').onclick = () => togglePanel($('board'), boardPicker)
$('share').onclick = () => togglePanel($('share'), share)
$('refresh').onclick = () => sync()
$('canvasTab').onclick = () => show(false)
$('listTab').onclick = () => show(true)
for (const id of ['files', 'photos']) {
  const input = $<HTMLInputElement>(id)
  input.onchange = () => { files(Array.from(input.files || [])); input.value = '' }
}
// A native text selection always takes priority. Only a local marker travels
// through the OS clipboard alongside plain text. Server tokens stay in this tab.
type Clip = { source: string; marker: string; origin: Box; count: number; ready: Promise<Result & { token: string }> }
let clipboard: Clip | undefined
const touchPaste = button('ClipboardPaste', '粘贴白板对象', () => { if (clipboard) paste(clipboard) })
touchPaste.hidden = true
touchPaste.id = 'touchPaste'
$('redo').after(touchPaste)
let localCopy: { marker: string; plain: string } | undefined
window.addEventListener('blur', () => { localCopy = undefined })
document.addEventListener('copy', () => { localCopy = undefined }, true)
document.addEventListener('cut', () => { localCopy = undefined }, true)
const clipType = 'application/x-dropboard'
function capture(objects: Item[], cut = false): Clip {
  const session = active
  const items = ordered(objects).map(({ id, revision }) => ({ id, revision }))
  const op = operation(), depth = pad.depth()
  const clip: Clip = { source: session.slug, marker: operation(), origin: envelope(objects), count: 0, ready: request() }
  function request() {
    return api<Result & { token: string }>(pathFor(session.slug) + '/capture', 'POST', { items, cut, op, depth })
  }
  if (cut) {
    let first = true
    task(session, '剪切中', () => {
      if (!first) clip.ready = request()
      first = false
      return clip.ready
    })
  }
  return clip
}
function copyItems(objects: Item[], cut = false, event?: ClipboardEvent) {
  const session = active
  if (cut && objects.some(o => o.locked)) return
  const last = clipboard
  const clip = clipboard = capture(objects, cut)
  const plain = objects.map(o => o.text ?? o.name ?? '笔迹').join('\n')
  let native = false
  function write(e: ClipboardEvent) {
    if (!e.clipboardData) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', plain)
    e.clipboardData.setData(clipType, clip.marker)
    native = true
  }
  if (event) write(event)
  else {
    document.addEventListener('copy', write, true)
    try { document.execCommand('copy') } catch { /* right-click paste still works */ }
    document.removeEventListener('copy', write, true)
  }
  localCopy = { marker: clip.marker, plain }
  clip.ready.then(() => {
    if (clipboard === clip && mobile.matches) touchPaste.hidden = false
    if (session === active && clipboard === clip) toast(native ? (cut ? '已剪切' : '已复制') : '已暂存，可右键粘贴')
  }, err => {
    if (clipboard === clip && !cut) clipboard = last
    if (session === active && !cut) toast(err.message)
  })
}
function paste(clip: Clip, at?: Point) {
  const session = active, op = operation()
  const into = pad.into()
  const offset = 24 * ++clip.count
  const dx = at ? at.x - clip.origin.x : offset
  const dy = at ? at.y - clip.origin.y : offset
  task(session, '粘贴中', async () => {
    const { token } = await clip.ready
    return api<Result>(pathFor(session.slug) + '/paste', 'POST', { source: clip.source, token, dx, dy, op, into })
  }, !at && (session.slug !== clip.source || recent))
}
function duplicate(objects: Item[], delta?: Point) {
  const clip = capture(objects)
  paste(clip, delta && { x: clip.origin.x + delta.x, y: clip.origin.y + delta.y })
}
function nativeCopy(e: ClipboardEvent) {
  if (e.defaultPrevented || editor || recent || dialogOpen() || getSelection()?.toString() || pad.busy()) return
  const items = pad.chosen()
  if (items.length && !items[0].parent) copyItems(items, e.type === 'cut', e)
}
document.oncopy = document.oncut = nativeCopy
let plainPaste = false
window.addEventListener('blur', () => { plainPaste = false })
document.onpaste = e => {
  if (editor || dialogOpen() || !active.board || !e.clipboardData) return
  e.preventDefault()
  const data = e.clipboardData, plain = data.getData('text/plain')
  const marker = data.getData(clipType)
  if (plainPaste && plain) { plainPaste = false; textItem(plain); return }
  // Some WebKit builds strip custom types. Permit this fallback only until the
  // next copy or window switch, and never let it swallow external files.
  const local = !marker && localCopy && !data.files.length &&
    (localCopy.plain === plain || (!plain && !data.getData('text/html')))
  if (clipboard && (marker === clipboard.marker || (local && clipboard.marker === localCopy?.marker))) paste(clipboard)
  else if (data.files.length) files(Array.from(data.files))
  else textItem(plain)
}
document.ondragover = e => {
  e.preventDefault()
  if (active.board && !dialogOpen() && e.dataTransfer?.types.includes('Files')) $('drop').hidden = false
}
document.ondragleave = e => { if (!e.relatedTarget) $('drop').hidden = true }
document.ondrop = e => {
  e.preventDefault()
  $('drop').hidden = true
  if (!dialogOpen() && e.dataTransfer) files(Array.from(e.dataTransfer.files), recent ? undefined : pad.at(e))
}
const tools: Record<string, string> = {
  '1': 'hand', h: 'hand', '2': 'select', v: 'select', '3': 'rect', r: 'rect', o: 'ellipse', l: 'line',
  '4': 'pen', p: 'pen', b: 'pen', '5': 'text', t: 'text', '6': 'arrow', a: 'arrow', e: 'erase', s: 'capture'
}
function help() {
  const panel = popover($('help'), 'shortcuts')
  for (const [label, key] of [
    ['平移 · 选择 · 矩形', '1 H  ·  2 V  ·  3 R'], ['钢笔 · 文字 · 箭头', '4 P  ·  5 T  ·  6 A'],
    ['椭圆 · 直线 · 锁定或解锁', 'O · L · K'], ['进入编组 · 退出一层', '双击或 Enter · Esc'],
    ['擦除笔迹 · 调节粗细', 'E  ·  [  ]'], ['框选 · 加选', '拖动空白处 · Shift'],
    ['平移画布', '空格拖动 / 右拖 / 滚轮'], ['缩放 · 原始大小', 'Ctrl + 滚轮 · 0'],
    ['显示全部 · 聚焦所选', 'F · Shift + F'], ['添加文字 · 居中图片', '双击空白处 · 双击图片'],
    ['编辑文字 · 预览图片', 'Enter'], ['保存 · 换行', 'Enter · Shift + Enter'],
    ['右转 · 左转图片', 'Shift + R · Shift + L'], ['微调 · 快移', '方向键 · Shift + 方向键'],
    ['正方形 · 正圆 · 45° 方向', '绘制时按 Shift'], ['撤销 · 重做', 'Ctrl + Z · Ctrl + Shift + Z'],
    ['重做', 'Ctrl + Y / Ctrl + R'], ['全选 · 删除', 'Ctrl + A · Delete'],
    ['水平 · 垂直居中', '多选后 Shift + H / V'], ['横向 · 纵向等距', '多选后 Shift + X / Y'],
    ['限制移动方向', '拖动中按 Shift'], ['区域截图 · 拖动复制', 'S · Alt 拖动'], ['临时关闭吸附', '拖动时按 Ctrl'],
    ['编组 · 取消编组', 'Ctrl + G · Ctrl + Shift + G'], ['编辑文字', '双击文字'],
    ['复制 · 剪切 · 创建副本', 'Ctrl + C / X / D'], ['加粗 · 斜体 · 下划线', 'Ctrl + B / I / U'],
    ['下移 · 上移一层', 'Ctrl + [ / ]'], ['置底 · 置顶', 'Ctrl + Shift + [ / ]'],
    ['复制含标注图片', 'Ctrl + Shift + C'], ['仅粘贴文字', 'Ctrl + Shift + V'],
    ['粘贴 · 上传', 'Ctrl + V · Ctrl + O'], ['退出工具 · 帮助', 'Esc · 7 / ?']
  ]) {
    const row = el('div', 'shortcut')
    row.append(el('span', '', label), el('kbd', '', key))
    panel.append(row)
  }
}
function hideMenu() { $('context').hidden = true }
function menu(e: MouseEvent, objects: Item[], at: Point) {
  const box = $('context')
  box.replaceChildren()
  const add = (name: Parameters<typeof button>[0], label: string, key: string, action: () => void, disabled = false) => {
    const item = button(name, label, () => { hideMenu(); action() }, true)
    item.append(el('kbd', '', key))
    item.disabled = disabled
    box.append(item)
  }
  function submenu(name: Parameters<typeof button>[0], label: string, key: string, fill: () => void) {
    add(name, label, key, () => {
      box.replaceChildren()
      add('ChevronDown', '返回', '', () => menu(e, objects, at))
      box.append(el('hr'))
      fill()
      box.hidden = false
    })
  }
  const obj = objects[0], frozen = objects.some(o => o.locked), depth = pad.depth()
  if (!obj) {
    if (clipboard) add('ClipboardPaste', '粘贴到这里', 'Ctrl V', () => paste(clipboard!, at))
    add('Camera', '区域截图', 'S', () => pad.setTool('capture'))
    add('Type', '在这里添加文字', 'T', () => textInput(at))
    add('Pencil', '钢笔', 'P', () => pad.setTool('pen'))
    add('Upload', '上传文件', 'Ctrl O', () => choose('files'))
    add('Scan', '显示全部', 'F', () => pad.fit())
    add('MousePointer2', '全选', 'Ctrl A', pad.selectAll)
  } else {
    if (!obj.parent) {
      add('Copy', '复制', 'Ctrl C', () => copyItems(objects))
      if (!frozen) add('Cut', '剪切', 'Ctrl X', () => copyItems(objects, true))
      add('Copy', '创建副本', 'Ctrl D', () => duplicate(objects))
      if (isGroup(objects, depth)) add('Expand', '进入编组', 'Enter', () => pad.enter(obj))
      add(frozen ? 'Unlock' : 'Lock', frozen ? '解锁' : '锁定', 'K', () => lock(objects))
      if (!frozen && objects.length > 1 && !isGroup(objects, depth)) add('Group', '编组', 'Ctrl G', () => group(objects, false))
      if (!frozen && objects.some(o => groupAt(o, depth))) add('Ungroup', '取消编组', 'Ctrl Shift G', () => group(objects, true))
      if (clipboard) add('ClipboardPaste', '粘贴到这里', 'Ctrl V', () => paste(clipboard!, at))
      box.append(el('hr'))
    }
    if (objects.length === 1) {
      if (obj.type === 'text') {
        if (!frozen) add('Edit', '编辑文字', 'Enter', () => textInput(undefined, obj))
        add('Copy', '仅复制文字', '', () => copy(obj.text, document.querySelector<HTMLElement>('.object.selected .textBody')!))
      }
      if (obj.type === 'image') {
        add('Copy', '复制图片', '', () => imagePng(active.board!, obj, true, false))
        add('Copy', '复制含标注图片', '⇧ Ctrl C', () => imagePng(active.board!, obj, true))
        add('Download', '下载含标注图片', '', () => imagePng(active.board!, obj, false))
        if (!frozen) {
          add('Crop', '裁剪', '', () => pad.setTool('crop', obj))
          if (obj.crop) add('RefreshCw', '还原裁剪', '', () => change(obj, reframe(obj, null)))
          submenu('Rotate', '旋转与翻转', '›', () => {
            add('Rotate', '右转 90°', 'Shift R', () => rotateImage(obj, 90))
            add('Rotate', '左转 90°', 'Shift L', () => rotateImage(obj, -90))
            add('Mirror', '水平翻转', '', () => change(obj, { mirror: !obj.mirror }))
            if (obj.angle || obj.mirror) add('RefreshCw', '还原方向', '', () => change(obj, { angle: 0, mirror: false }))
          })
        }
        add('Image', '预览图片', 'Enter', () => preview(obj))
        if (!frozen) add('Pencil', '标注', 'P', () => focus(obj, true))
      }
      if (obj.attachment) add('Download', '下载原件', '', () => download(active.slug, obj).click())
    }
    if (!frozen && !obj.parent) submenu('LayoutDashboard', '对象层级', '›', () => {
      for (const [i, label] of ['下移一层', '上移一层', '置于底层', '置于顶层'].entries()) {
        add('LayoutDashboard', label, (i >= 2 ? 'Ctrl Shift ' : 'Ctrl ') + (i % 2 ? ']' : '['),
          () => layerOrder(objects, !!(i % 2), i >= 2))
      }
    })
    if (!obj.parent && obj.type !== 'image') add('Expand', '聚焦所选', 'Shift F', () => pad.fit(objects, 2))
    if (!frozen) add('Trash2', objects.length > 1 ? '删除 ' + objects.length + ' 项' : '删除', 'Del', () => remove(objects))
  }
  if (!obj) {
    box.append(el('hr'))
    add('Undo', '撤销', 'Ctrl Z', () => reverse('undo'), $<HTMLButtonElement>('undo').disabled)
    add('Redo', '重做', 'Ctrl Y', () => reverse('redo'), $<HTMLButtonElement>('redo').disabled)
    add('Keyboard', '快捷键', '7', help)
  }
  box.hidden = false
  box.style.left = Math.max(4, Math.min(e.clientX, innerWidth - box.offsetWidth - 6)) + 'px'
  box.style.top = Math.max(4, Math.min(e.clientY, innerHeight - box.offsetHeight - 6)) + 'px'
}
document.addEventListener('pointerdown', e => {
  if (!(e.target as Element).closest('.editor')) editor?.save()
  if (!(e.target as Element).closest('#context')) hideMenu()
  if (e.button === 2 && !(e.target as Element).closest('input,textarea')) e.preventDefault()
}, true)
document.addEventListener('contextmenu', e => {
  if (!(e.target as Element).closest('input,textarea,#list .textBody')) e.preventDefault()
})
document.addEventListener('dragstart', e => {
  if (!(e.target as Element).closest('input,textarea,.textBody')) e.preventDefault()
})
$('undo').onclick = () => reverse('undo')
$('redo').onclick = () => reverse('redo')
$('help').onclick = () => togglePanel($('help'), help)
window.onblur = () => { pad.hold(false); hideMenu() }
document.onkeyup = e => {
  if (e.code === 'Space') pad.hold(false)
  if (e.code === 'KeyV') plainPaste = false
}
document.onkeydown = e => {
  if (e.key === 'Escape' && (pad.region() || pad.busy())) { e.preventDefault(); pad.reset(); return }
  if (editor || (e.target as Element)?.closest?.('textarea,input,select,.editor') || dialogOpen() || e.altKey || e.isComposing || !active.board) return
  const key = e.key.toLowerCase()
  const mod = e.ctrlKey || e.metaKey
  if (key === 'escape' && !$('context').hidden) { hideMenu(); return }
  hideMenu()
  if (mod && (key === 'z' || key === 'y' || (key === 'r' && !e.shiftKey && active.redo.length))) {
    e.preventDefault()
    reverse(key !== 'z' || e.shiftKey ? 'redo' : 'undo')
    return
  }
  if (mod && key === 'v') {
    plainPaste = e.shiftKey
    return
  }
  if (mod && key === 'o') { e.preventDefault(); choose('files'); return }
  if (recent) return
  const items = pad.chosen(), obj = items[0]
  if (mod && key === 'a') { e.preventDefault(); pad.selectAll(); return }
  if (pad.region() && key === 'enter') { e.preventDefault(); pad.region()?.submit(); return }
  if (mod && obj && !obj.parent && !pad.busy()) {
    if (key === 'c' && e.shiftKey && items.length === 1 && obj.type === 'image') {
      e.preventDefault()
      imagePng(active.board, obj, true)
      return
    }
    if (['c', 'x'].includes(key) && !getSelection()?.toString()) {
      e.preventDefault()
      copyItems(items, key === 'x')
      return
    }
    if (items.some(o => o.locked) && (['g', 'b', 'i', 'u'].includes(key) || e.code.startsWith('Bracket'))) {
      e.preventDefault()
      return
    }
    if (key === 'g') { e.preventDefault(); group(items, e.shiftKey); return }
    if (key === 'd') { e.preventDefault(); duplicate(items); return }
    if (['BracketLeft', 'BracketRight'].includes(e.code)) {
      e.preventDefault()
      layerOrder(items, e.code === 'BracketRight', e.shiftKey)
      return
    }
    const text = items.find(o => o.type === 'text')
    if (text && ['b', 'i', 'u'].includes(key)) {
      e.preventDefault()
      const field = key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline'
      format(items, { [field]: !text[field] })
      return
    }
  }
  if (mod) return
  if (key === 'escape') {
    if (!pad.leave()) pad.reset()
    getSelection()?.removeAllRanges()
    return
  }
  if (pad.busy()) return
  if (obj && !obj.parent && key === 'k') { e.preventDefault(); lock(items); return }
  if (key === 'enter' && isGroup(items, pad.depth())) { e.preventDefault(); pad.enter(obj); return }
  if (items.some(o => o.locked) && (key.startsWith('arrow') || key === 'delete' || key === 'backspace' ||
    (key === 'enter' && obj.type !== 'image') || (e.shiftKey && ['l', 'r'].includes(key)))) { e.preventDefault(); return }
  if (e.shiftKey && items.length > 1 && ['h', 'v', 'x', 'y'].includes(key)) {
    e.preventDefault()
    const mode = { h: 1, v: 4, x: 6, y: 7 }[key]!
    if (!items.some(o => o.locked)) commit(align(items, mode, pad.depth()))
    return
  }
  if (items.length === 1 && obj.type === 'image' && e.shiftKey && ['l', 'r'].includes(key)) {
    rotateImage(obj, key === 'r' ? 90 : -90)
    return
  }
  if (tools[key]) pad.setTool(tools[key])
  if (key === '7' || key === '?') help()
  if (key === ' ') { e.preventDefault(); pad.hold(true) }
  if (key === '0') pad.zoomBy(0)
  if (key === '+' || key === '=') pad.zoomBy(1.2)
  if (key === '-') pad.zoomBy(1 / 1.2)
  if (key === 'f') e.shiftKey && obj && !obj.parent ? pad.fit(items, 2) : pad.fit()
  if (key === '[' || key === ']') toast('笔宽 ' + pad.weight(key === '[' ? -1 : 1) + ' px')
  if (key === 'enter' && items.length === 1) {
    e.preventDefault()
    if (obj.type === 'text') textInput(undefined, obj)
    if (obj.type === 'image') preview(obj)
  }
  if ((key === 'delete' || key === 'backspace') && !getSelection()?.toString()) {
    e.preventDefault()
    pad.remove()
  }
  const direction: Record<string, number[]> = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] }
  if (obj && !obj.parent && direction[key]) {
    e.preventDefault()
    const [x, y] = direction[key], step = e.shiftKey ? 10 : 1
    if (!active.jobs.size) shift(items, x * step, y * step)
  }
}
window.onbeforeunload = e => { if (active.jobs.size || editor?.field.value.trim()) { e.preventDefault(); e.returnValue = true } }
window.onpopstate = () => navigate(location.pathname.split('/')[2], false)
window.onpageshow = e => { if (e.persisted) sync() }
document.onvisibilitychange = () => {
  if (!document.hidden && (active.board || !dialogOpen())) sync()
}
navigate(location.pathname.split('/')[2], false)
