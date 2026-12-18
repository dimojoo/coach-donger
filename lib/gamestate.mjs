// Full-map 10-player game state reconstruction from League timeline frames
// (LCU /lol-match-history/v1/game-timelines/{id} or Riot Match-v5 timeline).
// Supplies omniscient map positions, jungler locations, gold/CS/level diffs,
// unspent gold, objectives, towers, and recent kills for AI VOD reviews.

const validId = value => Number.isInteger(value) && value > 0 && value <= 64
const nonNeg = value => Number.isFinite(value) && value >= 0 ? value : null
const cleanText = value => typeof value === 'string' ? value.trim().slice(0, 64) : ''

export function isAramQueue(queue = '') {
  return /\baram\b|kiwi/i.test(String(queue || ''))
}

export function isNonRiftMode(matchOrQueue) {
  const q = typeof matchOrQueue === 'string' ? matchOrQueue : (matchOrQueue?.queue || '')
  return /\baram\b|kiwi|\barena\b|\bbrawl\b/i.test(String(q))
}

function fmtClock(seconds) {
  const s = Math.max(0, Math.round(seconds || 0))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

function fmtSigned(value, unit = '') {
  if (!Number.isFinite(value)) return '0' + unit
  const rounded = Math.round(value)
  return (rounded > 0 ? '+' : '') + rounded + unit
}

export function mapZone(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 'Unknown'
  if (x < 3200 && y < 3200) return 'Blue Base'
  if (x > 11600 && y > 11600) return 'Red Base'
  if (x >= 4000 && x <= 5800 && y >= 9600 && y <= 11200) return 'Baron/Herald Pit'
  if (x >= 9100 && x <= 10800 && y >= 3600 && y <= 5300) return 'Dragon Pit'
  if ((x < 4200 && y > 5200) || (y > 10800 && x < 10400)) {
    if (x < 3600 && y > 10800) return 'Top Lane (Corner)'
    if (y > 11000) return x < 6800 ? 'Top Lane (Blue Side)' : 'Top Lane (Red Side)'
    return y < 8600 ? 'Top Lane (Blue Side)' : 'Top Lane (Mid-Top)'
  }
  if ((y < 4200 && x > 5200) || (x > 10800 && y < 10400)) {
    if (x > 10800 && y < 3600) return 'Bot Lane (Corner)'
    if (x > 11000) return y < 6800 ? 'Bot Lane (Bot-Mid)' : 'Bot Lane (Red Side)'
    return x < 8600 ? 'Bot Lane (Blue Side)' : 'Bot Lane (Red Side)'
  }
  if (Math.abs(x - y) < 2000 && x > 3200 && x < 11600) {
    if (x < 6400) return 'Mid Lane (Blue Side)'
    if (x > 8400) return 'Mid Lane (Red Side)'
    return 'Mid Lane (Center)'
  }
  if (Math.abs((x + y) - 14850) < 1700) {
    return x < 7400 ? 'Top River' : 'Bot River'
  }
  if (x + y < 14850) {
    return y >= x ? 'Blue Topside Jungle' : 'Blue Botside Jungle'
  }
  return y >= x ? 'Red Topside Jungle' : 'Red Botside Jungle'
}

function monsterLabel(type, subType) {
  const sub = cleanText(subType).toUpperCase()
  const main = cleanText(type).toUpperCase()
  if (sub && sub !== 'UNDEFINED') {
    if (sub === 'FIRE_DRAGON') return 'Infernal Drake'
    if (sub === 'WATER_DRAGON') return 'Ocean Drake'
    if (sub === 'AIR_DRAGON') return 'Cloud Drake'
    if (sub === 'EARTH_DRAGON') return 'Mountain Drake'
    if (sub === 'HEXTECH_DRAGON') return 'Hextech Drake'
    if (sub === 'CHEMTECH_DRAGON') return 'Chemtech Drake'
    if (sub === 'ELDER_DRAGON') return 'Elder Dragon'
    return sub.replace(/_/g, ' ').toLowerCase()
  }
  if (main === 'RIFTHERALD') return 'Rift Herald'
  if (main === 'BARON_NASHOR') return 'Baron Nashor'
  if (main === 'HORDE') return 'Voidgrub'
  if (main === 'ATAKHAN') return 'Atakhan'
  if (main === 'DRAGON') return 'Drake'
  return main ? main.replace(/_/g, ' ').toLowerCase() : 'Objective'
}

function buildingLabel(buildingType, towerType, laneType) {
  const lane = cleanText(laneType).replace(/_LANE$/i, '').toLowerCase()
  const b = cleanText(buildingType).toUpperCase()
  const t = cleanText(towerType).toUpperCase()
  const tier = t === 'OUTER_TURRET' ? 'Outer'
    : t === 'INNER_TURRET' ? 'Inner'
    : t === 'BASE_TURRET' ? 'Base'
    : t === 'NEXUS_TURRET' ? 'Nexus' : ''
  if (b === 'INHIBITOR_BUILDING') return `${lane ? lane + ' ' : ''}Inhibitor`.trim()
  return `${lane ? lane + ' ' : ''}${tier ? tier + ' ' : ''}Turret`.trim()
}

export function normalizeTimelineState(timeline) {
  const rawFrames = timeline?.info?.frames || timeline?.frames
  if (!Array.isArray(rawFrames) || !rawFrames.length) return null

  const frames = []
  const objectives = []
  const seenObj = new Set()

  for (const frame of rawFrames) {
    const tMs = nonNeg(frame?.timestamp)
    const pFrames = frame?.participantFrames
    if (tMs != null && pFrames && typeof pFrames === 'object') {
      const players = {}
      for (const [key, pf] of Object.entries(pFrames)) {
        const pid = validId(pf?.participantId) ? pf.participantId : Number(key)
        if (!validId(pid)) continue
        const entry = {
          lv: nonNeg(pf?.level),
          g: nonNeg(pf?.totalGold),
          cg: nonNeg(pf?.currentGold),
          cs: (nonNeg(pf?.minionsKilled) ?? 0) + (nonNeg(pf?.jungleMinionsKilled) ?? 0),
          xp: nonNeg(pf?.xp)
        }
        if (Number.isFinite(pf?.position?.x) && Number.isFinite(pf?.position?.y)) {
          entry.x = Math.round(pf.position.x)
          entry.y = Math.round(pf.position.y)
        }
        players[pid] = entry
      }
      if (Object.keys(players).length) {
        frames.push({ t: Math.round(tMs / 1000), players })
      }
    }

    const evs = Array.isArray(frame?.events) ? frame.events : []
    for (const e of evs) {
      const ts = nonNeg(e?.timestamp)
      if (ts == null) continue
      const t = Math.round(ts / 1000)
      if (e.type === 'ELITE_MONSTER_KILL') {
        const killer = validId(e.killerId) ? e.killerId : 0
        const team = e.killerTeamId === 100 || e.killerTeamId === 200 ? e.killerTeamId : null
        const label = monsterLabel(e.monsterType, e.monsterSubType)
        const dedup = `m:${ts}:${label}:${killer}`
        if (seenObj.has(dedup)) continue
        seenObj.add(dedup)
        objectives.push({
          t,
          kind: 'monster',
          label,
          type: cleanText(e.monsterType).toUpperCase() || 'MONSTER',
          killer,
          team
        })
      } else if (e.type === 'BUILDING_KILL') {
        const killer = validId(e.killerId) ? e.killerId : 0
        // In Riot/LCU timelines, BUILDING_KILL.teamId is the team that owned the destroyed structure.
        const lostTeam = e.teamId === 100 || e.teamId === 200 ? e.teamId : null
        const label = buildingLabel(e.buildingType, e.towerType, e.laneType)
        const dedup = `b:${ts}:${label}:${lostTeam}`
        if (seenObj.has(dedup)) continue
        seenObj.add(dedup)
        objectives.push({
          t,
          kind: 'building',
          label,
          killer,
          lostTeam,
          team: lostTeam === 100 ? 200 : lostTeam === 200 ? 100 : null
        })
      }
    }
  }

  if (!frames.length && !objectives.length) return null
  frames.sort((a, b) => a.t - b.t)
  objectives.sort((a, b) => a.t - b.t)
  return { frames, objectives }
}

function respawnEstimate(level) {
  const lv = Number.isFinite(level) ? level : 6
  return Math.max(8, Math.min(52, 6 + lv * 2.5))
}

function interpolatePlayerFrame(prev, next, alpha) {
  if (!prev) return next || null
  if (!next || alpha <= 0) return prev
  if (alpha >= 1) return next
  const lerp = (a, b) => (Number.isFinite(a) && Number.isFinite(b)) ? Math.round(a + (b - a) * alpha) : (a ?? b ?? null)
  const out = {
    lv: alpha < 0.5 ? (prev.lv ?? next.lv) : (next.lv ?? prev.lv),
    g: lerp(prev.g, next.g),
    cg: alpha < 0.5 ? (prev.cg ?? next.cg) : (next.cg ?? prev.cg),
    cs: lerp(prev.cs, next.cs),
    xp: lerp(prev.xp, next.xp)
  }
  if (Number.isFinite(prev.x) && Number.isFinite(prev.y) && Number.isFinite(next.x) && Number.isFinite(next.y)) {
    const dist = Math.hypot(next.x - prev.x, next.y - prev.y)
    // Avoid interpolating across a recall/teleport jump
    if (dist < 4500) {
      out.x = Math.round(prev.x + (next.x - prev.x) * alpha)
      out.y = Math.round(prev.y + (next.y - prev.y) * alpha)
    } else {
      const pick = alpha < 0.5 ? prev : next
      out.x = pick.x
      out.y = pick.y
    }
  } else {
    const pick = Number.isFinite(prev.x) ? prev : next
    if (Number.isFinite(pick?.x)) {
      out.x = pick.x
      out.y = pick.y
    }
  }
  return out
}

const shortRole = role => ({
  TOP: 'TOP', JUNGLE: 'JGL', MIDDLE: 'MID', BOTTOM: 'BOT', UTILITY: 'SUP'
}[role] || '')

function cleanChamp(p) {
  return /^[A-Za-z][A-Za-z '.&-]{0,31}$/.test(p?.champion || '') ? p.champion : 'Champion'
}

export function snapshotGameStateAt(match, playerId, timeSec) {
  if (!match?.participants?.length || !Number.isFinite(timeSec)) return null
  const participants = match.participants
  const player = participants.find(p => p.id === Number(playerId))
  if (!player) return null
  const byId = new Map(participants.map(p => [p.id, p]))
  const allyTeam = player.team
  const enemyTeam = allyTeam === 100 ? 200 : 100

  const state = match.timelineState
  const frames = Array.isArray(state?.frames) ? state.frames : []
  const objectives = Array.isArray(state?.objectives) ? state.objectives : []
  const events = Array.isArray(match.events) ? match.events : []

  // Bracket nearest minute frames around timeSec
  let prevFrame = null
  let nextFrame = null
  for (const f of frames) {
    if (f.t <= timeSec) prevFrame = f
    if (f.t >= timeSec && !nextFrame) {
      nextFrame = f
      break
    }
  }
  const alpha = (prevFrame && nextFrame && nextFrame.t > prevFrame.t)
    ? Math.max(0, Math.min(1, (timeSec - prevFrame.t) / (nextFrame.t - prevFrame.t)))
    : 0

  // Compute kill scoreboard and recent deaths up to timeSec
  let allyKills = 0
  let enemyKills = 0
  const lastDeathByPid = new Map()
  const recentKills = []
  for (const e of events) {
    if (e.time <= timeSec) {
      const victim = byId.get(e.victim)
      if (victim?.team === enemyTeam) allyKills++
      else if (victim?.team === allyTeam) enemyKills++
      lastDeathByPid.set(e.victim, e.time)
    }
    if (Math.abs(e.time - timeSec) <= 45) {
      recentKills.push(e)
    }
  }

  const nonRift = isNonRiftMode(match)

  // Reconstruct all 10 players at timeSec
  const playerStates = participants.map(p => {
    const pf = interpolatePlayerFrame(prevFrame?.players?.[p.id], nextFrame?.players?.[p.id], alpha)
    const lastDeath = lastDeathByPid.get(p.id)
    const dead = lastDeath != null && (timeSec - lastDeath) >= 0 && (timeSec - lastDeath) < respawnEstimate(pf?.lv)
    const zone = !nonRift && pf && Number.isFinite(pf.x) ? mapZone(pf.x, pf.y) : null
    return {
      id: p.id,
      champion: cleanChamp(p),
      role: p.role || '',
      roleTag: nonRift ? '' : shortRole(p.role),
      team: p.team,
      isPlayer: p.id === player.id,
      isAlly: p.team === allyTeam,
      level: pf?.lv ?? null,
      gold: pf?.g ?? null,
      currentGold: pf?.cg ?? null,
      cs: pf?.cs ?? null,
      x: pf?.x ?? null,
      y: pf?.y ?? null,
      zone,
      dead
    }
  })

  const self = playerStates.find(p => p.isPlayer)
  const laneOpponent = nonRift ? null : (playerStates.find(p => !p.isAlly && player.role && p.role === player.role) || null)

  for (const p of playerStates) {
    if (self && Number.isFinite(self.x) && Number.isFinite(p.x)) {
      p.dist = Math.round(Math.hypot(p.x - self.x, p.y - self.y))
    } else {
      p.dist = null
    }
  }

  const hasGold = playerStates.every(p => p.gold != null)
  const allyGold = hasGold ? playerStates.filter(p => p.isAlly).reduce((s, p) => s + p.gold, 0) : null
  const enemyGold = hasGold ? playerStates.filter(p => !p.isAlly).reduce((s, p) => s + p.gold, 0) : null
  const teamGoldDiff = hasGold ? allyGold - enemyGold : null

  // Objectives and towers up to timeSec
  const taken = { allyDrakes: 0, enemyDrakes: 0, allyGrubs: 0, enemyGrubs: 0, allyHerald: 0, enemyHerald: 0, allyBaron: 0, enemyBaron: 0, allyTowers: 0, enemyTowers: 0 }
  const recentObjectives = []
  for (const o of objectives) {
    const team = o.team || (o.killer ? byId.get(o.killer)?.team : null)
    if (o.t <= timeSec) {
      const isAlly = team === allyTeam
      const isEnemy = team === enemyTeam
      if (o.kind === 'monster') {
        if (o.type === 'DRAGON') { if (isAlly) taken.allyDrakes++; else if (isEnemy) taken.enemyDrakes++ }
        else if (o.type === 'HORDE') { if (isAlly) taken.allyGrubs++; else if (isEnemy) taken.enemyGrubs++ }
        else if (o.type === 'RIFTHERALD') { if (isAlly) taken.allyHerald++; else if (isEnemy) taken.enemyHerald++ }
        else if (o.type === 'BARON_NASHOR') { if (isAlly) taken.allyBaron++; else if (isEnemy) taken.enemyBaron++ }
      } else if (o.kind === 'building') {
        if (isAlly) taken.allyTowers++
        else if (isEnemy) taken.enemyTowers++
      }
    }
    if (Math.abs(o.t - timeSec) <= 45) {
      recentObjectives.push({ ...o, team })
    }
  }

  const hasFrameTelemetry = frames.length > 0 && self?.gold != null
  if (!hasFrameTelemetry && !events.length && !objectives.length) return null

  return {
    time: timeSec,
    clock: fmtClock(timeSec),
    hasFrameTelemetry,
    allyTeam: allyTeam === 100 ? 'Blue' : 'Red',
    allyKills,
    enemyKills,
    teamGoldDiff,
    self,
    laneOpponent,
    playerStates,
    taken,
    recentKills,
    recentObjectives
  }
}

export function buildFullGameStateBrief(match, playerId, timestamps = []) {
  if (!match?.participants?.length || !Array.isArray(timestamps) || !timestamps.length) return ''
  const byId = new Map(match.participants.map(p => [p.id, p]))
  const sorted = [...timestamps].filter(Number.isFinite).sort((a, b) => a - b)
  // Cluster sampled timestamps within 25s so each clip window gets one rich full-map dossier
  const buckets = []
  for (const t of sorted) {
    const last = buckets.at(-1)
    if (last && t - last.end <= 25) {
      last.times.push(t)
      last.end = t
    } else {
      buckets.push({ start: t, end: t, times: [t] })
    }
  }

  const nonRift = isNonRiftMode(match)
  const modeLabel = nonRift ? (match.queue || 'ARAM') : 'Full-Map'
  const lines = []
  for (const b of buckets.slice(0, 6)) {
    const mid = b.times[Math.floor(b.times.length / 2)]
    const snap = snapshotGameStateAt(match, playerId, mid)
    if (!snap) continue

    const scorePart = `Kills ${snap.allyKills}-${snap.enemyKills}`
    const goldPart = snap.teamGoldDiff != null ? ` · Team gold ${fmtSigned(snap.teamGoldDiff, 'g')}` : ''
    const objBits = []
    if (!nonRift && (snap.taken.allyDrakes || snap.taken.enemyDrakes)) objBits.push(`Drakes ${snap.taken.allyDrakes}-${snap.taken.enemyDrakes}`)
    if (!nonRift && (snap.taken.allyGrubs || snap.taken.enemyGrubs)) objBits.push(`Grubs ${snap.taken.allyGrubs}-${snap.taken.enemyGrubs}`)
    if (!nonRift && (snap.taken.allyHerald || snap.taken.enemyHerald)) objBits.push(`Herald ${snap.taken.allyHerald}-${snap.taken.enemyHerald}`)
    if (!nonRift && (snap.taken.allyBaron || snap.taken.enemyBaron)) objBits.push(`Baron ${snap.taken.allyBaron}-${snap.taken.enemyBaron}`)
    if (snap.taken.allyTowers || snap.taken.enemyTowers) objBits.push(`Towers ${snap.taken.allyTowers}-${snap.taken.enemyTowers}`)
    const objPart = objBits.length ? ` · ${objBits.join(', ')}` : ''
    lines.push(`[${snap.clock} ${modeLabel} State | ${snap.allyTeam} side] ${scorePart}${goldPart}${objPart}`)

    if (snap.hasFrameTelemetry && snap.self) {
      const s = snap.self
      const opp = snap.laneOpponent
      const unspent = s.currentGold != null ? `, ${s.currentGold}g unspent` : ''
      const locPart = s.zone ? ` @ ${s.zone}` : ''
      let laneLine = `  Player: ${s.champion}${s.roleTag ? ' ' + s.roleTag : ''} Lv${s.lv ?? s.level} · ${s.cs} CS · ${s.gold}g${unspent}${locPart}`
      if (opp && opp.gold != null) {
        const gDiff = s.gold - opp.gold
        const csDiff = (s.cs ?? 0) - (opp.cs ?? 0)
        const lvDiff = (s.level ?? 0) - (opp.level ?? 0)
        laneLine += ` | vs ${opp.champion} Lv${opp.level} (${fmtSigned(lvDiff)} lv, ${fmtSigned(csDiff)} CS, ${fmtSigned(gDiff, 'g')}, ${opp.currentGold ?? 0}g unspent @ ${opp.zone || 'Map'}${opp.dead ? ', DEAD' : ''})`
      }
      lines.push(laneLine)

      const fmtUnit = p => {
        const tag = p.roleTag ? `${p.champion}(${p.roleTag})` : p.champion
        const status = p.dead ? 'DEAD' : (p.zone || (nonRift ? 'Alive' : 'Map'))
        const near = !p.dead && p.dist != null && p.dist <= 3400 ? ' [NEARBY]' : ''
        return `${tag} Lv${p.level ?? '?'} @ ${status}${near}`
      }
      const allies = snap.playerStates.filter(p => p.isAlly && !p.isPlayer).sort((a, b) => (a.dist ?? 99999) - (b.dist ?? 99999))
      const enemies = snap.playerStates.filter(p => !p.isAlly).sort((a, b) => (a.dist ?? 99999) - (b.dist ?? 99999))
      lines.push(`  Allies: ${allies.map(fmtUnit).join('; ')}`)
      lines.push(`  Enemies (omniscient): ${enemies.map(fmtUnit).join('; ')}`)
    }

    const evBits = []
    for (const e of snap.recentKills.slice(0, 4)) {
      const killer = e.killer ? cleanChamp(byId.get(e.killer)) : 'Turret/Minion'
      const victim = cleanChamp(byId.get(e.victim))
      const assists = e.assists?.length ? ` (+${e.assists.map(id => cleanChamp(byId.get(id))).join(',')})` : ''
      const z = !nonRift && Number.isFinite(e.x) ? ` @ ${mapZone(e.x, e.y)}` : ''
      evBits.push(`${fmtClock(e.time)} ${killer} killed ${victim}${assists}${z}`)
    }
    for (const o of snap.recentObjectives.slice(0, 3)) {
      const who = o.team === match.participants.find(p => p.id === Number(playerId))?.team ? 'Ally' : 'Enemy'
      evBits.push(`${fmtClock(o.t)} ${who} ${o.kind === 'building' ? 'destroyed' : 'took'} ${o.label}`)
    }
    if (evBits.length) {
      lines.push(`  Events (±45s): ${evBits.join(' | ')}`)
    }
  }

  return lines.join('\n').slice(0, 3200)
}

const laneTurrets = {
  TOP: { 100: { x: 981, y: 10441 }, 200: { x: 4318, y: 13875 } },
  MIDDLE: { 100: { x: 5846, y: 6396 }, 200: { x: 8955, y: 8510 } },
  BOTTOM: { 100: { x: 10504, y: 1029 }, 200: { x: 13866, y: 4505 } },
  UTILITY: { 100: { x: 10504, y: 1029 }, 200: { x: 13866, y: 4505 } }
}

function lanePushDepth(role, team, x, y) {
  const pair = laneTurrets[role]
  if (!pair || !Number.isFinite(x) || !Number.isFinite(y)) return null
  const own = pair[team === 200 ? 200 : 100]
  const enemy = pair[team === 200 ? 100 : 200]
  const vx = enemy.x - own.x
  const vy = enemy.y - own.y
  const len2 = vx * vx + vy * vy
  if (!len2) return null
  const t = ((x - own.x) * vx + (y - own.y) * vy) / len2
  return Math.max(-0.3, Math.min(1.3, t))
}

function inOwnBase(team, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  return team === 200 ? (x > 11600 && y > 11600) : (x < 3200 && y < 3200)
}

function frameNear(frames, targetSec) {
  let best = null
  let bestDiff = Infinity
  for (const f of frames) {
    const d = Math.abs(f.t - targetSec)
    if (d < bestDiff && d <= 40) {
      best = f
      bestDiff = d
    }
  }
  return best
}

// Reconstructs specific, match-grounded First 3 Waves (laners) or First Clear (junglers)
// coaching from minute-by-minute timeline frames (positions, CS, XP, unspent gold,
// enemy jungler pathing, and early deaths/takedowns).
export function analyzeFirstThreeWaves(match, playerId) {
  if (isNonRiftMode(match)) return null
  const frames = match?.timelineState?.frames
  if (!Array.isArray(frames) || frames.length < 3) return null
  const parts = match.participants || []
  const player = parts.find(p => p.id === Number(playerId))
  if (!player) return null

  const f2 = frameNear(frames, 120)
  const f3 = frameNear(frames, 180)
  const f4 = frameNear(frames, 240)
  const pf2 = f2?.players?.[player.id]
  const pf3 = f3?.players?.[player.id]
  const pf4 = f4?.players?.[player.id]
  if (!pf3) return null

  const byId = new Map(parts.map(p => [p.id, p]))
  const events = Array.isArray(match.events) ? match.events : []
  const enemyTeam = player.team === 100 ? 200 : 100
  const isLaneZone = z => /Top Lane|Mid Lane|Bot Lane/.test(z || '')
  const zoneAt2 = pf2 && Number.isFinite(pf2.x) ? mapZone(pf2.x, pf2.y) : ''
  const zoneAt3 = Number.isFinite(pf3.x) ? mapZone(pf3.x, pf3.y) : ''
  const actuallyJungling = player.role === 'JUNGLE' && !(isLaneZone(zoneAt2) && isLaneZone(zoneAt3))
  const effectiveRole = actuallyJungling ? 'JUNGLE'
    : /Top Lane/.test(zoneAt3) ? 'TOP'
    : /Mid Lane/.test(zoneAt3) ? 'MIDDLE'
    : /Bot Lane/.test(zoneAt3) ? (player.role === 'UTILITY' ? 'UTILITY' : 'BOTTOM')
    : player.role

  const enemyJgl = parts.find(p => {
    if (p.team !== enemyTeam) return false
    const p2 = f2?.players?.[p.id]
    const z2 = p2 && Number.isFinite(p2.x) ? mapZone(p2.x, p2.y) : ''
    return /Jungle|River/.test(z2)
  }) || parts.find(p => p.team === enemyTeam && p.role === 'JUNGLE')
  const enemyJgl3 = enemyJgl ? f3.players?.[enemyJgl.id] : null
  const enemyJglName = enemyJgl ? cleanChamp(enemyJgl) : 'enemy jungler'
  const jglNearAt3 = enemyJgl3 && Number.isFinite(pf3.x) && Number.isFinite(enemyJgl3.x)
    ? Math.hypot(enemyJgl3.x - pf3.x, enemyJgl3.y - pf3.y) <= 3800
    : false

  const opp = parts.find(p => p.team === enemyTeam && p.id !== enemyJgl?.id && effectiveRole && p.role === effectiveRole) ||
    parts.find(p => p.team === enemyTeam && p.id !== enemyJgl?.id && f3.players?.[p.id] && Number.isFinite(pf3.x) &&
      Math.hypot((f3.players[p.id].x ?? 99999) - pf3.x, (f3.players[p.id].y ?? 99999) - pf3.y) < 3200)
  const opp3 = opp ? f3.players?.[opp.id] : null
  const oppName = opp ? cleanChamp(opp) : 'your opponent'

  const earlyDeaths = events.filter(e => e.victim === player.id && e.time >= 60 && e.time <= 245)
  const earlyTakedowns = events.filter(e => (e.killer === player.id || e.assists?.includes(player.id)) && e.time >= 60 && e.time <= 245)

  // Jungler First Clear diagnosis
  if (actuallyJungling) {
    const cs3 = pf3.cs ?? 0
    const cs4 = pf4?.cs ?? cs3
    const lv4 = pf4?.lv ?? pf3.lv ?? 3
    const z2 = pf2 && Number.isFinite(pf2.x) ? mapZone(pf2.x, pf2.y) : null
    const z3 = Number.isFinite(pf3.x) ? mapZone(pf3.x, pf3.y) : null
    const z4 = pf4 && Number.isFinite(pf4.x) ? mapZone(pf4.x, pf4.y) : null
    const pathStr = [z2, z3, z4].filter((z, i, arr) => z && z !== arr[i - 1]).join(' → ')
    const oppCs4 = opp && f4?.players?.[opp.id]?.cs != null ? f4.players[opp.id].cs : null
    const csDiffStr = oppCs4 != null ? ` (${fmtSigned(cs4 - oppCs4)} CS vs ${oppName})` : ''

    if (earlyDeaths.length) {
      const d = earlyDeaths[0]
      const killer = d.killer ? cleanChamp(byId.get(d.killer)) : 'a camp/turret'
      return {
        title: 'First Clear',
        verdict: 'bad',
        verdictLabel: 'Disrupted First Clear',
        detail: `Died to ${killer} at ${fmtClock(d.time)} during your first clear (${cs3} CS @3:00, ${cs4} CS / Lv${lv4} @4:00${csDiffStr}${pathStr ? ` · path: ${pathStr}` : ''}).`,
        coaching: cs4 < 20
          ? 'Finish your 6-camp full clear for Lv4 before forcing river skirmishes, and check whether your adjacent lanes actually have wave priority before walking into Scuttle.'
          : 'Your camp count was solid, but avoid flipping a 3:15–3:45 river fight without lane priority — trade to the opposite Scuttle or reset straight into your 4:00 camp respawn.'
      }
    }
    if (cs4 >= 24 && lv4 >= 4) {
      return {
        title: 'First Clear',
        verdict: 'good',
        verdictLabel: earlyTakedowns.length ? 'Full Clear + Early Play' : 'Clean 6-Camp Full Clear',
        detail: `Hit a clean full clear (${cs3} CS @3:00, ${cs4} CS / Lv${lv4} @4:00${csDiffStr}${pathStr ? ` · ${pathStr}` : ''})${earlyTakedowns.length ? ` and picked up ${earlyTakedowns.length} early takedown${earlyTakedowns.length > 1 ? 's' : ''}` : ''}.`,
        coaching: 'Keep this clear tempo: after Scuttle or a quick lane hover at 3:30, recall immediately so you reach your first respawning camp on spawn (~4:10) with an item lead.'
      }
    }
    if (earlyTakedowns.length) {
      return {
        title: 'First Clear',
        verdict: 'good',
        verdictLabel: '3-Camp Gank Paid Off',
        detail: `Skipped full-clear sequencing (${cs3} CS @3:00, ${cs4} CS @4:00${csDiffStr}) for an early gank${pathStr ? ` (${pathStr})` : ''} and secured ${earlyTakedowns.length} takedown${earlyTakedowns.length > 1 ? 's' : ''}.`,
        coaching: 'After a successful 3-camp gank, immediately clear your remaining quadrant or recall so the enemy jungler cannot counter-jungle your open side and hit Lv4–5 ahead of you.'
      }
    }
    if (cs4 < 18) {
      return {
        title: 'First Clear',
        verdict: 'bad',
        verdictLabel: 'Slow First Clear',
        detail: `Finished at ${cs3} CS @3:00 and ${cs4} CS / Lv${lv4} @4:00${csDiffStr}${pathStr ? ` (${pathStr})` : ''} with no early takedowns.`,
        coaching: 'Practice pulling camps toward the next camp to finish 6 camps (24 CS, Lv4) before 3:30 — slow first clears put you behind on Scuttle and second-cycle XP.'
      }
    }
    return null
  }

  // Laner First 3 Waves diagnosis
  const cs3 = pf3.cs ?? 0
  const cs4 = pf4?.cs ?? cs3
  const oppCs3 = opp3?.cs ?? null
  const csDiff3 = oppCs3 != null ? cs3 - oppCs3 : null
  const xpDiff3 = opp3?.xp != null && pf3.xp != null ? pf3.xp - opp3.xp : null
  const depth2 = pf2 ? lanePushDepth(effectiveRole, player.team, pf2.x, pf2.y) : null
  const depth3 = lanePushDepth(effectiveRole, player.team, pf3.x, pf3.y)
  const depth4 = pf4 ? lanePushDepth(effectiveRole, player.team, pf4.x, pf4.y) : null
  const baseAt4 = pf4 ? inOwnBase(player.team, pf4.x, pf4.y) : false
  const spentBetween3And4 = pf4 && pf3.cg != null && pf4.cg != null && (pf3.cg >= 350 && pf4.cg < pf3.cg - 150)

  const csSummary = oppCs3 != null
    ? `${cs3} CS vs ${oppName}'s ${oppCs3} CS @3:00 (${fmtSigned(csDiff3)} CS${xpDiff3 != null ? `, ${fmtSigned(xpDiff3)} XP` : ''})`
    : `${cs3} CS @3:00`

  // 1. Died during Wave 1–3 / 3:15 gank timer
  if (earlyDeaths.length) {
    const d = earlyDeaths[0]
    const killer = d.killer ? cleanChamp(byId.get(d.killer)) : 'minions/turret'
    const assistedJgl = enemyJgl && (d.killer === enemyJgl.id || d.assists?.includes(enemyJgl.id))
    const pushedWave3 = depth3 != null && depth3 >= 0.52

    if (assistedJgl || (pushedWave3 && jglNearAt3)) {
      return {
        title: 'First 3 Waves',
        verdict: 'bad',
        verdictLabel: 'Ganked on Wave 3 Push',
        detail: `Pushed past mid-lane on Wave 3 (${csSummary}) while ${enemyJglName} pathed to your side — died at ${fmtClock(d.time)} to ${killer}${assistedJgl && d.killer !== enemyJgl.id ? ` + ${enemyJglName}` : ''}.`,
        coaching: 'Either slow-push Wave 1–2 and hard-crash Wave 3 cleanly before 2:55 into an immediate cheater recall, or ward river at 2:35 and let the wave bounce back to your turret before the 3:15 gank timer.'
      }
    }
    if (d.time < 90) {
      return {
        title: 'Early Level-1 Skirmish',
        verdict: 'bad',
        verdictLabel: 'Pre-Wave Level-1 Death',
        detail: `Died at ${fmtClock(d.time)} to ${killer} before lane minions met (${csSummary}), starting lane down HP/tempo.`,
        coaching: 'Avoid face-checking unwarded river or jungle entrances before 1:30 — protect your HP and summoner spells so you arrive to Wave 1 on time.'
      }
    }
    if (d.time <= 145) {
      return {
        title: 'Early Lane',
        verdict: 'bad',
        verdictLabel: 'Lost Wave 1–2 Lv2 Spike',
        detail: `Died at ${fmtClock(d.time)} to ${killer} during Wave 1–2 (${csSummary}) — giving up the level-2 push and losing early wave XP.`,
        coaching: `Track the Wave 2 melee minion count (9 minions total for Lv2 in solo lanes). If ${oppName} gets Wave 1 push first, concede space before they hit Lv2 and wait to trade on the Wave 4 bounce.`
      }
    }
    return {
      title: 'Early Lane',
      verdict: 'bad',
      verdictLabel: pushedWave3 ? 'Overstayed Wave 3 Crash' : 'Died Before Wave 4 Bounce',
      detail: `${pushedWave3 ? 'Shoved Wave 3 forward' : 'Fought in lane'} (${csSummary}) and died at ${fmtClock(d.time)} to ${killer}, losing minion XP while dead.`,
      coaching: pushedWave3
        ? 'Once Wave 3 crashes under enemy turret, your job is done — immediately take a cheater recall or drop deep vision instead of lingering in front of their turret.'
        : 'When the wave is pulling into you on Wave 2–3, protect your HP bar and thin minions near your turret rather than taking an all-in inside an enemy minion wave.'
    }
  }

  // 2. Clean 3-wave crash + cheater recall!
  if (depth3 != null && depth3 >= 0.55 && (baseAt4 || spentBetween3And4) && (csDiff3 == null || csDiff3 >= -2)) {
    return {
      title: 'Early Lane',
      verdict: 'good',
      verdictLabel: 'Clean 3-Wave Crash & Reset',
      detail: `Built Wave 1–2 priority, crashed the 3rd-wave cannon (${csSummary}), and converted it into a clean cheater recall by 4:00 without dying to ${enemyJglName}.`,
      coaching: 'Walk back to lane as Wave 4–5 bounces toward your turret — hold a freeze right outside tower range to press your item advantage.'
    }
  }

  // 3. Half-pushed Wave 3 & stayed overextended into 4:00 while enemy jungler was nearby
  if (depth3 != null && depth3 >= 0.62 && depth4 != null && depth4 >= 0.62 && jglNearAt3 && !earlyTakedowns.length) {
    return {
      title: 'Early Lane',
      verdict: 'bad',
      verdictLabel: 'Overextended Into Jungler',
      detail: `Shoved past mid-lane (${csSummary}) and stayed pushed near ${oppName}'s turret through 4:00 while ${enemyJglName} was nearby, leaving ${pf4?.cg ?? 0}g unspent.`,
      coaching: 'Finish crashing the stacked wave all the way into turret range so it bounces back, then take a free recall instead of staying exposed on the enemy side of the lane.'
    }
  }

  // 4. Won early skirmish / lane lead through Wave 1–3
  if (earlyTakedowns.length) {
    const t = earlyTakedowns[0]
    return {
      title: 'Early Lane',
      verdict: 'good',
      verdictLabel: 'Won Early Lane Tempo',
      detail: `Secured an early takedown at ${fmtClock(t.time)} while holding ${csSummary} and 0 deaths in the opening minutes.`,
      coaching: 'Immediately shove the remaining minions into enemy turret after an early kill so the wave bounces back to you on your reset.'
    }
  }

  // 5. Only surface a passive opening card if there was a clear early CS/XP swing
  const ahead = (csDiff3 != null && csDiff3 >= 4) || (xpDiff3 != null && xpDiff3 >= 200)
  const behind = (csDiff3 != null && csDiff3 <= -4) || (xpDiff3 != null && xpDiff3 <= -220)
  if (!ahead && !behind) return null

  if (depth3 != null && depth3 <= 0.38 && behind) {
    return {
      title: 'Early Lane',
      verdict: 'bad',
      verdictLabel: 'Bled CS Under Tower',
      detail: `Got pinned near your turret early and fell behind (${csSummary}, ${cs4} CS @4:00).`,
      coaching: 'When conceding early push, save abilities to secure cannon and melee last-hits under turret (2 tower shots + 1 auto for melees) so you hit Lv3–4 on tempo.'
    }
  }

  const waveMove = depth2 != null && depth3 != null && depth3 > depth2 + 0.12
    ? 'built an early push'
    : 'built an early lane gap'

  return {
    title: 'Early Lane',
    verdict: ahead ? 'good' : 'bad',
    verdictLabel: ahead ? 'Strong Early Lane Lead' : 'Fell Behind Early',
    detail: `You ${waveMove} (${csSummary}, ${cs4} CS @4:00) with 0 deaths.`,
    coaching: ahead
      ? 'Convert this early CS/XP lead by crashing a stacked wave cleanly for a free recall or zoning off the bounce.'
      : `Avoid auto-pushing evenly if ${oppName} out-trades you — either commit to a full crash or let the wave pull into your turret so you don't bleed CS in neutral lane.`
  }
}

