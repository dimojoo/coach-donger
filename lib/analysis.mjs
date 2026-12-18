// Match-v5 uses milliseconds for event timestamps. All times below the import
// boundary are seconds on the game clock, independent of any recording offset.
const queues = new Map([
  [0, 'Custom'], [400, 'Normal Draft'], [420, 'Ranked Solo/Duo'],
  [430, 'Normal Blind'], [440, 'Ranked Flex'], [450, 'ARAM'],
  [480, 'Swiftplay'], [490, 'Quickplay'], [700, 'Clash'], [720, 'ARAM Clash']
])

const number = value => Number.isFinite(value) && value >= 0 ? value : null
const label = value => typeof value === 'string' ? value.trim().slice(0, 128) : ''
const validId = value => Number.isInteger(value) && value > 0 && value <= 64
const hasPosition = e => Number.isFinite(e.x) && Number.isFinite(e.y)

export function normalizeTimeline(timeline) {
  const frames = timeline?.info?.frames
  if (!Array.isArray(frames) || !frames.length) throw new Error('Expected a Match-v5 timeline with frames.')
  const events = []
  const seen = new Set()
  for (const frame of frames) {
    if (!Array.isArray(frame?.events)) throw new Error('A timeline frame is missing its events.')
    for (const e of frame.events) {
      if (e?.type !== 'CHAMPION_KILL') continue
      if (number(e.timestamp) == null || !validId(e.victimId) || !(e.killerId === 0 || validId(e.killerId))) {
        throw new Error('Invalid champion kill in timeline.')
      }
      const key = e.timestamp + '/' + e.victimId
      if (seen.has(key)) continue
      seen.add(key)
      const assists = Array.isArray(e.assistingParticipantIds) ? e.assistingParticipantIds.filter(validId) : []
      const event = { time: e.timestamp / 1000, killer: e.killerId, victim: e.victimId, assists: [...new Set(assists)] }
      if (e.position && hasPosition(e.position)) Object.assign(event, { x: e.position.x, y: e.position.y })
      events.push(event)
      if (events.length > 5000) throw new Error('Timeline contains too many kills.')
    }
  }
  return events.sort((a, b) => a.time - b.time)
}

function participant(p) {
  if (!validId(p?.participantId) || !Number.isInteger(p.teamId) || !label(p.championName)) {
    throw new Error('Invalid participant in match.')
  }
  const riotName = label(p.riotIdGameName) || label(p.riotIdName)
  const tag = label(p.riotIdTagline)
  const lane = number(p.totalMinionsKilled)
  const jungle = number(p.neutralMinionsKilled)
  return {
    id: p.participantId, name: riotName ? riotName + (tag ? '#' + tag : '') : label(p.summonerName),
    puuid: label(p.puuid), champion: label(p.championName), team: p.teamId,
    role: label(p.teamPosition) || label(p.individualPosition), win: typeof p.win === 'boolean' ? p.win : null,
    kills: number(p.kills), deaths: number(p.deaths), assists: number(p.assists),
    cs: lane == null && jungle == null ? null : (lane ?? 0) + (jungle ?? 0),
    gold: number(p.goldEarned), vision: number(p.visionScore), damage: number(p.totalDamageDealtToChampions),
    level: number(p.champLevel), timeDead: number(p.totalTimeSpentDead),
    wardsPlaced: number(p.wardsPlaced), wardsKilled: number(p.wardsKilled),
    items: Array.from({ length: 7 }, (_, i) => number(p['item' + i]) ?? 0)
  }
}

export function normalizeMatch(match, timeline) {
  const id = label(match?.metadata?.matchId).toUpperCase()
  const info = match?.info
  if (!/^[A-Z0-9]+_\d+$/.test(id) || !Array.isArray(info?.participants) ||
      !info.participants.length || info.participants.length > 64) {
    throw new Error('Expected a Match-v5 match with a match ID and participants.')
  }
  const timelineId = label(timeline?.metadata?.matchId).toUpperCase()
  if (timelineId && timelineId !== id) throw new Error('Timeline is for a different match.')
  const participants = info.participants.map(participant)
  if (new Set(participants.map(p => p.id)).size !== participants.length) {
    throw new Error('Participant IDs must be unique.')
  }
  const patch = label(info.gameVersion).split('.').slice(0, 2).join('.')
  let duration = number(info.gameDuration)
  // Before patch 11.20 the match duration was in ms. Allow minimal modern
  // exports without gameEndTimestamp when their duration is already seconds.
  const [major, minor] = patch.split('.').map(Number)
  if (!info.gameEndTimestamp && (duration > 86400 || (major && (major < 11 || major === 11 && minor < 20)))) {
    duration /= 1000
  }
  if (!duration || duration > 86400) throw new Error('Invalid game duration.')
  return {
    id, duration, patch, playedAt: number(info.gameStartTimestamp) ?? number(info.gameCreation),
    queue: queues.get(info.queueId) ?? (label(info.gameMode) || 'Unknown'),
    participants, hasTimeline: timeline != null, events: timeline == null ? [] : normalizeTimeline(timeline)
  }
}

function playerFor(match, playerId) {
  const player = match.participants.find(p => p.id === Number(playerId))
  if (!player) throw new Error('Select a participant in this match.')
  return player
}

function ratio(n, d, digits) {
  if (n == null || !d) return null
  return Number((n / d).toFixed(digits))
}

function teamKills(match, player) {
  const team = match.participants.filter(p => p.team === player.team)
  if (!team.every(p => number(p.kills) != null)) return null
  return team.reduce((sum, p) => sum + p.kills, 0)
}

// Weight rates by minutes played and kill participation by team kills.
// Unknown fields are excluded from both halves of each ratio.
function totals(rows) {
  const sum = key => rows.reduce((s, row) => s + (row.player[key] ?? 0), 0)
  const count = key => rows.some(row => row.player[key] == null) ? null : sum(key)
  const perMinute = (key, digits) => {
    const seconds = rows.reduce((s, { match, player }) => s + (player[key] == null ? 0 : match.duration), 0)
    return ratio(60 * sum(key), seconds, digits)
  }
  let takedowns = 0, availableKills = 0, wins = 0, losses = 0
  let kdaKills = 0, kdaDeaths = 0
  for (const { match, player: p } of rows) {
    if (p.win === true) wins++
    if (p.win === false) losses++
    if (p.kills == null || p.assists == null) continue
    const kills = teamKills(match, p)
    if (kills && p.kills + p.assists <= kills) {
      availableKills += kills
      takedowns += p.kills + p.assists
    }
    if (p.deaths != null) {
      kdaKills += p.kills + p.assists
      kdaDeaths += p.deaths
    }
  }
  return {
    games: rows.length, wins, losses, winRate: ratio(100 * wins, wins + losses, 1),
    kills: count('kills'), deaths: count('deaths'), assists: count('assists'),
    kda: ratio(kdaKills, kdaDeaths, 2), kp: ratio(100 * takedowns, availableKills, 1),
    csPerMin: perMinute('cs', 1), visionPerMin: perMinute('vision', 2),
    damagePerMin: perMinute('damage', 0), goldPerMin: perMinute('gold', 0)
  }
}

export function season(rows) {
  const unique = new Map()
  for (const { match, playerId } of rows) {
    unique.set(match.id, { match, player: playerFor(match, playerId) })
  }
  const games = [...unique.values()]
  const champions = new Map()
  for (const row of games) {
    const key = row.player.champion
    if (!champions.has(key)) champions.set(key, [])
    champions.get(key).push(row)
  }
  return {
    ...totals(games),
    champions: [...champions].map(([champion, group]) => ({ champion, ...totals(group) }))
      .sort((a, b) => b.games - a.games || b.wins - a.wins || a.champion.localeCompare(b.champion))
  }
}

// A fight is an estimate. Keep simultaneous skirmishes on opposite sides
// of the map separate, and fall back to shared participants without positions.
function teamfights(events, participants) {
  const groups = []
  let active = []
  for (const e of events) {
    if (!e.killer) continue
    const ids = [e.killer, e.victim, ...(e.assists ?? [])]
    active = active.filter(g => e.time - g.last.time <= 12 && e.time - g.first.time <= 35)
    const group = active.findLast(g => {
      if (hasPosition(e) && g.position) {
        return Math.hypot(e.x - g.position.x, e.y - g.position.y) <= 2500
      }
      return ids.some(id => g.players.has(id))
    }) ?? { first: e, players: new Set(), count: 0 }
    if (!group.count) {
      groups.push(group)
      active.push(group)
    }
    group.count++
    group.last = e
    if (hasPosition(e)) group.position = e
    for (const id of ids) group.players.add(id)
  }
  return groups.filter(g => {
    if (g.count < 2 || g.players.size < 5) return false
    const involved = participants.filter(p => g.players.has(p.id))
    return involved.length >= 5 && [100, 200].every(team => involved.filter(p => p.team === team).length >= 2)
  })
}

function plan(match, player, events) {
  const champion = id => match.participants.find(p => p.id === id)?.champion || 'an opponent'
  const moments = []
  function add(kind, time, start, end, title, detail, extra) {
    moments.push({
      id: kind + '-' + moments.length, kind, time, title, detail, ...extra,
      start: Math.max(0, Math.floor(start)), end: Math.min(match.duration, Math.ceil(end))
    })
  }
  const jungle = player.role === 'JUNGLE'
  add('opening', 0, 0, 300, 'Opening', jungle
    ? 'Check your first clear, lane states and first route decision.'
    : 'Watch the first three waves, early trades and ward timing.')
  for (const e of events) {
    if (e.killer === player.id) {
      add('kill', e.time, e.time - 20, e.time + 8, 'Kill on ' + champion(e.victim),
        'What created the opening? Check the next wave and your reset options.')
    } else if (e.victim === player.id) {
      add('death', e.time, e.time - 25, e.time + 8, e.killer ? 'Death to ' + champion(e.killer) : 'Execution',
        'Find the last point where you could still disengage.')
    }
  }
  for (const g of teamfights(events, match.participants)) {
    const detail = g.count + ' kills involving ' + g.players.size + ' players. '
      + (g.players.has(player.id) ? 'Check your entry and target choice.' : 'Could you rotate or trade elsewhere?')
    add('fight', g.first.time, g.first.time - 20, g.last.time + 12, 'Likely teamfight', detail,
      { involved: g.players.has(player.id), killCount: g.count })
  }
  return moments.sort((a, b) => a.time - b.time)
}

function mergeClips(moments) {
  const clips = []
  for (const m of [...moments].sort((a, b) => a.start - b.start)) {
    const prev = clips.at(-1)
    if (prev && m.start <= prev.end) {
      prev.end = Math.max(prev.end, m.end)
      prev.momentIds.push(m.id)
    } else {
      clips.push({ start: m.start, end: m.end, momentIds: [m.id] })
    }
  }
  return clips
}

function coach(match, player, moments, stats) {
  const tips = []
  const death = moments.find(m => m.kind === 'death')
  const fight = moments.filter(m => m.kind === 'fight')
    .sort((a, b) => b.involved - a.involved || b.killCount - a.killCount)[0]
  const opponent = player.role && match.participants.find(p => p.team !== player.team && p.role === player.role)
  const add = (title, body, time = null) => tips.push({ title, body, time })

  const trades = []
  let lastKill
  for (const m of moments) {
    if (m.kind === 'kill') lastKill = m
    if (m.kind !== 'death') continue
    if (lastKill && m.time - lastKill.time <= 15) trades.push(m)
    lastKill = null
  }
  if (trades.length) {
    const frequency = trades.length === 1 ? 'One death came' : trades.length + ' deaths came'
    add('Check the cost of a kill', frequency + ' within 15 seconds of a kill. Rewind to the commitment and judge whether the trade was worth it.', trades[0].time)
  } else if (death) {
    const early = stats.earlyDeaths > 1 ? stats.earlyDeaths + ' deaths before 10:00. ' : ''
    add('Review your first death', early + death.title + '. Rewind to check nearby allies, visible enemies and your safest exit.', death.time)
  } else if (player.deaths > 0) {
    add('Review your exits', 'You died ' + player.deaths + (player.deaths === 1 ? ' time.' : ' times.')
      + ' Add a kill timeline to pinpoint deaths. Check which decisions left you without an escape.')
  }

  if (player.role === 'UTILITY' || player.role === 'SUPPORT') {
    const vision = player.vision == null ? '' : 'Your vision score was ' + player.vision + '. '
    add('Plan your first ward', vision + 'Which route needs coverage? Find a moment when your lane partner could safely stay alone.', 0)
  } else {
    let farm = stats.csPerMin == null ? '' : 'You averaged ' + stats.csPerMin + ' CS/min. '
    if (opponent && player.cs != null && opponent.cs != null) {
      farm = 'You finished with ' + player.cs + ' CS to ' + opponent.champion + '’s ' + opponent.cs + '. '
    }
    if (player.role === 'JUNGLE') {
      add('Trace your first clear', farm + 'At each camp, check the nearest lane and decide which route you would take next.', 0)
    } else {
      add('Count missed last hits', farm + 'On the first three waves, count minions you could have taken safely during trades.', 0)
    }
  }
  if (fight) {
    add('Review a likely teamfight', fight.detail, fight.time)
  } else if (stats.kp != null) {
    const takedown = moments.find(m => m.kind === 'kill')
    add('Check your follow-up', 'You took part in ' + stats.kp
      + '% of team kills. After a takedown, compare pushing, recalling and moving to an objective.', takedown?.time)
  }
  return tips
}

export function analyze(match, playerId) {
  const player = playerFor(match, playerId)
  const events = (match.events ?? []).filter(e => e.time >= 0 && e.time <= match.duration)
    .sort((a, b) => a.time - b.time)
  const hasTimeline = match.hasTimeline === true || events.length > 0
  const stats = totals([{ match, player }])
  stats.earlyDeaths = hasTimeline ? events.filter(e => e.victim === player.id && e.time < 600).length : null
  const moments = plan(match, player, events)
  const clips = mergeClips(moments)
  const reviewSeconds = clips.reduce((s, c) => s + c.end - c.start, 0)
  return { player, stats, moments, clips, reviewSeconds, hasTimeline, tips: coach(match, player, moments, stats) }
}
