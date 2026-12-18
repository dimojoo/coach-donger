// Full-map 10-player game state reconstruction from League timeline frames
// (LCU /lol-match-history/v1/game-timelines/{id} or Riot Match-v5 timeline).
// Supplies omniscient map positions, jungler locations, gold/CS/level diffs,
// unspent gold, objectives, towers, and recent kills for AI VOD reviews.

const validId = value => Number.isInteger(value) && value > 0 && value <= 64
const nonNeg = value => Number.isFinite(value) && value >= 0 ? value : null
const cleanText = value => typeof value === 'string' ? value.trim().slice(0, 64) : ''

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

  // Reconstruct all 10 players at timeSec
  const playerStates = participants.map(p => {
    const pf = interpolatePlayerFrame(prevFrame?.players?.[p.id], nextFrame?.players?.[p.id], alpha)
    const lastDeath = lastDeathByPid.get(p.id)
    const dead = lastDeath != null && (timeSec - lastDeath) >= 0 && (timeSec - lastDeath) < respawnEstimate(pf?.lv)
    const zone = pf && Number.isFinite(pf.x) ? mapZone(pf.x, pf.y) : null
    return {
      id: p.id,
      champion: cleanChamp(p),
      role: p.role || '',
      roleTag: shortRole(p.role),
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
  const laneOpponent = playerStates.find(p => !p.isAlly && player.role && p.role === player.role) || null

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

  const lines = []
  for (const b of buckets.slice(0, 6)) {
    const mid = b.times[Math.floor(b.times.length / 2)]
    const snap = snapshotGameStateAt(match, playerId, mid)
    if (!snap) continue

    const scorePart = `Kills ${snap.allyKills}-${snap.enemyKills}`
    const goldPart = snap.teamGoldDiff != null ? ` · Team gold ${fmtSigned(snap.teamGoldDiff, 'g')}` : ''
    const objBits = []
    if (snap.taken.allyDrakes || snap.taken.enemyDrakes) objBits.push(`Drakes ${snap.taken.allyDrakes}-${snap.taken.enemyDrakes}`)
    if (snap.taken.allyGrubs || snap.taken.enemyGrubs) objBits.push(`Grubs ${snap.taken.allyGrubs}-${snap.taken.enemyGrubs}`)
    if (snap.taken.allyHerald || snap.taken.enemyHerald) objBits.push(`Herald ${snap.taken.allyHerald}-${snap.taken.enemyHerald}`)
    if (snap.taken.allyBaron || snap.taken.enemyBaron) objBits.push(`Baron ${snap.taken.allyBaron}-${snap.taken.enemyBaron}`)
    if (snap.taken.allyTowers || snap.taken.enemyTowers) objBits.push(`Towers ${snap.taken.allyTowers}-${snap.taken.enemyTowers}`)
    const objPart = objBits.length ? ` · ${objBits.join(', ')}` : ''
    lines.push(`[${snap.clock} Full-Map State | ${snap.allyTeam} side] ${scorePart}${goldPart}${objPart}`)

    if (snap.hasFrameTelemetry && snap.self) {
      const s = snap.self
      const opp = snap.laneOpponent
      const unspent = s.currentGold != null ? `, ${s.currentGold}g unspent` : ''
      let laneLine = `  Player: ${s.champion}${s.roleTag ? ' ' + s.roleTag : ''} Lv${s.lv ?? s.level} · ${s.cs} CS · ${s.gold}g${unspent} @ ${s.zone || 'Map'}`
      if (opp && opp.gold != null) {
        const gDiff = s.gold - opp.gold
        const csDiff = (s.cs ?? 0) - (opp.cs ?? 0)
        const lvDiff = (s.level ?? 0) - (opp.level ?? 0)
        laneLine += ` | vs ${opp.champion} Lv${opp.level} (${fmtSigned(lvDiff)} lv, ${fmtSigned(csDiff)} CS, ${fmtSigned(gDiff, 'g')}, ${opp.currentGold ?? 0}g unspent @ ${opp.zone || 'Map'}${opp.dead ? ', DEAD' : ''})`
      }
      lines.push(laneLine)

      const fmtUnit = p => {
        const tag = p.roleTag ? `${p.champion}(${p.roleTag})` : p.champion
        const status = p.dead ? 'DEAD' : (p.zone || 'Map')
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
      const z = Number.isFinite(e.x) ? ` @ ${mapZone(e.x, e.y)}` : ''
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
