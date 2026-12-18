import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readdir, lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { readRofl } from './rofl.mjs'
import { analyze, season } from './analysis.mjs'
import { demo } from './demo.mjs'
import { detectReplayDirs } from './league-paths.mjs'

export const leagueDir = path.join(homedir(), 'Documents', 'League of Legends')
export const defaultReplays = process.env.REPLAY_DIR || path.join(leagueDir, 'Replays')
const highlights = process.env.HIGHLIGHT_DIR || path.join(leagueDir, 'Highlights')
const parserVersion = 2
const byTime = (a, b) => b.playedAt - a.playedAt
const norm = str => str?.trim().toLowerCase()
const token = text => createHash('sha256').update(text).digest('hex').slice(0, 20)
const identity = p => p.puuid || norm(p.name)
const publicPlayer = ({ puuid, ...player }) => player

export function openStore(root) {
  mkdirSync(root, {recursive: true})
  const file = path.join(root, 'library.json')
  const db = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {
    matches: {}, files: {}, cuts: {}, reviews: {}, owner: {},
    settings: {auto: false, keep: 10, autoRecord: true, deleteRawRecording: true},
    tracking: {attempts: [], requests: {}, managed: {}, retired: {}},
    pendingRecordings: []
  }
  db.settings ??= {auto: false, keep: 10, autoRecord: true, deleteRawRecording: true}
  if (typeof db.settings.autoRecord !== 'boolean') db.settings.autoRecord = true
  if (typeof db.settings.deleteRawRecording !== 'boolean') db.settings.deleteRawRecording = true
  db.pendingRecordings ??= []
  const save = () => {
    writeFileSync(file + '.tmp', JSON.stringify(db), {mode: 0o600, flush: true})
    renameSync(file + '.tmp', file)
  }
  return {db, save}
}

async function list(dir) {
  try { return (await readdir(dir, {withFileTypes:true})).filter(d => d.isFile()) }
  catch (e) { if (e.code === 'ENOENT') return []; throw e }
}

const srRoles = new Set(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'])
const rankedQueues = new Set(['ranked solo/duo', 'ranked flex', 'soloranked', 'flexranked'])

export function isRankedSummonersRift(match) {
  if (!match || match.demo) return true
  const q = String(match.queue || '').trim().toLowerCase()
  if (rankedQueues.has(q)) return true
  if (q && q !== 'unknown' && q !== 'classic') return false
  // Legacy .rofl files without queue metadata: require 10-player Summoner's Rift roles
  const parts = Array.isArray(match.participants) ? match.participants : []
  if (parts.length !== 10) return false
  return parts.filter(p => srRoles.has(String(p?.role || '').toUpperCase())).length >= 8
}

export class Library {
  constructor({db, save, onScanProgress}) {
    this.db = db
    this.save = save
    this.onScanProgress = onScanProgress
    this.highlights = {}
    this.errors = []
  }

  // Client downloads and manual saves share a directory. Indexing a file
  // never transfers ownership of it to the automatic retention policy.
  async scan(dirs) {
    const {db} = this
    const errors = []
    const current = {}
    let changed = false
    const extra = Array.isArray(db.settings?.extraDirs) ? db.settings.extraDirs : []
    const discovered = detectReplayDirs(db.settings?.replaysDir)
    for (const dir of new Set([...dirs, ...discovered, ...extra].filter(Boolean).map(d => path.resolve(d)))) {
      let entries
      try { entries = await list(dir) }
      catch { errors.push('Cannot read a replay folder.'); continue }
      for (const {name} of entries) {
        if (!/\.rofl$/i.test(name)) continue
        const file = path.join(dir, name)
        try {
          const before = await lstat(file)
          if (!before.isFile()) continue
          const {size,mtimeMs} = before
          const old = db.files[file]
          if (old && old.size === size && old.mtimeMs === mtimeMs && db.matches[old.id] &&
              (old.version === parserVersion || db.matches[old.id].hasTimeline)) {
            current[file] = old
            continue
          }
          const game = await readRofl(file)
          const after = await lstat(file)
          if (after.size !== size || after.mtimeMs !== mtimeMs || !after.isFile()) continue
          const prev = db.matches[game.id]
          const meta = db.tracking.requests[game.id]
          if (!prev?.clientTimeline && (prev?.source !== 'riot' || (!prev.hasTimeline && game.hasTimeline))) {
            db.matches[game.id] = {...game, source:'replay', playedAt:meta?.playedAt || prev?.playedAt || game.playedAt,
              queue:meta?.queue || prev?.queue || game.queue, dated:!!(meta?.playedAt || prev?.dated)}
          }
          current[file] = {size,mtimeMs,id:game.id,version:parserVersion}
          changed = true
          db.files = {...db.files, [file]: current[file]}
          this.save()
          this.onScanProgress?.()
        } catch { errors.push('Could not read ' + name + ' yet.') }
      }
    }
    if (changed || Object.keys(db.files).length !== Object.keys(current).length) {
      db.files = current
      this.save()
    }
    this.errors = errors
    this.highlights = {}
    for (const {name} of await list(highlights).catch(() => [])) {
      const m = name.match(/(?:^|_)([A-Z0-9]+)[-_](\d+)(?:_\d+)?\.(webm|mp4)$/i)
      if (!m) continue
      const id = m[1].toUpperCase() + '_' + m[2]
      ;(this.highlights[id] ??= []).push({file:path.join(highlights,name), start:null, end:null})
    }
  }

  mediaFor(id) {
    return [...(this.db.cuts[id] || []), ...(this.highlights[id] || [])]
      .filter(c => existsSync(c.file)).map(c => ({...c, key:token(c.file)}))
  }

  addRiot(match, puuid) {
    const old = this.db.matches[match.id]
    const player = match.participants.find(p=>p.puuid && p.puuid === puuid)
    if (old?.hasTimeline && !match.hasTimeline) {
      // Keep locally reconstructed events and their participant IDs together.
      Object.assign(old, {playedAt:match.playedAt || old.playedAt, queue:match.queue, dated:true, synced:true})
      return
    }
    this.db.matches[match.id] = {...match, source:'riot', synced:true, dated:true}
    if (player) this.db.owner[match.id] = player.id
  }

  // Select the recurring account across downloads, including name changes.
  // A one-off spectator game stays visible, but is excluded from trends.
  rows() {
    const {db} = this
    const matches = Object.values(db.matches)
      .filter(m => db.settings?.includeCasualModes ? true : isRankedSummonersRift(m))
      .sort(byTime)
    const counts = new Map()
    for (const m of matches) for (const p of m.participants) {
      const key = identity(p)
      if (key) counts.set(key, (counts.get(key) || 0) + 1)
    }
    const main = [...counts.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]
    const local = matches.flatMap(m=>m.participants).filter(p=>main && identity(p)===main)
    const names = new Set(local.map(p=>norm(p.name)).filter(Boolean))
    if (db.account?.name) names.add(norm(db.account.name))
    if (db.riotName) names.add(norm(db.riotName))
    const single = matches.length === 1 && !db.account && !db.riotName
    const files = new Set(Object.values(db.files).map(f=>f.id))
    return matches.map(match => {
      const id = match.id
      const ownByAccount = match.participants.find(p=>p.puuid && p.puuid === db.account?.puuid) ||
        (db.account?.name && match.participants.find(p=>norm(p.name) === norm(db.account.name))) ||
        (db.riotName && match.participants.find(p=>norm(p.name) === norm(db.riotName)))
      const player = ownByAccount ||
        match.participants.find(p=>p.id === db.owner[id]) ||
        match.participants.find(p=>names.has(norm(p.name))) ||
        match.participants.find(p=>main && identity(p) === main)
      const focus = player || match.participants[0]
      const a = analyze(match, focus.id)
      const reviewed = !!db.reviews[id]?.[focus.id]?.done
      const enemy = match.participants.find(p=>p.team!==focus.team && p.role && p.role===focus.role)
      const confirmed = !!player && (!single || !!db.owner[id])
      return {match,playerId:focus.id, info:{
        id, playedAt:match.playedAt, queue:match.queue, duration:match.duration, patch:match.patch, dated:match.dated,
        player:publicPlayer(focus), stats:a.stats, habits:a.habits, count:a.moments.length, seconds:a.reviewSeconds, hasTimeline:a.hasTimeline,
        reviewed, confirmed, opponent:enemy?.champion, mediaCount:this.mediaFor(id).length,clientTimeline:match.clientTimeline,
        available:files.has(id),managed:!!db.tracking.managed[id]
      }}
    })
  }

  overview() {
    const rows = this.rows()
    const own = rows.filter(row=>row.info.confirmed)
    const recent = own.slice(0, this.db.settings.keep)
    const year = new Date().getFullYear()
    const current = own.filter(r=>new Date(r.match.playedAt).getFullYear() === year)
    return {
      games: rows.map(r=>r.info), recent:season(recent), all:season(own), year:season(current), errors:this.errors,
      account:this.db.account?.name || own[0]?.info.player.name || '',
      accountIconId:this.db.account?.profileIconId ?? null,
      settings:this.db.settings,
      stored:Object.keys(this.db.tracking.managed).length, retired:Object.keys(this.db.tracking.retired).length,
      hasKey:!!process.env.RIOT_API_KEY?.trim()
    }
  }

  detail(id, playerId) {
    const match = id === demo.id ? demo : this.db.matches[id]
    if (!match?.participants) throw new Error('Match not found.')
    playerId ||= match.demo ? 1 : this.rows().find(row=>row.match===match).playerId
    const analysis = analyze(match, playerId)
    return {...analysis,id,demo:match.demo,playedAt:match.playedAt,patch:match.patch,duration:match.duration,queue:match.queue,
      source:match.clientTimeline?'client':match.source,player:publicPlayer(analysis.player),participants:match.participants.map(publicPlayer),
      review:this.db.reviews[id]?.[playerId] || {},
      media:this.mediaFor(id).map(({file,...m})=>({...m, name:path.basename(file)}))}
  }
}
