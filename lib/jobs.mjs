import { copyFile, lstat, mkdir, mkdtemp, open, realpath, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { addAbortSignal } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { cutHighlights, probe } from './media.mjs'
import { recordHighlights } from './record.mjs'
import { autoRecordHighlights, captureReplayReviewStills } from './replay-auto.mjs'
import { reviewVision, visionStatus } from './vision.mjs'
import { buildFullGameStateBrief } from './gamestate.mjs'

const operations = {
  cut: cutHighlights,
  capture: recordHighlights,
  autoCapture: autoRecordHighlights,
  snapshotStills: captureReplayReviewStills,
  vision: reviewVision
}
const maxUpload = 12 * 1024 ** 3
const large = 'Choose a video up to 12 GiB.'
const invalid = 'Choose an MP4 or WebM recording.'
const clamp = n => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0))

function hasVideoHeader(header) {
  return header.length === 12 && (
    header.readUInt32BE() === 0x1a45dfa3 ||
    header.toString('latin1', 4, 8) === 'ftyp'
  )
}

async function validateLocalFile(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || /^[\\/]{2}/.test(filePath)) {
    throw new Error('Choose a local recording.')
  }
  const info = await lstat(filePath).catch(() => null)
  if (!info?.isFile()) throw new Error('Recording not found.')
  if (info.size === 0) throw new Error(invalid)
  if (info.size > maxUpload) throw Object.assign(new Error(large), { status: 413 })
  const handle = await open(filePath, 'r')
  try {
    const header = Buffer.alloc(12)
    const { bytesRead } = await handle.read(header, 0, 12, 0)
    if (bytesRead < 12 || !hasVideoHeader(header)) throw new Error(invalid)
  } finally {
    await handle.close()
  }
}

function validateUpload(req) {
  if (!req?.iterator || !req.headers) throw new Error('A recording is required.')
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (type && !['video/mp4', 'video/webm', 'application/octet-stream'].includes(type))
    throw Object.assign(new Error(invalid), { status: 415 })
  const length = req.headers['content-length']
  if (length != null && (!/^\d+$/.test(length) || Number(length) === 0)) throw new Error(invalid)
  if (Number(length) > maxUpload) throw Object.assign(new Error(large), { status: 413 })
}

// Backpressure comes from writeFile consuming the iterator. Never buffer the
// full recording, even if the browser sends it without a Content-Length.
async function* upload(req, signal, report) {
  const length = Number(req.headers['content-length'])
  let bytes = 0, header = Buffer.alloc(0)
  addAbortSignal(signal, req)
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > maxUpload) throw new Error(large)
    if (header.length < 12) {
      header = Buffer.concat([header, chunk.subarray(0, 12 - header.length)])
      if (header.length === 12 && header.readUInt32BE() !== 0x1a45dfa3 &&
          header.toString('latin1', 4, 8) !== 'ftyp') throw new Error(invalid)
    }
    if (length) report(bytes / length)
    yield chunk
  }
  if (header.length < 12 || (length && bytes !== length)) throw new Error('The video upload was incomplete.')
}

async function removeUpload(file) {
  for (let attempt = 0; ; attempt++) {
    try { return await unlink(file) }
    catch (error) {
      if (error.code === 'ENOENT') return
      if (attempt === 3) throw new Error('The temporary recording could not be removed. Check the clips folder in .data.')
      await wait(100 * (attempt + 1))
    }
  }
}

// Remove only individual, previously indexed outputs in our own job folders.
// A forged database path, symlink or extra file must never extend this scope.
async function discard(root, id, cuts) {
  if (!Array.isArray(cuts)) return
  for (const cut of cuts) {
    const file = cut?.file
    if (typeof file !== 'string' || !path.isAbsolute(file)) continue
    const [job, child, name, ...extra] = path.relative(root, file).split(path.sep)
    if (!job.startsWith(`clips-${id}-`) || extra.length || !child) continue
    const encoded = !name && /^review-[\w-]+\.(?:mp4|webm)$/i.test(child)
    const recorded = name && /^clip-\d+-[\w-]+$/.test(child) && /\.webm$/i.test(name)
    if (!encoded && !recorded) continue
    try {
      if (path.relative(await realpath(file), file) || !(await lstat(file)).isFile()) continue
      await unlink(file)
      if (recorded) await rmdir(path.dirname(file))
      await rmdir(path.join(root, job))
    } catch { /* A playing clip may still be locked, or siblings may remain. */ }
  }
}

function messageFor(error) {
  if (error?.code === 'ENOSPC') return 'Not enough disk space to save the recording.'
  const text = typeof error?.message === 'string' ? error.message : ''
  if (error?.code || text.length > 240 || /[\\/\r\n]/.test(text.replace('Config/game.cfg', '')))
    return 'The local job failed. Check the recording and available disk space.'
  return text || 'The local job could not finish.'
}

export class Jobs {
  state = null
  uploaded = Promise.resolve()
  done = Promise.resolve()

  constructor({ db, save, root, mediaFor, aiConfig, runners = {} }) {
    this.db = db
    this.save = save
    this.root = path.resolve(root)
    this.mediaFor = mediaFor
    this.aiConfig = aiConfig
    this.runners = { ...operations, ...runners }
  }

  async pruneOldVods(limit = this.db.settings?.keep) {
    const keep = Math.max(1, Number(limit) || 10)
    const ids = Object.keys(this.db.cuts || {}).filter(id => Array.isArray(this.db.cuts[id]) && this.db.cuts[id].length > 0)
    if (ids.length <= keep) return 0
    const root = await realpath(this.root).catch(() => this.root)
    const activeId = this.state?.status === 'running' ? this.state.id : null
    const ordered = ids.sort((a, b) => (this.db.matches?.[b]?.playedAt || 0) - (this.db.matches?.[a]?.playedAt || 0))
    const toRemove = ordered.slice(keep).filter(id => id !== activeId)
    let removed = 0
    for (const oldId of toRemove) {
      const oldCuts = this.db.cuts[oldId]
      await discard(root, oldId, oldCuts)
      delete this.db.cuts[oldId]
      removed++
    }
    if (removed > 0) this.save()
    return removed
  }

  cancel() {
    if (this.state?.status === 'running') {
      this.state.message = 'Cancelling…'
      this.controller.abort()
    }
    return this.state
  }

  start({ kind, id, analysis, duration, patch, roflPath, momentId, fullGame = false, offset = 0, req, filePath, mediaKey, clientFrames } = {}) {
    if (this.state?.status === 'running') throw Object.assign(new Error('A job is already running.'), { status: 409 })
    if (typeof kind !== 'string' || !Object.hasOwn(operations, kind) || typeof id !== 'string' || !/^[A-Z0-9]+_\d+$/.test(id) ||
        !Number.isInteger(analysis?.player?.id) || analysis.player.id < 1) throw new Error('Select a match and player.')
    const hasClientFrames = Array.isArray(clientFrames) && clientFrames.length > 0
    let sources
    let targetClips = analysis.clips
    const mergeSingle = kind === 'autoCapture' && momentId != null && !fullGame
    const localCut = kind === 'cut' && typeof filePath === 'string'
    if (kind === 'vision') {
      const media = this.mediaFor(id)
      const files = new Set(this.db.cuts[id]?.map(c => c.file))
      const chosen = mediaKey ? media.filter(c => c.key === mediaKey).slice(0, 1) : media.filter(c => files.has(c.file))
      if (hasClientFrames) {
        sources = []
      } else if (chosen.length) {
        sources = chosen.map(({ file, start, end }) => ({ file, start, end }))
      } else if (!mediaKey && (roflPath || analysis?.replay?.canOpen || analysis?.source === 'client')) {
        sources = []
      } else {
        throw new Error('Select a highlight, generate clips, or open a current-patch match with an available replay.')
      }
    } else {
      if (fullGame && (kind === 'autoCapture' || kind === 'capture')) {
        const totalDur = Number.isFinite(duration) && duration > 0 ? Math.round(duration) : Math.round(analysis.duration || 0)
        if (totalDur > 0) targetClips = [{ start: 0, end: totalDur }]
      } else if (fullGame && kind === 'cut') {
        const gameStart = Math.max(0, -Number(offset || 0))
        const totalDur = Number.isFinite(duration) && duration > 0 ? Math.round(duration) : Math.round(analysis.duration || 3600)
        targetClips = [{ start: gameStart, end: Math.max(gameStart + 1, totalDur) }]
      } else if (mergeSingle) {
        const m = analysis.moments?.find(item => String(item.id) === String(momentId))
        if (!m || !Number.isFinite(m.start) || !Number.isFinite(m.end) || m.end <= m.start) {
          throw new Error('Select a highlight moment to pull.')
        }
        targetClips = [{ start: m.start, end: m.end }]
      }
      if (!Array.isArray(targetClips) || !targetClips.length || targetClips.some(c => !Number.isFinite(c?.start) ||
          !Number.isFinite(c.end) || c.start < 0 || c.end <= c.start)) throw new Error('Invalid highlight times.')
      if ((kind === 'capture' || kind === 'autoCapture') && (!Number.isFinite(duration) || duration <= 0)) {
        throw new Error('Check the match duration.')
      }
      if (kind === 'cut') {
        if (!Number.isFinite(offset)) throw new Error('Check the video offset.')
        if (localCut) {
          if (!filePath.trim() || !path.isAbsolute(filePath) || /^[\\/]{2}/.test(filePath)) {
            throw new Error('Choose a local recording.')
          }
        } else {
          validateUpload(req)
        }
      }
    }

    this.controller = new AbortController()
    const { signal } = this.controller
    const message = {
      cut: localCut ? 'Checking video…' : 'Receiving video…',
      capture: 'Connecting to League…',
      autoCapture: 'Preparing League replay…',
      vision: (sources?.length || hasClientFrames) ? 'Analyzing selected match frames…' : 'Snapshotting key moments from replay…'
    }[kind]
    const state = this.state = { id, kind, status: 'running', message, index: 0,
      total: Math.max(1, sources?.length ?? (hasClientFrames ? clientFrames.length : targetClips.length)), progress: 0 }
    let uploaded = () => {}
    this.uploaded = kind === 'cut' && !localCut ? new Promise(resolve => { uploaded = resolve }) : Promise.resolve()
    const onStage = text => {
      if (!signal.aborted && typeof text === 'string' && text) state.message = text
    }
    const onProgress = ({ index, total, progress }) => {
      if (signal.aborted) return
      if (kind === 'capture' || kind === 'autoCapture') progress = (index - 1 + progress) / total
      if (kind === 'cut' && !localCut) progress = 0.2 + progress * 0.8
      const action = {
        cut: 'Cutting clip',
        capture: 'Recording clip',
        autoCapture: 'Converting replay to MP4',
        vision: 'Writing coaching review'
      }[kind]
      Object.assign(state, { index, total, progress: clamp(progress), message: `${action} · ${index} of ${total}` })
    }
    const options = {
      id, analysis, targetClips, mergeSingle, fullGame: !!fullGame, duration, patch, roflPath,
      offset, req, filePath, localCut, uploaded, sources, clientFrames, signal, onStage, onProgress
    }
    this.done = this.run(options).then(message => {
      Object.assign(state, { status: 'done', message, progress: 1, index: state.total })
    }, error => {
      Object.assign(state, { status: 'error', message: signal.aborted ? 'Cancelled.' : messageFor(error) })
    }).finally(uploaded)
    return state
  }

  commit(table, id, value) {
    const previous = table[id]
    table[id] = value
    try { this.save() }
    catch {
      if (previous === undefined) delete table[id]
      else table[id] = previous
      throw new Error('Could not save the review library. Check available disk space.')
    }
  }

  async run({
    id, analysis, targetClips, mergeSingle, fullGame, duration, patch, roflPath,
    offset, req, filePath, localCut, uploaded, sources, clientFrames, signal, onStage, onProgress
  }) {
    const { player, moments } = analysis
    const clips = targetClips || analysis.clips
    const { kind } = this.state
    if (kind === 'vision') {
      const match = this.db.matches?.[id]
      const runtimeAi = this.aiConfig?.()
      let preCapturedFrames = Array.isArray(clientFrames) && clientFrames.length ? clientFrames : undefined
      if (!sources?.length && !preCapturedFrames) {
        if (runtimeAi) {
          const preCheck = await visionStatus(signal, runtimeAi)
          if (!preCheck.ready) throw new Error(preCheck.reason)
        }
        const recCfg = this.db.settings?.recording || {}
        preCapturedFrames = await this.runners.snapshotStills({
          moments,
          queue: match?.queue || analysis.queue || '',
          duration: duration || analysis.duration,
          patch: patch || analysis.patch,
          player,
          roflPath,
          matchId: id,
          bgWidth: recCfg.backgroundReplayWidth,
          bgHeight: recCfg.backgroundReplayHeight,
          tuckOffscreen: recCfg.tuckReplayOffscreen !== false,
          onStage,
          onProgress,
          signal
        })
        signal.throwIfAborted()
        onStage?.('Sending selected frames to AI reviewer…')
      }
      const visionArgs = {
        sources,
        ...(preCapturedFrames ? { preCapturedFrames } : {}),
        player,
        moments,
        queue: match?.queue || analysis.queue || '',
        ...(analysis.climbBrief ? { climbContext: analysis.climbBrief } : {}),
        ...(match ? { gameState: times => buildFullGameStateBrief(match, player.id, times) } : {}),
        config: runtimeAi,
        signal,
        onProgress
      }
      const ai = await this.runners.vision(visionArgs)
      signal.throwIfAborted()
      const reviews = this.db.reviews[id]
      this.commit(this.db.reviews, id, { ...reviews, [player.id]: { ...reviews?.[player.id], ai } })
      return 'AI coaching review ready.'
    }

    await mkdir(this.root, { recursive: true })
    const root = await realpath(this.root)
    const folder = await mkdtemp(path.join(root, `clips-${id}-`))
    const tempUpload = path.join(folder, 'source.video')
    let cuts = []
    try {
      let sourceFile = filePath
      if (kind === 'cut') {
        if (localCut) {
          await validateLocalFile(filePath)
        } else {
          const stream = upload(req, signal, value => { this.state.progress = 0.2 * clamp(value) })
          await writeFile(tempUpload, stream, { flag: 'wx', signal })
          uploaded()
          this.state.message = 'Checking video…'
          sourceFile = tempUpload
        }
      }
      signal.throwIfAborted()
      const recCfg = this.db.settings?.recording || {}
      if (kind === 'cut' && fullGame && localCut) {
        const ext = /\.webm$/i.test(sourceFile) ? '.webm' : '.mp4'
        const dest = path.join(folder, `review-${id}-full${ext}`)
        this.state.message = 'Saving full-game VOD…'
        await copyFile(sourceFile, dest)
        const info = await probe(dest, signal).catch(() => null)
        const startSec = clips[0]?.start ?? 0
        const endSec = Number.isFinite(info?.duration) && info.duration > 0
          ? Math.round(startSec + info.duration)
          : (clips[0]?.end ?? Math.max(startSec + 1, Math.round(duration || analysis.duration || 1800)))
        cuts = [{ file: dest, start: startSec, end: endSec, fullGame: true }]
      } else {
        const args = kind === 'cut'
          ? { file: sourceFile, offset }
          : kind === 'autoCapture'
            ? {
                duration, patch, player, roflPath, matchId: id, onStage,
                bgWidth: recCfg.backgroundReplayWidth,
                bgHeight: recCfg.backgroundReplayHeight,
                tuckOffscreen: recCfg.tuckReplayOffscreen !== false
              }
            : { duration, matchId: id }
        cuts = await this.runners[kind]({ ...args, clips, folder, signal, onProgress })
        if (fullGame) cuts = cuts.map(c => ({ ...c, fullGame: true }))
      }
      signal.throwIfAborted()
      if (!cuts.length) throw new Error('The video misses all selected moments. Check the offset.')
      const previous = this.db.cuts[id] || []
      if (mergeSingle) {
        const kept = previous.filter(old => !cuts.some(nc =>
          Number.isFinite(old?.start) && Number.isFinite(old?.end) &&
          old.start < nc.end && nc.start < old.end
        ))
        const replaced = previous.filter(old => !kept.includes(old))
        const merged = [...kept, ...cuts].sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
        this.commit(this.db.cuts, id, merged)
        await discard(root, id, replaced)
      } else {
        this.commit(this.db.cuts, id, cuts)
        await discard(root, id, previous)
      }
      await this.pruneOldVods().catch(() => {})
      return fullGame ? 'Full-game VOD ready.' : `${cuts.length} ${cuts.length === 1 ? 'clip' : 'clips'} ready.`
    } catch (error) {
      await discard(root, id, cuts)
      throw error
    } finally {
      if (kind === 'cut' && !localCut) {
        if (!req.readableEnded) req.resume()
        await removeUpload(tempUpload)
      }
      await rmdir(folder).catch(() => {})
    }
  }
}
