import { build } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('.', import.meta.url))
await mkdir(new URL('dist', import.meta.url), { recursive: true })
await build({
  absWorkingDir: project,
  entryPoints: ['ui/app.jsx'],
  outdir: 'dist',
  bundle: true,
  minify: true,
  loader: { '.woff2': 'file', '.woff': 'file', '.otf': 'file' },
  target: ['chrome130']
})
await copyFile(new URL('ui/index.html', import.meta.url), new URL('dist/index.html', import.meta.url))
