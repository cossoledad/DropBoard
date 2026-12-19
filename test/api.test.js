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
  let server, url, cookie, key
  async function restart() {
    if (server) await new Promise(resolve => server.close(resolve))
    ;({ server, key } = app(config))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port + '/api/'
  }
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  })
  await restart()
  async function request(path, method = 'GET', body, status = 200, auth = cookie, extra = {}) {
    const response = await fetch(url + path, {
      method, headers: { 'x-dropboard': '1', cookie: auth || '', ...extra },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body)
    })
    assert.equal(response.status, status, path + ': ' + response.status)
    if (path === 'auth' && status === 200) return response.headers.get('set-cookie').split(';')[0]
    if (response.headers.get('content-type').includes('json')) return response.json()
    return Buffer.from(await response.arrayBuffer())
  }
  cookie = await request('auth', 'POST', { key })
  const upload = (op, bytes = png, status = 201, board = 'desk', auth = cookie) =>
    request('boards/' + board + '/uploads', 'POST', bytes, status, auth,
      { 'x-file-name': encodeURIComponent('图 1.png'), 'x-geometry': JSON.stringify(box), 'x-operation': op })
  const desk = () => request('boards/desk')
  return { request, upload, desk, restart, files: () => readdirSync(join(dir, 'files')) }
}

test('device login, no listing, board boundaries, untrusted content', async t => {
  const { request, upload, desk } = await client(t)
  await request('auth', 'POST', { key: 'wrong' }, 401)
  await request('boards/desk', 'GET', undefined, 401, '')
  await request('boards', 'GET', undefined, 404)
  await request('boards', 'POST', { slug: 'work' }, 201)
  await upload('operation1', Buffer.from('<svg onload=alert(1)>'))
  const [obj] = (await desk()).objects
  assert.equal(obj.type, 'file')
  const path = '/attachments/' + obj.attachment
  await request('boards/desk' + path, 'GET', undefined, 401, '')
  await request('boards/work' + path, 'GET', undefined, 404)
  await request('boards/desk' + path + '/preview', 'GET', undefined, 415)
  await request('boards/work/objects/' + obj.id, 'DELETE', { revision: 1 }, 404)
  await request('boards/desk/objects', 'POST', {}, 403, undefined, { origin: 'http://example.org' })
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
  await request(path, 'POST', stroke, 201, undefined, { 'x-operation': 'operation3' })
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

test('temporary grant reads and writes only one board, expires across restart', async t => {
  const { request, upload, restart, files } = await client(t, { ttl: 650 })
  const { slug } = await request('boards', 'POST', { temporary: true }, 201)
  const path = 'boards/' + slug
  const { share } = await request(path)
  const grant = await request('auth', 'POST', { share, slug }, 200, '')
  await request('boards/desk', 'GET', undefined, 401, grant)
  await request('boards', 'POST', { slug: 'bad' }, 401, grant)
  await upload('operation1', png, 201, slug, grant)
  const file = (await request(path, 'GET', undefined, 200, grant)).objects[0].attachment
  await restart()
  await new Promise(resolve => setTimeout(resolve, 680))
  await request(path, 'GET', undefined, 404)
  await request(path + '/attachments/' + file, 'GET', undefined, 404)
  await request('auth', 'POST', { share, slug }, 404, '')
  await restart()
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
