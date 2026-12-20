import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { app } from '../server/http.js'
import { settings } from '../server/board.js'

const box = { x: 12, y: 5, w: 240, h: 80 }
const png = Buffer.from('89504e470d0a1a0a00ffc4a2', 'hex')
async function client(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dropboard-'))
  const config = { ...settings({}), dir, ...options }
  let server, url
  async function restart() {
    if (server) await new Promise(resolve => server.close(resolve))
    ;({ server } = app(config))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port + '/api/'
  }
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  })
  await restart()
  async function request(path, method = 'GET', body, status = 200, extra = {}) {
    const response = await fetch(url + path, {
      method, headers: extra,
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body)
    })
    assert.equal(response.status, status, path + ': ' + response.status)
    if (response.headers.get('content-type').includes('json')) return response.json()
    return Buffer.from(await response.arrayBuffer())
  }
  const upload = (op, bytes = png, status = 201, board = 'desk') =>
    request('boards/' + board + '/uploads', 'POST', bytes, status,
      { 'x-file-name': encodeURIComponent('图 1.png'), 'x-geometry': JSON.stringify(box), 'x-operation': op })
  const desk = () => request('boards/desk')
  return { request, upload, desk, restart, files: () => readdirSync(join(dir, 'files')) }
}

test('no credentials, no listing, board boundaries, untrusted content', async t => {
  const { request, upload, desk } = await client(t)
  await request('auth', 'POST', {}, 404)
  await request('boards/desk')
  await request('boards', 'GET', undefined, 404)
  await request('boards', 'POST', { slug: 'work' }, 201)
  await upload('operation1', Buffer.from('<svg onload=alert(1)>'))
  const [obj] = (await desk()).objects
  assert.equal(obj.type, 'file')
  const path = '/attachments/' + obj.attachment
  await request('boards/desk' + path)
  await request('boards/work' + path, 'GET', undefined, 404)
  await request('boards/desk' + path + '/preview', 'GET', undefined, 415)
  await request('boards/work/objects/' + obj.id, 'DELETE', { revision: 1 }, 404)
  await request('boards/desk/objects', 'POST', {}, 403, { origin: 'http://example.org' })
})

test('lost response, restart, intentional duplicate, stale revision, annotation cascade', async t => {
  const { request, upload, desk, restart, files } = await client(t)
  const { id } = await upload('operation1')
  await restart()
  assert.equal((await upload('operation1')).id, id)
  assert.equal((await desk()).objects.length, 1)
  await upload('operation1', Buffer.from('other'), 409)
  await upload('operation2')
  assert.equal(files().length, 2)
  const stroke = { ...box, type: 'stroke', parent: id, color: '#112233', size: 4, points: [[1, 1], [5, 5]] }
  const path = 'boards/desk/objects'
  await request(path, 'POST', stroke, 201, { 'x-operation': 'operation3' })
  await request(path + '/' + id, 'PATCH', { revision: 1, x: 89 })
  await request(path + '/' + id, 'PATCH', { revision: 1, y: 4 }, 409)
  await restart()
  const { objects } = await desk()
  assert.equal(objects[0].x, 89)
  assert.equal(objects[2].parent, id)
  assert.deepEqual(await request('boards/desk/attachments/' + objects[0].attachment), png)
  await request(path + '/' + id, 'DELETE', { revision: 2 })
  assert.equal((await desk()).objects.length, 1)
  assert.equal(files().length, 1)
  await request(path + '/' + objects[1].id, 'DELETE', { revision: 1 })
  assert.equal((await desk()).used, 0)
})

test('temporary URL expires across restart without cookies', async t => {
  const { request, upload, restart, files } = await client(t, { ttl: 650 })
  const { slug } = await request('boards', 'POST', { temporary: true }, 201)
  const path = 'boards/' + slug
  assert.equal((await request(path)).share, undefined)
  await upload('operation1', png, 201, slug)
  const file = (await request(path)).objects[0].attachment
  await restart()
  const { token } = await request(path + '/capture', 'POST', { items: (await request(path)).objects })
  await new Promise(resolve => setTimeout(resolve, 680))
  await request('boards/desk/paste', 'POST', { source: slug, token, dx: 0, dy: 0, op: '1'.repeat(32) }, 409)
  await request(path, 'GET', undefined, 410)
  await request(path + '/attachments/' + file, 'GET', undefined, 410)
  await restart()
  await request('boards', 'POST', { slug }, 410)
  assert.deepEqual(files(), [])
})

test('file, board and global limits, concurrent writes leave no partial file', async t => {
  const { request, upload, files, desk } = await client(t, { fileBytes: 1000, boardBytes: 1700, totalBytes: 1800 })
  await upload('oversize', Buffer.alloc(1001), 413)
  const results = await Promise.allSettled(['concurrent1', 'concurrent2'].map(op => upload(op, Buffer.alloc(800))))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  await upload('quota123', Buffer.alloc(800), 413)
  await request('boards', 'POST', { slug: 'work' }, 201)
  await upload('quota456', Buffer.alloc(800), 413, 'work')
  assert.equal((await desk()).objects.length, 1)
  assert.equal(files().length, 1)
})

test('default file boundary accepts exactly 5 MiB, rejects one extra byte', async t => {
  const { upload, request, desk, files } = await client(t)
  const bytes = Buffer.alloc(5 * 1024 * 1024, 42)
  await upload('exactsize', bytes)
  await upload('overlimit', Buffer.alloc(bytes.length + 1), 413)
  const { objects } = await desk()
  assert.equal(objects.length, 1)
  assert.equal(files().length, 1)
  assert.deepEqual(await request('boards/desk/attachments/' + objects[0].attachment), bytes)
})

test('object history restores original bytes and marks, refuses cross-board and stale undo', async t => {
  const { request, upload, desk, files } = await client(t)
  const { id, undo } = await upload('history-file')
  const path = 'boards/desk/objects'
  const reverse = (token, status = 200) => request('boards/desk/history', 'POST', { token }, status)
  await request('boards', 'POST', { slug: 'work' }, 201)
  await request('boards/work/history', 'POST', { token: undo }, 409)
  await request(path, 'POST', { ...box, type: 'stroke', parent: id, points: [[1, 2, .8]], brush: 'pen', color: '#121212', size: 4 },
    201, { 'x-operation': 'history-stroke' })
  await reverse(undo, 409)
  const { undo: move } = await request(path + '/' + id, 'PATCH', { x: 50, revision: 1 })
  const { undo: del } = await request(path + '/' + id, 'DELETE', { revision: 2 })
  assert.equal(files().length, 0)
  const { undo: redo } = await reverse(del)
  assert.equal((await reverse(del)).undo, redo)
  const [image, mark] = (await desk()).objects
  assert.equal(mark.parent, image.id)
  assert.deepEqual(await request('boards/desk/attachments/' + image.attachment), png)
  await reverse(move)
  assert.equal((await desk()).objects[0].x, box.x)
  await reverse(redo, 409)
})

test('orientation is validated, reversible and stored independently of image bytes', async t => {
  const { desk, request, upload, restart } = await client(t)
  const { id } = await upload('rotate-test')
  const path = 'boards/desk/objects/' + id
  await request(path, 'PATCH', { revision: 1, angle: '90deg' }, 400)
  await request(path, 'PATCH', { revision: 1, mirror: 1 }, 400)
  const { undo } = await request(path, 'PATCH', { revision: 1, angle: -90, mirror: true })
  const { undo: redo } = await request('boards/desk/history', 'POST', { token: undo })
  assert.equal((await desk()).objects[0].angle ?? 0, 0)
  await request('boards/desk/history', 'POST', { token: redo })
  await restart()
  const [obj] = (await desk()).objects
  assert.equal(obj.angle, 270)
  assert.equal(obj.mirror, true)
  assert.deepEqual(await request('boards/desk/attachments/' + obj.attachment), png)
  const file = await upload('plainfile', Buffer.from('text'))
  const card = 'boards/desk/objects/' + file.id
  await request(card, 'PATCH', { revision: 1, scale: -2 }, 400)
  await request(card, 'PATCH', { revision: 1, group: 'bad' }, 400)
  await request(card, 'PATCH', { revision: 1, mirror: true }, 400)
  await request(card, 'PATCH', { revision: 1, angle: 45, scale: 1.5 })
  const rotated = (await desk()).objects.find(o => o.id === file.id)
  assert.equal(rotated.angle, 45)
  assert.equal(rotated.scale, 1.5)
})

test('cut and paste preserve text, cropped geometry and independent scoped originals in one undo step', async t => {
  const { desk, upload, request, files } = await client(t)
  const send = (slug, action, body, code) => request('boards/' + slug + '/' + action, 'POST', body, code)
  const { id } = await upload('clipboard-image')
  const create = data => request('boards/desk/objects', 'POST', { ...box, ...data }, 201, { 'x-operation': 'clip-' + data.type })
  await create({ type: 'stroke', parent: id, points: [[1, 2]], color: '#881133', size: 2 })
  const { id: text } = await create({ type: 'text', text: '你好', fontSize: 32, bold: true, color: '#556633' })
  const patch = (id, data, code) => request('boards/desk/objects/' + id, 'PATCH', { revision: 1, ...data }, code)
  await patch(text, { fontSize: -1 }, 400)
  await patch(text, { color: 'url(invalid)' }, 400)
  await patch(id, { crop: { x: .5, y: 0, w: .6, h: 1 } }, 400)
  const crop = { x: .5, y: .25, w: .5, h: .5 }
  await patch(id, { crop, w: 120, h: 40, mirror: true, angle: 90 })
  const items = [{ id, revision: 2 }, { id: text, revision: 1 }]
  await request('boards', 'POST', { slug: 'work' }, 201)
  await send('work', 'capture', { items }, 404)
  const cut = { items, cut: true, op: 'b'.repeat(32) }
  const { token, undo } = await send('desk', 'capture', cut)
  assert.equal((await send('desk', 'capture', cut)).token, token)
  assert.equal((await desk()).objects.length, 0)
  await send('desk', 'history', { token }, 409)
  const paste = { source: 'desk', token, dx: 30, dy: 55, op: 'a'.repeat(32) }
  await send('work', 'paste', { ...paste, source: 'work' }, 409)
  const duplicate = await send('work', 'paste', paste)
  assert.deepEqual(await send('work', 'paste', paste), duplicate)
  const [image, mark, label] = (await request('boards/work')).objects
  assert.deepEqual(duplicate.ids, [image.id, label.id])
  assert.equal(mark.parent, image.id)
  assert.deepEqual(image.crop, crop)
  assert.equal(image.x, 42)
  assert.equal(label.bold, true)
  assert.equal(label.fontSize, 32)
  assert.equal(label.color, '#556633')
  await send('desk', 'history', { token: undo })
  assert.equal(files().length, 2)
  assert.deepEqual(await request('boards/work/attachments/' + image.attachment), png)
  await request('boards/desk/attachments/' + image.attachment, 'GET', undefined, 404)
  const redo = await send('work', 'history', { token: duplicate.undo })
  assert.equal(files().length, 1)
  assert.equal((await request('boards/work')).objects.length, 0)
  await send('work', 'history', { token: redo.undo })
  assert.equal((await request('boards/work')).objects.length, 3)
  assert.equal(files().length, 2)
})

test('locked objects reject changes, cuts and annotation edits until explicitly unlocked', async t => {
  const { request, desk, upload, restart } = await client(t)
  const { id } = await upload('locked-image')
  const root = 'boards/desk/objects'
  const change = (data, status = 200) => request(root + '/' + id, 'PATCH', data, status)
  const ellipse = { ...box, parent: id, type: 'stroke', brush: 'ellipse', points: [[0, 0], [40, 50]],
    size: 4, color: '#445566', fill: '#fedcba', dash: 'dotted', seed: 0xffffffff }
  await request(root, 'POST', { ...ellipse, seed: 0x100000000 }, 400, { 'x-operation': 'invalid-seed' })
  const { id: mark } = await request(root, 'POST', ellipse, 201, { 'x-operation': 'locked-first' })
  await change({ revision: 1, locked: true })
  await restart()
  await change({ revision: 2, angle: 45 }, 409)
  await change({ revision: 2, locked: false, x: 99 }, 409)
  await request(root + '/' + id, 'DELETE', { revision: 2 }, 409)
  await request(root + '/' + mark, 'PATCH', { revision: 1, size: 6 }, 409)
  await request(root + '/' + mark, 'DELETE', { revision: 1 }, 409)
  await request(root, 'POST', ellipse, 409, { 'x-operation': 'locked-second' })
  await request('boards/desk/capture', 'POST', { cut: true, items: [{ id, revision: 2 }], op: 'd'.repeat(32) }, 409)
  assert.equal((await desk()).objects.length, 2)
  await change({ revision: 2, locked: false })
  const path = root + '/' + mark
  for (const invalid of [{ dash: 'bad' }, { size: 0 }, { fill: 'url(x)' }, { locked: true }, { groups: [] }]) {
    await request(path, 'PATCH', { revision: 1, ...invalid }, 400)
  }
  const { undo } = await request(path, 'PATCH', { revision: 1, size: 8, fill: null, dash: 'solid' })
  await request('boards/desk/history', 'POST', { token: undo })
  const restored = (await desk()).objects.find(o => o.id === mark)
  assert.equal(restored.fill, '#fedcba')
  assert.equal(restored.dash, 'dotted')
  assert.equal(restored.seed, ellipse.seed)
  const entry = { id: 'a'.repeat(32), angle: 0 }
  await change({ revision: 3, groups: [entry, entry] }, 400)
  await change({ revision: 3, groups: [entry, { id: 'b'.repeat(32), angle: 20 }] })
  await restart()
  assert.equal((await desk()).objects[0].subgroups[0].angle, 20)
})
