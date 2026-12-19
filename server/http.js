import { createServer } from 'node:http'
import { createHmac } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { check, matches, newObject, Problem, upload, validSlug } from './board.js'
import { openStore } from './storage.js'

function parse(value) {
  try {
    const obj = JSON.parse(value)
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
  } catch {}
  throw new Problem(400, '无法解析请求')
}

async function read(req, limit) {
  check(!(Number(req.headers['content-length']) > limit), '超过大小限制', 413)
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    check(length <= limit, '超过大小限制', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function app(config, assets = {}) {
  const store = openStore(config)
  const ownerCookie = createHmac('sha256', store.key).update('dropboard/device').digest('base64url')
  const sweep = setInterval(store.cleanup, 60000)
  sweep.unref()
  const server = createServer(async (req, res) => {
    const { headers, method } = req
    const send = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    const cookie = (name, value, age) => res.setHeader('Set-Cookie',
      name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    try {
      const url = new URL(req.url, 'http://localhost')
      const path = url.pathname
      if (method === 'GET' && path === '/') {
        res.writeHead(302, { Location: '/b/desk' })
        return res.end()
      }
      const asset = assets[/^\/b\/[\w-]{1,64}$/.test(path) ? '/index.html' : path]
      if (method === 'GET' && asset?.body) {
        res.writeHead(200, { 'Content-Type': asset.type })
        return res.end(asset.body)
      }
      if (method !== 'GET') {
        check(headers['x-dropboard'] === '1' && (!headers.origin || headers.origin === 'http://' + headers.host), '请求来源无效', 403)
      }
      const json = async () => parse((await read(req, 512 * 1024)).toString())
      const cookies = new Map((headers.cookie || '').split(/; */).map(c => c.split('=')))
      const owner = matches(cookies.get('db_device'), ownerCookie)

      if (path === '/api/auth' && method === 'POST') {
        const { key, slug, share } = await json()
        if (typeof key === 'string') {
          check(matches(key, store.key), '访问密钥错误', 401)
          cookie('db_device', ownerCookie, 31536000)
        } else {
          check(validSlug(slug) && typeof share === 'string')
          const b = store.find(slug)
          check(matches(share, b?.share), '临时链接无效或已过期', 404)
          cookie('db_' + slug, share, Math.ceil((b.expires - Date.now()) / 1000))
        }
        return send({ ok: true })
      }
      if (path === '/api/boards' && method === 'POST') {
        check(owner, '请先验证设备', 401)
        const { slug, temporary } = await json()
        return send({ slug: store.create(slug, temporary === true) }, 201)
      }

      const route = path.match(/^\/api\/boards\/([\w-]{1,64})(?:\/(objects|uploads|attachments)(?:\/([\w-]+)(\/preview)?)?)?$/)
      check(route, '地址不存在', 404)
      const [, slug, group, id, preview] = route
      const authorize = () => {
        const board = store.find(slug)
        check(owner || matches(cookies.get('db_' + slug), board?.share), '请先验证设备', 401)
        check(board, '板不存在或已过期', 404)
        return board
      }
      const board = authorize()
      if (method === 'GET' && !group) {
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL('http://' + headers.host).hostname)
        const hosts = local && config.lan ? Object.values(networkInterfaces()).flat()
          .filter(i => i.family === 'IPv4' && !i.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address))
          .map(i => i.address) : []
        return send({ ...store.snapshot(board), owner, hosts, serverTime: Date.now() })
      }
      if (method === 'GET' && group === 'attachments' && id) {
        const a = store.attachment(slug, id)
        check(!preview || a.mime, '不支持此预览', 415)
        res.writeHead(200, {
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Content-Type': preview ? a.mime : 'application/octet-stream',
          'Content-Disposition': (preview ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(a.name),
          'Content-Length': a.bytes
        })
        return res.end(a.content)
      }
      if (method === 'POST' && group === 'uploads' && !id) {
        let name
        try { name = decodeURIComponent(headers['x-file-name'] || '') } catch { throw new Problem(400, '文件名无效') }
        const data = await read(req, config.fileBytes)
        const obj = upload(parse(headers['x-geometry']), name, data)
        authorize()
        return send(store.add(slug, headers['x-operation'], obj, data), 201)
      }
      if (group === 'objects' && !preview) {
        const input = await json()
        authorize()
        if (method === 'POST' && !id) return send(store.add(slug, headers['x-operation'], newObject(input)), 201)
        if (id && ['PATCH', 'DELETE'].includes(method)) return send(store.change(slug, id, input, method === 'DELETE'))
      }
      throw new Problem(404, '地址不存在')
    } catch (err) {
      if (!(err instanceof Problem)) console.error(err)
      if (!res.headersSent) send({ error: err.status ? err.message : '服务异常，请重试' }, err.status || 500)
    }
  })
  server.on('close', () => { clearInterval(sweep); store.close() })
  return { server, key: store.key }
}
