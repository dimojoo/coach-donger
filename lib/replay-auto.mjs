import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import https from 'node:https'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { connectClient } from './client.mjs'
import { resolveLeagueInstallDir, resolveLeagueLauncher } from './league-paths.mjs'
import { toMp4 } from './media.mjs'
import { recordHighlights, replayStatus } from './record.mjs'

export function leagueInstallDir() {
  return resolveLeagueInstallDir()
}

export function readInstalledPatch(installDir = leagueInstallDir()) {
  try {
    const cfgPath = path.join(installDir, 'Config', 'game.cfg')
    if (!existsSync(cfgPath)) return ''
    const content = readFileSync(cfgPath, 'utf8')
    const m = /^\s*CfgVersion\s*=\s*(\d+\.\d+)/m.exec(content)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

function patchIniSection(raw, section, updates) {
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const lines = raw.split(/\r?\n/)
  const headerRe = new RegExp(`^[ \\t]*\\[${section}\\][ \\t]*$`, 'i')
  const start = lines.findIndex(line => headerRe.test(line))
  const entries = Object.entries(updates)
  if (start === -1) {
    const block = [`[${section}]`, ...entries.map(([k, v]) => `${k}=${v}`)]
    return raw.trimEnd() + eol + eol + block.join(eol) + eol
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^[ \t]*\[[^\]]+\][ \t]*$/.test(lines[i])) {
      end = i
      break
    }
  }
  const seen = new Set()
  for (let i = start + 1; i < end; i++) {
    for (const [k, v] of entries) {
      const re = new RegExp(`^([ \\t]*${k}[ \\t]*=[ \\t]*)[^\\r\\n]*$`, 'i')
      if (re.test(lines[i])) {
        lines[i] = lines[i].replace(re, `$1${v}`)
        seen.add(k)
      }
    }
  }
  const missing = entries.filter(([k]) => !seen.has(k)).map(([k, v]) => `${k}=${v}`)
  if (missing.length) {
    lines.splice(start + 1, 0, ...missing)
  }
  return lines.join(eol)
}

function patchGeneralCfg(raw, updates) {
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const lines = raw.split(/\r?\n/)
  const generalStart = lines.findIndex(line => /^[ \t]*\[General\][ \t]*$/i.test(line))
  const entries = Object.entries(updates)
  if (generalStart === -1) {
    const header = ['[General]', ...entries.map(([k, v]) => `${k}=${v}`)]
    return header.join(eol) + eol + raw
  }
  return patchIniSection(raw, 'General', updates)
}

async function atomicWrite(target, content) {
  const tmp = target + '.coach-tmp'
  await writeFile(tmp, content, 'utf8')
  await rename(tmp, target)
}

export async function recoverGameCfgBackup(installDir = leagueInstallDir()) {
  const cfgPath = path.join(installDir, 'Config', 'game.cfg')
  const bakPath = cfgPath + '.coach-bak'
  if (!existsSync(bakPath)) return false
  try {
    const original = await readFile(bakPath, 'utf8')
    await atomicWrite(cfgPath, original)
    await unlink(bakPath).catch(() => {})
    return true
  } catch {
    return false
  }
}

export async function ensureReplayApiEnabled(installDir = leagueInstallDir()) {
  const cfgPath = path.join(installDir, 'Config', 'game.cfg')
  if (!existsSync(cfgPath)) return { updated: false, found: false }
  const raw = await readFile(cfgPath, 'utf8')
  const next = patchGeneralCfg(raw, { EnableReplayApi: '1' })
  if (next === raw) return { updated: false, found: true }
  await atomicWrite(cfgPath, next)
  return { updated: true, found: true }
}

// Temporarily switch League's game.cfg to a small 1280x720 windowed mode so
// background replay conversion never hijacks fullscreen / ultrawide monitors.
// Always writes a crash-recovery backup and returns a restore() callback.
export async function applyBackgroundReplayCfg(installDir = leagueInstallDir(), { width = 1280, height = 720 } = {}) {
  const cfgPath = path.join(installDir, 'Config', 'game.cfg')
  const bakPath = cfgPath + '.coach-bak'
  if (!existsSync(cfgPath)) return { applied: false, restore: async () => {} }
  const raw = await readFile(cfgPath, 'utf8')
  const baseline = patchGeneralCfg(raw, { EnableReplayApi: '1' })
  if (!existsSync(bakPath)) {
    await atomicWrite(bakPath, baseline)
  }
  const windowed = patchGeneralCfg(baseline, {
    EnableReplayApi: '1',
    WindowMode: '1',
    Width: String(width),
    Height: String(height)
  })
  const silent = patchIniSection(windowed, 'Volume', {
    MasterMute: '1',
    MasterVolume: '0.0000'
  })
  await atomicWrite(cfgPath, silent)
  let restored = false
  return {
    applied: true,
    restore: async () => {
      if (restored) return
      restored = true
      await recoverGameCfgBackup(installDir)
    }
  }
}

// Move the League replay window off-screen (outside every monitor in any
// multi-monitor layout) and behind all other windows without minimizing it
// (DirectX stops presenting frames if minimized).
export async function tuckReplayWindow() {
  if (process.platform !== 'win32') return false
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms;',
    '$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen;',
    '$offX = [Math]::Max(-16000, $vs.Left - 2400);',
    '$offY = [Math]::Max(-16000, $vs.Top - 2400);',
    '$sig = \'[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);\';',
    '$w = Add-Type -MemberDefinition $sig -Name CoachWin -Namespace Win32 -PassThru;',
    'Get-Process -Name "League of Legends" -ErrorAction SilentlyContinue | ForEach-Object {',
    '  if ($_.MainWindowHandle -ne 0) {',
    '    [void]$w::SetWindowPos($_.MainWindowHandle, [IntPtr]1, $offX, $offY, 0, 0, 0x0011)',
    '  }',
    '}'
  ].join(' ')
  return new Promise(resolve => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      windowsHide: true,
      stdio: 'ignore'
    })
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      resolve(false)
    }, 3000)
    child.on('error', () => { clearTimeout(timer); resolve(false) })
    child.on('close', code => { clearTimeout(timer); resolve(code === 0) })
  })
}

function replayApi(endpoint, body, signal) {
  signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(5000)
  const payload = body ? JSON.stringify(body) : undefined
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: '127.0.0.1',
      port: 2999,
      agent: false,
      rejectUnauthorized: false,
      path: endpoint,
      method: payload ? 'POST' : 'GET',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: payload ? {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      } : {}
    }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('error', reject)
      res.on('data', chunk => {
        text += chunk
        if (text.length > 262_144) res.destroy(new Error('Oversized response.'))
      })
      res.on('end', () => {
        if (res.statusCode !== 200 && !(payload && res.statusCode === 204)) {
          return reject(new Error(`Replay API HTTP ${res.statusCode}`))
        }
        try {
          resolve(!text ? {} : JSON.parse(text))
        } catch (err) {
          reject(err)
        }
      })
    })
    req.on('error', reject)
    req.end(payload)
  })
}

export async function focusPlayerCamera(player, signal) {
  if (!player) return false
  try {
    const list = await replayApi('/liveclientdata/playerlist', undefined, signal)
    if (!Array.isArray(list) || !list.length) return false
    const teamCode = player.team === 100 ? 'ORDER' : player.team === 200 ? 'CHAOS' : ''
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const wantChamp = norm(player.champion)
    const wantName = norm(String(player.name || '').split('#')[0])
    const entry = list.find(p => wantName && (norm(p.riotIdGameName) === wantName || norm(p.summonerName?.split('#')[0]) === wantName)) ||
      list.find(p => wantChamp && (norm(p.rawChampionName).endsWith(wantChamp) || norm(p.championName) === wantChamp) && (!teamCode || p.team === teamCode)) ||
      list.find(p => wantChamp && (norm(p.rawChampionName).endsWith(wantChamp) || norm(p.championName) === wantChamp))
    const selectionName = entry?.summonerName || entry?.riotId || entry?.riotIdGameName
    if (!selectionName) return false
    try {
      await replayApi('/replay/render', {
        selectionName,
        cameraAttached: true,
        interfaceReplay: false,
        interfaceTimeline: false,
        interfaceScoreboard: true,
        interfaceMinimap: true,
        interfaceFrames: true
      }, signal)
    } catch {
      await replayApi('/replay/render', { selectionName, cameraAttached: true, interfaceReplay: false }, signal)
    }
    return true
  } catch {
    return false
  }
}

export function launchLeagueClient(installDir = leagueInstallDir(), deps = {}) {
  const findLauncher = deps.resolveLeagueLauncher || resolveLeagueLauncher
  const spawner = deps.spawn || spawn
  const spec = findLauncher(installDir)
  if (!spec) return false
  try {
    const child = spawner(spec.command, spec.args, {
      cwd: spec.cwd,
      detached: true,
      windowsHide: false,
      stdio: 'ignore'
    })
    child.on?.('error', () => {})
    child.unref?.()
    return true
  } catch {
    return false
  }
}

export async function ensureLeagueClientReady({
  installDir = leagueInstallDir(),
  onStage,
  signal,
  timeoutMs = 90_000,
  pollMs = 1500,
  deps = {}
} = {}) {
  const connect = deps.connectClient || connectClient
  const startClient = deps.launchLeagueClient || (dir => launchLeagueClient(dir, deps))

  let needWait = false
  try {
    const client = await connect()
    if (typeof client.ready === 'function') {
      await client.ready()
    }
    return client
  } catch (err) {
    if (err?.code === 'OFFLINE' || !err?.code) {
      onStage?.('Launching League of Legends client automatically…')
      const started = await startClient(installDir)
      if (!started) return null
      needWait = true
    } else {
      // Lockfile exists, client is still finishing startup / sign-in
      needWait = true
    }
  }

  if (!needWait) return null
  onStage?.('Waiting for League client to finish loading…')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await wait(pollMs, undefined, { signal })
    try {
      const client = await connect()
      if (typeof client.ready === 'function') {
        await client.ready()
      }
      return client
    } catch {
      // Still booting or waiting for automatic Riot Client sign-in
    }
  }
  return null
}

export async function openReplayForMatch({
  matchId,
  duration,
  patch,
  player,
  roflPath,
  background = false,
  bgWidth = 1280,
  bgHeight = 720,
  tuckOffscreen = true,
  onStage,
  signal,
  deps = {}
}) {
  const checkStatus = deps.replayStatus || replayStatus
  const connect = deps.connectClient || connectClient
  const enableCfg = deps.ensureReplayApiEnabled || ensureReplayApiEnabled
  const applyBgCfg = deps.applyBackgroundReplayCfg || applyBackgroundReplayCfg
  const tuckWindow = deps.tuckReplayWindow || tuckReplayWindow
  const getPatch = deps.readInstalledPatch || readInstalledPatch
  const focus = deps.focusPlayerCamera || focusPlayerCamera
  const installDir = deps.installDir || leagueInstallDir()

  signal?.throwIfAborted()
  const current = await checkStatus()
  if (current.ready && (!duration || Math.abs(current.duration - duration) <= 15)) {
    onStage?.(`Locking camera on ${player?.champion || 'player'}…`)
    await focus(player, signal)
    return { ...current, launchedByUs: false, restoreCfg: async () => {} }
  }

  const installedPatch = getPatch(installDir)
  if (installedPatch && patch && installedPatch !== patch) {
    throw new Error(`This replay is from Patch ${patch}, while League is on Patch ${installedPatch}. League's engine can only render VODs from current-patch replays.`)
  }

  let restoreCfg = async () => {}
  if (background) {
    onStage?.('Configuring small background replay window…')
    const bg = await applyBgCfg(installDir, { width: bgWidth, height: bgHeight })
    restoreCfg = bg.restore
  } else {
    onStage?.('Enabling League Replay API in Config/game.cfg…')
    await enableCfg(installDir)
  }

  try {
    let launched = false
    const client = await ensureLeagueClientReady({ installDir, onStage, signal, deps })
    if (client) {
      onStage?.('Opening replay in background…')
      try {
        await client.launchReplay(matchId, onStage)
        launched = true
      } catch (err) {
        if (err?.code === 'UNAVAILABLE') throw err
        if (err?.code === 'ACTIVE') throw new Error('Finish your current League match before opening a replay.')
      }
    }

    if (!launched) {
      const gameExe = path.join(installDir, 'Game', 'League of Legends.exe')
      if (roflPath && existsSync(roflPath) && existsSync(gameExe)) {
        onStage?.(`Opening replay ${matchId} in background…`)
        const child = spawn(gameExe, [roflPath], {
          cwd: path.join(installDir, 'Game'),
          detached: true,
          windowsHide: false,
          stdio: 'ignore'
        })
        child.unref()
        launched = true
      }
    }

    if (!launched) {
      throw new Error('Could not launch League of Legends automatically. Confirm League is installed and signed in to Riot Client.')
    }

    onStage?.('Waiting for League background replay engine to load…')
    const deadline = Date.now() + 95_000
    while (Date.now() < deadline) {
      await wait(1200, undefined, { signal })
      if (background && tuckOffscreen) await tuckWindow().catch(() => {})
      const status = await checkStatus()
      if (status.ready) {
        if (duration && Math.abs(status.duration - duration) > 15) {
          throw new Error('A different replay is open in League. Close the open replay window and try again.')
        }
        if (background && tuckOffscreen) await tuckWindow().catch(() => {})
        await wait(1500, undefined, { signal })
        if (background && tuckOffscreen) await tuckWindow().catch(() => {})
        onStage?.(`Locking camera on ${player?.champion || 'player'}…`)
        await focus(player, signal)
        return { ...status, launchedByUs: true, restoreCfg }
      }
    }
    throw new Error('Timed out waiting for the League replay viewer to load. Confirm League finished opening the replay and try again.')
  } catch (err) {
    await restoreCfg().catch(() => {})
    throw err
  }
}

export async function jumpToReplayMoment({
  matchId,
  duration,
  patch,
  player,
  roflPath,
  time,
  signal,
  deps = {}
}) {
  if (!Number.isFinite(time) || time < 0) throw new Error('Invalid replay timestamp.')
  await openReplayForMatch({ matchId, duration, patch, player, roflPath, signal, deps })
  const send = deps.replayApi || replayApi
  await send('/replay/playback', { time: Math.max(0, time), paused: false, speed: 1 }, signal)
  const focus = deps.focusPlayerCamera || focusPlayerCamera
  await focus(player, signal)
  return { jumped: true, time }
}

// Close the replay viewer Coach Donger opened. Never touches a live match:
// requires the Replay API to be serving a replay and a non-game client phase.
export async function closeReplay({ deps = {} } = {}) {
  const checkStatus = deps.replayStatus || replayStatus
  const connect = deps.connectClient || connectClient
  const status = await checkStatus().catch(() => ({ ready: false }))
  if (!status.ready) return false
  try {
    const client = await connect()
    const phase = await client.phase?.()
    if (['InProgress', 'Reconnect', 'GameStart', 'ChampSelect'].includes(phase)) return false
  } catch {
    return false
  }
  await new Promise(resolve => {
    const child = spawn('taskkill', ['/IM', 'League of Legends.exe', '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    child.on('error', resolve)
    child.on('close', resolve)
  })
  return true
}

export async function autoRecordHighlights({
  clips,
  duration,
  patch,
  player,
  roflPath,
  folder,
  matchId,
  bgWidth = 1280,
  bgHeight = 720,
  tuckOffscreen = true,
  onStage,
  onProgress,
  signal,
  deps = {}
}) {
  const opened = await openReplayForMatch({
    matchId, duration, patch, player, roflPath, background: true, bgWidth, bgHeight, tuckOffscreen, onStage, signal, deps
  })
  const record = deps.recordHighlights || recordHighlights
  const convert = deps.toMp4 || toMp4
  const close = deps.closeReplay || closeReplay
  const focus = deps.focusPlayerCamera || focusPlayerCamera
  let recorded
  try {
    recorded = await record({
      clips,
      duration,
      folder,
      matchId,
      onProgress,
      signal,
      onBeforeClip: () => focus(player, signal)
    })
  } finally {
    if (opened?.launchedByUs) {
      onStage?.('Closing background replay & restoring League settings…')
      await close({ deps }).catch(() => {})
      await wait(400).catch(() => {})
    }
    await opened?.restoreCfg?.().catch(() => {})
  }

  const results = []
  try {
    for (const [i, clip] of recorded.entries()) {
      signal?.throwIfAborted()
      const total = recorded.length
      onStage?.(`Converting clip ${i + 1} of ${total} to MP4…`)
      const name = `review-mp4-${String(i + 1).padStart(2, '0')}-${Math.floor(clip.start)}s.mp4`
      const target = path.join(folder, name)
      await convert(clip.file, target, {
        signal,
        seconds: clip.end - clip.start,
        report: p => onProgress?.({ index: i + 1, total, progress: p })
      })
      results.push({ start: clip.start, end: clip.end, file: target })
      await unlink(clip.file).catch(() => {})
      await rmdir(path.dirname(clip.file)).catch(() => {})
    }
  } catch (error) {
    await Promise.allSettled(results.map(r => unlink(r.file)))
    for (const clip of recorded) {
      await unlink(clip.file).catch(() => {})
      await rmdir(path.dirname(clip.file)).catch(() => {})
    }
    throw error
  }
  return results
}
