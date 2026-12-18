import { rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('..', import.meta.url))
const releaseDir = path.join(project, 'release')

if (existsSync(releaseDir)) {
  rmSync(releaseDir, { recursive: true, force: true })
}
