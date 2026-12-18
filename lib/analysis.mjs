// Match-v5 uses milliseconds for event timestamps. All times below the import
// boundary are seconds on the game clock, independent of any recording offset.
import { analyzeFirstThreeWaves, isNonRiftMode, normalizeTimelineState } from './gamestate.mjs'
export { isAramQueue, isNonRiftMode } from './gamestate.mjs'

const queues = new Map([
  [0, 'Custom'], [400, 'Normal Draft'], [420, 'Ranked Solo/Duo'],
  [430, 'Normal Blind'], [440, 'Ranked Flex'], [450, 'ARAM'],
  [480, 'Swiftplay'], [490, 'Quickplay'], [700, 'Clash'], [701, 'Clash'],
  [720, 'ARAM Clash'], [721, 'ARAM Clash'], [740, 'ARURF Clash'], [741, 'ARURF Clash'],
  [843, 'Swiftplay'], [900, 'ARURF'], [1700, 'Arena'], [1750, 'Arena'],
  [1900, 'URF'], [2300, 'Brawl'], [2400, 'ARAM: Mayhem'], [3270, 'ARAM: Mayhem'],
  [3500, 'ARAM: Mayhem'], [4310, 'Normal'], [4400, 'ARAM: Mayhem'], [4450, 'ARAM']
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
  const timelineState = timeline == null ? null : normalizeTimelineState(timeline)
  const rawMode = label(info.gameMode)
  const fallbackMode = rawMode.toUpperCase() === 'KIWI' ? 'ARAM: Mayhem' : (rawMode || 'Unknown')
  return {
    id, duration, patch, playedAt: number(info.gameStartTimestamp) ?? number(info.gameCreation),
    queue: queues.get(info.queueId) ?? fallbackMode,
    participants, hasTimeline: timeline != null, events: timeline == null ? [] : normalizeTimeline(timeline),
    ...(timelineState ? { timelineState } : {})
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

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

function combatContext(events, match, player, centerTime, radius = 15, targetEvent = null) {
  const teamOf = id => match.participants.find(p => p.id === id)?.team
  const rawNearby = events.filter(e => e.time >= centerTime - radius && e.time <= centerTime + radius)
  let nearby = rawNearby
  if (targetEvent) {
    const linked = new Set([player.id, targetEvent.killer, targetEvent.victim, ...(targetEvent.assists ?? [])].filter(Boolean))
    for (let pass = 0; pass < 2; pass++) {
      for (const ev of rawNearby) {
        const ids = [ev.killer, ev.victim, ...(ev.assists ?? [])].filter(Boolean)
        const closeByPos = hasPosition(targetEvent) && hasPosition(ev)
          ? Math.hypot(ev.x - targetEvent.x, ev.y - targetEvent.y) <= 2800
          : ids.some(id => linked.has(id))
        if (closeByPos) for (const id of ids) linked.add(id)
      }
    }
    nearby = rawNearby.filter(ev => {
      if (hasPosition(targetEvent) && hasPosition(ev)) {
        return Math.hypot(ev.x - targetEvent.x, ev.y - targetEvent.y) <= 2800
      }
      return [ev.killer, ev.victim, ...(ev.assists ?? [])].some(id => id && linked.has(id))
    })
  }
  let allyKills = 0
  let enemyKills = 0
  const allyIds = new Set()
  const enemyIds = new Set()
  let myDeathAfter = null

  for (const ev of nearby) {
    const participants = [ev.killer, ev.victim, ...(ev.assists ?? [])].filter(Boolean)
    for (const pid of participants) {
      const t = teamOf(pid)
      if (t === player.team) allyIds.add(pid)
      else if (t) enemyIds.add(pid)
    }
    const victimTeam = teamOf(ev.victim)
    if (victimTeam && victimTeam !== player.team) allyKills++
    else if (victimTeam === player.team) enemyKills++
    if (ev.victim === player.id && ev.time >= centerTime - 2 && ev.time <= centerTime + 16) {
      myDeathAfter = ev
    }
  }
  allyIds.add(player.id)

  const involvesMe = ev => ev.killer === player.id || ev.victim === player.id || ev.assists?.includes(player.id)
  const prior = events.filter(ev => ev.time < centerTime - radius && involvesMe(ev)).at(-1)
  const prevGap = prior ? Math.round(centerTime - prior.time) : Infinity

  return {
    allyKills,
    enemyKills,
    allyCount: allyIds.size,
    enemyCount: Math.max(1, enemyIds.size),
    myDeathAfter,
    prevTime: prior?.time ?? null,
    prevGap
  }
}

function plan(match, player, events, stats) {
  const champion = id => match.participants.find(p => p.id === id)?.champion || 'an opponent'
  const opponent = player.role && match.participants.find(p => p.team !== player.team && p.role === player.role)
  const moments = []
  function add(kind, time, start, end, title, detail, extra = {}) {
    moments.push({
      id: kind + '-' + moments.length, kind, time, title, detail, ...extra,
      start: Math.max(0, Math.floor(start)), end: Math.min(match.duration, Math.ceil(end))
    })
  }
  const nonRift = isNonRiftMode(match)
  const jungle = !nonRift && player.role === 'JUNGLE'
  const support = !nonRift && (player.role === 'UTILITY' || player.role === 'SUPPORT')
  const earlyDeaths = events.filter(e => e.victim === player.id && e.time < 300).length
  const earlyTakedowns = events.filter(e => (e.killer === player.id || e.assists?.includes(player.id)) && e.time < 300).length
  const waveCheck = nonRift ? null : analyzeFirstThreeWaves(match, player.id)

  if (waveCheck) {
    add('opening', 0, 0, 300, waveCheck.title, waveCheck.detail, {
      verdict: waveCheck.verdict,
      verdictLabel: waveCheck.verdictLabel,
      coaching: waveCheck.coaching
    })
  } else if (!nonRift && earlyDeaths > 0) {
    add('opening', 0, 0, 300, jungle ? 'First Clear' : 'Early Lane',
      jungle
        ? `Died ${earlyDeaths} ${earlyDeaths === 1 ? 'time' : 'times'} during your first clear / early river — losing camp tempo, XP, and Scuttle control.`
        : `Died ${earlyDeaths} ${earlyDeaths === 1 ? 'time' : 'times'} in the opening minutes — dropping minion XP, losing wave control, and giving up early lane tempo.`,
      {
        verdict: 'bad',
        verdictLabel: jungle ? 'Rough First Clear' : 'Rough Early Lane',
        coaching: jungle
          ? 'Keep your HP high by kiting camps, finish your first clear cleanly before 3:30, and only contest Scuttle or early skirmishes when your adjacent lanes have priority.'
          : 'Respect early level-up spikes and the 3:00–3:30 jungler gank timer: let the wave pull toward your turret if you lose push instead of trading into a bigger enemy wave.'
      })
  } else if (!nonRift && earlyTakedowns > 0) {
    add('opening', 0, 0, 300, jungle ? 'First Clear' : 'Early Lane',
      jungle
        ? `Strong first clear (${earlyTakedowns} early ${earlyTakedowns === 1 ? 'takedown' : 'takedowns'}, 0 deaths) — pathed cleanly into an early play without falling behind on camps.`
        : `Won early lane (${earlyTakedowns} early ${earlyTakedowns === 1 ? 'takedown' : 'takedowns'}, 0 deaths) — built early tempo without dropping HP or wave control.`,
      {
        verdict: 'good',
        verdictLabel: jungle ? 'Strong First Clear' : 'Strong Early Lane',
        coaching: jungle
          ? 'Recall immediately after the early play and sequence straight into your second camp respawn (4:00–4:20) to snowball your level lead.'
          : 'Crash the stacked wave fully under enemy turret after winning early trades so you can take a free reset or let the wave bounce back into a freeze.'
      })
  }

  const fightGroups = teamfights(events, match.participants)
  const inTeamfightWindow = t => fightGroups.some(g => t >= g.first.time - 15 && t <= g.last.time + 12)

  let lastKillByMe = null
  let lastTradeTime = -Infinity

  for (const e of events) {
    const assistCount = e.assists?.length || 0
    const ctx = combatContext(events, match, player, e.time, 15, e)

    if (e.killer === player.id) {
      lastKillByMe = e
      const victimName = champion(e.victim)
      if (ctx.myDeathAfter && ctx.allyKills <= ctx.enemyKills) {
        const deathGap = Math.max(1, Math.round(ctx.myDeathAfter.time - e.time))
        add('kill', e.time, e.time - 20, e.time + 8, 'Kill on ' + victimName,
          nonRift
            ? `Forced the kill on ${victimName}, then died ${deathGap}s later in a ${ctx.allyKills}-for-${ctx.enemyKills} exchange — handing gold right back.`
            : `Forced the kill on ${victimName}, then died ${deathGap}s later in a ${ctx.allyKills}-for-${ctx.enemyKills} exchange — throwing back kill gold and missing the wave crashing while dead.`,
          {
            verdict: 'bad',
            verdictLabel: 'Bad Trade (1-for-1 Overstay)',
            coaching: nonRift
              ? 'Save a mobility or disengage cooldown before diving in — trading 1-for-1 is only worth it when you are sitting on a big gold stack to buy an item spike.'
              : 'Chunk them out of lane and farm the guaranteed wave under tower instead of forcing a dive/all-in that trades 1-for-1.'
          })
      } else if (ctx.enemyKills > ctx.allyKills) {
        add('kill', e.time, e.time - 20, e.time + 8, 'Kill on ' + victimName,
          `Picked up ${victimName}, but taking this ${ctx.allyCount}v${ctx.enemyCount} skirmish lost your team ${ctx.allyKills}-for-${ctx.enemyKills} overall.`,
          {
            verdict: 'bad',
            verdictLabel: `Bad Fight (${ctx.allyKills}v${ctx.enemyKills} Loss)`,
            coaching: nonRift
              ? 'Pass on outnumbered engages even when one low-HP target looks killable — wait for your team to respawn so you fight on even numbers.'
              : 'Pass on outnumbered skirmishes even when one low-HP target looks killable — catching a side wave beats trading 1 kill for multiple ally deaths.'
          })
      } else if (ctx.myDeathAfter) {
        add('kill', e.time, e.time - 20, e.time + 8, 'Kill on ' + victimName,
          nonRift
            ? `Secured ${victimName} in a winning ${ctx.allyKills}-for-${ctx.enemyKills} exchange before going down.`
            : `Secured ${victimName} in a winning ${ctx.allyKills}-for-${ctx.enemyKills} exchange, though dying afterward kept you from farming the wave and plates.`,
          {
            verdict: 'mixed',
            verdictLabel: `Traded Life (${ctx.allyKills}v${ctx.enemyKills})`,
            coaching: nonRift
              ? 'Dying in a winning fight is fine if you had unspent gold to reset on; otherwise hold your escape so you can hit the enemy turret afterward.'
              : 'Plan your disengage path before committing your final cooldown so you survive to collect the post-fight minion wave.'
          })
      } else {
        add('kill', e.time, e.time - 20, e.time + 8, 'Kill on ' + victimName,
          assistCount === 0
            ? `Clean solo kill on ${victimName} without dying — great trade window and damage calculation.`
            : `Good fight to take (${ctx.allyCount}v${ctx.enemyCount}, ${ctx.allyKills}-for-${ctx.enemyKills}) — secured ${victimName} cleanly and stayed alive on the map.`,
          {
            verdict: 'good',
            verdictLabel: assistCount === 0 ? 'Good Solo Kill' : `Good Fight (${ctx.allyCount}v${ctx.enemyCount})`,
            coaching: nonRift
              ? 'Use the numbers advantage right away to push the wave into turret and take tower damage before the enemy respawns.'
              : `Shove the wave straight into turret so ${victimName} loses a full wave of gold and XP while respawning, then reset.`
          })
      }
    } else if (e.victim === player.id) {
      if (!e.killer) {
        add('death', e.time, e.time - 25, e.time + 8, 'Execution',
          nonRift
            ? 'Executed to turret without granting enemy kill gold — clean way to reset and spend gold.'
            : 'Executed to tower/monster without granting enemy kill gold, though grey-screen time still cost map tempo.',
          {
            verdict: nonRift ? 'good' : 'mixed',
            verdictLabel: 'Execution',
            coaching: nonRift
              ? 'Great way to spend gold and come back full HP without giving the enemy team kill gold or bounty.'
              : 'Only execute intentionally when denying an inevitable gank or fast-recalling after crashing a wave.'
          })
      } else {
        const killerName = champion(e.killer)
        const attackers = 1 + assistCount
        const overstay = lastKillByMe && (e.time - lastKillByMe.time) <= 15 && ctx.allyKills <= ctx.enemyKills
        if (overstay) {
          add('death', e.time, e.time - 25, e.time + 8, 'Death to ' + killerName,
            nonRift
              ? `Overstayed on low HP/cooldowns after your kill and died to ${killerName} (${ctx.allyKills}-for-${ctx.enemyKills} trade).`
              : `Overstayed on low HP/cooldowns after your kill and died to ${killerName} (${ctx.allyKills}-for-${ctx.enemyKills} trade), losing your wave advantage.`,
            {
              verdict: 'bad',
              verdictLabel: 'Overstayed After Kill',
              coaching: nonRift
                ? 'Back off behind your frontline after securing a pick unless you intentionally want to die and spend a large gold stack.'
                : 'Walk back immediately after securing a kill — surviving lets you clear/recall cleanly instead of handing tempo right back.'
            })
        } else if (ctx.prevGap <= 75 && e.time >= 480 && (!nonRift || ctx.enemyKills > ctx.allyKills)) {
          add('death', e.time, e.time - 25, e.time + 8, 'Death to ' + killerName,
            nonRift
              ? `Re-engaged just ${ctx.prevGap}s after your last fight and died to ${killerName} in a ${ctx.allyKills}-for-${ctx.enemyKills} loss.`
              : `Took another fight just ${ctx.prevGap}s after your last combat and died to ${killerName} — you shouldn't take this fight when you could catch a wave under tower and reset.`,
            {
              verdict: 'bad',
              verdictLabel: nonRift ? 'Staggered Re-Engage' : 'Bad Fight — Catch Wave Instead',
              coaching: nonRift
                ? 'Avoid forcing back-to-back fights on low HP or missing ultimates — hold under turret until your team regroups.'
                : 'Skip back-to-back skirmishes. Pull back to your turret, collect the guaranteed crashing wave (~150g + solo XP), and recall to spend gold.'
            })
        } else if (nonRift && ctx.allyCount >= ctx.enemyCount) {
          const wonExchange = ctx.allyKills > ctx.enemyKills
          const evenExchange = ctx.allyKills === ctx.enemyKills && ctx.allyKills > 0
          add('death', e.time, e.time - 25, e.time + 8, 'Death to ' + killerName,
            wonExchange
              ? `Focused down by ${killerName}${attackers > 1 ? ` (+${attackers - 1})` : ''}, though your team came out ahead ${ctx.allyKills}-for-${ctx.enemyKills} in the ${ctx.allyCount}v${ctx.enemyCount} fight.`
              : evenExchange
                ? `Went down to ${killerName}${attackers > 1 ? ` (+${attackers - 1})` : ''} in an even ${ctx.allyKills}-for-${ctx.enemyKills} (${ctx.allyCount}v${ctx.enemyCount}) brawl.`
                : `Focused down by ${killerName}${attackers > 1 ? ` (+${attackers - 1})` : ''} in a ${ctx.allyKills}-for-${ctx.enemyKills} (${ctx.allyCount}v${ctx.enemyCount}) teamfight loss.`,
            {
              verdict: wonExchange ? 'mixed' : 'bad',
              verdictLabel: wonExchange
                ? `Traded Life (${ctx.allyKills}v${ctx.enemyKills} Win)`
                : evenExchange
                  ? `Focused in ${ctx.allyCount}v${ctx.enemyCount} Brawl`
                  : `Caught in ${ctx.allyCount}v${ctx.enemyCount} Loss`,
              coaching: wonExchange
                ? 'Good time to spend your unspent gold on respawn — if you didn\'t have an item buy ready, kite back behind your frontline once enemy focus turns onto you.'
                : 'Track key enemy engage/snowball and burst cooldowns before stepping into range so multiple enemies cannot focus you down first.'
            })
        } else if (attackers >= 2 || ctx.enemyCount > ctx.allyCount) {
          const outnumbered = ctx.enemyCount > ctx.allyCount
          add('death', e.time, e.time - 25, e.time + 8, 'Death to ' + killerName,
            nonRift
              ? `Caught outnumbered (${ctx.allyCount}v${ctx.enemyCount}, finished by ${killerName}) while teammates were staggered or out of range.`
              : attackers >= 3
                ? `Collapsed on 1v${attackers}${!outnumbered ? ` during a ${ctx.allyCount}v${ctx.enemyCount}` : ''} (finished by ${killerName}) — stepped into multi-man focus range.`
                : `Fought outnumbered (${ctx.allyCount}v${ctx.enemyCount}) against ${killerName} instead of conceding lane space and waiting for the wave at turret.`,
            {
              verdict: 'bad',
              verdictLabel: outnumbered
                ? `Bad Fight (${ctx.allyCount}v${ctx.enemyCount} Outnumbered)`
                : `Focused 1v${attackers} (${ctx.allyCount}v${ctx.enemyCount})`,
              coaching: nonRift
                ? 'Give up space and clear safely near turret until your teammates respawn — staggered outnumbered deaths snowball into lost towers.'
                : 'When outnumbered or unwarded, give up the river/mid-lane space and catch the wave under your tower — 2 waves equals a kill of gold with zero death risk.'
            })
        } else {
          add('death', e.time, e.time - 25, e.time + 8, 'Death to ' + killerName,
            nonRift
              ? `Lost a 1v1 skirmish to ${killerName}.`
              : e.time < 600
                ? `Lost an early 1v1 trade/all-in to ${killerName}, conceding lane control and minions dying to your turret while dead.`
                : `Took a losing 1v1 duel against ${killerName} instead of farming the side wave safely under turret.`,
            {
              verdict: 'bad',
              verdictLabel: nonRift ? 'Lost 1v1 Skirmish' : (e.time < 600 ? 'Bad Early 1v1 Trade' : 'Bad 1v1 Fight Selection'),
              coaching: nonRift
                ? `Play around your teammates' engage and cooldowns instead of forcing an isolated 1v1 into ${killerName}.`
                : `You don't need to fight ${killerName} 1v1 here — clear the wave safely near turret and wait for numbers advantage or their key cooldown to be down.`
            })
        }
      }
    } else if (e.assists?.includes(player.id) && !inTeamfightWindow(e.time) && (e.time - lastTradeTime) > 22) {
      // 2v2 / 3v3 Skirmish & Trade evaluation (outside 5+ player teamfights)
      lastTradeTime = e.time
      const victimName = champion(e.victim)
      if (ctx.allyKills > ctx.enemyKills && !ctx.myDeathAfter) {
        add('trade', e.time, e.time - 18, e.time + 10,
          `Won ${ctx.allyCount}v${ctx.enemyCount} trade on ${victimName}`,
          `Good skirmish to join — your side came out ahead ${ctx.allyKills}-for-${ctx.enemyKills} (${ctx.allyCount}v${ctx.enemyCount}) and you stayed alive.`,
          {
            verdict: 'good',
            verdictLabel: `Good Trade (${ctx.allyKills}-for-${ctx.enemyKills})`,
            coaching: nonRift
              ? 'Keep up the pressure while the enemy is down a player to push the wave and chip their turret.'
              : 'Push the nearest wave or take a plate/camp right after winning the trade before recalling.'
          })
      } else if (ctx.enemyKills > ctx.allyKills || ctx.myDeathAfter) {
        add('trade', e.time, e.time - 18, e.time + 10,
          `Losing ${ctx.allyCount}v${ctx.enemyCount} skirmish (${ctx.allyKills}v${ctx.enemyKills})`,
          nonRift
            ? `Costly commit — this ${ctx.allyCount}v${ctx.enemyCount} skirmish went ${ctx.allyKills}-for-${ctx.enemyKills}${ctx.myDeathAfter ? ' and cost your life' : ''}.`
            : `Bad trade to commit to — this ${ctx.allyCount}v${ctx.enemyCount} skirmish went ${ctx.allyKills}-for-${ctx.enemyKills}${ctx.myDeathAfter ? ' and cost your life' : ''}, giving up lane wave tempo.`,
          {
            verdict: 'bad',
            verdictLabel: nonRift ? 'Costly Skirmish' : 'Bad Trade — Farm Wave Instead',
            coaching: nonRift
              ? 'Wait for key enemy engage cooldowns or for your teammates to regroup before committing to a losing skirmish.'
              : 'Avoid rotating into losing skirmishes while a minion wave is pushing to you — stay and collect guaranteed tower farm instead.'
          })
      } else {
        add('trade', e.time, e.time - 18, e.time + 10,
          `Even ${ctx.allyCount}v${ctx.enemyCount} trade on ${victimName}`,
          nonRift
            ? `Traded ${ctx.allyKills}-for-${ctx.enemyKills} in a ${ctx.allyCount}v${ctx.enemyCount} skirmish and stayed alive.`
            : `Traded ${ctx.allyKills}-for-${ctx.enemyKills} in a ${ctx.allyCount}v${ctx.enemyCount} skirmish and survived — only profitable if you shoved your wave before rotating.`,
          {
            verdict: 'mixed',
            verdictLabel: nonRift ? 'Even Skirmish' : 'Even Trade — Check Wave Cost',
            coaching: nonRift
              ? 'Look to poke and clear the wave safely afterward so your team maintains bush and turret control.'
              : 'Always crash your lane wave before moving to river skirmishes so an even 1-for-1 doesn\'t cost you 6 minions at your turret.'
          })
      }
    }
  }

  for (const g of fightGroups) {
    const f = summarizeFight(g, match, player)
    const title = f.outcome === 'won'
      ? `Won teamfight (${f.allyKills}v${f.enemyKills})`
      : f.outcome === 'lost'
        ? `Lost teamfight (${f.allyKills}v${f.enemyKills})`
        : `Even teamfight (${f.allyKills}v${f.enemyKills})`
    let detail, verdict, verdictLabel, coaching
    if (!f.involved) {
      if (f.outcome === 'lost') {
        verdict = 'bad'
        verdictLabel = `Absent — Team Lost ${f.allyKills}v${f.enemyKills}`
        detail = `Your team lost ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players while you weren't in the fight.`
        coaching = nonRift
          ? 'Sync your respawn and positioning with your frontline so your team isn\'t forced into a 4v5.'
          : 'Rotate 30–45s earlier when a major objective is up — or if your team took a bad fight without an objective, push hard to take a side-lane turret in return.'
      } else {
        verdict = 'mixed'
        verdictLabel = nonRift ? 'Out of Fight' : 'Cross-Map Split Window'
        detail = nonRift
          ? `Your team went ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players while you were out of the fight.`
          : `Your team went ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players while you stayed on another lane.`
        coaching = nonRift
          ? 'Follow up quickly when you respawn or are nearby to help push the wave into the enemy turret.'
          : 'Whenever a 4v4 breaks out across the map, immediately shove your side wave into the enemy turret to punish them for not matching you.'
      }
    } else if (f.outcome === 'won') {
      const contrib = [f.myKills && `${f.myKills} ${f.myKills === 1 ? 'kill' : 'kills'}`, f.myAssists && `${f.myAssists} ${f.myAssists === 1 ? 'assist' : 'assists'}`].filter(Boolean).join(' & ') || 'frontline pressure'
      verdict = 'good'
      verdictLabel = `Good Fight (${f.allyKills}v${f.enemyKills} Win)`
      detail = `Good fight to take — your team won ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players (${contrib})${f.died ? ' before you went down.' : ' and you stayed alive.'}`
      coaching = nonRift
        ? 'Convert won teamfights directly into turret damage and wave push, or take a clean reset if you are low HP with an item spike ready.'
        : 'Convert won teamfights straight into Baron, Dragon, or towers before recalling — don\'t base immediately if waves are nearby.'
    } else if (f.outcome === 'lost') {
      verdict = 'bad'
      verdictLabel = f.diedFirst ? 'Bad Fight — Caught First' : `Bad Fight (${f.allyKills}v${f.enemyKills} Loss)`
      detail = f.diedFirst
        ? `Getting caught first triggered a ${f.allyKills}-for-${f.enemyKills} collapse across ${f.playerCount} players.`
        : nonRift
          ? `Your team lost this ${f.playerCount}-player teamfight ${f.allyKills}-for-${f.enemyKills}${f.died ? ' and you went down' : ''}.`
          : `Bad fight to take — your team lost ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players${f.died ? ' and you went down' : ''}, bleeding map control and side-lane farm.`
      coaching = nonRift
        ? 'Respect key enemy engage/CC cooldowns and wait for your frontline or full team before committing into a 5v5.'
        : 'Unless Soul, Baron, or your Nexus is on the line, don\'t contest losing 5v5 setups — give the objective and farm side waves to hit your next item spike.'
    } else {
      verdict = f.died ? 'bad' : 'mixed'
      verdictLabel = f.died ? `Costly ${f.allyKills}v${f.enemyKills} Brawl` : `Even ${f.allyKills}v${f.enemyKills} Brawl`
      detail = nonRift
        ? `Broke even ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players${f.died ? ' and you went down in the exchange.' : ' and you stayed alive.'}`
        : `Broke even ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players${f.died ? ', and dying stopped you from catching side-lane waves afterward.' : ' and you stayed alive.'}`
      coaching = nonRift
        ? 'Look for cleaner target focus or save your disengage so you survive to push the wave after an even fight.'
        : 'Avoid coin-flip 50/50 mid brawls when no objective is spawning — catching an uncontested side wave gives guaranteed gold over an even trade.'
    }
    add('fight', g.first.time, g.first.time - 20, g.last.time + 12, title, detail,
      { involved: f.involved, killCount: g.count, fight: f, verdict, verdictLabel, coaching })
  }

  // Farming, Wave-Catching & Over-Fighting Opportunity Cost Highlights (Summoner's Rift only)
  if (!nonRift && !support && events.length > 0 && match.duration >= 900) {
    const csDiff = opponent?.cs != null && player.cs != null ? player.cs - opponent.cs : null
    const oppNote = opponent && csDiff != null
      ? ` (${player.cs} vs ${opponent.champion}'s ${opponent.cs} CS)`
      : (player.cs != null ? ` (${player.cs} CS)` : '')
    const midWindow = events.filter(ev =>
      ev.time >= 720 && ev.time <= 1140 &&
      (ev.killer === player.id || ev.victim === player.id || ev.assists?.includes(player.id))
    )
    const midDeaths = midWindow.filter(ev => ev.victim === player.id).length
    const solidCs = jungle ? 5.6 : 6.4

    // 1. 14:00 Post-Plate Side-Lane Farm Check (only surface when farm actually slipped)
    if ((midDeaths >= 2 || midWindow.length >= 4) && (stats.csPerMin == null || stats.csPerMin < 7.2)) {
      add('farm', 840, 820, 865, 'Side-lane farm drop (14:00 plates fall)',
        `Got pulled into ${midWindow.length} mid-game fights/deaths between 12:00–19:00 instead of catching side waves${stats.csPerMin != null ? ` (${stats.csPerMin} CS/min${oppNote})` : ''}.`,
        {
          verdict: 'bad',
          verdictLabel: 'Over-Fighting Over Farm',
          coaching: 'Once turret plates fall at 14:00, catch crashing side-lane waves under your turret FIRST before rotating — stop sharing or dropping waves to chase mid ARAM fights.'
        })
    } else if (stats.csPerMin != null && stats.csPerMin < solidCs) {
      add('farm', 840, 820, 865, 'Mid-game wave collection deficit (14:00)',
        `Farm pace dropped to ${stats.csPerMin} CS/min${oppNote} transitioning out of laning phase, delaying your 2- and 3-item spikes.`,
        {
          verdict: 'bad',
          verdictLabel: `Low Farm (${stats.csPerMin} CS/min)`,
          coaching: jungle
            ? 'Clear your quadrant camps in sequence before looking for ganks — skipping respawning camps puts you behind on XP even if ganks trade 1-for-1.'
            : 'Move to the open side lane after 14:00 and catch every wave before it dies to your turret instead of grouping mid with no objective up.'
        })
    }

    // 2. Rapid Re-Engage / Skipped Wave Reset Highlight (taking a fight when you should catch wave!)
    const myEvents = events.filter(ev =>
      ev.time >= 480 && (ev.killer === player.id || ev.victim === player.id || ev.assists?.includes(player.id))
    )
    for (let i = 1; i < myEvents.length; i++) {
      const prev = myEvents[i - 1]
      const curr = myEvents[i]
      const gap = curr.time - prev.time
      if (gap >= 28 && gap <= 72) {
        const currCtx = combatContext(events, match, player, curr.time, 15, curr)
        if (curr.victim === player.id || currCtx.enemyKills >= currCtx.allyKills) {
          const midTime = Math.round((prev.time + curr.time) / 2)
          add('farm', midTime, Math.max(0, prev.time - 6), Math.min(match.duration, curr.time + 8),
            'Skipped wave catch to take another fight',
            `Fought at ${fmtClock(prev.time)}, then immediately took another losing/even fight ${Math.round(gap)}s later (${fmtClock(curr.time)}) instead of catching your wave under tower and resetting.`,
            {
              verdict: 'bad',
              verdictLabel: 'Catch Wave — Don\'t Fight',
              coaching: 'Right after the first skirmish ends, walk straight to your lane wave, clear it at turret (~150g + solo XP), and recall — do not turn back for a second fight.'
            })
          break
        }
      }
    }
  }

  if (!moments.length && !events.length && match.duration > 0) {
    const windowEnd = Math.min(match.duration, 180)
    add('opening', 0, 0, windowEnd, nonRift ? `${match.queue || 'Match'} Overview` : 'Match Start',
      match.hasTimeline
        ? 'Quiet match with zero recorded champion kills — load the full-game VOD to review positioning and macro.'
        : 'No event timeline is attached to this match yet — fetch the Riot timeline or load the full-game VOD to review key plays.',
      {
        verdict: 'mixed',
        verdictLabel: match.hasTimeline ? 'Zero-Kill Match' : 'No Timeline Yet',
        coaching: nonRift
          ? 'Load the full-game MP4 to review teamfight spacing, cooldown usage, and reset timing.'
          : 'Load the full-game MP4 or fetch the Riot timeline to jump directly to fights, deaths, and key macro windows.'
      })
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
  const nonRift = isNonRiftMode(match)
  const opponent = !nonRift && player.role && match.participants.find(p => p.team !== player.team && p.role === player.role)
  const allies = match.participants.filter(p => p.team === player.team)
  const jungle = !nonRift && player.role === 'JUNGLE'
  const support = !nonRift && (player.role === 'UTILITY' || player.role === 'SUPPORT')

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
  } else if (!nonRift && firstEarlyDeath) {
    const count = stats.earlyDeaths || 1
    add('bad',
      count > 1 ? `Died ${count} times before 10:00` : 'Gave up an early lane death',
      count > 1
        ? `${count} pre-10-minute deaths (starting with ${firstEarlyDeath.title.toLowerCase()}) put you behind on XP and lane priority. Back off earlier when enemy engage or jungle ganks aren't warded.`
        : `Dying before 10:00 (${firstEarlyDeath.title.toLowerCase()}) ceded wave control and early tempo. Respect enemy level spikes and unwarded river timings.`,
      firstEarlyDeath.time)
  } else if (!nonRift && stats.earlyDeaths === 0 && match.duration >= 600) {
    const earlyTd = events.filter(e => e.time < 600 && (e.killer === player.id || e.assists?.includes(player.id))).length
    const hasOpening = moments.some(m => m.time === 0)
    add('good', 'Zero deaths in the first 10 minutes',
      `You played a disciplined opening 10 minutes without dying${earlyTd ? ` while picking up ${earlyTd} early ${earlyTd === 1 ? 'takedown' : 'takedowns'}` : ''}, keeping your XP and gold curve intact.`,
      hasOpening ? 0 : null)
  } else if (!firstDeath && player.deaths > 0) {
    add(player.deaths >= (nonRift ? 10 : 6) ? 'bad' : 'note',
      player.deaths >= (nonRift ? 10 : 6) ? `High death count (${player.deaths} deaths)` : `${player.deaths} ${player.deaths === 1 ? 'death' : 'deaths'} recorded`,
      player.deaths >= (nonRift ? 10 : 6)
        ? `Dying ${player.deaths} times gave up significant fight uptime and tempo. Load the replay or Riot timeline to pinpoint each pick.`
        : `You died ${player.deaths} ${player.deaths === 1 ? 'time' : 'times'} this game (add a timeline to jump to exact death timestamps).`)
  }

  const highDeathCap = nonRift ? 11 : 7
  if (player.deaths != null && player.deaths >= highDeathCap && (nonRift || !stats.earlyDeaths || stats.earlyDeaths <= 1)) {
    const greyPct = player.timeDead ? Math.round(100 * player.timeDead / match.duration) : null
    const targetDeath = deaths.find(d => d.time >= (nonRift ? 300 : 600)) || firstDeath
    add('bad', `Too much time spent dead (${player.deaths} deaths)`,
      nonRift
        ? `You died ${player.deaths} times${greyPct ? ` (${Math.round(player.timeDead)}s on grey screen — ${greyPct}% of the match)` : ''}, leaving your team staggered in key fights.`
        : `You died ${player.deaths} times${greyPct ? ` (${Math.round(player.timeDead)}s on grey screen — ${greyPct}% of the match)` : ''}, costing side-lane waves and objective setup in the mid/late game.`,
      targetDeath?.time ?? null)
  } else if (player.deaths != null && player.deaths <= (nonRift ? 5 : 2) && ((player.kills ?? 0) + (player.assists ?? 0)) >= (nonRift ? 12 : 5)) {
    add('good', `Strong survival discipline (${player.kills}/${player.deaths}/${player.assists})`,
      `Only ${player.deaths} ${player.deaths === 1 ? 'death' : 'deaths'} across ${Math.round(match.duration / 60)} minutes with ${(player.kills ?? 0) + (player.assists ?? 0)} takedowns — you stayed alive consistently to pressure the ${nonRift ? 'fights' : 'map'}.`)
  }

  // 2. Role economy: Farming (Laners/Jungle) or Vision (Support) — Summoner's Rift only
  if (!nonRift && support) {
    const vpm = stats.visionPerMin
    const vDiff = opponent?.vision != null && player.vision != null ? player.vision - opponent.vision : null
    if ((vpm != null && vpm >= 1.5) || (vDiff != null && vDiff >= 10)) {
      add('good',
        vDiff != null && vDiff >= 10 ? `Out-warded ${opponent.champion} (${player.vision} vs ${opponent.vision} vision)` : `Strong vision control (${vpm}/min)`,
        `Your ${player.vision} vision score${vpm != null ? ` (${vpm}/min)` : ''} kept objectives and flanks lit up for your team.`)
    } else if (vpm != null && vpm < 1.0) {
      add('bad', `Low vision output (${player.vision} vision score)`,
        `At ${vpm} vision/min${vDiff != null && vDiff < 0 ? ` (${Math.abs(vDiff)} behind ${opponent.champion})` : ''}, river chokes stayed too dark. Place wards 45–60s before objectives and reset for fresh charges.`)
    }
  } else if (!nonRift && stats.csPerMin != null && player.cs != null) {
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
        `Finishing at ${player.cs} CS (${stats.csPerMin}/min${opponent && csDiff != null && csDiff < 0 ? `, ${Math.abs(csDiff)} CS behind ${opponent.champion}` : ''}${goldNote}) delayed your item power spikes. Catch crashing side waves before grouping mid.`)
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
        nonRift
          ? `Your team lost ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players while you weren't in the fight. Sync your respawns and spacing with your frontline.`
          : `Your team lost ${f.allyKills}-for-${f.enemyKills} across ${f.playerCount} players without you in the fight. Move earlier on objective spawn timers or trade a tower on the opposite side.`,
        lostFight.time)
    } else if (f.diedFirst) {
      add('bad', `Caught first in a ${f.allyKills}v${f.enemyKills} teamfight loss`,
        nonRift
          ? `Getting picked first triggered a ${f.allyKills}-for-${f.enemyKills} collapse across ${f.playerCount} players. Let your frontline eat the initial engage before stepping forward.`
          : `Getting picked first triggered a ${f.allyKills}-for-${f.enemyKills} collapse across ${f.playerCount} players. Let frontline or wards check dark chokes before stepping up.`,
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
      `You helped carry a ${f.playerCount}-player fight (${contrib})${f.died ? '' : (nonRift ? ' and stayed alive afterward to push turret damage' : ' and stayed alive afterward to convert map objectives')}.`,
      wonFight.time)
  }

  // 4. Damage share, Kill Participation & non-support vision
  if (player.damage != null && allies.length >= 4 && allies.every(a => a.damage != null)) {
    const teamDmg = allies.reduce((s, a) => s + a.damage, 0)
    const share = teamDmg > 0 ? Math.round(100 * player.damage / teamDmg) : 0
    if (!support && share >= 27) {
      add('good', `Heavy combat damage (${share}% of team)`,
        `You dealt ${player.damage.toLocaleString()} champion damage (${stats.damagePerMin}/min), converting your gold into real fight threat.`)
    } else if (!support && match.duration >= (nonRift ? 720 : 1200) && share > 0 && share <= 13) {
      add('bad', `Low champion damage (${share}% of team)`,
        `You only accounted for ${share}% of your team's damage (${stats.damagePerMin}/min) — look to join fights on your item spikes instead of playing completely passive.`)
    }
  }

  if ((!fights.length || nonRift) && stats.kp != null) {
    const takedown = moments.find(m => m.kind === 'kill')
    if (stats.kp >= (nonRift ? 75 : 60)) {
      add('good', `Strong ${nonRift ? 'fight' : 'map'} presence (${stats.kp}% kill participation)`,
        `You were involved in ${stats.kp}% of your team's kills, consistently connecting with teammates on plays.`,
        takedown?.time ?? null)
    } else if (stats.kp < (nonRift ? 50 : 35)) {
      add('bad', `Low fight participation (${stats.kp}% kill participation)`,
        nonRift
          ? `You participated in only ${stats.kp}% of your team's kills — sync your resets and positioning so you're ready for team engages.`
          : `You participated in only ${stats.kp}% of your team's kills — watch river/mid states earlier so your team isn't fighting outnumbered.`)
    }
  }

  if (!nonRift && !support && stats.visionPerMin != null && stats.visionPerMin < 0.45 && match.duration >= 1200) {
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
  const moments = plan(match, player, events, stats)
  const clips = mergeClips(moments)
  const reviewSeconds = clips.reduce((s, c) => s + c.end - c.start, 0)
  const habits = {
    earlyDeaths: stats.earlyDeaths,
    overstays: moments.filter(m => m.kind === 'kill' && /Overstay/i.test(m.verdictLabel || '')).length,
    outnumberedDeaths: moments.filter(m => m.kind === 'death' && /Outnumbered/i.test(m.verdictLabel || '')).length,
    backToBackDeaths: moments.filter(m => m.kind === 'death' && /Catch Wave Instead/i.test(m.verdictLabel || '')).length,
    waveSkips: moments.filter(m => m.kind === 'farm' && m.verdict === 'bad').length,
    badTrades: moments.filter(m => (m.kind === 'trade' || m.kind === 'fight') && m.verdict === 'bad').length,
    goodPlays: moments.filter(m => m.verdict === 'good').length,
    badPlays: moments.filter(m => m.verdict === 'bad').length
  }
  return { player, stats, habits, moments, clips, reviewSeconds, hasTimeline, tips: coach(match, player, moments, stats, events) }
}
