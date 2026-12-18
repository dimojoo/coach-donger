import https from 'node:https'
import path from 'node:path'
import { mkdir, mkdtemp, open, readdir } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

const unavailable = 'Open a compatible replay in League with EnableReplayApi=1 under [General] in Config/game.cfg.'
const busy = 'A recording is already in progress. Wait for it to finish.'
const changed = 'The open replay changed. Check the match and try again.'
let active = false

// Riot uses a self-signed certificate for this local API. Scope the exception
// to this one address, without a proxy, redirects, credentials or a shared agent.
// https://developer.riotgames.com/docs/lol#game-client-api_replay-api
async function replay(resource, data, signal) {
  signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(5000)
  try {
    return await new Promise((resolve, reject) => {
      const payload = data && JSON.stringify(data)
      const req = https.request({
        hostname: '127.0.0.1', port: 2999, agent: false, rejectUnauthorized: false,
        path: '/replay/' + resource, method: payload ? 'POST' : 'GET',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
      }, res => {
        let body = ''
        res.setEncoding('utf8')
        res.on('error', reject)
        res.on('data', chunk => {
          body += chunk
          if (body.length > 65536) res.destroy(new Error())
        })
        res.on('end', () => {
          if (res.statusCode !== 200 && !(payload && res.statusCode === 204)) return reject()
          try { resolve(payload && !body ? {} : JSON.parse(body)) }
          catch { reject() }
        })
      })
      req.on('error', reject)
      req.end(payload)
    })
  } catch {
    signal?.throwIfAborted()
    throw new Error(data ? 'League could not apply the recording settings. Check the replay and output folder.' : unavailable)
  }
}

async function inspect(signal) {
  const playback = await replay('playback', undefined, signal)
  if (!Number.isFinite(playback?.length) || playback.length <= 0 ||
      !Number.isFinite(playback.time) || typeof playback.paused !== 'boolean') throw new Error(unavailable)
  if (playback.seeking) throw new Error('Wait for the replay to finish seeking.')
  const recording = await replay('recording', undefined, signal)
  if (typeof recording?.recording !== 'boolean') throw new Error(unavailable)
  if (recording.recording) throw new Error(busy)
  return playback
}

export async function replayStatus() {
  if (active) return { ready: false, reason: busy }
  try {
    const { length, time } = await inspect()
    return { ready: true, duration: length, time }
  } catch (error) {
    return { ready: false, reason: error.message }
  }
}

function windows(clips, duration) {
  if (!Array.isArray(clips) || !clips.length) throw new Error('Choose at least one clip.')
  const sorted = clips.map(clip => {
    const { start, end } = clip ?? {}
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= end ||
        start >= duration || end > duration + 15) throw new Error('A clip is outside the replay.')
    return { start, end: Math.min(end, duration) }
  }).sort((a, b) => a.start - b.start)
  const merged = []
  for (const clip of sorted) {
    const last = merged.at(-1)
    if (last && clip.start <= last.end) last.end = Math.max(last.end, clip.end)
    else merged.push(clip)
  }
  return merged
}

function ownedBy(directory, file) {
  if (!directory || typeof file !== 'string' || !path.isAbsolute(file)) return false
  const rel = path.relative(directory, file)
  return rel === '' || (path.basename(rel) === rel && rel !== '..')
}

// League Director supplies a directory, and League picks the actual filename.
// Discover only local regular files inside the new, per-clip directory.
async function outputFile(directory, signal) {
  for (let attempt = 0; attempt < 20; attempt++) {
    signal?.throwIfAborted()
    const files = (await readdir(directory, { withFileTypes: true }))
      .filter(f => f.isFile() && /\.webm$/i.test(f.name))
    if (files.length === 1) {
      const file = path.join(directory, files[0].name)
      const handle = await open(file, 'r')
      try {
        const header = Buffer.alloc(4)
        await handle.read(header)
        if (header.readUInt32BE() === 0x1a45dfa3) return file
      } finally { await handle.close() }
    }
    await wait(250, undefined, { signal })
  }
  throw new Error('League did not write a WebM clip. Check the recording folder and free disk space.')
}

function verifyMatch(file, matchId) {
  if (!matchId || !file) return
  const named = /(?:^|_)([A-Z]{2,3}\d?)-(\d+)_\d+\.webm$/i.exec(path.basename(file))
  if (named && `${named[1]}_${named[2]}`.toUpperCase() !== matchId.toUpperCase())
    throw new Error('League is recording a different match. Open the selected replay.')
}

async function capture({ start, end }, directory, report, signal, matchId, onBeforeClip) {
  // https://github.com/RiotGames/leaguedirector/blob/main/leaguedirector/app.py#L451-L464
  await replay('playback', { paused: false, speed: 1 }, signal)
  if (typeof onBeforeClip === 'function') await onBeforeClip(start).catch(() => {})
  await replay('recording', {
    recording: true, codec: 'webm', startTime: start, endTime: end, framesPerSecond: 30,
    enforceFrameRate: false, replaySpeed: 1, lossless: false, path: directory
  }, signal)
  const deadline = Date.now() + 120_000 + (end - start) * 10_000
  let furthest = start
  let refocused = false
  let postSeekLocked = false
  let lastFocusAt = Date.now()
  while (Date.now() < deadline) {
    await wait(500, undefined, { signal })
    const state = await replay('recording', undefined, signal)
    if (typeof state?.recording !== 'boolean') throw new Error(unavailable)
    if (state.path && !ownedBy(directory, state.path)) throw new Error('Another recording took over.')
    verifyMatch(state.path, matchId)
    if (Number.isFinite(state.currentTime)) {
      furthest = Math.max(furthest, state.currentTime)
      // Seeking to startTime clears League's spectator selectionName back to Directed camera;
      // re-attach right as playback enters the clip window, again after seek settles, and periodically.
      const now = Date.now()
      if (state.recording && typeof onBeforeClip === 'function' && (
        (!refocused && state.currentTime >= start - 1) ||
        (refocused && !postSeekLocked && state.currentTime >= start + 0.8) ||
        (refocused && (now - lastFocusAt) >= 4000)
      )) {
        if (refocused) postSeekLocked = true
        refocused = true
        lastFocusAt = now
        await onBeforeClip(start).catch(() => {})
      }
    }
    if (!state.recording) {
      if (furthest > start && furthest < end - 3) throw new Error('Recording stopped before the clip ended.')
      const file = await outputFile(directory, signal)
      verifyMatch(file, matchId)
      return file
    }
    report(Math.min(0.99, (furthest - start) / (end - start)))
  }
  throw new Error('The recording timed out. Make sure League is still playing the replay.')
}

async function restore(original, directory) {
  const current = await replay('playback')
  if (current?.length !== original.length) return
  const state = await replay('recording')
  if (state?.recording === true && ownedBy(directory, state.path)) {
    await replay('recording', { recording: false })
    if ((await replay('recording'))?.recording !== false) return
  } else if (state?.recording !== false) return
  const { time, paused, speed } = original
  await replay('playback', { time, paused, speed })
}

// index is one-based. progress is the current clip's fraction from 0 through 1.
export async function recordHighlights({ clips, duration, folder, onProgress, signal, matchId, onBeforeClip }) {
  signal?.throwIfAborted()
  if (active) throw new Error(busy)
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || /^[\\/]{2}/.test(folder))
    throw new Error('Choose a local, absolute recording folder.')
  active = true
  let original, directory
  try {
    original = await inspect(signal)
    if (duration != null && (!Number.isFinite(duration) || duration <= 0 || Math.abs(original.length - duration) > 15))
      throw new Error('The open replay length differs from this match. Open the matching replay.')
    const planned = windows(clips, original.length)
    await mkdir(folder, { recursive: true })
    const results = []
    for (const clip of planned) {
      const index = results.length + 1
      const report = progress => onProgress?.({ index, total: planned.length, progress })
      report(0)
      const fresh = await mkdtemp(path.join(folder, `clip-${index}-`))
      const current = await inspect(signal)
      if (current.length !== original.length) throw new Error(changed)
      directory = fresh
      const file = await capture(clip, directory, report, signal, matchId, onBeforeClip)
      results.push({ ...clip, file })
      report(1)
    }
    return results
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Recording cancelled.', 'AbortError')
    if (error.code) throw new Error('Unable to access the recording folder. Check file permissions and disk space.')
    throw error
  } finally {
    // Never stop an unrelated recording, even if cancellation occurs during a POST.
    if (directory) await restore(original, directory).catch(() => {})
    active = false
  }
}
