import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { check, digest, geometry, secret, validSlug } from './board.js'

const decode = row => ({ id: row.id, ...JSON.parse(row.data), created: row.created, revision: row.revision })

export function openStore(config) {
  const files = join(config.dir, 'files')
  mkdirSync(files, { recursive: true })
  const keyPath = join(config.dir, 'device.key')
  if (!config.key && !existsSync(keyPath)) writeFileSync(keyPath, secret(), { flag: 'wx', mode: 0o600 })
  const key = config.key || readFileSync(keyPath, 'utf8').trim()
  check(key.length >= 12, 'BOARD_KEY 至少需要 12 个字符')

  const db = new DatabaseSync(join(config.dir, 'dropboard.sqlite'))
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS boards (
      slug TEXT PRIMARY KEY, created INTEGER NOT NULL, expires INTEGER, share TEXT,
      version INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0
    );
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
    if (temporary) slug = secret()
    check(validSlug(slug), '板名限 1–64 个英文字母、数字、短横线或下划线')
    const now = Date.now()
    const result = run('INSERT OR IGNORE INTO boards(slug,created,expires,share) VALUES(?,?,?,?)',
      slug, now, temporary ? now + config.ttl : null, temporary ? secret() : null)
    check(result.changes, '板名已存在', 409)
    return slug
  }
  function find(slug) {
    const b = get('SELECT * FROM boards WHERE slug=?', slug)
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
    const objects = all('SELECT * FROM objects WHERE board=? ORDER BY rowid', b.slug).map(decode)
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
      return transaction(() => {
        const board = find(slug)
        check(board, '板已失效', 404)
        const previous = get('SELECT * FROM operations WHERE board=? AND op=?', slug, op)
        if (previous) {
          check(previous.fingerprint === fingerprint, '操作 ID 已被使用', 409)
          return { id: previous.object }
        }
        if (obj.parent) check(decode(row(slug, obj.parent)).type === 'image', '标注必须关联图片')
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
        return { id }
      })
    } catch (err) {
      if (file) { discard(file + '.part'); discard(file) }
      throw err
    }
  }
  function change(slug, id, input, remove) {
    const file = transaction(() => {
      const board = find(slug)
      check(board, '板已失效', 404)
      const old = row(slug, id)
      check(old.revision === input.revision, '对象已在其他设备上修改，请重试', 409)
      if (remove) {
        const cost = get('SELECT sum(cost) AS n FROM objects WHERE board=? AND (id=? OR parent=?)', slug, id, id).n
        adjust(board, -cost)
        run('DELETE FROM objects WHERE board=? AND id=?', slug, id)
        if (old.attachment) run('DELETE FROM attachments WHERE board=? AND id=?', slug, old.attachment)
        return old.attachment
      }
      const obj = JSON.parse(old.data)
      const data = JSON.stringify({ ...obj, ...geometry(input, obj) })
      const delta = Buffer.byteLength(data) - Buffer.byteLength(old.data)
      adjust(board, delta)
      run('UPDATE objects SET data=?,cost=cost+?,revision=revision+1 WHERE id=?', data, delta, id)
    })
    if (file) discard(file)
    return { id }
  }
  function attachment(slug, id) {
    const a = get('SELECT * FROM attachments WHERE board=? AND id=?', slug, id)
    check(a, '附件不存在', 404)
    return { ...a, content: readFileSync(join(files, a.id)) }
  }
  function cleanup() {
    const now = Date.now()
    const stale = all('SELECT id FROM attachments WHERE board IN (SELECT slug FROM boards WHERE expires<=?)', now)
    run('DELETE FROM boards WHERE expires<=?', now)
    for (const a of stale) discard(a.id)
  }
  cleanup()
  for (const name of readdirSync(files)) {
    if (/^[a-f0-9-]{36}(\.part)?$/.test(name) && !get('SELECT id FROM attachments WHERE id=?', name)) discard(name)
  }
  if (!find('desk')) create('desk')
  return { key, create, find, snapshot, add, change, attachment, cleanup, close: () => db.close() }
}
