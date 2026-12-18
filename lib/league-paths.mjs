import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

let configuredInstallDir = ''
let configuredReplaysDir = ''

export function setConfiguredLeaguePaths({ installDir, replaysDir } = {}) {
  if (typeof installDir === 'string') configuredInstallDir = installDir.trim()
  if (typeof replaysDir === 'string') configuredReplaysDir = replaysDir.trim()
}

export function parseProductSettingsYaml(content) {
  if (typeof content !== 'string') return ''
  const m = /^\s*product_install_full_path\s*:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(content)
  return m ? m[1].trim() : ''
}

function isLeagueDir(dir) {
  if (!dir || typeof dir !== 'string') return false
  return existsSync(path.join(dir, 'Config', 'game.cfg')) ||
    existsSync(path.join(dir, 'LeagueClient.exe')) ||
    existsSync(path.join(dir, 'lockfile'))
}

export function detectLeagueInstallDir({
  programData = process.env.PROGRAMDATA || 'C:/ProgramData',
  drives = ['C:', 'D:', 'E:', 'F:', 'G:']
} = {}) {
  // 1. Official Riot Games install metadata (works on any drive/folder on Windows)
  const yamlPaths = [
    path.join(programData, 'Riot Games', 'Metadata', 'league_of_legends.live', 'league_of_legends.live.product_settings.yaml'),
    path.join(programData, 'Riot Games', 'Metadata', 'league_of_legends.pbe', 'league_of_legends.pbe.product_settings.yaml')
  ]
  for (const yamlFile of yamlPaths) {
    try {
      if (!existsSync(yamlFile)) continue
      const found = parseProductSettingsYaml(readFileSync(yamlFile, 'utf8'))
      if (found && isLeagueDir(found)) return found
    } catch { /* ignore */ }
  }

  // 2. Scan common Windows drive roots
  for (const drive of drives) {
    const candidate = path.join(drive + path.sep, 'Riot Games', 'League of Legends')
    if (isLeagueDir(candidate)) return candidate
  }

  return 'C:/Riot Games/League of Legends'
}

export function resolveLeagueInstallDir(overrideDir) {
  if (process.env.LEAGUE_INSTALL_DIR?.trim()) return process.env.LEAGUE_INSTALL_DIR.trim()
  if (typeof overrideDir === 'string' && overrideDir.trim()) return overrideDir.trim()
  if (configuredInstallDir) return configuredInstallDir
  return detectLeagueInstallDir()
}

export function detectReplayDirs(overrideDir) {
  const dirs = []
  const add = d => {
    if (!d || typeof d !== 'string') return
    const resolved = path.resolve(d)
    if (!dirs.includes(resolved)) dirs.push(resolved)
  }
  if (process.env.REPLAY_DIR?.trim()) add(process.env.REPLAY_DIR.trim())
  if (typeof overrideDir === 'string' && overrideDir.trim()) add(overrideDir.trim())
  if (configuredReplaysDir) add(configuredReplaysDir)

  const home = homedir()
  add(path.join(home, 'Documents', 'League of Legends', 'Replays'))

  // Windows 11 OneDrive Documents redirection support
  const oneDriveCandidates = [
    process.env.OneDrive,
    process.env.OneDriveConsumer,
    path.join(home, 'OneDrive')
  ].filter(Boolean)
  for (const od of oneDriveCandidates) {
    const candidate = path.join(od, 'Documents', 'League of Legends', 'Replays')
    if (existsSync(candidate)) add(candidate)
  }
  return dirs
}
