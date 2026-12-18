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
    }) ?? { first: e, players: new Set(), count: 0, events: [] }
    if (!group.count) {
      groups.push(group)
      active.push(group)
    }
    group.count++
    group.last = e
    group.events.push(e)
    if (hasPosition(e)) group.position = e
    for (const id of ids) group.players.add(id)
  }
  return groups.filter(g => {
    if (g.count < 2 || g.players.size < 5) return false
    const involved = participants.filter(p => g.players.has(p.id))
    return involved.length >= 5 && [100, 200].every(team => involved.filter(p => p.team === team).length >= 2)
  })
}

function summarizeFight(group, match, player) {
  const teamOf = id => match.participants.find(p => p.id === id)?.team
  let allyKills = 0
  let enemyKills = 0
  let myKills = 0
  let myAssists = 0
  let died = false
  const diedFirst = group.events[0]?.victim === player.id
  for (const ev of group.events) {
    const victimTeam = teamOf(ev.victim)
    if (victimTeam && victimTeam !== player.team) allyKills++
    else if (victimTeam === player.team) enemyKills++
    if (ev.killer === player.id) myKills++
    if (ev.assists?.includes(player.id)) myAssists++
    if (ev.victim === player.id) died = true
  }
  const involved = group.players.has(player.id)
  const outcome = allyKills > enemyKills ? 'won' : enemyKills > allyKills ? 'lost' : 'even'
  return { allyKills, enemyKills, myKills, myAssists, died, diedFirst, involved, outcome, playerCount: group.players.size }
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
  const earlyDeaths = events.filter(e => e.victim === player.id && e.time < 300).length
  const earlyTakedowns = events.filter(e => (e.killer === player.id || e.assists?.includes(player.id)) && e.time < 300).length
  const openingDetail = earlyDeaths > 0
    ? `Rough opening 5 minutes (${earlyDeaths} early ${earlyDeaths === 1 ? 'death' : 'deaths'}) — gave up early tempo and XP.`
    : earlyTakedowns > 0
      ? `Strong opening 5 minutes (${earlyTakedowns} early ${earlyTakedowns === 1 ? 'takedown' : 'takedowns'}, 0 deaths) — built an early tempo lead.`
      : jungle
        ? 'Clean opening clear with zero early deaths — kept your first route and camp tempo intact.'
        : 'Stable first 5 minutes with zero deaths — held lane state cleanly through the opening waves.'
  add('opening', 0, 0, 300, 'Opening', openingDetail)

  for (const e of events) {
    const assistCount = e.assists?.length || 0
    if (e.killer === player.id) {
      const victimName = champion(e.victim)
      const detail = assistCount === 0
        ? `Solo kill on ${victimName} — strong punish on their positioning. Crash the wave immediately if safe so they lose XP to tower, then reset.`
        : `Secured kill on ${victimName} with ${assistCount} ${assistCount === 1 ? 'ally' : 'allies'} — convert the numbers advantage into plates, deep vision, or an objective.`
      add('kill', e.time, e.time - 20, e.time + 8, 'Kill on ' + victimName, detail)
    } else if (e.victim === player.id) {
      if (!e.killer) {
        add('death', e.time, e.time - 25, e.time + 8, 'Execution',
          'Executed to objective/tower without giving enemy kill gold.')
      } else {
        const killerName = champion(e.killer)
        const attackers = 1 + assistCount
        const detail = attackers >= 3
          ? `Collapsed on by ${attackers} enemies (finished by ${killerName}) — overextended without vision or nearby teammates to cover the flank.`
          : attackers === 2
            ? `Caught 1v2 by ${killerName} +1 — pushed past safety while enemy jungler/roam threat was unaccounted for.`
            : e.time < 600
              ? `Lost an early 1v1 to ${killerName} — disrespected their early all-in damage, level lead, or cooldown window.`
              : `Solo-killed by ${killerName} — took an unfavorable duel instead of clearing waves safely.`
        add('death', e.time, e.time - 25, e.time + 8, 'Death to ' + killerName, detail)
      }
    }
  }
  for (const g of teamfights(events, match.participants)) {
    const f = summarizeFight(g, match, player)
    const title = f.outcome === 'won'
      ? `Won teamfight (${f.allyKills}v${f.enemyKills})`
      : f.outcome === 'lost'
        ? `Lost teamfight (${f.allyKills}v${f.enemyKills})`
        : `Even teamfight (${f.allyKills}v${f.enemyKills})`
    let detail
    if (!f.involved) {
      detail = f.outcome === 'lost'
        ? `Your team lost ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players without you there — rotate earlier on objective timers or take a tower on the cross-map push.`
        : `Your team went ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players on the other side of the map while you weren't involved.`
    } else if (f.outcome === 'won') {
      const contrib = [f.myKills && `${f.myKills} ${f.myKills === 1 ? 'kill' : 'kills'}`, f.myAssists && `${f.myAssists} ${f.myAssists === 1 ? 'assist' : 'assists'}`].filter(Boolean).join(' & ') || 'frontline pressure'
      detail = `Your team won ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players — you contributed ${contrib}${f.died ? ' before going down.' : ' and stayed alive to push afterward.'}`
    } else if (f.outcome === 'lost') {
      detail = f.diedFirst
        ? `Lost ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players — getting caught first triggered the enemy collapse.`
        : `Lost ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players${f.died ? ' and went down in the fight' : ''} — avoid committing into outnumbered or choke-point engages.`
    } else {
      detail = `Broke even ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players${f.died ? ', though dying kept you from collecting waves afterward.' : ' and you survived to collect waves afterward.'}`
    }
    add('fight', g.first.time, g.first.time - 20, g.last.time + 12, title, detail,
      { involved: f.involved, killCount: g.count, fight: f })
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

function coach(match, player, moments, stats, events) {
  const tips = []
  const add = (verdict, title, body, time = null) => tips.push({ verdict, title, body, time })
  const opponent = player.role && match.participants.find(p => p.team !== player.team && p.role === player.role)
  const allies = match.participants.filter(p => p.team === player.team)
  const jungle = player.role === 'JUNGLE'
  const support = player.role === 'UTILITY' || player.role === 'SUPPORT'

  const deaths = moments.filter(m => m.kind === 'death')
  const firstDeath = deaths[0]
  const firstEarlyDeath = deaths.find(m => m.time < 600)
  const fights = moments.filter(m => m.kind === 'fight')

  // 1. Kill-trading, early laning survival, and overall death discipline
  const trades = []
  let lastKill = null
  for (const m of moments) {
    if (m.kind === 'kill') lastKill = m
    if (m.kind !== 'death') continue
    if (lastKill && m.time - lastKill.time <= 15) trades.push({ kill: lastKill, death: m })
    lastKill = null
  }

  if (trades.length) {
    const first = trades[0]
    const windowEvents = events.filter(e => e.time >= first.kill.time - 8 && e.time <= first.death.time + 10)
    const teamOf = id => match.participants.find(p => p.id === id)?.team
    const allyEx = windowEvents.filter(e => teamOf(e.victim) && teamOf(e.victim) !== player.team).length
    const enemyEx = windowEvents.filter(e => teamOf(e.victim) === player.team).length
    const gap = Math.max(1, Math.round(first.death.time - first.kill.time))
    if (allyEx >= enemyEx + 2) {
      add('good', 'Profitable aggressive trade',
        `You went down ${gap}s after scoring a kill, but your commit forced a ${allyEx}-for-${enemyEx} exchange in your team's favor.`,
        first.death.time)
    } else {
      add('bad',
        trades.length === 1 ? 'Overstayed after getting a kill' : `Died right after getting a kill (${trades.length}x)`,
        trades.length === 1
          ? `You died ${gap}s after securing ${first.kill.title.toLowerCase()} (${allyEx}-for-${enemyEx} trade), giving tempo and gold right back instead of disengaging immediately.`
          : `${trades.length} of your deaths happened within 15 seconds of your own kill — reset immediately after securing a pick instead of staying at low HP/cooldowns.`,
        first.death.time)
    }
  } else if (firstEarlyDeath) {
    const count = stats.earlyDeaths || 1
    add('bad',
      count > 1 ? `Died ${count} times before 10:00` : 'Gave up an early lane death',
      count > 1
        ? `${count} pre-10-minute deaths (starting with ${firstEarlyDeath.title.toLowerCase()}) put you behind on XP and lane priority. Back off earlier when enemy engage or jungle ganks aren't warded.`
        : `Dying before 10:00 (${firstEarlyDeath.title.toLowerCase()}) ceded wave control and early tempo. Respect enemy level spikes and unwarded river timings.`,
      firstEarlyDeath.time)
  } else if (stats.earlyDeaths === 0 && match.duration >= 600) {
    const earlyTd = events.filter(e => e.time < 600 && (e.killer === player.id || e.assists?.includes(player.id))).length
    add('good', 'Zero deaths in the first 10 minutes',
      `You played a disciplined opening 10 minutes without dying${earlyTd ? ` while picking up ${earlyTd} early ${earlyTd === 1 ? 'takedown' : 'takedowns'}` : ''}, keeping your XP and gold curve intact.`,
      0)
  } else if (!firstDeath && player.deaths > 0) {
    add(player.deaths >= 6 ? 'bad' : 'note',
      player.deaths >= 6 ? `High death count (${player.deaths} deaths)` : `${player.deaths} ${player.deaths === 1 ? 'death' : 'deaths'} recorded`,
      player.deaths >= 6
        ? `Dying ${player.deaths} times gave up significant map pressure and farm windows. Load the replay or Riot timeline to pinpoint each pick.`
        : `You died ${player.deaths} ${player.deaths === 1 ? 'time' : 'times'} this game (add a timeline to jump to exact death timestamps).`)
  }

  if (player.deaths != null && player.deaths >= 7 && (!stats.earlyDeaths || stats.earlyDeaths <= 1)) {
    const greyPct = player.timeDead ? Math.round(100 * player.timeDead / match.duration) : null
    const targetDeath = deaths.find(d => d.time >= 600) || firstDeath
    add('bad', `Too much time spent dead (${player.deaths} deaths)`,
      `You died ${player.deaths} times${greyPct ? ` (${Math.round(player.timeDead)}s on grey screen — ${greyPct}% of the match)` : ''}, costing side-lane waves and objective setup in the mid/late game.`,
      targetDeath?.time ?? null)
  } else if (player.deaths != null && player.deaths <= 2 && ((player.kills ?? 0) + (player.assists ?? 0)) >= 5) {
    add('good', `Strong survival discipline (${player.kills}/${player.deaths}/${player.assists})`,
      `Only ${player.deaths} ${player.deaths === 1 ? 'death' : 'deaths'} across ${Math.round(match.duration / 60)} minutes with ${(player.kills ?? 0) + (player.assists ?? 0)} takedowns — you stayed alive consistently to pressure the map.`)
  }

  // 2. Role economy: Farming (Laners/Jungle) or Vision (Support)
  if (support) {
    const vpm = stats.visionPerMin
    const vDiff = opponent?.vision != null && player.vision != null ? player.vision - opponent.vision : null
    if ((vpm != null && vpm >= 1.5) || (vDiff != null && vDiff >= 10)) {
      add('good',
        vDiff != null && vDiff >= 10 ? `Out-warded ${opponent.champion} (${player.vision} vs ${opponent.vision} vision)` : `Strong vision control (${vpm}/min)`,
        `Your ${player.vision} vision score${vpm != null ? ` (${vpm}/min)` : ''} kept objectives and flanks lit up for your team.`)
    } else if (vpm != null && vpm < 1.0) {
      add('bad', `Low vision output (${player.vision} vision score)`,
        `At ${vpm} vision/min${vDiff != null && vDiff < 0 ? ` (${Math.abs(vDiff)} behind ${opponent.champion})` : ''}, river chokes stayed too dark. Place wards 45–60s before objectives and reset for fresh charges.`,
        0)
    }
  } else if (stats.csPerMin != null && player.cs != null) {
    const csDiff = opponent?.cs != null ? player.cs - opponent.cs : null
    const goldDiff = opponent?.gold != null && player.gold != null ? player.gold - opponent.gold : null
    const goldNote = goldDiff != null && Math.abs(goldDiff) >= 500
      ? (goldDiff > 0 ? `, +${(goldDiff / 1000).toFixed(1)}k gold ahead` : `, ${(Math.abs(goldDiff) / 1000).toFixed(1)}k gold behind`)
      : ''
    const highRate = jungle ? 6.2 : 7.0
    const solidRate = jungle ? 5.2 : 5.8

    if ((csDiff != null && csDiff >= 20) || (stats.csPerMin >= highRate && (csDiff == null || csDiff >= -10))) {
      add('good',
        opponent && csDiff != null && csDiff >= 15
          ? `Out-farmed ${opponent.champion} (${player.cs} vs ${opponent.cs} CS)`
          : `Strong farm income (${stats.csPerMin} CS/min)`,
        `You kept up ${stats.csPerMin} CS/min (${player.cs} total CS${opponent && csDiff != null ? ` vs ${opponent.champion}'s ${opponent.cs}` : ''}${goldNote}), hitting your item spikes reliably.`)
    } else if (stats.csPerMin >= solidRate && (csDiff == null || csDiff >= -12)) {
      const ahead = opponent && csDiff != null && csDiff > 0
      add('good',
        ahead ? `Edged out ${opponent.champion} in farm (${player.cs} vs ${opponent.cs} CS)` : `Solid CS pace (${stats.csPerMin} CS/min)`,
        ahead
          ? `You finished ahead of ${opponent.champion} in CS (${player.cs} to ${opponent.cs}, ${stats.csPerMin}/min${goldNote}). Collecting one extra side wave before mid rotations will push this to 8+ CS/min.`
          : `You maintained ${stats.csPerMin} CS/min (${player.cs} CS${goldNote}) — solid baseline income, with room to catch crashing side-lane waves mid-game.`)
    } else {
      add('bad',
        opponent && csDiff != null && csDiff <= -15
          ? `Fell behind ${opponent.champion} in farm (${player.cs} vs ${opponent.cs} CS)`
          : `Low farm pace (${stats.csPerMin} CS/min)`,
        `Finishing at ${player.cs} CS (${stats.csPerMin}/min${opponent && csDiff != null && csDiff < 0 ? `, ${Math.abs(csDiff)} CS behind ${opponent.champion}` : ''}${goldNote}) delayed your item power spikes. Catch crashing side waves before grouping mid.`,
        0)
    }
  }

  // 3. Teamfight execution & map impact
  const lostFight = fights
    .filter(m => m.fight?.outcome === 'lost' && (m.fight.diedFirst || m.fight.died || !m.fight.involved))
    .sort((a, b) => (b.fight.diedFirst - a.fight.diedFirst) || (b.killCount - a.killCount))[0]
  const wonFight = fights
    .filter(m => m.fight?.outcome === 'won' && m.fight.involved)
    .sort((a, b) => ((b.fight.myKills + b.fight.myAssists) - (a.fight.myKills + a.fight.myAssists)) || (b.killCount - a.killCount))[0]

  if (lostFight) {
    const f = lostFight.fight
    if (!f.involved) {
      add('bad', `Absent from a lost ${f.allyKills}v${f.enemyKills} teamfight`,
        `Your team lost ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players without you in the fight. Move earlier on objective spawn timers or trade a tower on the opposite side.`,
        lostFight.time)
    } else if (f.diedFirst) {
      add('bad', `Caught first in a ${f.allyKills}v${f.enemyKills} teamfight loss`,
        `Getting picked first triggered a ${f.allyKills}-for-${f.enemyKills} collapse across ${f.playerCount} players. Let frontline or wards check dark chokes before stepping up.`,
        lostFight.time)
    } else {
      add('bad', `Lost a key ${f.allyKills}v${f.enemyKills} teamfight`,
        `The enemy won this ${f.playerCount}-player brawl ${f.enemyKills}-for-${f.allyKills}${f.died ? ' and took you down' : ''}. Wait for key enemy engage cooldowns instead of committing into a losing setup.`,
        lostFight.time)
    }
  }

  if (wonFight) {
    const f = wonFight.fight
    const contrib = [f.myKills && `${f.myKills} ${f.myKills === 1 ? 'kill' : 'kills'}`, f.myAssists && `${f.myAssists} ${f.myAssists === 1 ? 'assist' : 'assists'}`].filter(Boolean).join(' & ') || 'strong positioning'
    add('good', `Won a decisive ${f.allyKills}v${f.enemyKills} teamfight`,
      `You helped carry a ${f.playerCount}-player fight (${contrib})${f.died ? '' : ' and stayed alive afterward to convert map objectives'}.`,
      wonFight.time)
  }

  // 4. Damage share, Kill Participation & non-support vision
  if (player.damage != null && allies.length >= 4 && allies.every(a => a.damage != null)) {
    const teamDmg = allies.reduce((s, a) => s + a.damage, 0)
    const share = teamDmg > 0 ? Math.round(100 * player.damage / teamDmg) : 0
    if (!support && share >= 27) {
      add('good', `Heavy combat damage (${share}% of team)`,
        `You dealt ${player.damage.toLocaleString()} champion damage (${stats.damagePerMin}/min), converting your gold into real fight threat.`)
    } else if (!support && match.duration >= 1200 && share > 0 && share <= 13) {
      add('bad', `Low champion damage (${share}% of team)`,
        `You only accounted for ${share}% of your team's damage (${stats.damagePerMin}/min) — look to join mid-game skirmishes on your item spikes instead of playing completely passive.`)
    }
  }

  if (!fights.length && stats.kp != null) {
    const takedown = moments.find(m => m.kind === 'kill')
    if (stats.kp >= 60) {
      add('good', `Strong map presence (${stats.kp}% kill participation)`,
        `You were involved in ${stats.kp}% of your team's kills, consistently connecting with teammates on plays.`,
        takedown?.time ?? null)
    } else if (stats.kp < 35) {
      add('bad', `Isolated from team plays (${stats.kp}% kill participation)`,
        `You participated in only ${stats.kp}% of your team's kills — watch river/mid states earlier so your team isn't fighting outnumbered.`)
    }
  }

  if (!support && stats.visionPerMin != null && stats.visionPerMin < 0.45 && match.duration >= 1200) {
    add('bad', `Neglected ward coverage (${player.vision} vision score)`,
      `Only ${stats.visionPerMin} vision/min left your side-lane flanks dark and vulnerable to ganks or picks.`)
  }

  return tips.slice(0, 5)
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
  return { player, stats, moments, clips, reviewSeconds, hasTimeline, tips: coach(match, player, moments, stats, events) }
}
