import { getRawAsset } from 'node:sea'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { app } from './http.js'
import { settings } from './board.js'
import { assets } from './assets.js'

function start() {
  const home = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  const dir = process.env.DATA_DIR || join(home, 'DropBoard', 'data')
  const { server } = app({ ...settings(), dir, lan: false }, assets(name => Buffer.from(getRawAsset(name))))
  server.on('error', error => {
    fail(error.code === 'EADDRINUSE' ? '端口已占用，请检查 DropBoard 是否已经运行。' : error.message)
  })
  server.listen(Number(process.env.PORT || 3780), '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + server.address().port + '/b/desk'
    console.log('DropBoard ' + url)
    console.log('数据目录  ' + dir + '\n使用期间请保留此窗口，按 Ctrl+C 退出。')
    if (!process.argv.includes('--no-open')) {
      const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore', windowsHide: true })
      browser.once('error', () => console.log('请用浏览器打开上面的地址。'))
      browser.unref()
    }
  })
  process.once('SIGINT', () => server.close())
}

function fail(message) {
  console.error(message)
  process.exitCode = 1
  if (process.stdin.isTTY) {
    console.log('按回车退出。')
    process.stdin.once('data', () => process.stdin.pause())
  }
}

try { start() } catch (error) { fail(error.message) }
