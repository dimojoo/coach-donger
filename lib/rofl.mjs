import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { basename } from 'node:path'
import zlib from 'node:zlib'

// Modern ROFL2. Container and block framing documented by Mowokuma and ROFL-X:
// https://github.com/Toastaspiring/ROFL-X/blob/main/docs/ROFL_FORMAT.md
// The end-of-game scoreboard is independent of the compressed game stream.
const MiB = 1024 * 1024
const label = value => typeof value === 'string' ? value.trim().slice(0, 128) : ''
const stat = value => (typeof value === 'number' || (typeof value === 'string' && value.trim())) &&
  Number.isSafeInteger(+value) && +value >= 0 ? +value : null

async function bytes(file, position, length) {
  const data = Buffer.alloc(length)
  let offset = 0
  while (offset < length) {
    const { bytesRead } = await file.read(data, offset, length - offset, position + offset)
    if (!bytesRead) throw new Error('The replay is incomplete.')
    offset += bytesRead
  }
  return data
}

function participant(p, index) {
  const champion = label(p?.SKIN)
  const team = stat(p?.TEAM)
  if (!champion || !team) throw new Error('Invalid replay participant.')
  const name = label(p.RIOT_ID_GAME_NAME) || label(p.NAME)
  const tag = label(p.RIOT_ID_TAG_LINE)
  const lane = stat(p.MINIONS_KILLED)
  const jungle = stat(p.NEUTRAL_MINIONS_KILLED)
  return {
    id: index + 1, name: name && tag ? name + '#' + tag : name, puuid: label(p.PUUID),
    champion, team, role: label(p.TEAM_POSITION) || label(p.INDIVIDUAL_POSITION),
    win: p.WIN === 'Win' ? true : p.WIN === 'Fail' ? false : null,
    kills: stat(p.CHAMPIONS_KILLED), deaths: stat(p.NUM_DEATHS), assists: stat(p.ASSISTS),
    cs: lane == null && jungle == null ? null : (lane ?? 0) + (jungle ?? 0),
    gold: stat(p.GOLD_EARNED), vision: stat(p.VISION_SCORE), damage: stat(p.TOTAL_DAMAGE_DEALT_TO_CHAMPIONS),
    level: stat(p.LEVEL), timeDead: stat(p.TOTAL_TIME_SPENT_DEAD),
    wardsPlaced: stat(p.WARD_PLACED), wardsKilled: stat(p.WARD_KILLED),
    items: Array.from({ length: 7 }, (_, i) => stat(p['ITEM' + i]) ?? 0)
  }
}

// Opcodes change between patches. Look for two independent event streams by
// their counts and entity IDs, as in ROFL-X's docs/EXPLORE.md. Only the header
// of each block is needed. Discard incompatible streams as early as possible.
function blocks(data, state, timeExtension) {
  let ms = 0, opcode = 0, entity = 0
  for (let i = 0; i < data.length;) {
    const flags = data[i++]
    if (flags & 128) ms += data[i++]
    else { ms = Math.round(data.readFloatLE(i) * 1000); i += 4 }
    i += timeExtension
    const n = flags & 16 ? data[i++] : data.readUInt32LE(i)
    if (!(flags & 16)) i += 4
    if (!(flags & 64)) { opcode = data.readUInt16LE(i); i += 2 }
    if (flags & 32) entity += data.readInt8(i++)
    else { entity = data.readUInt32LE(i); i += 4 }
    i += n
    if (!(i <= data.length) || ++state.sequence > 10_000_000) throw new Error('Invalid replay block.')
    if (state.streams[opcode] === null) continue
    const stream = state.streams[opcode] ??= []
    if (entity < 0x40000000 || entity >= 0x40000400 || stream.length >= state.scoreCount ||
        n > 80 || !Number.isFinite(ms)) {
      state.streams[opcode] = null
      continue
    }
    if (++state.saved > 250_000) throw new Error('Too many replay records.')
    stream.push({ sequence: state.sequence, ms, entity, n })
  }
}

// Score updates arrive in victim, assistants, killer order. Each death record
// terminates a group, including two kills on exactly the same game tick.
// Resolve the contiguous champion IDs in scoreboard order and require every
// player's kills, deaths AND assists to agree before exposing any timestamp.
function verify(scores, deaths, players, duration) {
  const first = Math.min(...scores.map(row => row.entity))
  const base = first - players.findIndex(p => p.deaths + p.kills + p.assists > 0)
  const totals = players.map(() => ({ kills: 0, deaths: 0, assists: 0 }))
  const events = []
  let i = 0
  for (const death of deaths) {
    const group = []
    while (i < scores.length && scores[i].sequence < death.sequence) {
      const row = scores[i++]
      const id = row.entity - base + 1
      if (!players[id - 1] || row.ms !== death.ms || group.includes(id)) return null
      group.push(id)
    }
    const victim = group.shift()
    const time = death.ms / 1000
    if (victim !== death.entity - base + 1 || time < 0 || time > duration ||
        group.some(id => players[id - 1].team === players[victim - 1].team)) return null
    const killer = group.pop() ?? 0 // executed by a tower or other non-champion
    totals[victim - 1].deaths++
    if (killer) totals[killer - 1].kills++
    for (const id of group) totals[id - 1].assists++
    events.push({ time, killer, victim, assists: group })
  }
  if (i !== scores.length || !totals.every((t, j) => t.kills === players[j].kills &&
      t.deaths === players[j].deaths && t.assists === players[j].assists)) return null
  return events.sort((a, b) => a.time - b.time)
}

async function timeline(file, offset, end, players, duration) {
  if (players.length !== 10 || players.some(p => p.kills == null || p.deaths == null || p.assists == null)) return null
  const deathCount = players.reduce((a, p) => a + p.deaths, 0)
  const scoreCount = players.reduce((a, p) => a + p.kills + p.assists, deathCount)
  if (!scoreCount) return []
  if (!deathCount || scoreCount > 10_000) return null
  const state = { sequence: 0, saved: 0, scoreCount, streams: [] }
  // Patch 16.24 adds a 04 byte after the chunk lengths and a second
  // four-byte clock after each game timestamp. Detect the shifted Zstandard
  // frame marker on the first chunk, without guessing the patch cutoff.
  if (end - offset < 22) return null
  const first = await bytes(file, offset, 22)
  const extended = first[17] === 4 && first.readUInt32LE(18) === 0xfd2fb528
  const headerSize = extended ? 18 : 17
  let chunks = 0, expanded = 0
  while (offset < end) {
    if (++chunks > 2048 || offset + headerSize > end) return null
    const header = await bytes(file, offset, headerSize)
    if (extended && header[17] !== 4) return null
    const size = header.readUInt32LE(9)
    const compressed = header.readUInt32LE(13)
    const length = compressed || size
    offset += headerSize
    if (offset + length > end) return null
    if (header[8] === 1) { // only incremental game data, skip redundant keyframes
      expanded += size
      if (!size || size > 8 * MiB || length > 8 * MiB || expanded > 256 * MiB) return null
      const raw = await bytes(file, offset, length)
      const data = compressed ? zlib.zstdDecompressSync(raw, {
        maxOutputLength: size, params: { [zlib.constants.ZSTD_d_windowLogMax]: 23 }
      }) : raw
      if (data.length !== size) return null
      blocks(data, state, extended ? 4 : 0)
    }
    offset += length
  }
  const scores = state.streams.filter(s => s?.length === scoreCount && s.every(b => b.n <= 8))
  const deaths = state.streams.filter(s => s?.length === deathCount && s.every(b => b.n >= 12))
  if (scores.length * deaths.length > 64) return null
  let events = null
  for (const s of scores) for (const d of deaths) {
    const result = verify(s, d, players, duration)
    if (!result) continue
    if (events) return null // ambiguous event streams
    events = result
  }
  return events
}

export async function readRofl(absolutePath) {
  const file = await open(absolutePath, 'r')
  try {
    const { size, mtimeMs } = await file.stat()
    if (size < 19 || size > 256 * MiB) throw new Error('Invalid replay size.')
    const header = await bytes(file, 0, 15)
    if (header.toString('latin1', 0, 4) !== 'RIOT' || header.readUInt16LE(4) !== 2) {
      throw new Error('Expected a modern League ROFL2 replay.')
    }
    const version = (await bytes(file, 15, header[14])).toString('latin1')
    if (!/^\d+\.\d+(?:\.\d+)*$/.test(version)) throw new Error('Invalid replay version.')
    const length = (await bytes(file, size - 4, 4)).readUInt32LE()
    const start = size - 4 - length
    if (!length || length > 4 * MiB || start < 15 + header[14]) throw new Error('Invalid replay footer.')
    const footer = await bytes(file, start, length)
    let metadata, stats
    try {
      metadata = JSON.parse(footer.toString('utf8'))
      stats = JSON.parse(metadata.statsJson)
    } catch {
      throw new Error('Unreadable replay scoreboard.')
    }
    const duration = stat(metadata.gameLength) / 1000
    if (!duration || duration > 86400 || !Array.isArray(stats) || !stats.length || stats.length > 64) {
      throw new Error('Invalid replay scoreboard.')
    }
    const participants = stats.map(participant)
    const parts = /^([a-z0-9]+)[-_](\d+)\.rofl$/i.exec(basename(absolutePath))
    const id = parts ? parts[1].toUpperCase() + '_' + parts[2]
      : 'LOCAL_' + createHash('sha256').update(footer).digest().readBigUInt64BE()
    // Missing Zstandard support, incomplete chunks or changed framing still
    // leave the authoritative scoreboard usable. Never invent a partial feed.
    const events = await timeline(file, 15 + header[14], start - 256, participants, duration).catch(() => null)
    return {
      id, duration, patch: version.split('.').slice(0, 2).join('.'),
      playedAt: Math.trunc(mtimeMs), queue: 'Unknown', participants,
      hasTimeline: events !== null, events: events ?? []
    }
  } finally {
    await file.close()
  }
}
