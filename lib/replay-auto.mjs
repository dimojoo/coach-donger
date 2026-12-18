import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import https from 'node:https'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { connectClient } from './client.mjs'
import { isNonRiftMode } from './gamestate.mjs'
import { resolveLeagueInstallDir, resolveLeagueLauncher } from './league-paths.mjs'
import { frame as extractJpegFrame, toMp4 } from './media.mjs'
import { recordHighlights, replayStatus } from './record.mjs'
import { planReviewSamples } from './vision.mjs'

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
export async function applyBackgroundReplayCfg(installDir = leagueInstallDir(), { width = 1280, height = 720, muteInCfg = true } = {}) {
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
  const finalCfg = muteInCfg
    ? patchIniSection(windowed, 'Volume', { MasterMute: '1', MasterVolume: '0.0000' })
    : windowed
  await atomicWrite(cfgPath, finalCfg)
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

// Keep the windowed League replay on-monitor (preventing DWM off-screen frame
// throttling / black frames) while tucked behind Coach Donger without stealing focus.
export async function tuckReplayBehind({ x = 40, y = 40 } = {}) {
  if (process.platform !== 'win32') return false
  const nx = Math.round(Number.isFinite(x) ? x : 40)
  const ny = Math.round(Number.isFinite(y) ? y : 40)
  const ps = [
    '$sig = \'[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);\';',
    '$w = Add-Type -MemberDefinition $sig -Name CoachBehind -Namespace Win32 -PassThru;',
    'Get-Process -Name "League of Legends" -ErrorAction SilentlyContinue | ForEach-Object {',
    '  if ($_.MainWindowHandle -ne 0) {',
    `    [void]$w::SetWindowPos($_.MainWindowHandle, [IntPtr]1, ${nx}, ${ny}, 0, 0, 0x0011)`,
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

export async function bringReplayToFront() {
  if (process.platform !== 'win32') return false
  const ps = [
    '$sig = \'[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);\';',
    '$w = Add-Type -MemberDefinition $sig -Name CoachFront -Namespace Win32 -PassThru;',
    'Get-Process -Name "League of Legends" -ErrorAction SilentlyContinue | ForEach-Object {',
    '  if ($_.MainWindowHandle -ne 0) {',
    '    [void]$w::SetWindowPos($_.MainWindowHandle, [IntPtr]0, 40, 40, 0, 0, 0x0001);',
    '    [void]$w::SetForegroundWindow($_.MainWindowHandle)',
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

const muteAudioPs = mute => [
  '$code = @"',
  'using System; using System.Diagnostics; using System.Runtime.InteropServices;',
  'public static class CoachAudio {',
  '  [Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"), ComImport] private class MMDeviceEnumerator {}',
  '  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IMMDeviceEnumerator { int EnumAudioEndpoints(int f, int m, out IntPtr p); int GetDefaultAudioEndpoint(int f, int r, out IMMDevice e); }',
  '  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IMMDevice { int Activate(ref Guid i, int c, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }',
  '  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IAudioSessionManager2 { int N1(); int N2(); int GetSessionEnumerator(out IAudioSessionEnumerator s); }',
  '  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IAudioSessionEnumerator { int GetCount(out int c); int GetSession(int i, out IAudioSessionControl2 s); }',
  '  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface IAudioSessionControl2 { int G1(out int a); int G2([MarshalAs(UnmanagedType.LPWStr)] out string a); int G3([MarshalAs(UnmanagedType.LPWStr)] string a, ref Guid b); int G4([MarshalAs(UnmanagedType.LPWStr)] out string a); int G5([MarshalAs(UnmanagedType.LPWStr)] string a, ref Guid b); int G6(out Guid a); int G7(ref Guid a, ref Guid b); int N1(); int N2(); int G8([MarshalAs(UnmanagedType.LPWStr)] out string a); int G9([MarshalAs(UnmanagedType.LPWStr)] out string a); int GetProcessId(out int p); int I1(); int S1(bool o); }',
  '  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface ISimpleAudioVolume { int S1(float l, ref Guid c); int G1(out float l); int SetMute(bool m, ref Guid c); int GetMute(out bool m); }',
  '  public static int SetProcessMute(string name, bool mute) {',
  '    int n = 0; var procs = Process.GetProcessesByName(name); if (procs.Length == 0) return 0;',
  '    var pids = new System.Collections.Generic.HashSet<int>(); foreach (var p in procs) pids.Add(p.Id);',
  '    var en = (IMMDeviceEnumerator)(new MMDeviceEnumerator()); IMMDevice dev;',
  '    if (en.GetDefaultAudioEndpoint(0, 1, out dev) != 0 || dev == null) return 0;',
  '    Guid iid = typeof(IAudioSessionManager2).GUID; object o;',
  '    if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0 || o == null) return 0;',
  '    IAudioSessionEnumerator se; if (((IAudioSessionManager2)o).GetSessionEnumerator(out se) != 0 || se == null) return 0;',
  '    int cnt; se.GetCount(out cnt); Guid ctx = Guid.Empty;',
  '    for (int i = 0; i < cnt; i++) { IAudioSessionControl2 c; int pid; if (se.GetSession(i, out c) == 0 && c != null && c.GetProcessId(out pid) == 0 && pids.Contains(pid)) { var v = c as ISimpleAudioVolume; if (v != null && v.SetMute(mute, ref ctx) == 0) n++; } }',
  '    return n;',
  '  }',
  '}',
  '"@',
  `Add-Type -TypeDefinition $code; [void][CoachAudio]::SetProcessMute("League of Legends", ${mute ? '$true' : '$false'})`
].join('\n')

// Mute or unmute ONLY the League of Legends.exe Windows Volume Mixer session
// via Core Audio (ISimpleAudioVolume), so Riot's cloud PersistedSettings.json
// cannot override it during background replay conversion.
export async function setLeagueAudioMuted(muted) {
  if (process.platform !== 'win32') return false
  return new Promise(resolve => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', muteAudioPs(!!muted)], {
      windowsHide: true,
      stdio: 'ignore'
    })
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      resolve(false)
    }, 4000)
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

export async function focusPlayerCamera(player, signal, deps = {}) {
  if (!player) return false
  const send = deps.replayApi || replayApi
  try {
    const list = await send('/liveclientdata/playerlist', undefined, signal)
    if (!Array.isArray(list) || !list.length) return false
    const teamCode = player.team === 100 ? 'ORDER' : player.team === 200 ? 'CHAOS' : ''
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const wantChamp = norm(player.champion)
    const wantName = norm(String(player.name || '').split('#')[0])
    const entry = list.find(p => wantName && (norm(p.riotIdGameName) === wantName || norm(p.summonerName?.split('#')[0]) === wantName || norm(p.riotId?.split('#')[0]) === wantName)) ||
      list.find(p => wantChamp && (norm(p.rawChampionName).endsWith(wantChamp) || norm(p.championName) === wantChamp) && (!teamCode || p.team === teamCode)) ||
      list.find(p => wantChamp && (norm(p.rawChampionName).endsWith(wantChamp) || norm(p.championName) === wantChamp))
    if (!entry) return false
    // Riot's Replay API rejects "Name#TAG" in /replay/render.selectionName;
    // prioritize tagless riotIdGameName / stripped names first and verify cameraAttached.
    const candidates = [...new Set([
      entry.riotIdGameName,
      entry.summonerName?.split('#')[0],
      entry.riotId?.split('#')[0],
      entry.championName,
      entry.summonerName
    ].map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean))]

    for (const cand of candidates) {
      let res = null
      try {
        res = await send('/replay/render', {
          selectionName: cand,
          cameraAttached: true,
          interfaceReplay: false,
          interfaceTimeline: false,
          interfaceScoreboard: true,
          interfaceMinimap: true,
          interfaceFrames: true
        }, signal)
      } catch {
        res = await send('/replay/render', {
          selectionName: cand,
          cameraAttached: true,
          interfaceReplay: false
        }, signal).catch(() => null)
      }
      const verified = (res && typeof res.cameraAttached === 'boolean')
        ? res
        : await send('/replay/render', undefined, signal).catch(() => null)
      if (verified?.cameraAttached && verified?.selectionName) {
        return true
      }
    }
    return false
  } catch {
    return false
  }
}

export async function waitForSeekAndFocus(player, targetTime, signal, deps = {}) {
  const send = deps.replayApi || replayApi
  const focus = deps.focusPlayerCamera || focusPlayerCamera
  const deadline = Date.now() + 1600
  while (Date.now() < deadline) {
    const pb = await send('/replay/playback', undefined, signal).catch(() => null)
    const closeEnough = targetTime == null || !Number.isFinite(pb?.time) || Math.abs(pb.time - targetTime) <= 3
    if (pb && !pb.seeking && closeEnough) break
    await wait(140, undefined, { signal }).catch(() => {})
  }
  return focus(player, signal, deps)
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
  let launchedClientByUs = false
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
      launchedClientByUs = true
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
      if (launchedClientByUs && client && typeof client === 'object') {
        client._launchedByUs = true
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
  muteInCfg = true,
  muteAudio: muteWindowAudio = background,
  tuckOffscreen = true,
  tuckBehind = false,
  onStage,
  signal,
  deps = {}
}) {
  const checkStatus = deps.replayStatus || replayStatus
  const close = deps.closeReplay || closeReplay
  const connect = deps.connectClient || connectClient
  const enableCfg = deps.ensureReplayApiEnabled || ensureReplayApiEnabled
  const applyBgCfg = deps.applyBackgroundReplayCfg || applyBackgroundReplayCfg
  const tuckWindow = deps.tuckReplayWindow || tuckReplayWindow
  const tuckRear = deps.tuckReplayBehind || tuckReplayBehind
  const muteAudio = deps.setLeagueAudioMuted || setLeagueAudioMuted
  const getPatch = deps.readInstalledPatch || readInstalledPatch
  const focus = deps.focusPlayerCamera || focusPlayerCamera
  const installDir = deps.installDir || leagueInstallDir()

  signal?.throwIfAborted()
  const current = await checkStatus()
  if (current.ready) {
    if (!duration || Math.abs(current.duration - duration) <= 15) {
      onStage?.(`Locking camera on ${player?.champion || 'player'}…`)
      await focus(player, signal)
      return { ...current, launchedByUs: false, restoreCfg: async () => {} }
    }
    onStage?.('Closing previous replay…')
    await close({ forceReplay: false, closeClient: false, deps }).catch(() => {})
    await wait(800, undefined, { signal }).catch(() => {})
  }

  const installedPatch = getPatch(installDir)
  if (installedPatch && patch && installedPatch !== patch) {
    throw new Error(`This replay is from Patch ${patch}, while League is on Patch ${installedPatch}. League's engine can only render VODs from current-patch replays.`)
  }

  let restoreCfg = async () => {}
  if (background) {
    onStage?.('Configuring small background replay window…')
    const bg = await applyBgCfg(installDir, { width: bgWidth, height: bgHeight, muteInCfg })
    restoreCfg = bg.restore
  } else {
    onStage?.('Enabling League Replay API in Config/game.cfg…')
    await enableCfg(installDir)
  }

  const positionWindow = async () => {
    if (!background) return
    if (tuckBehind) await tuckRear().catch(() => {})
    else if (tuckOffscreen) await tuckWindow().catch(() => {})
  }

  try {
    let launched = false
    let launchedClientByUs = false
    const client = await ensureLeagueClientReady({ installDir, onStage, signal, deps })
    if (client) {
      launchedClientByUs = !!client._launchedByUs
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

    onStage?.('Waiting for League replay engine to load…')
    const deadline = Date.now() + 95_000
    while (Date.now() < deadline) {
      await wait(1200, undefined, { signal })
      await positionWindow()
      if (muteWindowAudio) await muteAudio(true).catch(() => {})
      const status = await checkStatus()
      if (status.ready) {
        if (duration && Math.abs(status.duration - duration) > 15) {
          throw new Error('A different replay is open in League. Close the open replay window and try again.')
        }
        await positionWindow()
        if (muteWindowAudio) await muteAudio(true).catch(() => {})
        await wait(1500, undefined, { signal })
        await positionWindow()
        if (muteWindowAudio) await muteAudio(true).catch(() => {})
        onStage?.(`Locking camera on ${player?.champion || 'player'}…`)
        await focus(player, signal)
        return { ...status, launchedByUs: true, launchedClientByUs, restoreCfg }
      }
    }
    throw new Error('Timed out waiting for the League replay viewer to load. Confirm League finished opening the replay and try again.')
  } catch (err) {
    await restoreCfg().catch(() => {})
    throw err
  }
}

export async function getReplayPlayback(signal, deps = {}) {
  const send = deps.replayApi || replayApi
  const pb = await send('/replay/playback', undefined, signal)
  return {
    time: Number.isFinite(pb?.time) ? pb.time : 0,
    length: Number.isFinite(pb?.length) ? pb.length : 0,
    paused: !!pb?.paused,
    speed: Number.isFinite(pb?.speed) ? pb.speed : 1,
    seeking: !!pb?.seeking
  }
}

export async function setReplayPlayback(patch = {}, signal, deps = {}) {
  const send = deps.replayApi || replayApi
  const body = {}
  if (Number.isFinite(patch.time)) {
    const upper = Number.isFinite(patch.length) && patch.length > 0 ? patch.length : 86_400
    body.time = Math.max(0, Math.min(upper, patch.time))
  }
  if (typeof patch.paused === 'boolean') {
    body.paused = patch.paused
  }
  if (Number.isFinite(patch.speed)) {
    body.speed = Math.max(0.25, Math.min(8, Number(patch.speed)))
  }
  if (!Object.keys(body).length) return getReplayPlayback(signal, deps)
  const pb = await send('/replay/playback', body, signal)
  return {
    time: Number.isFinite(pb?.time) ? pb.time : (body.time ?? 0),
    length: Number.isFinite(pb?.length) ? pb.length : (patch.length ?? 0),
    paused: typeof pb?.paused === 'boolean' ? pb.paused : (body.paused ?? false),
    speed: Number.isFinite(pb?.speed) ? pb.speed : (body.speed ?? 1),
    seeking: !!pb?.seeking
  }
}

export async function setReplayCamera({ player, cameraAttached = true } = {}, signal, deps = {}) {
  if (cameraAttached === false) {
    const send = deps.replayApi || replayApi
    await send('/replay/render', { cameraAttached: false, interfaceReplay: false, interfaceTimeline: false }, signal)
    return true
  }
  const focus = deps.focusPlayerCamera || focusPlayerCamera
  const res = await focus(player, signal, deps)
  return res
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
  const target = Math.max(0, time)
  await send('/replay/playback', { time: target, paused: false, speed: 1 }, signal)
  await waitForSeekAndFocus(player, target, signal, deps)
  return { jumped: true, time: target }
}

function taskkill(imageName) {
  return new Promise(resolve => {
    const child = spawn('taskkill', ['/IM', imageName, '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    child.on('error', resolve)
    child.on('close', resolve)
  })
}

// Close the replay viewer Coach Donger opened. Never touches a live match:
// requires a non-game client phase, and when not forced requires Replay API ready.
export async function closeReplay({ forceReplay = false, closeClient = false, deps = {} } = {}) {
  const checkStatus = deps.replayStatus || replayStatus
  const connect = deps.connectClient || connectClient
  if (!forceReplay) {
    const status = await checkStatus().catch(() => ({ ready: false }))
    if (!status.ready) return false
  }
  let phase = 'None'
  try {
    const client = await connect()
    phase = await client.phase?.()
    if (['InProgress', 'Reconnect', 'GameStart', 'ChampSelect'].includes(phase)) return false
  } catch {
    if (!forceReplay) return false
  }
  await taskkill('League of Legends.exe')
  // Wait briefly for the replay executable and port 2999 socket to fully exit
  // before another replay launches right after.
  for (let i = 0; i < 6; i++) {
    await wait(350).catch(() => {})
    const still = await checkStatus().catch(() => ({ ready: false }))
    if (!still?.ready) break
  }
  // Only close the League lobby client if Coach Donger auto-launched it AND user is still idle ('None')
  if (closeClient && phase === 'None') {
    await taskkill('LeagueClientUx.exe')
    await taskkill('LeagueClient.exe')
  }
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
  const muteAudio = deps.setLeagueAudioMuted || setLeagueAudioMuted
  let recorded
  try {
    await muteAudio(true).catch(() => {})
    recorded = await record({
      clips,
      duration,
      folder,
      matchId,
      onProgress,
      signal,
      onBeforeClip: async () => {
        await muteAudio(true).catch(() => {})
        await focus(player, signal)
      }
    })
  } finally {
    // Unmute BEFORE closing League so Windows Volume Mixer restores unmuted
    // state for the user's next real match!
    await muteAudio(false).catch(() => {})
    onStage?.('Closing background replay & restoring League settings…')
    await close({
      forceReplay: true,
      closeClient: !!opened?.launchedClientByUs,
      deps
    }).catch(() => {})
    await wait(400).catch(() => {})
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

// Fast, video-free snapshotter for past games without a saved VOD:
// Seeks directly to the 6-12 key AI review timestamps inside League's background
// replay engine, records a tiny 1.5s micro-burst per cluster (seconds total instead
// of recording a 35-minute MP4), extracts exact 1280px JPEGs, and cleans up.
export async function captureReplayReviewStills({
  moments = [],
  queue = '',
  duration,
  patch,
  player,
  roflPath,
  matchId,
  bgWidth = 1280,
  bgHeight = 720,
  tuckOffscreen = true,
  onStage,
  onProgress,
  signal,
  deps = {}
}) {
  const maxDur = Number.isFinite(duration) && duration > 0 ? duration : 1800
  const nonRift = isNonRiftMode(queue)
  const planned = planReviewSamples(
    [{ file: 'replay', start: 0, end: maxDur }],
    moments,
    nonRift,
    { fillFallback: false }
  )
  if (!planned.length) throw new Error('No timestamps available to sample from this replay.')

  // Group closely-spaced sample times (within 14s) into tiny micro-clips so we seek once per play
  const microClips = []
  for (const item of planned) {
    const t = Math.max(0.5, Math.min(maxDur - 0.5, item.time))
    const prev = microClips.at(-1)
    if (prev && t - prev.start <= 14) {
      prev.end = Math.min(maxDur, Math.max(prev.end, t + 0.9))
      prev.samples.push({ time: t, kind: item.kind })
    } else {
      const start = Math.max(0, t - 0.6)
      const end = Math.min(maxDur, Math.max(start + 1.4, t + 0.9))
      microClips.push({ start, end, samples: [{ time: t, kind: item.kind }] })
    }
  }

  const opened = await openReplayForMatch({
    matchId, duration: maxDur, patch, player, roflPath, background: true, bgWidth, bgHeight, tuckOffscreen, onStage, signal, deps
  })
  const record = deps.recordHighlights || recordHighlights
  const close = deps.closeReplay || closeReplay
  const focus = deps.focusPlayerCamera || focusPlayerCamera
  const muteAudio = deps.setLeagueAudioMuted || setLeagueAudioMuted
  const grabFrame = deps.frame || extractJpegFrame

  const staging = await mkdtemp(path.join(tmpdir(), 'coach-stills-'))
  try {
    let recorded
    try {
      onStage?.(`Snapshotting ${planned.length} key moments from replay (skipping full video)…`)
      await muteAudio(true).catch(() => {})
      recorded = await record({
        clips: microClips.map(({ start, end }) => ({ start, end })),
        duration: maxDur,
        folder: staging,
        matchId,
        signal,
        onProgress: ({ index, total, progress }) => {
          onProgress?.({ index, total, progress: ((index - 1 + progress) / total) * 0.5 })
        },
        onBeforeClip: async () => {
          await muteAudio(true).catch(() => {})
          await focus(player, signal)
        }
      })
    } finally {
      await muteAudio(false).catch(() => {})
      onStage?.('Closing replay & extracting stills for AI…')
      await close({
        forceReplay: true,
        closeClient: !!opened?.launchedClientByUs,
        deps
      }).catch(() => {})
      await wait(300).catch(() => {})
      await opened?.restoreCfg?.().catch(() => {})
    }

    const out = []
    for (const clip of recorded) {
      signal?.throwIfAborted()
      const group = microClips.find(mc => Math.abs(mc.start - clip.start) <= 1.5) ||
        microClips.reduce((best, mc) => !best || Math.abs(mc.start - clip.start) < Math.abs(best.start - clip.start) ? mc : best, null)
      const samplesInGroup = group?.samples?.length ? group.samples : [{ time: (clip.start + clip.end) / 2, kind: 'highlight' }]
      const span = Math.max(0.5, clip.end - clip.start)
      for (const s of samplesInGroup) {
        const pos = Math.max(0, Math.min(span - 0.15, s.time - clip.start))
        try {
          const buffer = await grabFrame(clip.file, pos, signal)
          out.push({ time: s.time, kind: s.kind, buffer })
        } catch {
          try {
            const buffer = await grabFrame(clip.file, Math.max(0, Math.min(span * 0.5, 0.3)), signal)
            out.push({ time: s.time, kind: s.kind, buffer })
          } catch { /* skip unreadable frame */ }
        }
      }
    }
    if (!out.length) throw new Error('Could not extract stills from the replay.')
    return out
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {})
  }
}
