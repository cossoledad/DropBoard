import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { files } from '../server/assets.js'
import { frontend } from './frontend.js'

const [major, minor] = process.versions.node.split('.').map(Number)
if (process.platform !== 'win32' || process.arch !== 'x64' || major < 25 || (major === 25 && minor < 5)) {
  throw new Error('请在 Windows x64 使用 Node.js 25.5 或更高版本打包')
}

async function licenses() {
  const license = join(dirname(process.execPath), 'LICENSE')
  let node
  if (existsSync(license)) node = readFileSync(license, 'utf8')
  else {
    const url = 'https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE'
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
    if (!res.ok) throw new Error('无法读取 ' + url)
    node = await res.text()
  }
  const notices = ['Node.js ' + process.version + '\n' + node]
  for (const name of ['perfect-freehand', 'pixelarticons', 'qrcode', 'dijkstrajs']) {
    const file = name === 'dijkstrajs' ? 'LICENSE.md' : 'LICENSE'
    notices.push(name + '\n' + readFileSync(join('node_modules', name, file), 'utf8'))
  }
  return notices.join('\n\n')
}

mkdirSync('dist', { recursive: true })
const work = mkdtempSync(resolve('dist', 'build-'))
const zip = resolve('dist', 'DropBoard-windows-x64.zip')
try {
  writeFileSync(join(work, 'app.js'), await frontend())
  writeFileSync(join(work, 'Notices.txt'), await licenses())
  await build({ entryPoints: ['server/standalone.js'], bundle: true, platform: 'node',
    format: 'cjs', target: 'node25', outfile: join(work, 'main.cjs') })
  const assets = Object.fromEntries(Object.keys(files).map(name =>
    [name, name === 'app.js' ? name : resolve('web', name)]))
  writeFileSync(join(work, 'sea.json'), JSON.stringify({
    main: 'main.cjs', output: 'DropBoard.exe', disableExperimentalSEAWarning: true, assets
  }))
  execFileSync(process.execPath, ['--build-sea', 'sea.json'], { cwd: work, stdio: 'inherit' })
  execFileSync('tar.exe', ['-a', '-cf', zip, 'DropBoard.exe', 'Notices.txt'], { cwd: work })
  console.log(zip)
} finally {
  rmSync(work, { recursive: true, force: true })
}
