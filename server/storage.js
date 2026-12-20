import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { check, digest, geometry, groupFields, groupPath, validateText, randomSlug, validSlug } from './board.js'

const decode = row => ({ id: row.id, ...JSON.parse(row.data), created: row.created, revision: row.revision })

export function openStore(config) {
  const files = join(config.dir, 'files')
  mkdirSync(files, { recursive: true })
  const db = new DatabaseSync(join(config.dir, 'dropboard.sqlite'))
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS boards (
      slug TEXT PRIMARY KEY, created INTEGER NOT NULL, expires INTEGER,
      version INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS expired (slug TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY, board TEXT NOT NULL REFERENCES boards ON DELETE CASCADE,
      name TEXT NOT NULL, bytes INTEGER NOT NULL, mime TEXT, hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS objects (
      id TEXT PRIMARY KEY, board TEXT NOT NULL REFERENCES boards ON DELETE CASCADE,
      parent TEXT REFERENCES objects ON DELETE CASCADE, attachment TEXT REFERENCES attachments,
      data TEXT NOT NULL, created INTEGER NOT NULL, cost INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS by_board ON objects(board);
    CREATE INDEX IF NOT EXISTS children ON objects(parent);
    CREATE TABLE IF NOT EXISTS operations (
      board TEXT NOT NULL REFERENCES boards ON DELETE CASCADE, op TEXT NOT NULL,
      fingerprint TEXT NOT NULL, object TEXT NOT NULL, PRIMARY KEY(board, op)
    );
  `)
  const get = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      db.exec('COMMIT')
      return value
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  function create(slug, temporary = false) {
    if (temporary) slug = randomSlug()
    check(validSlug(slug), '板名限 1–64 个英文字母、数字、短横线或下划线')
    check(!expired(slug), '临时板已过期', 410)
    const now = Date.now()
    const result = run('INSERT OR IGNORE INTO boards(slug,created,expires) VALUES(?,?,?)',
      slug, now, temporary ? now + config.ttl : null)
    check(result.changes, '板名已存在', 409)
    return slug
  }
  function expired(slug) {
    return get('SELECT 1 FROM expired WHERE slug=?', slug) ||
      get('SELECT 1 FROM boards WHERE slug=? AND expires<=?', slug, Date.now())
  }
  function find(slug) {
    const b = get('SELECT slug, created, expires, version, used FROM boards WHERE slug=?', slug)
    if (!b || (b.expires && b.expires <= Date.now())) return null
    return { ...b, quota: b.expires ? config.tempBytes : config.boardBytes }
  }
  function adjust(board, delta) {
    if (delta > 0) {
      check(board.used + delta <= board.quota, '这块板的空间不足', 413)
      const total = get('SELECT sum(used) AS n FROM boards').n
      check(total + delta <= config.totalBytes, '服务器空间不足', 413)
    }
    run('UPDATE boards SET version=version+1, used=used+? WHERE slug=?', delta, board.slug)
  }
  function snapshot(b) {
    const objects = all('SELECT * FROM objects WHERE board=? ORDER BY created,rowid', b.slug).map(decode)
    return { ...b, objects, fileLimit: config.fileBytes }
  }
  function row(slug, id) {
    const obj = get('SELECT * FROM objects WHERE board=? AND id=?', slug, id)
    check(obj, '对象不存在', 404)
    return obj
  }
  function discard(name) {
    try { rmSync(join(files, name), { force: true }) }
    catch (err) { console.warn('文件将在下次启动时清理', err.code) }
  }
  // Synchronous transactions serialize quota checks and publication in this single-process app.
  function add(slug, op, obj, bytes) {
    check(typeof op === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(op), '缺少有效的操作 ID')
    const fingerprint = digest(JSON.stringify(obj))
    const file = bytes ? randomUUID() : null
    try {
      const result = transaction(() => {
        const board = find(slug)
        check(board, '板已失效', 404)
        const previous = get('SELECT * FROM operations WHERE board=? AND op=?', slug, op)
        if (previous) {
          check(previous.fingerprint === fingerprint, '操作 ID 已被使用', 409)
          return { id: previous.object, undo: history.has(previous.object) ? previous.object : null }
        }
        if (obj.parent) {
          const image = decode(row(slug, obj.parent))
          check(image.type === 'image', '标注必须关联图片')
          check(!image.locked, '图片已锁定', 409)
        }
        const id = randomUUID()
        const data = JSON.stringify(file ? { ...obj, attachment: file } : obj)
        const cost = Buffer.byteLength(data) + (bytes?.length ?? 0) + 256
        adjust(board, cost)
        if (file) {
          writeFileSync(join(files, file + '.part'), bytes, { flag: 'wx', flush: true })
          renameSync(join(files, file + '.part'), join(files, file))
          run('INSERT INTO attachments VALUES(?,?,?,?,?,?)', file, slug, obj.name, obj.bytes, obj.mime, obj.hash)
        }
        run('INSERT INTO objects(id,board,parent,attachment,data,created,cost) VALUES(?,?,?,?,?,?,?)',
          id, slug, obj.parent ?? null, file, data, Date.now(), cost)
        run('INSERT INTO operations VALUES(?,?,?,?)', slug, op, fingerprint, id)
        return { id, data }
      })
      if (!result.data) return result
      remember(slug, [{ id: result.id, expected: result.data, remove: true, children: [] }], result.id)
      return { id: result.id, undo: result.id }
    } catch (err) {
      if (file) { discard(file + '.part'); discard(file) }
      throw err
    }
  }
  // History is tab-local in the UI. Only this bounded cache holds deleted bytes.
  // A reverse command checks the affected objects, never the whole board version.
  const history = new Map()
  const maxBytes = 64 * 1024 ** 2
  let held = 0
  function forget(token) {
    held -= history.get(token).size
    history.delete(token)
  }
  function remember(slug, actions, token = randomUUID(), replay = null) {
    const size = actions.reduce((n, a) => n + (a.bytes?.length ?? 0) +
      (a.expected?.length ?? 0) * 2 + (a.data?.length ?? 0) * 2 +
      (a.rows?.reduce((sum, r) => sum + r.data.length * 2, 0) ?? 0) +
      (a.children?.reduce((sum, r) => sum + r.length * 2, 0) ?? 0) + 128, 0)
    if (size > maxBytes) return null
    if (history.has(token)) forget(token)
    history.set(token, { slug, actions, size, replay })
    held += size
    while (held > maxBytes || history.size > 240) forget(history.keys().next().value)
    return token
  }

  // Keep clipboard snapshots separate from undo tokens, under the same memory limit.
  // Only the server builds rows for restoration. A client supplies ids and revisions.
  function capture(slug, input) {
    const { items, cut, op, depth = 0 } = input
    check(Number.isInteger(depth) && depth >= 0 && depth <= 32)
    const key = 'cut:' + slug + ':' + op
    if (cut) {
      check(typeof op === 'string' && /^[a-f0-9]{32}$/.test(op))
      const previous = history.get(key)
      if (previous) return previous.replay
    }
    check(find(slug) && Array.isArray(items) && items.length && items.length <= 1000)
    const ids = new Set()
    let total = 0
    const actions = items.map(item => {
      check(typeof item?.id === 'string' && !ids.has(item.id))
      ids.add(item.id)
      const root = row(slug, item.id)
      check(!root.parent && root.revision === item.revision, '对象已变化，请重新选择', 409)
      const rows = [root, ...all('SELECT * FROM objects WHERE board=? AND parent=? ORDER BY created,rowid', slug, root.id)]
      total += rows.reduce((n, r) => n + r.data.length * 2 + 128, 0)
      if (root.attachment) total += JSON.parse(root.data).bytes
      check(total <= maxBytes / 2, '内容太大，请分批复制', 413)
      return { id: root.id, rows, bytes: root.attachment ? readFileSync(join(files, root.attachment)) : undefined }
    })
    const result = cut ? batch(slug, items.map(({ id, revision }) => ({ id, revision, remove: true }))) : {}
    const token = remember(slug, actions)
    history.get(token).clip = true
    history.get(token).depth = depth
    const reply = { ...result, token }
    if (cut) remember(slug, [], key, reply)
    return reply
  }
  function paste(slug, { source, token, dx, dy, op, into = [] }) {
    check(typeof op === 'string' && /^[a-f0-9]{32}$/.test(op) && Number.isFinite(dx) && Number.isFinite(dy))
    check(find(slug), '板已失效', 404)
    const key = 'paste:' + slug + ':' + op
    const replay = history.get(key)
    if (replay) return replay.replay
    const clip = history.get(token)
    check(clip?.clip && clip.slug === source && find(source), '剪贴板已失效', 409)
    const created = Date.now()
    groupFields(into)
    const groups = new Map()
    const changes = clip.actions.map(({ rows, bytes }, index) => {
      const id = randomUUID()
      const copies = rows.map((r, i) => {
        const obj = JSON.parse(r.data)
        const attachment = r.attachment ? randomUUID() : null
        if (i) obj.parent = id
        else {
          Object.assign(obj, geometry({ x: obj.x + dx, y: obj.y + dy }, obj))
          obj.level = created * 1024 + index
          const copied = groupPath(obj).slice(clip.depth).map(({ id, angle }) => {
            if (!groups.has(id)) groups.set(id, randomUUID().replaceAll('-', ''))
            return { id: groups.get(id), angle }
          })
          if (obj.group || into.length) Object.assign(obj, groupFields([...into, ...copied]))
          if (obj.locked) obj.locked = false
          if (attachment) obj.attachment = attachment
        }
        const data = JSON.stringify(obj)
        const cost = Buffer.byteLength(data) + (attachment ? bytes.length : 0) + 256
        return { id: i ? randomUUID() : id, parent: i ? id : null, attachment, data, cost, created }
      })
      return { id, rows: copies, bytes }
    })
    const reply = { ...batch(slug, changes, null, true), ids: changes.map(c => c.id) }
    remember(slug, [], key, reply)
    return reply
  }

  function batch(slug, changes, token, pasting = false) {
    check(Array.isArray(changes) && changes.length && changes.length <= 1000)
    const garbage = [], written = []
    const conflict = '内容已变更，无法执行此操作'
    let inverse
    try {
      inverse = transaction(() => {
        const board = find(slug)
        check(board, '板已失效', 404)
        let delta = 0, removedBytes = 0
        const result = []
        for (const a of changes) {
          check(a && typeof a.id === 'string')
          if ((token || pasting) && a.rows) {
            const root = a.rows[0]
            check(!get('SELECT id FROM objects WHERE id=?', root.id), conflict, 409)
            if (root.parent) check(!decode(row(slug, root.parent)).locked, '图片已锁定', 409)
            if (root.attachment) {
              const obj = JSON.parse(root.data)
              writeFileSync(join(files, root.attachment), a.bytes, { flag: 'wx', flush: true })
              written.push(root.attachment)
              run('INSERT INTO attachments VALUES(?,?,?,?,?,?)', root.attachment, slug, obj.name, obj.bytes, obj.mime, obj.hash)
            }
            for (const r of a.rows) {
              run('INSERT INTO objects(id,board,parent,attachment,data,created,cost,revision) VALUES(?,?,?,?,?,?,?,?)',
                r.id, slug, r.parent, r.attachment, r.data, r.created, r.cost, board.version + 1)
              delta += r.cost
            }
            result.push({ id: root.id, expected: root.data, remove: true, children: a.rows.slice(1).map(r => r.data) })
            continue
          }
          const old = row(slug, a.id)
          check(token ? old.data === a.expected : old.revision === a.revision, conflict, 409)
          if (!token) {
            const locked = JSON.parse(old.data).locked
            if (locked) check(a.locked === false && !a.remove &&
              Object.keys(a).every(k => ['id', 'revision', 'locked', 'remove'].includes(k)), '对象已锁定', 409)
          }
          if (old.parent) check(!decode(row(slug, old.parent)).locked, '图片已锁定', 409)
          if (a.remove === true) {
            const children = all('SELECT * FROM objects WHERE board=? AND parent=? ORDER BY created,rowid', slug, a.id)
            if (token) check(JSON.stringify(children.map(r => r.data)) === JSON.stringify(a.children), conflict, 409)
            const rows = [old, ...children]
            let bytes
            if (old.attachment) {
              removedBytes += JSON.parse(old.data).bytes
              check(removedBytes <= maxBytes, '请分批删除附件', 413)
              bytes = readFileSync(join(files, old.attachment))
            }
            delta -= rows.reduce((sum, r) => sum + r.cost, 0)
            run('DELETE FROM objects WHERE board=? AND id=?', slug, a.id)
            if (old.attachment) {
              run('DELETE FROM attachments WHERE board=? AND id=?', slug, old.attachment)
              garbage.push(old.attachment)
            }
            result.push({ id: a.id, rows, bytes })
          } else {
            const obj = JSON.parse(old.data)
            if (!token && a.text !== undefined) {
              check(obj.type === 'text')
              obj.text = validateText(a.text)
            }
            const data = token ? a.data : JSON.stringify({ ...obj, ...geometry(a, obj) })
            const diff = Buffer.byteLength(data) - Buffer.byteLength(old.data)
            delta += diff
            run('UPDATE objects SET data=?,cost=cost+?,revision=revision+1 WHERE id=?', data, diff, a.id)
            result.push({ id: a.id, expected: data, data: old.data })
          }
        }
        adjust(board, delta)
        return result.reverse()
      })
    } catch (err) {
      for (const file of written) discard(file)
      throw err
    }
    for (const file of garbage) discard(file)
    if (token) forget(token)
    const reply = { id: changes[0].id, undo: remember(slug, inverse) }
    if (token) remember(slug, [], token, reply)
    return reply
  }
  function change(slug, id, input, remove) {
    return batch(slug, [{ ...input, id, remove }])
  }
  function reverse(slug, token) {
    const entry = history.get(token)
    check(entry?.slug === slug && !entry.clip && !token.includes(':'), '历史记录已失效', 409)
    return entry.replay || batch(slug, entry.actions, token)
  }
  function attachment(slug, id) {
    const a = get('SELECT * FROM attachments WHERE board=? AND id=?', slug, id)
    check(a, '附件不存在', 404)
    return { ...a, content: readFileSync(join(files, a.id)) }
  }
  function cleanup() {
    const now = Date.now()
    const stale = all('SELECT id FROM attachments WHERE board IN (SELECT slug FROM boards WHERE expires<=?)', now)
    run('INSERT OR IGNORE INTO expired SELECT slug FROM boards WHERE expires<=?', now)
    run('DELETE FROM boards WHERE expires<=?', now)
    for (const [token, entry] of history) if (!find(entry.slug)) forget(token)
    for (const a of stale) discard(a.id)
  }
  cleanup()
  for (const name of readdirSync(files)) {
    if (/^[a-f0-9-]{36}(\.part)?$/.test(name) && !get('SELECT id FROM attachments WHERE id=?', name)) discard(name)
  }
  if (!find('desk')) create('desk')
  return { create, find, expired, batch, capture, paste, reverse, snapshot, add, change, attachment, cleanup, close: () => db.close() }
}
