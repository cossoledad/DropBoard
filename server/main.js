import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { settings } from './board.js'
import { app } from './http.js'

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 3780)
const { outputFiles } = await build({
  entryPoints: ['web/main.ts'], bundle: true, write: false,
  target: 'safari16', sourcemap: 'inline', format: 'esm', minify: true
})
const assets = {
  '/index.html': { body: readFileSync('web/index.html'), type: 'text/html; charset=utf-8' },
  '/style.css': { body: readFileSync('web/style.css'), type: 'text/css; charset=utf-8' },
  '/app.js': { body: outputFiles[0].contents, type: 'text/javascript; charset=utf-8' },
  '/mark.svg': { body: readFileSync('web/mark.svg'), type: 'image/svg+xml' }
}
const { server, key } = app({ ...settings(), lan: host === '0.0.0.0' }, assets)
server.listen(port, host, () => {
  console.log('设备访问密钥（仅限个人使用） ' + key)
  console.log('DropBoard http://' + (host === '0.0.0.0' ? '127.0.0.1' : host) + ':' + server.address().port + '/b/desk')
})
