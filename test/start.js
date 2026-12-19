import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'dropboard-ui-'))
Object.assign(process.env, { PORT: '3789', HOST: '127.0.0.1', DATA_DIR: dir, BOARD_KEY: 'dropboard-local-test' })
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
await import('../server/main.js')
