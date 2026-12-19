import QRCode from 'qrcode'
import { canvas } from './canvas'
import {
  $, api, button, close, copy, dialogOpen, download, el, Failure, fileLabel, formatSize,
  icon, modal, operation, pathFor, picture, pruneImages, sendFile, toast, type Board, type Box, type Item
} from './ui'

type Session = {
  slug: string; board?: Board; reading?: AbortController; expiry?: number
  jobs: Set<HTMLElement>; reserved: Box[]; offline?: boolean; fit?: boolean
}
const mobile = matchMedia('(max-width: 700px), (pointer: coarse)')
let recent = mobile.matches
let active: Session
const pad = canvas({
  text: at => textInput(at), preview, remove,
  move: (obj, to) => change(obj, to),
  stroke: mark => create(mark)
})
function status() {
  const { jobs, board, offline } = active
  const failed = Array.from(jobs).some(j => j.classList.contains('failed'))
  const state = $('status')
  state.className = failed || offline ? 'warning' : ''
  state.replaceChildren(icon(failed ? 'TriangleAlert' : jobs.size ? 'Loader' : offline ? 'CloudOff' : board ? 'CloudCheck' : 'Loader'),
    failed ? '保存失败' : jobs.size ? '保存中' : offline ? '刷新失败' : board ? '已保存' : '加载中')
}
function show(recentMode: boolean) {
  recent = recentMode
  $('listTab').classList.toggle('active', recent)
  $('canvasTab').classList.toggle('active', !recent)
  $('list').hidden = $('add').hidden = !recent
  $('viewport').hidden = $('tools').hidden = $('zoom').hidden = recent
  $('hint').textContent = recent ? '添加文字、照片或文件，稍后在另一台设备取用' : '粘贴文字或截图，也可以直接拖入文件'
  pad.reset()
  render()
}
function render() {
  const { board } = active
  pruneImages(board)
  $('empty').hidden = !board || board.objects.length > 0 || !!active.jobs.size
  $('empty').classList.toggle('recent', recent)
  $('list').replaceChildren()
  if (board && recent) renderList(board)
  pad.update(board)
  if (active.fit && !recent && board) { pad.fit(); active.fit = false }
  status()
}

function renderList(board: Board) {
  const list = $('list')
  const rows = board.objects.filter(o => !o.parent).reverse()
  const heading = el('div', 'listHead')
  heading.append(el('h2', '', '最近内容'), el('small', '', rows.length + ' 项'))
  if (rows.length) list.append(heading)
  for (const obj of rows) {
    const row = el('article', 'row ' + obj.type)
    const tools = el('div', 'rowActions')
    const time = el('time', '', new Date(obj.created).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))
    tools.append(time)
    if (obj.type === 'text') {
      const body = el('div', 'textBody', obj.text)
      row.append(body)
      tools.append(button('Copy', '复制', () => copy(obj.text, body), true))
    } else if (obj.type === 'file') {
      row.append(fileLabel(obj))
      tools.append(download(board.slug, obj, '下载'))
    } else if (obj.type === 'image') {
      const pic = picture(board, obj)
      pic.onclick = () => preview(obj)
      row.append(pic)
      tools.append(button('Pencil', '标注', () => focus(obj, true), true), download(board.slug, obj, '原图'))
    } else {
      row.append(el('strong', '', '自由笔迹'))
      tools.append(button('Scan', '在画布查看', () => focus(obj), true))
    }
    tools.append(button('Trash2', '删除', () => remove(obj)))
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
  const pic = picture(board, obj, true)
  const footer = el('div', 'footer')
  footer.append(button('Pencil', '标注', () => focus(obj, true), true), download(board.slug, obj, '下载原图'))
  panel.append(pic, footer)
}

function navigate(slug: string, push = true) {
  if (active) {
    active.reading?.abort()
    clearTimeout(active.expiry)
  }
  if (push) history.pushState(null, '', '/b/' + slug)
  const session: Session = { slug, jobs: new Set(), reserved: [] }
  active = session
  close()
  $('tasks').replaceChildren()
  $('drop').hidden = $('toast').hidden = true
  $('slug').textContent = slug
  document.title = slug + ' · DropBoard'
  show(mobile.matches)
  const hash = new URLSearchParams(location.hash.slice(1))
  const share = hash.get('share')
  if (location.hash) history.replaceState(null, '', location.pathname)
  if (share) {
    api('/api/auth', 'POST', { slug, share }).then(() => sync(session)).catch(() => {
      if (session === active) unavailable('临时链接无效或已过期')
    })
  } else sync(session)
}
function unavailable(msg: string, offerCreate = false) {
  const session = active
  active.board = undefined
  render()
  const panel = modal(msg, '', false)
  if (offerCreate) {
    panel.append(button('Plus', '创建常用板 ' + session.slug, async () => {
      try {
        await api('/api/boards', 'POST', { slug: session.slug })
      } catch (err) {
        if (!(err instanceof Failure && err.status === 409)) {
          if (session === active) panel.append(el('p', 'note', '创建失败，请检查网络。'))
          return
        }
      }
      if (session === active) navigate(session.slug, false)
    }, true))
  }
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
    if (err instanceof Failure && err.status === 401) {
      if (session.board?.expires) return unavailable('临时板已过期')
      session.board = undefined
      render()
      login(session)
    } else if (err instanceof Failure && err.status === 404) {
      unavailable('板不存在或已过期', !session.board)
    } else {
      session.offline = true
      status()
      toast('暂时无法连接，请刷新重试')
    }
  }
}
function login(session: Session) {
  const panel = modal('', 'login', false)
  const mark = el('img')
  mark.src = '/mark.svg'
  const form = el('form')
  const key = el('input')
  key.type = 'password'
  key.placeholder = '设备访问密钥'
  key.autocomplete = 'current-password'
  key.required = true
  const submit = el('button', 'primary', '打开白板')
  submit.append(icon('ArrowRight'))
  const note = el('p', 'note', '首次打开，请输入服务启动时显示的密钥。')
  form.append(key, submit)
  panel.append(mark, el('h1', '', 'DropBoard'), note, form)
  key.focus()
  form.onsubmit = async e => {
    e.preventDefault()
    try {
      await api('/api/auth', 'POST', { key: key.value.trim() })
      if (session !== active) return
      close()
      sync(session)
    } catch {
      note.textContent = '验证失败，请检查密钥和连接。'
      key.select()
    }
  }
}

function task(session: Session, label: string, work: (progress: (n: number) => void) => Promise<unknown>, refit = false, box?: Box) {
  const row = el('div', 'job')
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
      await work(percent => { detail.textContent = percent === 100 ? '等待保存确认' : percent + '% · ' + label })
      if (session !== active) return
      done()
      if (refit) session.fit = true
      await sync(session)
    } catch (err) {
      if (session !== active) return
      if (err instanceof Failure && [401, 404, 409].includes(err.status)) {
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
function create(obj: object, box?: Box) {
  const session = active, op = operation()
  task(session, '保存中', () => api(pathFor(session.slug) + '/objects', 'POST', obj, { 'X-Operation': op }), !!box, box)
}
function change(obj: Item, pos?: Point | Box) {
  const session = active
  task(session, pos ? '移动中' : '删除中', () => api(pathFor(session.slug) + '/objects/' + obj.id,
    pos ? 'PATCH' : 'DELETE', { ...pos, revision: obj.revision }))
}
function remove(obj: Item) {
  if (obj.type === 'stroke') return change(obj)
  const panel = modal('删除此内容？')
  const confirm = button('Trash2', '确认删除', () => { close(); change(obj) }, true)
  confirm.className = 'danger'
  panel.append(el('p', 'note', obj.type === 'image' ? '原图及其标注将一起删除。' : '删除后，所有设备都将无法取回。'), confirm)
}
type Point = { x: number; y: number }
function textItem(text: string, at?: Point) {
  if (!text.trim() || !active.board) return
  const lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 17)), 0)
  const box = pad.place(310, Math.min(340, 38 + lines * 24), at, active.reserved)
  create({ ...box, text, type: 'text' }, box)
}
function textInput(at?: Point) {
  const panel = modal('添加文字')
  const field = el('textarea')
  field.placeholder = '在这里粘贴或输入文字…'
  field.maxLength = 50000
  const send = button('ArrowRight', '添加到白板', () => {
    if (!field.value.trim()) return field.focus()
    close()
    textItem(field.value, at)
  }, true)
  send.className = 'primary'
  field.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send.click() }
  panel.append(field, send)
  field.focus()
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
  if (!session.board) return
  for (const file of input) {
    if (file.size > session.board.fileLimit) { toast('文件超过 ' + formatSize(session.board.fileLimit)); continue }
    const [w, h] = /^image\/(png|jpeg|gif|webp|avif|heic)$/i.test(file.type) ? await dimensions(file) : [300, 82]
    if (active !== session) return
    const box = pad.place(w, h, at, session.reserved)
    const headers = { 'X-Operation': operation(), 'X-File-Name': encodeURIComponent(file.name), 'X-Geometry': JSON.stringify(box) }
    task(session, '上传中 · ' + file.name, progress => sendFile(pathFor(session.slug) + '/uploads', file, headers, progress), true, box)
    if (at) at = { x: at.x, y: at.y + h + 20 }
  }
}

function boardPicker() {
  const session = active
  const board = active.board
  if (!board) return
  const panel = modal('切换白板')
  panel.append(el('p', 'note', formatSize(board.used) + ' / ' + formatSize(board.quota) +
    (board.expires ? ' · ' + new Date(board.expires).toLocaleString() + ' 到期' : ' · 长期保留')))
  if (!board.owner) {
    panel.append(button('LockKeyhole', '验证设备', () => login(active), true))
    return
  }
  const form = el('form', 'inline')
  const name = el('input')
  name.placeholder = '输入板名，如 desk'
  name.pattern = '[a-zA-Z0-9_\\-]{1,64}'
  name.required = true
  const submit = el('button', 'primary', '打开或创建')
  const hint = el('p', 'note', '板名可使用英文字母、数字、短横线和下划线。')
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
  const panel = modal(b.expires ? '分享临时板' : '在另一台设备打开', 'share')
  const host = el('select')
  for (const address of [...b.hosts, location.hostname]) host.add(new Option(address, address))
  const qr = el('canvas')
  const url = el('input')
  url.readOnly = true
  url.onclick = () => url.select()
  const update = () => {
    const link = new URL(location.href)
    link.hostname = host.value
    if (b.share) link.hash = 'share=' + b.share
    url.value = link.href
    QRCode.toCanvas(qr, link.href, { width: 216, margin: 2, color: { dark: '#201f30' } })
  }
  host.onchange = update
  update()
  const note = el('p', 'note', b.expires ? '持有链接即可读写此板，' + new Date(b.expires).toLocaleString() + ' 到期。' : '首次打开需输入设备密钥。')
  const bar = el('div', 'inline')
  bar.append(url, button('Copy', '复制链接', () => copy(url.value, url)))
  panel.append(qr, note)
  if (b.hosts.length) panel.append(host)
  else if (['127.0.0.1', 'localhost'].includes(location.hostname)) note.textContent += ' 当前仅本机可用。手机扫码请使用局域网调试。'
  panel.append(bar)
}
function choose(id: string) { close(); $(id).click() }
function addMenu() {
  const panel = modal('添加内容')
  panel.append(button('ClipboardPaste', '粘贴或输入文字', () => textInput(), true),
    button('Image', '从相册选择', () => choose('photos'), true), button('Folder', '选择文件', () => choose('files'), true))
}
$('add').onclick = addMenu
$('pick').onclick = $('upload').onclick = () => choose('files')
$('addText').onclick = () => textInput()
$('board').onclick = boardPicker
$('share').onclick = share
$('refresh').onclick = () => sync()
$('canvasTab').onclick = () => show(false)
$('listTab').onclick = () => show(true)
for (const id of ['files', 'photos']) {
  const input = $<HTMLInputElement>(id)
  input.onchange = () => { files(Array.from(input.files || [])); input.value = '' }
}
document.onpaste = e => {
  if (dialogOpen() || !active.board || !e.clipboardData) return
  e.preventDefault()
  if (e.clipboardData.files.length) files(Array.from(e.clipboardData.files))
  else textItem(e.clipboardData.getData('text/plain'))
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
document.onkeydown = e => {
  if (dialogOpen() || recent || e.metaKey || e.ctrlKey || e.altKey || !active.board) return
  const tool = ({ v: 'select', p: 'pen', t: 'text', h: 'hand' } as Record<string, string>)[e.key.toLowerCase()]
  if (tool) pad.setTool(tool)
  if (e.key === 'Escape') pad.reset()
  if (e.key === 'Delete' && !window.getSelection()?.toString()) pad.remove()
}
window.onbeforeunload = e => { if (active.jobs.size) { e.preventDefault(); e.returnValue = true } }
window.onpopstate = () => navigate(location.pathname.split('/')[2], false)
window.onpageshow = e => { if (e.persisted) sync() }
document.onvisibilitychange = () => {
  if (!document.hidden && (active.board || !dialogOpen())) sync()
}
navigate(location.pathname.split('/')[2], false)
