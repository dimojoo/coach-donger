import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, realpath, unlink } from 'node:fs/promises'
import path from 'node:path'
import { defaultReplays } from './library.mjs'
import { connectClient } from './client.mjs'
import { normalizeTimeline } from './analysis.mjs'
import { normalizeTimelineState } from './gamestate.mjs'

// The client supplies actual locations for many kills. Match IDs alone
// cannot guarantee the participant numbering is the same in both sources.
export function clientEvents(match, raw) {
  const events = normalizeTimeline({info:raw?.info || raw})
  if (events.some(e=>e.time>match.duration) || !match.participants.every(p=>
    events.filter(e=>e.killer===p.id).length===p.kills &&
    events.filter(e=>e.victim===p.id).length===p.deaths &&
    events.filter(e=>e.assists.includes(p.id)).length===p.assists
  )) throw new Error('Timeline does not match the scoreboard.')
  return events
}

const hour = 3600_000
const wait = [90_000, 5 * 60_000, 30 * 60_000, 2 * hour]
const equalPath = (a, b) => path.relative(a,b) === ''
function local(dir) {
  return typeof dir === 'string' && path.isAbsolute(dir) && !/^[\\/]{2}/.test(dir)
}
function target(dir, id) {
  if (!local(dir) || !/^[A-Z0-9]{2,5}_\d{1,20}$/.test(id)) throw new Error('Unsupported replay folder or game ID.')
  return path.join(dir, id.replace('_','-') + '.rofl')
}
async function fileInfo(file) {
  try { return await lstat(file) } catch (e) { if (e.code === 'ENOENT') return null; throw e }
}

async function fingerprint(dir,id) {
  const file = target(dir,id)
  const stat = await fileInfo(file)
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 256 * 1024 * 1024) return null
  if (!equalPath(await realpath(dir), dir) || !equalPath(await realpath(file), file)) return null
  const sha = createHash('sha256')
  for await (const chunk of createReadStream(file)) sha.update(chunk)
  return {digest:sha.digest('hex'), size:stat.size, mtimeMs:stat.mtimeMs, birthtimeMs:stat.birthtimeMs}
}

export class Watcher {
  constructor(library, connect = connectClient) {
    this.lib = library
    this.connect = connect
    this.db = library.db
    this.tracking = this.db.tracking
    this.nextCheck = new Map()
    this.fullHistory = []
    this.lastHistorySync = 0
    this.lastIncludeCasual = null
    this.state = {connected:false, message:'Checking League…'}
  }

  poll() {
    // A click on Refresh and the periodic timer must not race each other.
    return this.running ??= this.tick().catch(e=>{
      this.state.message = e.code ? 'Could not access the replay folder. Check its permissions.' : e.message
    }).finally(()=>{this.running = null})
  }

  async tick() {
    const {db,tracking,lib} = this
    const now = Date.now()
    let client, snapshot, reason
    try {
      client = await this.connect()
      snapshot = await client.snapshot()
    } catch (e) {
      reason = e.code === 'OFFLINE' ? 'Waiting for the League client.' : e.message
    }
    const dir = local(snapshot?.replayDir) ? path.resolve(snapshot.replayDir) : path.resolve(defaultReplays)
    if (snapshot?.player) {
      const account = snapshot.player
      if (account.name !== db.account?.name || account.puuid !== db.account?.puuid ||
          (account.profileIconId != null && account.profileIconId !== db.account?.profileIconId) ||
          db.directory !== dir) {
        db.account = { ...db.account, ...account }
        db.directory = dir
        lib.save()
      }
    }
    this.state = {
      connected: !!snapshot,
      phase: snapshot?.phase,
      checked: now,
      message: reason || (db.settings.auto ? 'Watching for new games.' : 'On-demand VOD mode (replays load only when you click a game).')
    }
    if (snapshot && !snapshot.player) {
      this.state.message = 'Paused during matchmaking and play.'
      return
    }
    const includeCasual = !!db.settings?.includeCasualModes
    if (this.lastIncludeCasual !== includeCasual) {
      this.lastIncludeCasual = includeCasual
      this.lastHistorySync = 0
    }
    const isRankedQueue = q => q === 'Ranked Solo/Duo' || q === 'Ranked Flex'
    const eligibleGames = (snapshot?.games || []).filter(g => includeCasual || !g.queue || isRankedQueue(g.queue))
    const history = eligibleGames.slice(0, db.settings.keep)
    await lib.scan([defaultReplays, db.directory, ...Object.values(tracking.requests).map(r=>r.dir)])

    // Link a file to a request only after a valid, stable replay has appeared.
    // Never claim a preexisting file, even when League reports it as downloaded.
    for (const [id,r] of Object.entries(tracking.requests)) {
      const file = target(r.dir,id)
      const cached = db.files[file]
      if (r.accepted && cached?.id===id && cached.mtimeMs >= r.accepted-5000 && cached.mtimeMs <= r.accepted+hour) {
        const fp = await fingerprint(r.dir,id)
        if (fp && fp.size === cached.size && fp.mtimeMs === cached.mtimeMs && fp.birthtimeMs >= r.accepted-5000) {
          tracking.managed[id] = {dir:r.dir,playedAt:r.playedAt,...fp}
        }
        delete tracking.requests[id]
        lib.save()
      } else if (now-r.last > 24*hour) {
        delete tracking.requests[id]
        lib.save()
      }
    }

    if (!snapshot) return
    const missing = []
    let changed = false
    this.state.recentIds = history.map(game=>game.id)
    let fetched = 0
    for (const game of history) {
      const {id,playedAt,queue} = game
      let match = db.matches[id]
      if (!match && client?.fetchGame) {
        try {
          match = db.matches[id] = await client.fetchGame(id)
          changed = true
        } catch (e) {
          if (e.code === 'ACTIVE' || e.code === 'OFFLINE') break
        }
      }
      if (match && playedAt && (!match.dated || (!match.synced && queue && match.queue!==queue))) {
        Object.assign(match,{playedAt,queue:queue || match.queue,dated:true})
        changed = true
      }
      if (match?.participants && client.timeline && (!match.clientTimeline || !match.timelineState) && fetched<6 &&
          (this.nextCheck.get(id) || 0)<=now) {
        this.nextCheck.set(id,now+hour)
        fetched++
        try {
          const rawTimeline = await client.timeline(id)
          const timelineState = normalizeTimelineState(rawTimeline)
          if (!match.clientTimeline) {
            const events = clientEvents(match, rawTimeline)
            Object.assign(match, { events, hasTimeline: true, clientTimeline: true })
          }
          if (timelineState) match.timelineState = timelineState
          this.nextCheck.delete(id)
          changed = true
        } catch (e) {
          if (e.code==='ACTIVE'||e.code==='OFFLINE') break
          // Leave a verified local timeline intact when the client has none.
        }
      }
      if (db.settings.auto && local(snapshot.replayDir)) {
        if (tracking.retired[id] || tracking.managed[id] || await fileInfo(target(dir,id))) continue
        missing.push(game)
      }
    }
    // Backfill older match history summaries (stats only — never downloads replays)
    if (client?.fetchHistory && client?.fetchGame) {
      if (!this.fullHistory.length || now - this.lastHistorySync > 10 * 60_000) {
        try {
          this.fullHistory = await client.fetchHistory(100)
          this.lastHistorySync = now
        } catch {
          // Keep any previously cached history list if LCU is busy.
        }
      }
      let backfilled = 0
      for (const game of this.fullHistory) {
        if (backfilled >= 25) break
        if (!includeCasual && game.queue && !isRankedQueue(game.queue)) continue
        if (db.matches[game.id]) continue
        try {
          db.matches[game.id] = await client.fetchGame(game.id)
          changed = true
          backfilled++
        } catch (e) {
          if (e.code === 'ACTIVE' || e.code === 'OFFLINE') break
        }
      }
    }
    if (changed) lib.save()

    // Never auto-download or rotate .rofl replays unless the user opted in.
    if (!db.settings.auto) {
      this.state.missing = 0
      return
    }
    if (!local(snapshot.replayDir)) {
      this.state.message = 'Set a local Replays folder in League to enable downloads.'
      return
    }
    // Only prune while the client is idle and we know the exact folder.
    // The summary is durable before the source file can be removed.
    await this.rotate(dir)
    this.state.missing = missing.length
    tracking.attempts = tracking.attempts.filter(t=>now-t<hour)
    if (missing.length && tracking.attempts.length>=10) {
      this.state.message = 'Hourly replay limit reached. The queue will resume automatically.'
      return
    }
    for (const game of missing) {
      const {id,playedAt,queue} = game
      const prior = tracking.requests[id]
      if (prior && now-prior.last < wait[Math.min(wait.length-1,prior.count-1)]) continue
      if (!db.settings.auto) return
      // One request per tick with persisted backoff, including across restarts.
      const entry = {dir,playedAt,queue,count:(prior?.count||0)+1,last:now,accepted:prior?.dir===dir ? prior.accepted : undefined}
      tracking.requests[id] = entry
      tracking.attempts.push(now)
      lib.save()
      try {
        const result = await client.download(id)
        if (result.state === 'requested') {
          entry.accepted = now
          this.state.message = 'Downloading ' + id + ' through League.'
        } else {
          tracking.attempts.pop()
          if (result.state === 'unavailable') {
            entry.count = wait.length
            this.state.message = 'League has no compatible replay for ' + id + '.'
          } else this.state.message = 'Waiting for League to finish saving the replay.'
        }
      } catch(e) {
        if (e.code === 'PENDING') {
          tracking.attempts.pop()
          entry.last = now - wait[0] + 15_000
          entry.count = 1
        }
        this.state.message = e.message
      } finally { lib.save() }
      return
    }
    if (missing.length) this.state.message = 'Waiting for League. ' + missing.length + ' replay(s) pending or unavailable.'
  }

  async rotate(dir) {
    const {tracking,db,lib} = this
    for (const [id,m] of Object.entries(tracking.managed)) {
      if (equalPath(m.dir,dir) && !await fileInfo(target(dir,id))) {
        delete tracking.managed[id]
        tracking.retired[id] = 'missing'
        lib.save()
      }
    }
    const ordered = Object.entries(tracking.managed).filter(([,m])=>equalPath(m.dir,dir))
      .sort((a,b)=>b[1].playedAt-a[1].playedAt)
    for (const [id,m] of ordered.slice(db.settings.keep)) {
      if (!equalPath(m.dir,dir) || !db.matches[id] || !db.settings.auto) continue
      const file = target(dir,id)
      const current = await fingerprint(dir,id)
      if (!current || ['size','mtimeMs','birthtimeMs','digest'].some(k=>current[k]!==m[k])) {
        tracking.retired[id] = 'protected'
      } else {
        lib.save()
        if (!db.settings.auto) return
        await unlink(file)
        delete db.files[file]
        tracking.retired[id] = 'rotated'
      }
      delete tracking.managed[id]
      lib.save()
    }
  }
}
