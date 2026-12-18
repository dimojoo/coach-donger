import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, stat, unlink } from 'node:fs/promises'
import https from 'node:https'
import path from 'node:path'
import { promisify } from 'node:util'
import ffmpeg from 'ffmpeg-static'

const execFileAsync = promisify(execFile)
const MAX_PENDING_AGE_MS = 24 * 3600_000

const ENCODER_CANDIDATES = [
  {
    id: 'h264_nvenc',
    label: 'NVIDIA NVENC (GPU)',
    hardware: true,
    args: ['-c:v', 'h264_nvenc', '-preset', 'p3', '-rc', 'vbr', '-cq', '25', '-b:v', '0']
  },
  {
    id: 'h264_amf',
    label: 'AMD AMF (GPU)',
    hardware: true,
    args: ['-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'cqp', '-qp_i', '25', '-qp_p', '25']
  },
  {
    id: 'h264_qsv',
    label: 'Intel QuickSync (GPU)',
    hardware: true,
    args: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '25']
  },
  {
    id: 'h264_mf',
    label: 'Windows MediaFoundation (GPU)',
    hardware: true,
    args: ['-c:v', 'h264_mf', '-b:v', '6000k']
  },
  {
    id: 'libx264',
    label: 'x264 (CPU)',
    hardware: false,
    args: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-threads', '2']
  }
]

let cachedEncoder = null

export async function detectEncoder(binary = process.env.FFMPEG_PATH || ffmpeg) {
  if (cachedEncoder && !process.env.FFMPEG_PATH) return cachedEncoder
  if (!binary) return ENCODER_CANDIDATES.at(-1)
  for (const candidate of ENCODER_CANDIDATES) {
    try {
      await execFileAsync(binary, [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=black:s=256x256:r=10',
        '-t', '0.1', '-pix_fmt', 'yuv420p',
        ...candidate.args,
        '-f', 'null', '-'
      ], { windowsHide: true, timeout: 5000 })
      cachedEncoder = candidate
      return candidate
    } catch {
      // Try next encoder
    }
  }
  cachedEncoder = ENCODER_CANDIDATES.at(-1)
  return cachedEncoder
}

function localGameApi(endpoint, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: '127.0.0.1',
      port: 2999,
      agent: false,
      rejectUnauthorized: false,
      path: endpoint,
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs)
    }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('error', reject)
      res.on('data', chunk => {
        body += chunk
        if (body.length > 262_144) res.destroy(new Error('Oversized response'))
      })
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`))
        try { resolve(body ? JSON.parse(body) : {}) }
        catch (err) { reject(err) }
      })
    })
    req.on('error', reject)
    req.end()
  })
}

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')

export async function probeLiveGame(api = localGameApi) {
  let stats
  try {
    stats = await api('/liveclientdata/gamestats', 1500)
  } catch {
    return { live: false, isReplay: false }
  }
  if (!Number.isFinite(stats?.gameTime) || stats.gameTime < 0) {
    return { live: false, isReplay: false }
  }
  // Crucial guard: if the Replay API responds 200 on port 2999, League is
  // playing a .rofl replay (not a live match) — never live-record a replay.
  try {
    const pb = await api('/replay/playback', 1000)
    if (Number.isFinite(pb?.length) && pb.length > 0) {
      return { live: false, isReplay: true }
    }
  } catch {
    // Expected 404 during a live game
  }

  let playerName = ''
  let champion = ''
  try {
    const rawName = await api('/liveclientdata/activeplayername', 1200)
    if (typeof rawName === 'string') playerName = rawName
  } catch { /* optional */ }
  try {
    const list = await api('/liveclientdata/playerlist', 1200)
    if (Array.isArray(list) && playerName) {
      const want = norm(playerName.split('#')[0])
      const me = list.find(p =>
        norm(p?.riotIdGameName) === want ||
        norm(p?.summonerName?.split('#')[0]) === want ||
        norm(p?.riotId?.split('#')[0]) === want
      )
      if (me?.championName) champion = me.championName
    }
  } catch { /* optional */ }

  return {
    live: true,
    isReplay: false,
    gameTime: stats.gameTime,
    gameMode: String(stats.gameMode || ''),
    playerName,
    champion
  }
}

// Pair a finished live recording with the corresponding match in db.matches.
export function findMatchForRecording(matches, cuts, rec) {
  if (!rec || !Number.isFinite(rec.startedAt)) return null
  const estimatedStart = rec.startedAt - (Number(rec.startGameTime) || 0) * 1000
  const recChamp = norm(rec.champion)
  const recPlayer = norm(String(rec.playerName || '').split('#')[0])
  const candidates = []

  for (const game of Object.values(matches || {})) {
    if (!game?.id || game.id === 'DEMO_2026') continue
    if (Array.isArray(cuts?.[game.id]) && cuts[game.id].length > 0) continue
    if (!Number.isFinite(game.playedAt) || !Number.isFinite(game.duration)) continue

    // Match start timestamp should be close to our recording's game start.
    const startDeltaMs = Math.abs(game.playedAt - estimatedStart)
    // Some ROFL files without LCU metadata use file mtime (~game end time) as playedAt.
    const endDeltaMs = rec.endedAt ? Math.abs(game.playedAt - rec.endedAt) : Infinity
    const timeDelta = Math.min(startDeltaMs, endDeltaMs)
    if (timeDelta > 15 * 60_000) continue

    let score = 0
    if (timeDelta < 120_000) score += 30
    else if (timeDelta < 5 * 60_000) score += 15
    else score += 5

    if (Number.isFinite(rec.endGameTime) && rec.endGameTime > 30) {
      const durDiff = Math.abs(game.duration - rec.endGameTime)
      if (durDiff <= 45) score += 25
      else if (durDiff <= 150) score += 10
      else if (durDiff > 300) continue
    }

    const parts = Array.isArray(game.participants) ? game.participants : []
    let matchedPlayer = null
    if (recPlayer) {
      matchedPlayer = parts.find(p => norm(String(p?.name || '').split('#')[0]) === recPlayer)
    }
    if (!matchedPlayer && recChamp) {
      matchedPlayer = parts.find(p => norm(p?.champion) === recChamp)
    }
    if (matchedPlayer) {
      score += 35
      if (recChamp && norm(matchedPlayer.champion) === recChamp) score += 20
    } else if (recChamp && parts.length) {
      // Wrong champion roster for this match
      continue
    }

    if (game.hasTimeline) score += 10
    candidates.push({ game, playerId: matchedPlayer?.id, score, timeDelta })
  }

  candidates.sort((a, b) => b.score - a.score || a.timeDelta - b.timeDelta)
  return candidates[0] || null
}

export class LiveRecorder {
  constructor({ db, save, root, library, jobs, watcher, onChange, deps = {} }) {
    this.db = db
    this.save = save
    this.root = path.resolve(root)
    this.captureDir = path.join(this.root, 'live-captures')
    this.library = library
    this.jobs = jobs
    this.watcher = watcher
    this.onChange = onChange
    this.deps = deps

    this.encoder = null
    this.active = null
    this.missCount = 0
    this.timer = null
    this.polling = false
    this.slicing = false
    this.state = {
      enabled: db.settings?.autoRecord !== false,
      status: 'idle',
      encoder: 'Detecting encoder…',
      champion: '',
      startedAt: null,
      pendingCount: (db.pendingRecordings || []).length,
      message: 'Ready to auto-record live matches.'
    }
  }

  get enabled() {
    return this.db.settings?.autoRecord !== false
  }

  get deleteRaw() {
    return this.db.settings?.deleteRawRecording !== false
  }

  async init() {
    this.db.pendingRecordings ??= []
    await this.pruneStalePending()
    const detect = this.deps.detectEncoder || detectEncoder
    this.encoder = await detect()
    this.updateState({
      enabled: this.enabled,
      encoder: this.encoder.label,
      pendingCount: this.db.pendingRecordings.length,
      message: this.enabled
        ? `Ready · ${this.encoder.label}`
        : 'Auto-recording paused.'
    })
  }

  start() {
    if (this.timer) return
    this.init().catch(() => {})
    this.timer = setInterval(() => {
      this.tick().catch(() => {})
    }, 4000)
    this.timer.unref?.()
  }

  async stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.active) {
      await this.finishRecording({ keepPending: true }).catch(() => {})
    }
  }

  setEnabled(enabled) {
    this.updateState({
      enabled,
      message: enabled
        ? (this.active ? this.state.message : `Ready · ${this.encoder?.label || 'GPU capture'}`)
        : 'Auto-recording paused.'
    })
    if (!enabled && this.active) {
      this.finishRecording({ keepPending: true }).catch(() => {})
    }
  }

  updateState(patch) {
    Object.assign(this.state, patch)
    this.onChange?.()
  }

  async pruneStalePending() {
    const list = Array.isArray(this.db.pendingRecordings) ? this.db.pendingRecordings : []
    const now = Date.now()
    const kept = []
    let changed = false
    for (const rec of list) {
      const missing = !rec?.file || !existsSync(rec.file)
      const expired = !Number.isFinite(rec?.endedAt) || (now - rec.endedAt) > MAX_PENDING_AGE_MS
      if (missing || expired) {
        if (rec?.file && existsSync(rec.file)) await unlink(rec.file).catch(() => {})
        changed = true
      } else {
        kept.push(rec)
      }
    }
    if (changed) {
      this.db.pendingRecordings = kept
      this.save()
    }
  }

  async tick() {
    if (this.polling) return
    this.polling = true
    try {
      if (!this.encoder) await this.init()
      const probe = this.deps.probeLiveGame || probeLiveGame
      const live = await probe()

      if (live.live) {
        this.missCount = 0
        if (this.active) {
          this.active.endGameTime = Math.max(this.active.endGameTime, live.gameTime)
          if (!this.active.champion && live.champion) {
            this.active.champion = live.champion
            this.updateState({ champion: live.champion, message: `Recording live match (${live.champion})…` })
          }
          if (!this.active.playerName && live.playerName) {
            this.active.playerName = live.playerName
          }
        } else if (this.enabled && process.platform === 'win32') {
          await this.beginRecording(live)
        }
      } else if (this.active) {
        // Require 2 consecutive misses (~8s) so brief loading stutters don't cut early.
        this.missCount++
        if (this.missCount >= 2) {
          this.missCount = 0
          await this.finishRecording({ keepPending: true })
          await this.watcher?.poll?.().catch(() => {})
        }
      }

      if (!this.active && !this.slicing && this.db.pendingRecordings?.length) {
        await this.processPending()
      }
    } finally {
      this.polling = false
    }
  }

  async beginRecording(live) {
    const binary = process.env.FFMPEG_PATH || ffmpeg
    if (!binary) return
    await mkdir(this.captureDir, { recursive: true })
    const startedAt = Date.now()
    const file = path.join(this.captureDir, `live-${startedAt}.mp4`)
    const enc = this.encoder || ENCODER_CANDIDATES.at(-1)
    const recCfg = this.db.settings?.recording || {}
    const fps = Number.isFinite(recCfg.fps) ? recCfg.fps : 30
    const maxW = Number.isFinite(recCfg.maxWidth) ? recCfg.maxWidth : 1600
    const maxH = Number.isFinite(recCfg.maxHeight) ? recCfg.maxHeight : 900
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'gdigrab', '-framerate', String(fps), '-draw_mouse', '0', '-i', 'desktop',
      '-vf', `scale=w=${maxW}:h=${maxH}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p`,
      ...enc.args,
      '-movflags', '+frag_keyframe+empty_moov',
      file
    ]
    const spawner = this.deps.spawn || spawn
    const child = spawner(binary, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', chunk => { if (stderr.length < 4096) stderr += chunk })

    const session = {
      child,
      file,
      startedAt,
      startGameTime: live.gameTime,
      endGameTime: live.gameTime,
      champion: live.champion || '',
      playerName: live.playerName || '',
      stopping: false,
      exited: null
    }
    session.exited = new Promise(resolve => {
      child.once('close', code => resolve({ code, stderr }))
      child.once('error', err => resolve({ code: -1, stderr: err.message }))
    })
    child.once('close', code => {
      if (this.active === session && !session.stopping) {
        this.active = null
        this.updateState({
          status: code === 0 ? 'idle' : 'error',
          champion: '',
          startedAt: null,
          message: code === 0 ? `Ready · ${enc.label}` : 'Live capture stopped unexpectedly.'
        })
      }
    })

    this.active = session
    this.updateState({
      status: 'recording',
      champion: session.champion,
      startedAt,
      message: session.champion
        ? `Recording live match (${session.champion})…`
        : 'Recording live League match…'
    })
  }

  async finishRecording({ keepPending = true } = {}) {
    const session = this.active
    if (!session) return null
    session.stopping = true
    this.active = null
    this.updateState({ status: 'finalizing', message: 'Finalizing match recording…' })

    try {
      session.child.stdin?.write('q\n')
      session.child.stdin?.end()
    } catch { /* ignore */ }

    const killTimer = setTimeout(() => {
      try { session.child.kill('SIGTERM') } catch { /* ignore */ }
    }, 6000)
    await session.exited
    clearTimeout(killTimer)

    const endedAt = Date.now()
    const info = await stat(session.file).catch(() => null)
    const elapsedSec = (endedAt - session.startedAt) / 1000
    // Ignore tiny recordings (< 15s or < 64 KB, e.g. practice/remake exits)
    if (!keepPending || !info?.isFile() || info.size < 65_536 || elapsedSec < 15) {
      await unlink(session.file).catch(() => {})
      this.updateState({
        status: 'idle',
        champion: '',
        startedAt: null,
        pendingCount: (this.db.pendingRecordings || []).length,
        message: this.enabled ? `Ready · ${this.encoder?.label || 'GPU capture'}` : 'Auto-recording paused.'
      })
      return null
    }

    const entry = {
      file: session.file,
      startedAt: session.startedAt,
      endedAt,
      startGameTime: session.startGameTime,
      endGameTime: Math.max(session.endGameTime, session.startGameTime + elapsedSec),
      offset: -session.startGameTime,
      champion: session.champion,
      playerName: session.playerName
    }
    this.db.pendingRecordings ??= []
    this.db.pendingRecordings.push(entry)
    this.save()
    this.updateState({
      status: 'idle',
      champion: '',
      startedAt: null,
      pendingCount: this.db.pendingRecordings.length,
      message: 'Match recorded · waiting for match data to slice MP4 highlights…'
    })
    return entry
  }

  async processPending() {
    if (this.slicing || this.jobs?.state?.status === 'running') return
    const list = this.db.pendingRecordings
    if (!Array.isArray(list) || !list.length) return
    this.slicing = true
    try {
      await this.pruneStalePending()
      const now = Date.now()
      for (const rec of [...this.db.pendingRecordings]) {
        if (this.jobs?.state?.status === 'running') break
        const found = findMatchForRecording(this.db.matches, this.db.cuts, rec)
        if (!found) continue
        // If match has no timeline yet (stats-only from LCU), wait up to 90s for
        // the .rofl / timeline to land so we get kills/deaths/teamfights too.
        if (!found.game.hasTimeline && (now - rec.endedAt) < 90_000) continue

        const analysis = this.library.detail(found.game.id, found.playerId)
        if (!analysis || analysis.demo) continue

        this.updateState({
          status: 'slicing',
          message: `Saving full-game MP4 VOD for ${analysis.player.champion}…`
        })
        try {
          this.jobs.start({
            kind: 'cut',
            id: found.game.id,
            analysis,
            duration: found.game.duration,
            filePath: rec.file,
            offset: rec.offset,
            fullGame: true
          })
          await this.jobs.done
          if (this.jobs.state?.status === 'done') {
            this.db.pendingRecordings = this.db.pendingRecordings.filter(r => r.file !== rec.file)
            this.save()
            if (this.deleteRaw) await unlink(rec.file).catch(() => {})
          }
        } catch {
          // Will retry on next poll if file still exists
        }
      }
      this.updateState({
        status: 'idle',
        pendingCount: this.db.pendingRecordings.length,
        message: this.db.pendingRecordings.length
          ? 'Waiting for match history to slice recorded highlights…'
          : (this.enabled ? `Ready · ${this.encoder?.label || 'GPU capture'}` : 'Auto-recording paused.')
      })
    } finally {
      this.slicing = false
    }
  }
}
