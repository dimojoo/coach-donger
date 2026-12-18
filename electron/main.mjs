import { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, Menu, nativeImage, protocol, safeStorage, session, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createReadStream, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { copyFile, lstat, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { defaultReplays, openStore, Library } from '../lib/library.mjs'
import { Watcher } from '../lib/watcher.mjs'
import { readRofl } from '../lib/rofl.mjs'
import { isNonRiftMode, normalizeMatch } from '../lib/analysis.mjs'
import { fetchMatch, fetchTimeline, setRiotApiKey, syncSeason } from '../lib/riot.mjs'
import { Jobs } from '../lib/jobs.mjs'
import { findCli, planReviewSamples, prepareReviewPack, providers, visionStatus } from '../lib/vision.mjs'
import { replayStatus } from '../lib/record.mjs'
import {
  bringReplayToFront,
  captureReplayReviewStills,
  closeReplay,
  ensureReplayApiEnabled,
  getReplayPlayback,
  jumpToReplayMoment,
  openReplayForMatch,
  readInstalledPatch,
  recoverGameCfgBackup,
  setLeagueAudioMuted,
  setReplayCamera,
  setReplayPlayback,
  tuckReplayBehind,
  waitForSeekAndFocus
} from '../lib/replay-auto.mjs'
import { LiveRecorder } from '../lib/live-recorder.mjs'
import { openConfig } from '../lib/config.mjs'
import { resolveLeagueInstallDir, setConfiguredLeaguePaths } from '../lib/league-paths.mjs'
import { AppUpdater, parseFeedSpec } from '../lib/updater.mjs'
import { buildOpggVerdicts, OpggService, pairOpggMatch, platformToOpggRegion } from '../lib/opgg.mjs'
import { buildAiClimbBrief, buildClimbProfile, enrichMomentsWithClimb, evaluateMatchAgainstClimb } from '../lib/climb.mjs'
import { connectClient } from '../lib/client.mjs'
import { buildFullGameStateBrief, normalizeTimelineState } from '../lib/gamestate.mjs'

const project = fileURLToPath(new URL('..', import.meta.url))
if (app.isPackaged) app.setName('Coach Donger')
const envCandidates = app.isPackaged
  ? [path.join(path.dirname(process.execPath), '.env'), path.join(app.getPath('userData'), '.env')]
  : [path.join(project, '.env')]
for (const candidate of envCandidates) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate)
    break
  }
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  },
  {
    scheme: 'media',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
  }
])

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4'
}

const legacyDataDirs = [
  path.join(app.getPath('appData'), 'League Coach', 'data'),
  path.join(app.getPath('appData'), 'League of Legends Coach', 'data'),
  path.join(app.getPath('appData'), 'CoachHeimer', 'data'),
  path.join(app.getPath('appData'), 'Coach Heimer', 'data')
]
const existingLegacyData = legacyDataDirs.find(dir => existsSync(dir))
const defaultDataDir = app.isPackaged
  ? (existingLegacyData || path.join(app.getPath('userData'), 'data'))
  : path.join(project, '.data')
const root = path.resolve(process.env.COACH_DATA_DIR || defaultDataDir)
const store = openStore(root)
const { db, save } = store
const cfgStore = openConfig(root, db)
setConfiguredLeaguePaths({
  installDir: cfgStore.config.league.installDir,
  replaysDir: cfgStore.config.league.replaysDir
})
const secretsFile = path.join(root, 'secrets.json')
const secrets = existsSync(secretsFile)
  ? (() => { try { return JSON.parse(readFileSync(secretsFile, 'utf8')) } catch { return { keys: {} } } })()
  : { keys: {} }
secrets.keys ??= {}

function saveSecrets() {
  writeFileSync(secretsFile + '.tmp', JSON.stringify(secrets), { mode: 0o600, flush: true })
  renameSync(secretsFile + '.tmp', secretsFile)
}

function ensureAiSettings() {
  db.ai ??= {}
  if (!Object.hasOwn(providers, db.ai.provider)) db.ai.provider = 'ollama'
  db.ai.models = typeof db.ai.models === 'object' && db.ai.models ? db.ai.models : {}
  for (const [key, info] of Object.entries(providers)) {
    if (typeof db.ai.models[key] !== 'string' || !db.ai.models[key].trim()) {
      db.ai.models[key] = key === 'ollama'
        ? (process.env.OLLAMA_MODEL?.trim() || info.defaultModel)
        : info.defaultModel
    }
  }
  if (typeof db.ai.customUrl !== 'string') db.ai.customUrl = ''
  if (typeof db.ai.cloudConsent !== 'boolean') {
    db.ai.cloudConsent = providers[db.ai.provider]?.local === false
  }
  return db.ai
}

function envApiKey(provider) {
  const map = {
    gemini: process.env.GEMINI_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    custom: process.env.OPENAI_COMPATIBLE_API_KEY,
    riot: process.env.RIOT_API_KEY
  }
  return map[provider]?.trim() || ''
}

function maskKey(key) {
  return key.length <= 6 ? '••••' : '••••' + key.slice(-4)
}

function setApiKey(provider, rawKey) {
  if (provider !== 'riot' && (!Object.hasOwn(providers, provider) || (!providers[provider].needsKey && provider !== 'custom'))) return
  const key = String(rawKey || '').trim()
  if (!key) return
  if (/[\r\n\x00-\x1f]/.test(key) || key.length > 512) {
    throw new Error('Invalid API key format.')
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows credential encryption is unavailable in this session.')
  }
  const enc = safeStorage.encryptString(key).toString('base64')
  secrets.keys[provider] = { enc, hint: maskKey(key) }
  saveSecrets()
}

function clearApiKey(provider) {
  if (secrets.keys[provider]) {
    delete secrets.keys[provider]
    saveSecrets()
  }
}

function readApiKey(provider) {
  const saved = secrets.keys?.[provider]
  if (saved?.enc && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(saved.enc, 'base64'))
    } catch {
      return ''
    }
  }
  return envApiKey(provider)
}

function getAiRuntimeConfig(overrideProvider) {
  const ai = ensureAiSettings()
  const provider = Object.hasOwn(providers, overrideProvider) ? overrideProvider : ai.provider
  const meta = providers[provider]
  return {
    provider,
    cloudConsent: !!ai.cloudConsent,
    model: ai.models[provider] || meta.defaultModel,
    baseUrl: ai.customUrl,
    apiKey: !meta.needsKey && provider !== 'custom' ? '' : readApiKey(provider)
  }
}

function publicAiSettings() {
  const ai = ensureAiSettings()
  const keyHints = {}
  const cliInstalled = {}
  for (const [key, info] of Object.entries(providers)) {
    if (info.cli) {
      cliInstalled[key] = !!findCli(info.cli)
    } else if (info.needsKey || key === 'custom') {
      keyHints[key] = secrets.keys?.[key]?.hint || (envApiKey(key) ? 'From .env' : '')
    }
  }
  return {
    provider: ai.provider,
    cloudConsent: !!ai.cloudConsent,
    models: { ...ai.models },
    customUrl: ai.customUrl,
    keyHints,
    cliInstalled,
    catalog: providers
  }
}

let mainWindow = null
let pollTimer = null
let activeEmbedded = null
let replayStartInFlight = false
let isQuitting = false

async function findLeagueWindowSource() {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 1, height: 1 }
  }).catch(() => [])
  return sources.find(s => /league of legends/i.test(s.name) && !/coach donger/i.test(s.name) && !/^leagueclient/i.test(s.name)) ||
    sources.find(s => /^league/i.test(s.name) && !/coach donger|client/i.test(s.name)) ||
    null
}

async function stopEmbeddedReplay({ forceClose = true } = {}) {
  const cur = activeEmbedded
  activeEmbedded = null
  await setLeagueAudioMuted(false).catch(() => {})
  if (cur?.launchedByUs || forceClose) {
    await closeReplay({ forceReplay: true, closeClient: !!cur?.launchedClientByUs }).catch(() => {})
  }
  if (cur?.restoreCfg) {
    await cur.restoreCfg().catch(() => {})
  } else {
    await recoverGameCfgBackup().catch(() => {})
  }
  notifyWindow()
}

function decodeClientFrames(rawFrames) {
  if (!Array.isArray(rawFrames) || !rawFrames.length) return undefined
  const decoded = []
  for (const item of rawFrames.slice(0, 12)) {
    const dataUrl = typeof item?.dataUrl === 'string' ? item.dataUrl : ''
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
    if (!m || !Number.isFinite(item?.time)) continue
    const buffer = Buffer.from(m[1], 'base64')
    if (buffer.length > 0 && buffer.length <= 1_572_864) {
      decoded.push({
        time: Math.max(0, Number(item.time)),
        kind: typeof item.kind === 'string' ? item.kind.slice(0, 32) : 'highlight',
        buffer
      })
    }
  }
  return decoded.length ? decoded : undefined
}

function notifyWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('coach:updated')
  }
}

const library = new Library({ ...store, onScanProgress: notifyWindow })
const watcher = new Watcher(library)
const jobs = new Jobs({
  ...store,
  root,
  mediaFor: id => library.mediaFor(id),
  aiConfig: () => getAiRuntimeConfig()
})
const liveRecorder = new LiveRecorder({
  ...store,
  root,
  library,
  jobs,
  watcher,
  onChange: notifyWindow
})
const opgg = new OpggService({
  ...store,
  onChange: notifyWindow
})
const updater = new AppUpdater({
  version: app.getVersion(),
  isPackaged: app.isPackaged,
  config: cfgStore.config.updates,
  onChange: notifyWindow,
  onBeforeInstall: async () => {
    if (jobs.state?.status === 'running') throw new Error('Cancel your active job first.')
    await stopEmbeddedReplay({ forceClose: true }).catch(() => {})
    await liveRecorder.stop().catch(() => {})
    await recoverGameCfgBackup().catch(() => {})
  }
})

const meta = () => ({
  watch: watcher.state,
  job: jobs.state,
  recorder: liveRecorder.state,
  update: updater.state,
  embeddedReplay: activeEmbedded ? {
    active: true,
    matchId: activeEmbedded.matchId,
    duration: activeEmbedded.duration,
    muted: !!activeEmbedded.muted,
    playerId: activeEmbedded.playerId
  } : null,
  matchCount: Object.keys(db.matches).length
})
const overview = () => {
  const base = library.overview()
  const opggSnapshot = opgg.getProfileSnapshot()
  const climb = buildClimbProfile({ localGames: base.games, opgg: opggSnapshot })
  const riotKey = readApiKey('riot')
  return {
    ...base,
    hasKey: !!riotKey,
    riotKeyHint: secrets.keys?.riot?.hint || (process.env.RIOT_API_KEY?.trim() ? 'From .env' : ''),
    ai: publicAiSettings(),
    opgg: opggSnapshot,
    climb,
    config: cfgStore.config,
    configPath: cfgStore.configPath,
    detectedInstallDir: resolveLeagueInstallDir(),
    ...meta()
  }
}

function cleanError(err) {
  if (err instanceof SyntaxError) return 'Invalid JSON.'
  if (err?.path || err?.syscall) return 'Could not access a local file.'
  return err?.message || 'Could not complete this action.'
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, payload) => {
    try {
      return { ok: true, data: await fn(payload ?? {}) }
    } catch (err) {
      return { ok: false, error: cleanError(err) }
    }
  })
}

async function importFilePaths(paths) {
  if (!Array.isArray(paths) || !paths.length) throw new Error('Choose at least one .rofl or .json file.')
  let lastId = null
  let imported = 0
  for (const rawPath of paths) {
    if (typeof rawPath !== 'string' || !path.isAbsolute(rawPath) || /^[\\/]{2}/.test(rawPath)) {
      throw new Error('Choose a local file.')
    }
    const info = await lstat(rawPath).catch(() => null)
    if (!info?.isFile()) throw new Error('File not found.')
    let match
    if (/\.rofl$/i.test(rawPath)) {
      if (info.size > 256 * 1024 * 1024) throw new Error('Replay file exceeds the 256 MiB limit.')
      match = await readRofl(rawPath)
      match.playedAt = info.mtimeMs > 0 && info.mtimeMs <= Date.now() ? info.mtimeMs : Date.now()
      if (!db.matches[match.id]?.hasTimeline || (match.hasTimeline && !db.matches[match.id]?.synced)) {
        db.matches[match.id] = { ...match, source: 'replay' }
      }
    } else if (/\.json$/i.test(rawPath)) {
      if (info.size > 24 * 1024 * 1024) throw new Error('Match JSON exceeds the 24 MiB limit.')
      const data = JSON.parse(await readFile(rawPath, 'utf8'))
      match = normalizeMatch(data.match || data, data.timeline)
      if (match.id === 'DEMO_2026') throw new Error('Reserved game ID.')
      library.addRiot(match)
    } else {
      throw new Error('Choose .rofl or .json files.')
    }
    lastId = match.id
    imported++
  }
  save()
  return { id: lastId, count: imported }
}

function registerProtocols() {
  protocol.handle('app', async req => {
    const url = new URL(req.url)
    if (url.hostname !== 'local') return new Response('Forbidden', { status: 403 })
    const p = url.pathname === '/' ? '/index.html' : url.pathname
    let rel = null
    if (p === '/index.html') rel = 'dist/index.html'
    else if (/^\/assets\/(?:splashes\/)?[A-Za-z0-9_-]+\.(jpg|png|svg)$/.test(p)) rel = p.slice(1)
    else if (/^\/[A-Za-z0-9_-]+\.(js|css|woff2|woff|otf)$/.test(p)) rel = 'dist' + p
    if (!rel) return new Response('Not found', { status: 404 })
    const file = path.join(project, rel)
    try {
      const data = await readFile(file)
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })

  protocol.handle('media', async req => {
    const url = new URL(req.url)
    const parts = url.pathname.split('/').filter(Boolean)
    if (url.hostname !== 'clip' || parts.length !== 2) {
      return new Response('Not found', { status: 404 })
    }
    const id = decodeURIComponent(parts[0])
    const key = decodeURIComponent(parts[1])
    const media = library.mediaFor(id).find(m => m.key === key)
    if (!media) return new Response('Clip not found', { status: 404 })

    try {
      const { size } = await stat(media.file)
      const contentType = types[path.extname(media.file).toLowerCase()] || 'application/octet-stream'
      const rangeHeader = req.headers.get('range')
      const makeWebStream = (opts) => {
        const nodeStream = createReadStream(media.file, opts)
        let closed = false
        const cleanup = () => {
          if (!closed) {
            closed = true
            nodeStream.destroy()
          }
        }
        req.signal?.addEventListener('abort', cleanup, { once: true })
        return new ReadableStream({
          start(controller) {
            nodeStream.on('data', chunk => {
              if (closed) return
              try { controller.enqueue(chunk) } catch { cleanup() }
            })
            nodeStream.on('end', () => {
              if (closed) return
              closed = true
              try { controller.close() } catch {}
            })
            nodeStream.on('error', err => {
              if (closed) return
              closed = true
              try { controller.error(err) } catch {}
            })
          },
          cancel() {
            cleanup()
          }
        })
      }

      if (rangeHeader) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader)
        const start = m?.[1] ? Number(m[1]) : m?.[2] ? Math.max(size - Number(m[2]), 0) : 0
        const end = m?.[1] && m?.[2] ? Math.min(Number(m[2]), size - 1) : size - 1
        if (!m || start > end || start >= size) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${size}` }
          })
        }
        return new Response(makeWebStream({ start, end }), {
          status: 206,
          headers: {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': String(end - start + 1),
            'Cache-Control': 'no-store'
          }
        })
      }
      return new Response(makeWebStream(), {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(size),
          'Cache-Control': 'no-store'
        }
      })
    } catch {
      return new Response('Clip unavailable', { status: 404 })
    }
  })
}

function roflFor(id) {
  if (typeof id !== 'string' || !/^[A-Z0-9]+_\d+$/.test(id)) return null
  for (const [file, info] of Object.entries(db.files || {})) {
    if (info?.id === id && existsSync(file)) return file
  }
  const dir = db.directory || defaultReplays
  const fallback = path.join(dir, id.replace('_', '-') + '.rofl')
  return existsSync(fallback) ? fallback : null
}

async function gameDetailWithReplay(id, player) {
  const detail = library.detail(id, Number(player) || undefined)
  if (detail.demo) {
    return {
      ...detail,
      opgg: null,
      replay: { hasRofl: false, fileName: null, installedPatch: '', compatible: false, canOpen: false }
    }
  }
  const roflPath = roflFor(id)
  const installedPatch = readInstalledPatch()
  const compatible = !installedPatch || !detail.patch || installedPatch === detail.patch
  const canOpen = compatible && (!!roflPath || detail.source === 'client')

  const nonRift = /\baram\b|kiwi|\barena\b|\bbrawl\b/i.test(String(detail.queue || ''))
  const opponent = nonRift ? '' : (detail.participants.find(
    p => p.team !== detail.player.team && p.role && p.role === detail.player.role
  )?.champion || '')

  let matchup = null
  if (!nonRift && process.env.COACH_SMOKE_TEST !== '1') {
    matchup = await Promise.race([
      opgg.getMatchup({ champion: detail.player.champion, opponent, role: detail.player.role }),
      new Promise(resolve => setTimeout(() => resolve(null), 4000))
    ]).catch(() => null)
  }
  const profile = opgg.getProfileSnapshot()
  const pairedMatch = pairOpggMatch(profile?.recentMatches, detail, detail.player)
  const extraVerdicts = buildOpggVerdicts({
    pairedMatch,
    matchup,
    player: detail.player,
    duration: detail.duration,
    queue: detail.queue
  })
  const climb = buildClimbProfile({ localGames: library.overview().games, opgg: profile })
  const matchClimb = evaluateMatchAgainstClimb({ detail, pairedMatch, matchup, climb })
  const moments = enrichMomentsWithClimb({ moments: detail.moments, detail, pairedMatch, matchup, climb })
  const climbBrief = buildAiClimbBrief({ detail, pairedMatch, matchup, climb, matchClimb })

  return {
    ...detail,
    moments,
    matchClimb,
    climbBrief,
    tips: [...extraVerdicts, ...detail.tips].slice(0, 6),
    opgg: (pairedMatch || matchup) ? { match: pairedMatch, matchup, profileUrl: profile?.opggUrl || '' } : null,
    replay: {
      hasRofl: !!roflPath,
      fileName: roflPath ? path.basename(roflPath) : null,
      installedPatch,
      compatible,
      canOpen
    }
  }
}

function registerIpc() {
  handle('coach:library', () => overview())
  handle('coach:status', () => meta())
  handle('coach:tools', async data => ({
    vision: await visionStatus(undefined, data?.ai ? {
      provider: data.ai.provider,
      cloudConsent: typeof data.ai.cloudConsent === 'boolean' ? data.ai.cloudConsent : ensureAiSettings().cloudConsent,
      model: data.ai.model,
      baseUrl: data.ai.customUrl,
      apiKey: data.ai.apiKey?.trim() || (data.ai.cleared ? '' : readApiKey(data.ai.provider))
    } : getAiRuntimeConfig()),
    capture: await replayStatus()
  }))
  handle('coach:game', async ({ id, player }) => {
    await Promise.race([
      ensureTimelineState(id),
      new Promise(r => setTimeout(r, 2000))
    ]).catch(() => {})
    return gameDetailWithReplay(id, player)
  })

  handle('coach:pickImportFiles', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import League matches',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'League Replays & Matches', extensions: ['rofl', 'json'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePaths.length) return { canceled: true }
    return { canceled: false, ...(await importFilePaths(result.filePaths)) }
  })

  handle('coach:pickReplayFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select League Replays Folder',
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths.length) return { canceled: true }
    const folder = path.resolve(result.filePaths[0])
    if (!cfgStore.config.league.extraReplayDirs.includes(folder)) {
      cfgStore.config.league.extraReplayDirs = [...cfgStore.config.league.extraReplayDirs, folder]
      cfgStore.syncToDb()
      cfgStore.save()
      save()
    }
    await watcher.poll()
    notifyWindow()
    return { canceled: false, folder, count: Object.keys(db.matches).length }
  })

  handle('coach:pickLeagueDir', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select League of Legends Install Folder',
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths.length) return { canceled: true }
    const folder = path.resolve(result.filePaths[0])
    cfgStore.config.league.installDir = folder
    setConfiguredLeaguePaths({ installDir: folder })
    cfgStore.syncToDb()
    cfgStore.save()
    save()
    await watcher.poll()
    notifyWindow()
    return { canceled: false, folder }
  })

  handle('coach:openConfig', () => {
    cfgStore.save()
    shell.showItemInFolder(cfgStore.configPath)
    return { path: cfgStore.configPath }
  })

  handle('coach:importPaths', ({ paths }) => importFilePaths(paths))

  handle('coach:pickVideoFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose game recording',
      properties: ['openFile'],
      filters: [
        { name: 'Video Recordings', extensions: ['mp4', 'webm'] }
      ]
    })
    if (result.canceled || !result.filePaths.length) return { canceled: true }
    const filePath = result.filePaths[0]
    const info = await stat(filePath)
    return { canceled: false, filePath, name: path.basename(filePath), size: info.size }
  })

  async function ensureTimelineState(id) {
    const match = db.matches[id]
    if (!match || match.timelineState?.frames?.length) return match
    try {
      const client = await connectClient()
      const raw = await client.fetchTimelineById(id)
      const state = normalizeTimelineState(raw)
      if (state) {
        match.timelineState = state
        save()
      }
    } catch {
      // League client closed or timeline unavailable; proceed with existing match events
    }
    return match
  }

  handle('coach:job', async ({ kind, id, player, filePath, offset, key, momentId, fullGame, clientFrames }) => {
    const playerId = Number(player)
    if (kind === 'vision') await ensureTimelineState(id)
    const analysis = kind === 'vision'
      ? await gameDetailWithReplay(id, playerId)
      : library.detail(id, playerId)
    if (analysis.demo) throw new Error('Select a real match first.')
    if (!['cut', 'capture', 'autoCapture', 'vision'].includes(kind)) throw new Error('Unknown job.')
    const parsedFrames = kind === 'vision' ? decodeClientFrames(clientFrames) : undefined
    if ((kind === 'autoCapture' || kind === 'capture' || (kind === 'vision' && !parsedFrames && activeEmbedded && activeEmbedded.matchId !== id)) && activeEmbedded) {
      await stopEmbeddedReplay()
    }
    const state = jobs.start({
      id,
      kind,
      analysis,
      duration: analysis.duration,
      patch: analysis.patch,
      roflPath: roflFor(id),
      momentId: momentId ?? undefined,
      fullGame: !!fullGame,
      filePath: kind === 'cut' ? filePath : undefined,
      mediaKey: key || undefined,
      clientFrames: parsedFrames,
      offset: Number(offset || 0)
    })
    if (kind === 'autoCapture') {
      jobs.done.finally(async () => {
        await watcher.poll().catch(() => {})
        notifyWindow()
      })
    }
    return state
  })

  handle('coach:replayStart', async ({ id, player, startTime }) => {
    if (jobs.state?.status === 'running') throw new Error('Wait for the active background job to finish first.')
    const playerId = Number(player) || undefined
    const analysis = library.detail(id, playerId)
    if (analysis.demo) throw new Error('Select a real match first.')

    if (activeEmbedded && activeEmbedded.matchId !== id) {
      await stopEmbeddedReplay()
    }

    const recCfg = db.settings?.recording || {}
    const status = await replayStatus()
    if (activeEmbedded && activeEmbedded.matchId === id && status.ready) {
      activeEmbedded.playerId = analysis.player.id
      activeEmbedded.player = analysis.player
      if (Number.isFinite(startTime)) {
        await setReplayPlayback({ time: startTime, paused: false, length: analysis.duration })
        await waitForSeekAndFocus(analysis.player, startTime)
      } else {
        await setReplayCamera({ player: analysis.player })
      }
      await tuckReplayBehind()
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus()
      const pb = await getReplayPlayback()
      const src = await findLeagueWindowSource()
      return {
        active: true,
        matchId: id,
        playerId: analysis.player.id,
        muted: !!activeEmbedded.muted,
        sourceFound: !!src,
        ...pb
      }
    }

    replayStartInFlight = true
    let opened
    try {
      opened = await openReplayForMatch({
        matchId: id,
        duration: analysis.duration,
        patch: analysis.patch,
        player: analysis.player,
        roflPath: roflFor(id),
        background: true,
        bgWidth: recCfg.backgroundReplayWidth || 1280,
        bgHeight: recCfg.backgroundReplayHeight || 720,
        muteInCfg: false,
        muteAudio: true,
        tuckOffscreen: false,
        tuckBehind: true
      })
    } finally {
      replayStartInFlight = false
    }

    activeEmbedded = {
      matchId: id,
      duration: analysis.duration,
      playerId: analysis.player.id,
      player: analysis.player,
      wasSeeking: false,
      launchedByUs: !!opened.launchedByUs,
      launchedClientByUs: !!opened.launchedClientByUs,
      restoreCfg: opened.restoreCfg,
      muted: true
    }

    if (isQuitting) {
      await stopEmbeddedReplay({ forceClose: true })
      throw new Error('Coach Donger is closing.')
    }

    if (Number.isFinite(startTime)) {
      await setReplayPlayback({ time: startTime, paused: false, length: analysis.duration }).catch(() => {})
      await waitForSeekAndFocus(analysis.player, startTime).catch(() => {})
    }
    await setReplayCamera({ player: analysis.player }).catch(() => {})
    await tuckReplayBehind().catch(() => {})
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus()

    let src = await findLeagueWindowSource()
    if (!src) {
      await new Promise(r => setTimeout(r, 400))
      src = await findLeagueWindowSource()
    }
    const pb = await getReplayPlayback().catch(() => ({
      time: 0, length: analysis.duration, paused: false, speed: 1, seeking: false
    }))
    notifyWindow()
    return {
      active: true,
      matchId: id,
      playerId: analysis.player.id,
      muted: true,
      sourceFound: !!src,
      ...pb
    }
  })

  handle('coach:replayState', async () => {
    if (!activeEmbedded) return { active: false }
    try {
      const pb = await getReplayPlayback()
      if (!pb.length) {
        await stopEmbeddedReplay({ forceClose: false })
        return { active: false }
      }
      if (activeEmbedded.wasSeeking && !pb.seeking && activeEmbedded.player) {
        setReplayCamera({ player: activeEmbedded.player, cameraAttached: true }).catch(() => {})
      }
      activeEmbedded.wasSeeking = !!pb.seeking
      return {
        active: true,
        matchId: activeEmbedded.matchId,
        playerId: activeEmbedded.playerId,
        muted: !!activeEmbedded.muted,
        ...pb
      }
    } catch {
      await stopEmbeddedReplay({ forceClose: false })
      return { active: false }
    }
  })

  handle('coach:replayControl', async ({ action, time, paused, speed, muted, playerId, id }) => {
    if (!activeEmbedded) throw new Error('Start the embedded replay first.')
    const matchId = id || activeEmbedded.matchId
    if (action === 'tuck') {
      await tuckReplayBehind()
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus()
      return { ok: true }
    }
    if (action === 'popout') {
      await bringReplayToFront()
      return { ok: true }
    }
    if (action === 'mute') {
      const nextMuted = typeof muted === 'boolean' ? muted : !activeEmbedded.muted
      await setLeagueAudioMuted(nextMuted)
      activeEmbedded.muted = nextMuted
      return { muted: nextMuted }
    }
    if (action === 'camera') {
      const analysis = library.detail(matchId, Number(playerId) || undefined)
      await setReplayCamera({ player: analysis.player, cameraAttached: true })
      activeEmbedded.playerId = analysis.player.id
      activeEmbedded.player = analysis.player
      return { playerId: analysis.player.id, champion: analysis.player.champion }
    }
    const current = await getReplayPlayback()
    const patch = { length: current.length || activeEmbedded.duration }
    if (action === 'play') patch.paused = false
    else if (action === 'pause') patch.paused = true
    else if (action === 'toggle') patch.paused = !current.paused
    else if (action === 'seek' && Number.isFinite(time)) patch.time = time
    else if (action === 'step' && Number.isFinite(time)) patch.time = current.time + time
    else if (action === 'speed' && Number.isFinite(speed)) patch.speed = speed
    else {
      if (typeof paused === 'boolean') patch.paused = paused
      if (Number.isFinite(time)) patch.time = time
      if (Number.isFinite(speed)) patch.speed = speed
    }
    const didSeek = patch.time != null
    const next = await setReplayPlayback(patch)
    const activePlayer = activeEmbedded.player || library.detail(matchId, activeEmbedded.playerId).player
    if (didSeek && activePlayer) {
      await waitForSeekAndFocus(activePlayer, next.time).catch(() => {})
    } else if (patch.paused === false && activePlayer) {
      await setReplayCamera({ player: activePlayer, cameraAttached: true }).catch(() => {})
    }
    return {
      active: true,
      matchId: activeEmbedded.matchId,
      playerId: activeEmbedded.playerId,
      muted: !!activeEmbedded.muted,
      ...next
    }
  })

  handle('coach:replayStop', async () => {
    await stopEmbeddedReplay()
    return { active: false }
  })

  handle('coach:replayPlanSamples', ({ id, player }) => {
    const analysis = library.detail(id, Number(player) || undefined)
    const maxDur = Math.max(60, Number(analysis.duration) || 1800)
    return planReviewSamples(
      [{ file: 'replay', start: 0, end: maxDur }],
      analysis.moments || [],
      isNonRiftMode(analysis.queue || ''),
      { fillFallback: false }
    ).map(({ time, kind }) => ({ time, kind }))
  })

  handle('coach:jumpReplay', async ({ id, player, time }) => {
    const analysis = library.detail(id, Number(player) || undefined)
    if (analysis.demo) throw new Error('Select a real match first.')
    return jumpToReplayMoment({
      matchId: id,
      duration: analysis.duration,
      patch: analysis.patch,
      player: analysis.player,
      roflPath: roflFor(id),
      time: Number(time || 0)
    })
  })

  handle('coach:cancel', () => {
    jobs.cancel()
    return meta()
  })

  handle('coach:check', async () => {
    await watcher.poll()
    return overview()
  })

  handle('coach:settings', async data => {
    if (typeof data.auto === 'boolean') cfgStore.config.league.autoDownloadReplays = data.auto
    if (typeof data.includeCasualModes === 'boolean') {
      cfgStore.config.league.includeCasualModes = data.includeCasualModes
    }
    if (typeof data.autoRecord === 'boolean') {
      cfgStore.config.recording.autoRecordLive = data.autoRecord
      liveRecorder.setEnabled(data.autoRecord)
    }
    if (typeof data.deleteRawRecording === 'boolean') {
      cfgStore.config.recording.deleteRawAfterSlicing = data.deleteRawRecording
    }
    if (typeof data.tuckReplayOffscreen === 'boolean') {
      cfgStore.config.recording.tuckReplayOffscreen = data.tuckReplayOffscreen
    }
    if (typeof data.installDir === 'string') {
      cfgStore.config.league.installDir = data.installDir.trim().slice(0, 512)
      setConfiguredLeaguePaths({ installDir: cfgStore.config.league.installDir })
    }
    if (typeof data.replaysDir === 'string') {
      cfgStore.config.league.replaysDir = data.replaysDir.trim().slice(0, 512)
      setConfiguredLeaguePaths({ replaysDir: cfgStore.config.league.replaysDir })
    }
    if ([3, 5, 10].includes(data.keep)) cfgStore.config.league.replayLimit = data.keep
    if (data.updates && typeof data.updates === 'object') {
      const nextFeed = typeof data.updates.feedUrl === 'string'
        ? data.updates.feedUrl.trim().slice(0, 512)
        : cfgStore.config.updates.feedUrl
      if (nextFeed) parseFeedSpec(nextFeed) // validates before saving
      if (typeof data.updates.autoCheck === 'boolean') cfgStore.config.updates.autoCheck = data.updates.autoCheck
      if (typeof data.updates.autoDownload === 'boolean') cfgStore.config.updates.autoDownload = data.updates.autoDownload
      cfgStore.config.updates.feedUrl = nextFeed
      updater.configure(cfgStore.config.updates)
    }
    if (data.ai && typeof data.ai === 'object') {
      if (typeof data.ai.cloudConsent === 'boolean') cfgStore.config.ai.cloudConsent = data.ai.cloudConsent
      const { provider, models, customUrl, apiKeys, clearKeys } = data.ai
      if (Object.hasOwn(providers, provider)) cfgStore.config.ai.provider = provider
      if (models && typeof models === 'object') {
        for (const [k, info] of Object.entries(providers)) {
          if (typeof models[k] === 'string') {
            cfgStore.config.ai.models[k] = models[k].trim().slice(0, 128) || info.defaultModel
          }
        }
      }
      if (typeof customUrl === 'string') cfgStore.config.ai.customUrl = customUrl.trim().slice(0, 512)
      if (Array.isArray(clearKeys)) {
        for (const k of clearKeys) clearApiKey(k)
      }
      if (apiKeys && typeof apiKeys === 'object') {
        for (const [k, v] of Object.entries(apiKeys)) {
          if (typeof v === 'string' && v.trim()) setApiKey(k, v)
        }
      }
    }
    cfgStore.syncToDb()
    cfgStore.save()
    save()
    await jobs.pruneOldVods().catch(() => {})
    if (watcher.running) await watcher.running.catch(() => {})
    await watcher.poll()
    if (data.includeCasualModes && process.env.COACH_SMOKE_TEST !== '1') {
      await opgg.refreshProfile().catch(() => {})
    }
    return overview()
  })

  handle('coach:review', data => {
    const playerId = Number(data.player)
    const player = db.matches[data.id]?.participants?.find(p => p.id === playerId)
    if (!player) throw new Error('Select a player in this game.')
    const reviews = db.reviews[data.id] ??= {}
    const review = reviews[playerId] ??= {}
    if (typeof data.done === 'boolean') review.done = data.done
    if (typeof data.notes === 'string') review.notes = data.notes.slice(0, 5000)
    if (data.focus) db.owner[data.id] = playerId
    save()
    return review
  })

  handle('coach:timeline', async ({ id, player }) => {
    const game = db.matches[id]
    if (!game || !game.participants) throw new Error('Select a saved game.')
    const apiKey = readApiKey('riot')
    const match = normalizeMatch(await fetchMatch(id, apiKey), await fetchTimeline(id, apiKey))
    const who = library.detail(id, Number(player) || undefined).player
    const matchPlayer = match.participants.find(p => p.champion === who.champion && p.team === who.team)
    library.addRiot(match, matchPlayer?.puuid)
    save()
    return library.detail(id)
  })

  handle('coach:sync', async data => {
    if (data.clearRiotKey) {
      clearApiKey('riot')
      setRiotApiKey('')
      return { cleared: true, count: 0, skipped: 0, nextStart: Number(data.start || 0) }
    }
    if (typeof data.riotApiKey === 'string' && data.riotApiKey.trim()) {
      setApiKey('riot', data.riotApiKey.trim())
    }
    const apiKey = readApiKey('riot')
    setRiotApiKey(apiKey)
    const target = Math.max(10, Math.min(200, Number(data.batch || 50)))
    let cursor = Number(data.start || 0)
    let totalImported = 0
    let totalSkipped = 0
    let rateLimited = ''
    while (totalImported + totalSkipped < target && cursor != null) {
      const remaining = Math.min(10, target - (totalImported + totalSkipped))
      try {
        const { matches, puuid, nextStart, skipped } = await syncSeason({
          riotId: data.riotId,
          platform: data.platform,
          from: data.from,
          queue: data.queue,
          start: cursor,
          count: remaining,
          knownIds: Object.values(db.matches).filter(m => m.synced).map(m => m.id),
          apiKey
        })
        const normalized = matches.map(m => normalizeMatch(m))
        for (const match of normalized) library.addRiot(match, puuid)
        db.riotName = data.riotId
        save()
        totalImported += matches.length
        totalSkipped += skipped
        cursor = nextStart
        if (matches.length) notifyWindow()
      } catch (err) {
        if (err?.status === 429 && (totalImported > 0 || totalSkipped > 0)) {
          rateLimited = err.message
          break
        }
        throw err
      }
    }
    return { count: totalImported, nextStart: cursor, skipped: totalSkipped, rateLimited }
  })

  handle('coach:saveClip', async ({ id, key }) => {
    const media = library.mediaFor(id).find(m => m.key === key)
    if (!media) throw new Error('Clip not found.')
    const ext = path.extname(media.file) || '.mp4'
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save highlight clip',
      defaultPath: path.basename(media.file),
      filters: [{ name: 'Video', extensions: [ext.slice(1)] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    await copyFile(media.file, result.filePath)
    return { canceled: false, filePath: result.filePath }
  })

  handle('coach:showClip', ({ id, key }) => {
    const media = library.mediaFor(id).find(m => m.key === key)
    if (!media) throw new Error('Clip not found.')
    shell.showItemInFolder(media.file)
    return { shown: true }
  })

  handle('coach:exportHighlights', async ({ id, content }) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export highlight timestamps',
      defaultPath: `${id}-highlights.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    await writeFile(result.filePath, String(content || ''), 'utf8')
    return { canceled: false, filePath: result.filePath }
  })

  handle('coach:prepareWebPack', async ({ id, player, key, clientFrames }) => {
    if (typeof id !== 'string' || !/^[A-Z0-9]+_\d+$/.test(id)) throw new Error('Select a saved match.')
    const match = await ensureTimelineState(id)
    const analysis = await gameDetailWithReplay(id, Number(player) || undefined)
    if (analysis.demo) throw new Error('Select a real match first.')
    const mediaList = library.mediaFor(id)
    const cutFiles = new Set(db.cuts[id]?.map(c => c.file))
    const chosen = key
      ? mediaList.filter(c => c.key === key).slice(0, 1)
      : mediaList.filter(c => cutFiles.has(c.file))
    let sources = []
    let preCapturedFrames = decodeClientFrames(clientFrames)
    if (preCapturedFrames) {
      sources = []
    } else if (chosen.length) {
      sources = chosen.map(({ file, start, end }) => ({ file, start, end }))
    } else if (!key && analysis.replay?.canOpen) {
      const recCfg = db.settings?.recording || {}
      preCapturedFrames = await captureReplayReviewStills({
        moments: analysis.moments,
        queue: match?.queue || analysis.queue || '',
        duration: analysis.duration,
        patch: analysis.patch,
        player: analysis.player,
        roflPath: roflFor(id),
        matchId: id,
        bgWidth: recCfg.backgroundReplayWidth,
        bgHeight: recCfg.backgroundReplayHeight,
        tuckOffscreen: recCfg.tuckReplayOffscreen !== false
      })
    } else {
      throw new Error('Select a highlight, generate clips, or open a current-patch match with an available replay.')
    }
    const pack = await prepareReviewPack({
      sources,
      ...(preCapturedFrames ? { preCapturedFrames } : {}),
      player: analysis.player,
      moments: analysis.moments,
      queue: match?.queue || analysis.queue || '',
      climbContext: analysis.climbBrief || '',
      gameState: match ? times => buildFullGameStateBrief(match, analysis.player.id, times) : '',
      folder: path.join(root, 'web-packs'),
      matchId: id
    })
    const img = nativeImage.createFromPath(pack.sheetPath)
    if (!img.isEmpty()) clipboard.writeImage(img)
    return { frames: pack.frames, prompt: pack.prompt }
  })

  handle('coach:copyWebPack', ({ id, what, prompt }) => {
    if (what === 'prompt') {
      clipboard.writeText(String(prompt || ''))
      return { copied: 'prompt' }
    }
    if (typeof id !== 'string' || !/^[A-Z0-9]+_\d+$/.test(id)) throw new Error('Select a saved match.')
    const sheetPath = path.join(root, 'web-packs', `${id}-review-sheet.jpg`)
    if (!existsSync(sheetPath)) throw new Error('Generate the web chat pack first.')
    if (what === 'show') {
      shell.showItemInFolder(sheetPath)
      return { shown: true }
    }
    const img = nativeImage.createFromPath(sheetPath)
    if (img.isEmpty()) throw new Error('Could not read the contact sheet image.')
    clipboard.writeImage(img)
    return { copied: 'image' }
  })

  handle('coach:opggRefresh', async ({ riotId, platform }) => {
    if (typeof riotId === 'string' && riotId.includes('#')) {
      db.riotName = riotId.trim()
      save()
    }
    const region = platform ? platformToOpggRegion(platform) : undefined
    const profile = await opgg.refreshProfile({ force: true, riotId, region })
    if (!profile) throw new Error('Could not find that Riot ID on OP.GG. Check Name#TAG and region.')
    return profile
  })

  handle('coach:updateCheck', () => updater.checkForUpdates({ manual: true }))
  handle('coach:updateDownload', () => updater.downloadUpdate())
  handle('coach:updateInstall', () => updater.installUpdate())

  handle('coach:quit', () => {
    if (jobs.state?.status === 'running') throw new Error('Cancel your active job first.')
    app.quit()
    return { quitting: true }
  })

  handle('coach:window', ({ action }) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { maximized: false, focused: false }
    if (action === 'minimize') mainWindow.minimize()
    else if (action === 'toggleMaximize') {
      if (mainWindow.isMaximized()) mainWindow.unmaximize()
      else mainWindow.maximize()
    } else if (action === 'close') {
      if (jobs.state?.status === 'running') throw new Error('Cancel your active job first.')
      mainWindow.close()
    }
    return { maximized: mainWindow.isMaximized(), focused: mainWindow.isFocused() }
  })
}

function createWindow() {
  const smoke = process.env.COACH_SMOKE_TEST === '1'
  const iconPath = path.join(project, 'assets', 'icon.png')
  const winCfg = cfgStore.config.window
  mainWindow = new BrowserWindow({
    width: winCfg.width || 1320,
    height: winCfg.height || 880,
    minWidth: 960,
    minHeight: 680,
    show: !smoke,
    frame: false,
    thickFrame: true,
    title: 'Coach Donger',
    icon: existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#010a13',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(project, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  if (!smoke && winCfg.maximized) mainWindow.maximize()

  let saveWinTimer = null
  const persistWindowBounds = () => {
    if (smoke || !mainWindow || mainWindow.isDestroyed()) return
    cfgStore.config.window.maximized = mainWindow.isMaximized()
    if (!mainWindow.isMaximized()) {
      const [w, h] = mainWindow.getSize()
      if (w >= 960 && h >= 680) {
        cfgStore.config.window.width = w
        cfgStore.config.window.height = h
      }
    }
    clearTimeout(saveWinTimer)
    saveWinTimer = setTimeout(() => { try { cfgStore.save() } catch {} }, 400)
  }

  const sendWindowState = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('coach:window-state', {
        maximized: mainWindow.isMaximized(),
        focused: mainWindow.isFocused()
      })
    }
  }
  mainWindow.on('maximize', () => { sendWindowState(); persistWindowBounds() })
  mainWindow.on('unmaximize', () => { sendWindowState(); persistWindowBounds() })
  mainWindow.on('resize', persistWindowBounds)
  mainWindow.on('focus', sendWindowState)
  mainWindow.on('blur', sendWindowState)

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(?:developer\.riotgames\.com|www\.op\.gg|lolalytics\.com)\//.test(url)) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('app://local/')) event.preventDefault()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  if (smoke) {
    const errors = []
    mainWindow.webContents.on('console-message', (_e, level, message) => {
      if (level >= 3) errors.push(message)
    })
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        await new Promise(r => setTimeout(r, 600))
        const result = await mainWindow.webContents.executeJavaScript(`(async () => {
          const lib = await window.leagueCoach.invoke('coach:library')
          return {
            title: document.title,
            defaultProvider: lib?.data?.ai?.provider,
            libOk: lib?.ok
          }
        })()`)
        console.log('SMOKE_RESULT:' + JSON.stringify({ ...result, errors }))
        app.exit(errors.length || !result.libOk ? 1 : 0)
      } catch (err) {
        console.error('SMOKE_ERROR:', err)
        app.exit(1)
      }
    })
  }

  mainWindow.loadURL('app://local/index.html')
}

const singleLock = app.requestSingleInstanceLock()
if (!singleLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const src = await findLeagueWindowSource()
        if (src) callback({ video: src })
        else callback({})
      } catch {
        callback({})
      }
    }, { useSystemPicker: false })
    registerProtocols()
    registerIpc()
    createWindow()
    const recoveredBackup = await recoverGameCfgBackup().catch(() => false)
    if (recoveredBackup && process.env.COACH_SMOKE_TEST !== '1') {
      await setLeagueAudioMuted(false).catch(() => {})
      await closeReplay({ forceReplay: false }).catch(() => {})
    }
    ensureReplayApiEnabled().catch(() => {})
    jobs.pruneOldVods().catch(() => {})
    if (process.env.COACH_SMOKE_TEST !== '1') {
      liveRecorder.start()
      updater.scheduleAutoCheck()
      // Clean up legacy updater download caches so old installers never pile up on disk
      if (app.isPackaged && process.env.LOCALAPPDATA) {
        for (const stale of ['league-of-legends-coach-updater', 'coachheimer-updater', 'coach-heimer-updater']) {
          rm(path.join(process.env.LOCALAPPDATA, stale), { recursive: true, force: true }).catch(() => {})
        }
      }
    }
    let lastSig = ''
    const pollAndNotify = async () => {
      await watcher.poll()
      await liveRecorder.processPending().catch(() => {})
      if (process.env.COACH_SMOKE_TEST !== '1') {
        opgg.refreshProfile().catch(() => {})
      }
      const sig = `${Object.keys(db.matches).length}|${watcher.state.connected}|${watcher.state.message}|${jobs.state?.status || ''}|${liveRecorder.state?.status || ''}`
      if (sig !== lastSig) {
        lastSig = sig
        notifyWindow()
      }
    }
    await pollAndNotify()
    pollTimer = setInterval(pollAndNotify, 120_000)
    pollTimer.unref()
  })

  app.on('before-quit', e => {
    if (isQuitting) return
    e.preventDefault()
    isQuitting = true
    if (pollTimer) clearInterval(pollTimer)
    updater.stop()
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.hide() } catch {}
    }

    const cleanup = (async () => {
      try { jobs.cancel() } catch {}
      const shouldCheckStaleReplay = !!activeEmbedded || replayStartInFlight ||
        await replayStatus().then(s => !!s?.ready).catch(() => false)
      if (shouldCheckStaleReplay) {
        await stopEmbeddedReplay({ forceClose: !!activeEmbedded || replayStartInFlight }).catch(() => {})
      }
      await liveRecorder.stop().catch(() => {})
    })()

    const forceExit = setTimeout(() => {
      app.exit(0)
    }, 5000)
    forceExit.unref?.()
    cleanup.finally(() => {
      clearTimeout(forceExit)
      app.exit(0)
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
