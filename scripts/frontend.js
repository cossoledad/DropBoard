import { build } from 'esbuild'

export async function frontend(development = false) {
  const { outputFiles } = await build({
    entryPoints: ['web/main.ts'], bundle: true, write: false,
    loader: { '.svg': 'text' }, target: 'safari16', sourcemap: development ? 'inline' : false,
    format: 'esm', minify: true
  })
  return outputFiles[0].contents
}
