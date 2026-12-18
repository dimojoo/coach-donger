import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rcedit } from 'rcedit'

const project = fileURLToPath(new URL('..', import.meta.url))
await import('../build.mjs')

const electronDist = path.join(project, 'node_modules', 'electron', 'dist')
if (!existsSync(path.join(electronDist, 'electron.exe'))) {
  throw new Error('Electron runtime binary not found in node_modules/electron/dist.')
}

const appTitle = 'League of Legends Coach'
const legacyDir = path.join(project, 'release', 'League Coach-win32-x64')
const outDir = path.join(project, 'release', `${appTitle}-win32-x64`)
await rm(legacyDir, { recursive: true, force: true }).catch(() => {})
await rm(outDir, { recursive: true, force: true })
await mkdir(path.dirname(outDir), { recursive: true })

console.log('Copying Electron runtime...')
await cp(electronDist, outDir, { recursive: true })

await rm(path.join(outDir, 'resources', 'default_app.asar'), { force: true })
const exePath = path.join(outDir, `${appTitle}.exe`)
await rename(path.join(outDir, 'electron.exe'), exePath)

const icoPath = path.join(project, 'assets', 'icon.ico')
if (existsSync(icoPath)) {
  console.log('Embedding Windows icon and metadata...')
  await rcedit(exePath, {
    icon: icoPath,
    'version-string': {
      ProductName: appTitle,
      FileDescription: appTitle,
      InternalName: appTitle,
      OriginalFilename: `${appTitle}.exe`
    }
  })
}

const appDir = path.join(outDir, 'resources', 'app')
await mkdir(appDir, { recursive: true })

for (const folder of ['assets', 'dist', 'electron', 'lib']) {
  await cp(path.join(project, folder), path.join(appDir, folder), { recursive: true })
}

const ffmpegSrc = path.join(project, 'node_modules', 'ffmpeg-static')
const ffmpegDst = path.join(appDir, 'node_modules', 'ffmpeg-static')
await mkdir(path.dirname(ffmpegDst), { recursive: true })
await cp(ffmpegSrc, ffmpegDst, { recursive: true })

const pkg = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'))
const runtimePkg = {
  name: 'league-of-legends-coach',
  productName: appTitle,
  version: pkg.version,
  private: true,
  type: 'module',
  main: 'electron/main.mjs'
}
await writeFile(path.join(appDir, 'package.json'), JSON.stringify(runtimePkg, null, 2))

console.log('Packaged standalone executable at:', exePath)
