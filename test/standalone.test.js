import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

test('unpacked executable serves the bundled app and keeps local files across restarts', { timeout: 30000 }, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'DropBoard 单机版 '))
  const zip = resolve('dist/DropBoard-windows-x64.zip')
  let child
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const done = once(child, 'exit')
    child.kill()
    await done
  }
  async function launch() {
    const env = { ...process.env, LOCALAPPDATA: temp, PORT: '0', HOST: '0.0.0.0' }
    delete env.DATA_DIR
    child = spawn(join(temp, 'DropBoard.exe'), ['--no-open'], { cwd: temp, env, windowsHide: true })
    let errors = ''
    child.stderr.on('data', data => { errors += data })
    const lines = createInterface({ input: child.stdout })
    const timer = setTimeout(() => child.kill(), 8000)
    try {
      for await (const line of lines) {
        const url = line.match(/^DropBoard (http:\/\/127\.0\.0\.1:\d+)\/b\/desk$/)
        if (url) return url[1]
      }
      throw new Error('启动失败 ' + errors)
    } finally { clearTimeout(timer) }
  }
  try {
    execFileSync('tar.exe', ['-xf', zip], { cwd: temp })
    assert.deepEqual(readdirSync(temp).sort(), ['DropBoard.exe', 'Notices.txt'])
    let host = await launch()
    for (const path of ['/b/desk', '/app.js', '/style.css', '/mark.svg']) {
      const response = await fetch(host + path)
      assert.equal(response.status, 200)
      assert.ok((await response.text()).length > 100)
    }
    const content = Buffer.from('DropBoard test')
    const upload = await fetch(host + '/api/boards/desk/uploads', {
      method: 'POST', body: content, headers: {
        'X-Operation': 'standalone-test', 'X-File-Name': 'test.txt',
        'X-Geometry': JSON.stringify({ x: 1, y: 2, w: 300, h: 80 })
      }
    })
    assert.equal(upload.status, 201)
    const { id } = await upload.json()
    assert.ok(existsSync(join(temp, 'DropBoard', 'data', 'dropboard.sqlite')))
    await stop()
    host = await launch()
    const board = await (await fetch(host + '/api/boards/desk')).json()
    assert.deepEqual(board.hosts, [])
    assert.equal(board.objects[0].id, id)
    const data = await fetch(host + '/api/boards/desk/attachments/' + board.objects[0].attachment)
    assert.deepEqual(Buffer.from(await data.arrayBuffer()), content)
  } finally {
    await stop()
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
  }
})
