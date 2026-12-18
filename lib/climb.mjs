import { nextClimbTier, pairOpggMatch } from './opgg.mjs'
import { isNonRiftMode } from './gamestate.mjs'

const normChamp = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
const avgOf = (arr, fn) => {
  const vals = arr.map(fn).filter(v => Number.isFinite(v))
  if (!vals.length) return null
  return vals.reduce((a, b) => a + b, 0) / vals.length
}
const round = (n, digits = 1) => (Number.isFinite(n) ? Number(n.toFixed(digits)) : null)

function normalizeRole(role = '') {
  const r = String(role || '').toUpperCase()
  if (r === 'UTILITY' || r === 'SUPPORT') return 'SUPPORT'
  if (r === 'BOTTOM' || r === 'ADC') return 'BOTTOM'
  if (r === 'MIDDLE' || r === 'MID') return 'MIDDLE'
  if (r === 'JUNGLE') return 'JUNGLE'
  if (r === 'TOP') return 'TOP'
  return ''
}

function roleTargets(role, tierKey = 'emerald_plus') {
  const highTier = tierKey === 'emerald_plus' || tierKey === 'diamond_plus'
  if (role === 'SUPPORT') {
    return {
      deaths: highTier ? 4.8 : 5.5,
      csPerMin: null,
      kp: highTier ? 64 : 58,
      visionPerMin: highTier ? 1.8 : 1.4,
      controlWards: highTier ? 3.5 : 2.5
    }
  }
  if (role === 'JUNGLE') {
    return {
      deaths: highTier ? 4.8 : 5.4,
      csPerMin: highTier ? 6.2 : 5.6,
      kp: highTier ? 60 : 55,
      visionPerMin: highTier ? 0.9 : 0.75,
      controlWards: highTier ? 2.0 : 1.5
    }
  }
  if (role === 'TOP') {
    return {
      deaths: highTier ? 5.0 : 5.6,
      csPerMin: highTier ? 7.0 : 6.4,
      kp: highTier ? 46 : 42,
      visionPerMin: highTier ? 0.75 : 0.6,
      controlWards: highTier ? 1.5 : 1.0
    }
  }
  return {
    deaths: highTier ? 4.8 : 5.4,
    csPerMin: highTier ? 7.3 : 6.6,
    kp: highTier ? 54 : 50,
    visionPerMin: highTier ? 0.8 : 0.65,
    controlWards: highTier ? 1.5 : 1.0
  }
}

export function mergeTimelineGames(localGames = [], opgg = null) {
  const confirmed = localGames.filter(g => g?.confirmed && g?.id !== 'DEMO_2026' && !isNonRiftMode(g))
  const recentOpgg = (Array.isArray(opgg?.recentMatches) ? opgg.recentMatches : []).filter(m => !isNonRiftMode(m))
  const pairedOpggSet = new Set()
  const merged = []

  for (const g of confirmed) {
    const p = g.player || {}
    const st = g.stats || {}
    const paired = pairOpggMatch(recentOpgg, g, p)
    if (paired) pairedOpggSet.add(paired)
    const kills = p.kills ?? paired?.kills ?? null
    const deaths = p.deaths ?? paired?.deaths ?? null
    const assists = p.assists ?? paired?.assists ?? null
    const kda = st.kda ?? (kills != null && assists != null && deaths != null
      ? (deaths > 0 ? round((kills + assists) / deaths, 2) : kills + assists)
      : paired?.kda ?? null)
    merged.push({
      key: g.id,
      localId: g.id,
      source: paired ? 'both' : 'local',
      playedAt: g.playedAt || paired?.createdAtMs || 0,
      duration: g.duration || paired?.duration || 0,
      queue: g.queue || paired?.queue || '',
      champion: p.champion || paired?.champion || '',
      role: normalizeRole(p.role || paired?.position),
      opponent: g.opponent || '',
      win: typeof p.win === 'boolean' ? p.win : (paired?.win ?? null),
      kills,
      deaths,
      assists,
      kda,
      csPerMin: st.csPerMin ?? paired?.csPerMin ?? null,
      kp: st.kp ?? paired?.kp ?? null,
      damagePerMin: st.damagePerMin ?? paired?.damagePerMin ?? null,
      goldPerMin: st.goldPerMin ?? paired?.goldPerMin ?? null,
      goldShare: paired?.goldShare ?? null,
      visionPerMin: st.visionPerMin ?? paired?.wardsPerMin ?? null,
      controlWards: paired?.controlWards ?? null,
      opScore: paired?.opScore ?? null,
      opRank: paired?.opRank ?? null,
      earlyOpScore: paired?.earlyOpScore ?? null,
      lateOpScore: paired?.lateOpScore ?? null,
      phaseDrop: paired?.phaseDrop ?? null,
      earlyDeaths: st.earlyDeaths ?? null,
      habits: g.habits || null,
      hasVideo: (g.mediaCount || 0) > 0,
      averageTier: paired?.averageTier || ''
    })
  }

  for (let i = 0; i < recentOpgg.length; i++) {
    const m = recentOpgg[i]
    if (pairedOpggSet.has(m)) continue
    merged.push({
      key: m.id || `OPGG_${m.createdAtMs || i}`,
      localId: null,
      source: 'opgg',
      playedAt: m.createdAtMs || 0,
      duration: m.duration || 0,
      queue: m.queue || '',
      champion: m.champion || '',
      role: normalizeRole(m.position),
      opponent: '',
      win: m.win,
      kills: m.kills ?? null,
      deaths: m.deaths ?? null,
      assists: m.assists ?? null,
      kda: m.kda ?? null,
      csPerMin: m.csPerMin ?? null,
      kp: m.kp ?? null,
      damagePerMin: m.damagePerMin ?? null,
      goldPerMin: m.goldPerMin ?? null,
      goldShare: m.goldShare ?? null,
      visionPerMin: m.wardsPerMin ?? null,
      controlWards: m.controlWards ?? null,
      opScore: m.opScore ?? null,
      opRank: m.opRank ?? null,
      earlyOpScore: m.earlyOpScore ?? null,
      lateOpScore: m.lateOpScore ?? null,
      phaseDrop: m.phaseDrop ?? null,
      earlyDeaths: null,
      habits: null,
      hasVideo: false,
      averageTier: m.averageTier || ''
    })
  }

  return merged.sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0))
}

export function buildClimbProfile({ localGames = [], opgg = null } = {}) {
  const timelineGames = mergeTimelineGames(localGames, opgg)
  const confirmedLocal = localGames.filter(g => g?.confirmed && g?.id !== 'DEMO_2026')
  const targetTier = opgg?.climbTarget || nextClimbTier(opgg?.tier || '')

  // Determine primary role & main champion across overarching stats
  const mainSeasonChamp = opgg?.champions?.[0] || null
  const roleCounts = new Map()
  for (const g of timelineGames) {
    if (g.role) roleCounts.set(g.role, (roleCounts.get(g.role) || 0) + 1)
  }
  const primaryRole = [...roleCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'TOP'
  const targets = roleTargets(primaryRole, targetTier.tierKey)

  // Split timelineGames into Recent vs Prior window
  const hasSplit = timelineGames.length >= 4
  const recentCount = timelineGames.length >= 12 ? 8
    : timelineGames.length >= 6 ? Math.floor(timelineGames.length / 2)
      : Math.ceil(timelineGames.length / 2)
  const recentWindow = hasSplit ? timelineGames.slice(0, recentCount) : timelineGames
  const priorWindow = hasSplit ? timelineGames.slice(recentCount) : []

  // Weighted season baseline across OP.GG ranked champions (when significant sample exists)
  const seasonPool = (opgg?.champions || []).filter(c => c.games > 0)
  const seasonPoolGames = seasonPool.reduce((s, c) => s + c.games, 0)
  const hasDeepSeason = seasonPoolGames >= 15
  const weightedSeason = fn => {
    const valid = seasonPool.filter(c => Number.isFinite(fn(c)))
    const totalG = valid.reduce((s, c) => s + c.games, 0)
    if (!totalG) return null
    return valid.reduce((s, c) => s + fn(c) * c.games, 0) / totalG
  }

  const seasonBaseline = {
    games: (opgg?.wins || 0) + (opgg?.losses || 0) || seasonPoolGames,
    winRate: opgg?.winRate ?? round(weightedSeason(c => c.winRate), 1),
    deathsPerGame: round(weightedSeason(c => c.deathsPerGame), 1),
    csPerMin: round(weightedSeason(c => c.csPerMin), 1),
    csAt10: round(weightedSeason(c => c.csAt10), 1),
    kp: round(weightedSeason(c => c.kp), 1),
    opScore: round(weightedSeason(c => c.opScore), 2),
    controlWardsPerGame: round(weightedSeason(c => c.controlWardsPerGame), 2),
    kda: round(weightedSeason(c => c.kda), 2),
    laneWinRate: mainSeasonChamp?.laneWinRate ?? null,
    soloKillsPerGame: mainSeasonChamp?.soloKillsPerGame ?? null
  }

  // Recent champion window from OP.GG (e.g. last ~25-30 ranked games)
  const recentChamps = Array.isArray(opgg?.recentChampions) ? opgg.recentChampions : []
  const recentChampGames = recentChamps.reduce((s, c) => s + (c.games || 0), 0)
  const recentChampWinRate = recentChampGames >= 5
    ? round(100 * recentChamps.reduce((s, c) => s + (c.wins || 0), 0) / recentChampGames, 1)
    : null
  const recentChampDeaths = recentChampGames >= 5
    ? round(recentChamps.reduce((s, c) => s + (c.deathsPerGame || 0) * c.games, 0) / recentChampGames, 1)
    : null

  // Compute longitudinal deltas (What Improved vs What Went Worse)
  const deltas = []
  const addDelta = ({ key, label, recent, base, recentWindowLabel, baseWindowLabel, lowerIsBetter = false, threshold = 0.3, unit = '', digits = 1, extraSummary = '' }) => {
    if (!Number.isFinite(recent) || !Number.isFinite(base)) return
    const rawDiff = recent - base
    const goodDiff = lowerIsBetter ? -rawDiff : rawDiff
    const direction = goodDiff >= threshold ? 'improved' : goodDiff <= -threshold ? 'worse' : 'steady'
    const sign = rawDiff > 0 ? '+' : ''
    const rFmt = Number(recent.toFixed(digits))
    const bFmt = Number(base.toFixed(digits))
    const dFmt = Number(rawDiff.toFixed(digits))
    deltas.push({
      key,
      label,
      direction,
      recentValue: rFmt,
      baselineValue: bFmt,
      recentLabel: `${rFmt}${unit}`,
      baselineLabel: `${bFmt}${unit}`,
      deltaLabel: `${sign}${dFmt}${unit}`,
      windowLabel: `${recentWindowLabel} vs ${baseWindowLabel}`,
      summary: extraSummary || (
        direction === 'improved'
          ? `Improved from ${bFmt}${unit} (${baseWindowLabel}) to ${rFmt}${unit} (${recentWindowLabel}).`
          : direction === 'worse'
            ? `Slipped from ${bFmt}${unit} (${baseWindowLabel}) to ${rFmt}${unit} (${recentWindowLabel}).`
            : `Holding steady around ${rFmt}${unit} (${baseWindowLabel}: ${bFmt}${unit}).`
      )
    })
  }

  // 1. Win Rate over time
  const recentWins = recentWindow.filter(g => g.win === true).length
  const recentDecided = recentWindow.filter(g => typeof g.win === 'boolean').length
  const recentWr = recentChampGames >= Math.max(12, recentDecided)
    ? recentChampWinRate
    : (recentDecided >= 3 ? round(100 * recentWins / recentDecided, 1) : null)
  const recentWrLabel = recentChampGames >= Math.max(12, recentDecided)
    ? `Recent ${recentChampGames}g`
    : `Last ${recentDecided}g`
  const priorDecided = priorWindow.filter(g => typeof g.win === 'boolean')
  const priorWr = hasDeepSeason && seasonBaseline.winRate != null
    ? seasonBaseline.winRate
    : (priorDecided.length >= 2
        ? round(100 * priorDecided.filter(g => g.win).length / priorDecided.length, 1)
        : null)
  const priorWrLabel = hasDeepSeason && seasonBaseline.winRate != null
    ? `Season (${seasonBaseline.games}g)`
    : `Prior ${priorDecided.length}g`
  addDelta({
    key: 'winRate',
    label: 'Win Rate',
    recent: recentWr,
    base: priorWr,
    recentWindowLabel: recentWrLabel,
    baseWindowLabel: priorWrLabel,
    threshold: 4.0,
    unit: '%',
    digits: 1
  })

  // 2. Deaths / Game over time (lower is better!)
  const recentDeathsWindow = avgOf(recentWindow, g => g.deaths)
  const recentDeaths = recentChampGames >= Math.max(15, recentWindow.length) && recentChampDeaths != null
    ? recentChampDeaths
    : recentDeathsWindow
  const recentDeathsLabel = recentChampGames >= Math.max(15, recentWindow.length) && recentChampDeaths != null
    ? `Recent ${recentChampGames}g`
    : `Last ${recentWindow.length}g`
  const baseDeaths = hasDeepSeason && seasonBaseline.deathsPerGame != null
    ? seasonBaseline.deathsPerGame
    : avgOf(priorWindow, g => g.deaths)
  const baseDeathsLabel = hasDeepSeason && seasonBaseline.deathsPerGame != null
    ? `Season avg`
    : `Prior ${priorWindow.length}g`
  addDelta({
    key: 'deaths',
    label: 'Deaths / Game',
    recent: recentDeaths,
    base: baseDeaths,
    recentWindowLabel: recentDeathsLabel,
    baseWindowLabel: baseDeathsLabel,
    lowerIsBetter: true,
    threshold: 0.45,
    unit: '/g',
    digits: 1
  })

  // 3. CS / Min over time (for non-supports)
  if (primaryRole !== 'SUPPORT') {
    const nonSupRecent = recentWindow.filter(g => g.role !== 'SUPPORT')
    const nonSupPrior = priorWindow.filter(g => g.role !== 'SUPPORT')
    const recCs = avgOf(nonSupRecent, g => g.csPerMin)
    const baseCs = hasDeepSeason && seasonBaseline.csPerMin != null
      ? seasonBaseline.csPerMin
      : avgOf(nonSupPrior, g => g.csPerMin)
    const cs10Note = seasonBaseline.csAt10 != null && recCs != null && (seasonBaseline.csAt10 / 10 - recCs) >= 0.25
      ? ` Laning averages ${(seasonBaseline.csAt10 / 10).toFixed(1)}/min @ 10m (${seasonBaseline.csAt10} CS), then drops mid-game.`
      : ''
    addDelta({
      key: 'csPerMin',
      label: 'CS / Min',
      recent: recCs,
      base: baseCs,
      recentWindowLabel: `Last ${nonSupRecent.length}g`,
      baseWindowLabel: hasDeepSeason && seasonBaseline.csPerMin != null ? 'Season avg' : `Prior ${nonSupPrior.length}g`,
      threshold: 0.3,
      unit: '/m',
      digits: 1,
      extraSummary: recCs != null && baseCs != null && cs10Note
        ? `${recCs >= baseCs ? 'Steady' : 'Down'} at ${recCs.toFixed(1)}/m vs ${baseCs.toFixed(1)}/m season.${cs10Note}`
        : ''
    })
  }

  // 4. Kill Participation % over time
  const recKp = avgOf(recentWindow, g => g.kp)
  const baseKp = hasDeepSeason && seasonBaseline.kp != null
    ? seasonBaseline.kp
    : avgOf(priorWindow, g => g.kp)
  addDelta({
    key: 'kp',
    label: 'Kill Participation',
    recent: recKp,
    base: baseKp,
    recentWindowLabel: `Last ${recentWindow.filter(g => g.kp != null).length}g`,
    baseWindowLabel: hasDeepSeason && seasonBaseline.kp != null ? 'Season avg' : `Prior ${priorWindow.filter(g => g.kp != null).length}g`,
    threshold: 3.5,
    unit: '%',
    digits: 1
  })

  // 5. OP Score (Overall Lobby Impact) over time
  const recOp = avgOf(recentWindow, g => g.opScore)
  const baseOp = avgOf(priorWindow, g => g.opScore) ?? seasonBaseline.opScore
  addDelta({
    key: 'opScore',
    label: 'OP.GG Impact Score',
    recent: recOp,
    base: baseOp,
    recentWindowLabel: `Last ${recentWindow.filter(g => g.opScore != null).length}g`,
    baseWindowLabel: avgOf(priorWindow, g => g.opScore) != null
      ? `Prior ${priorWindow.filter(g => g.opScore != null).length}g`
      : 'Season avg',
    threshold: 0.35,
    unit: '/10',
    digits: 1
  })

  // 6. Early Laning Deaths (when >= 4 local timeline games exist)
  const timedLocal = confirmedLocal.filter(g => g.hasTimeline && Number.isFinite(g.stats?.earlyDeaths))
  if (timedLocal.length >= 4) {
    const mid = Math.floor(timedLocal.length / 2)
    const recEarly = avgOf(timedLocal.slice(0, mid), g => g.stats.earlyDeaths)
    const oldEarly = avgOf(timedLocal.slice(mid), g => g.stats.earlyDeaths)
    addDelta({
      key: 'earlyDeaths',
      label: 'Pre-10m Deaths',
      recent: recEarly,
      base: oldEarly,
      recentWindowLabel: `Last ${mid} VODs`,
      baseWindowLabel: `Prior ${timedLocal.length - mid} VODs`,
      lowerIsBetter: true,
      threshold: 0.25,
      unit: '/g',
      digits: 2
    })
  }

  // 7. LP / Elo Trajectory from OP.GG lpHistory
  const lpHistory = Array.isArray(opgg?.lpHistory) ? opgg.lpHistory : []
  let recentLpDelta = null
  let recentLpSummary = ''
  if (lpHistory.length >= 2) {
    const first = lpHistory[0]
    const latestScore = opgg?.rankScore ?? lpHistory.at(-1).score
    const latestLabel = opgg?.rankLabel || lpHistory.at(-1).rankLabel
    if (first.score != null && latestScore != null) {
      recentLpDelta = latestScore - first.score
      const sign = recentLpDelta > 0 ? '+' : ''
      recentLpSummary = `${first.rankLabel} → ${latestLabel} (${sign}${recentLpDelta} net LP)`
      deltas.push({
        key: 'lpTrend',
        label: 'LP Trajectory',
        direction: recentLpDelta >= 25 ? 'improved' : recentLpDelta <= -25 ? 'worse' : 'steady',
        recentValue: latestScore,
        baselineValue: first.score,
        recentLabel: latestLabel,
        baselineLabel: first.rankLabel,
        deltaLabel: `${sign}${recentLpDelta} LP`,
        windowLabel: 'Recent ranked checkpoints',
        summary: recentLpSummary
      })
    }
  }

  // Early -> Late Game Phase Curve across timeline games
  const avgEarlyOp = round(avgOf(timelineGames, g => g.earlyOpScore), 2)
  const avgLateOp = round(avgOf(timelineGames, g => g.lateOpScore), 2)
  const avgPhaseDrop = avgEarlyOp != null && avgLateOp != null ? round(avgLateOp - avgEarlyOp, 2) : null

  // Rank Journey & Multi-Season Climb
  const peakRank = opgg?.peakRank || null
  const lpFromPeak = peakRank?.score != null && opgg?.rankScore != null
    ? opgg.rankScore - peakRank.score
    : null
  const opggSeasonNames = {
    13: 'S9', 15: 'S2020', 17: 'S2021', 19: 'S2022',
    21: '2023 S1', 23: '2023 S2',
    25: '2024 S1', 27: '2024 S2', 29: '2024 S3',
    31: '2025', 33: '2026'
  }
  const formatSeasonId = id => opggSeasonNames[Number(id)] || (Number(id) >= 3 && Number(id) <= 13 ? `S${id}` : 'Past')
  const seasonSteps = [
    ...(opgg?.previousSeasons || []).slice(-4).map((ps, idx) => ({
      key: `s-${ps.seasonId || idx}`,
      label: ps.seasonId ? formatSeasonId(ps.seasonId) : 'Past',
      rankLabel: ps.rankLabel,
      tier: ps.tier
    })),
    ...(opgg?.rankLabel && opgg.rankLabel !== 'Unranked'
      ? [{ key: 'now', label: 'Current', rankLabel: opgg.rankLabel, tier: opgg.tier, current: true }]
      : [])
  ]

  // Reference baseline for VOD match comparisons
  const effDeaths = round(recentDeaths ?? seasonBaseline.deathsPerGame ?? avgOf(timelineGames, g => g.deaths), 1)
  const effCs = round(seasonBaseline.csPerMin ?? avgOf(timelineGames.filter(g => g.role !== 'SUPPORT'), g => g.csPerMin), 1)
  const effKp = round(seasonBaseline.kp ?? avgOf(timelineGames, g => g.kp), 1)
  const effOpScore = round(seasonBaseline.opScore ?? avgOf(timelineGames, g => g.opScore), 2)
  const effControlWards = round(
    avgOf(timelineGames, g => g.controlWards) ?? seasonBaseline.controlWardsPerGame,
    2
  )

  const baseline = {
    primaryRole,
    mainChampion: mainSeasonChamp?.champion || timelineGames[0]?.champion || '',
    mainChampionGames: mainSeasonChamp?.games || timelineGames.length,
    deathsPerGame: effDeaths,
    seasonDeathsPerGame: seasonBaseline.deathsPerGame,
    recentDeathsPerGame: round(recentDeaths, 1),
    csPerMin: effCs,
    csAt10: seasonBaseline.csAt10,
    kp: effKp,
    opScore: effOpScore,
    controlWardsPerGame: effControlWards,
    laneWinRate: seasonBaseline.laneWinRate,
    soloKillsPerGame: seasonBaseline.soloKillsPerGame,
    avgEarlyOp,
    avgLateOp,
    avgPhaseDrop,
    targets
  }

  // Helper to locate a concrete VOD match + highlight category for a climb priority
  const findVodExample = predicate => {
    const withVideo = confirmedLocal.find(g => g.mediaCount > 0 && predicate(g))
    if (withVideo) return withVideo
    return confirmedLocal.find(predicate) || confirmedLocal[0] || null
  }

  // Build Ranked Climb Priorities (Top 3)
  const candidates = []

  // Priority Candidate A: Death Discipline / Post-Lane Overstays / Lead Throwing
  const deathDelta = deltas.find(d => d.key === 'deaths')
  if (effDeaths != null && (effDeaths > targets.deaths + 0.5 || deathDelta?.direction === 'worse')) {
    const vod = findVodExample(g => (g.habits?.overstays || 0) > 0 || (g.habits?.backToBackDeaths || 0) > 0 || (g.player?.deaths || 0) >= 6)
    const laneLeadNote = baseline.soloKillsPerGame >= 1.5
      ? `You already generate ${baseline.soloKillsPerGame} solo kills/game${baseline.laneWinRate ? ` (${baseline.laneWinRate}% lane lead)` : ''}, so throwing leads to post-lane deaths is your #1 LP leak.`
      : (avgPhaseDrop != null && avgPhaseDrop <= -0.35
          ? `Your OP Score drops from ${avgEarlyOp} early to ${avgLateOp} mid/late — dying in mid-game skirmishes erases your laning work.`
          : `Cutting gray-screen time protects your XP curve and stops shutdown bounties from swinging winning games.`)
    candidates.push({
      score: 100 + (effDeaths - targets.deaths) * 12 + (deathDelta?.direction === 'worse' ? 18 : 0),
      tag: deathDelta?.direction === 'worse' ? 'Regressed Trend' : 'Top Climb Blocker',
      status: 'bad',
      title: `Cut deaths from ${effDeaths}/game down to ≤${targets.deaths}/game`,
      metric: `${effDeaths}/g current${seasonBaseline.deathsPerGame != null && seasonBaseline.deathsPerGame !== effDeaths ? ` (season ${seasonBaseline.deathsPerGame}/g)` : ''} → ${targetTier.label} target ≤${targets.deaths}/g`,
      body: `${laneLeadNote} Disengage immediately after 1-for-1 kill windows and skip outnumbered skirmishes when waves are pushing to you.`,
      vodLink: vod ? { id: vod.id, kind: 'death', label: `Review ${vod.player.champion} deaths (${vod.player.deaths}D)` } : null
    })
  }

  // Priority Candidate B: Mid-Game Side-Lane CS Retention
  const csDelta = deltas.find(d => d.key === 'csPerMin')
  const midCsDrop = baseline.csAt10 != null && effCs != null && (baseline.csAt10 / 10 - effCs) >= 0.25
  if (primaryRole !== 'SUPPORT' && effCs != null && (effCs < targets.csPerMin || csDelta?.direction === 'worse' || midCsDrop)) {
    const vod = findVodExample(g => (g.habits?.waveSkips || 0) > 0 || (g.stats?.csPerMin != null && g.stats.csPerMin < targets.csPerMin))
    const cs10Text = baseline.csAt10 != null
      ? `You hit ${baseline.csAt10} CS @ 10m (${(baseline.csAt10 / 10).toFixed(1)}/min in lane) on ${baseline.mainChampion || 'your main'}, then slip to ${effCs}/min after plates fall.`
      : `Averaging ${effCs} CS/min leaves ~1.5k gold on the map every game compared to ${targetTier.label} carries.`
    candidates.push({
      score: 82 + Math.max(0, targets.csPerMin - effCs) * 14 + (csDelta?.direction === 'worse' ? 12 : 0),
      tag: csDelta?.direction === 'worse' ? 'Farm Slump' : 'Economy Gap',
      status: 'bad',
      title: `Push post-14:00 farm from ${effCs} → ${targets.csPerMin}+ CS/min`,
      metric: `${effCs} CS/min avg${baseline.csAt10 ? ` (${baseline.csAt10} CS @ 10m)` : ''} → ${targetTier.label} target ${targets.csPerMin}+/min`,
      body: `${cs10Text} Catch crashing side-lane waves under turret before rotating to mid fights.`,
      vodLink: vod ? { id: vod.id, kind: 'farm', label: `Review ${vod.player.champion} wave & farm clips` } : null
    })
  }

  // Priority Candidate C: Map Connection / Kill Participation & Objective Rotations
  const kpDelta = deltas.find(d => d.key === 'kp')
  if (effKp != null && (effKp < targets.kp || kpDelta?.direction === 'worse')) {
    const vod = findVodExample(g => (g.habits?.badTrades || 0) > 0 || (g.stats?.kp != null && g.stats.kp < targets.kp))
    candidates.push({
      score: 76 + Math.max(0, targets.kp - effKp) * 0.9 + (kpDelta?.direction === 'worse' ? 10 : 0),
      tag: kpDelta?.direction === 'worse' ? 'KP Drop' : 'Macro Impact',
      status: 'bad',
      title: `Raise kill participation from ${effKp}% → ${targets.kp}%+`,
      metric: `${effKp}% KP avg → ${targetTier.label} ${primaryRole.toLowerCase()} target ${targets.kp}%+`,
      body: `Shove your side wave 40s before Dragon/Voidgrubs/Baron so you can connect to winning numbers fights (or take a full tier-2 turret when splitting cross-map).`,
      vodLink: vod ? { id: vod.id, kind: 'fight', label: `Review ${vod.player.champion} teamfight rotations` } : null
    })
  }

  // Priority Candidate D: Control Ward & Flank Vision Discipline
  if (effControlWards != null && effControlWards < Math.max(0.6, targets.controlWards * 0.5)) {
    const vod = findVodExample(g => (g.habits?.outnumberedDeaths || 0) > 0)
    candidates.push({
      score: 70 + (targets.controlWards - effControlWards) * 8,
      tag: 'Vision Blindspot',
      status: 'bad',
      title: `Buy 1–2 Control Wards per game (currently ${effControlWards}/game)`,
      metric: `${effControlWards} Control Wards/g → ${targetTier.label} target ${targets.controlWards}+/g`,
      body: `Buying nearly zero Control Wards leaves river pixel brushes and side-lane flanks dark, directly feeding outnumbered collapse deaths and Baron/Dragon steals.`,
      vodLink: vod ? { id: vod.id, kind: 'death', label: `Review outnumbered collapse on ${vod.player.champion}` } : null
    })
  }

  // Priority Candidate E: Pre-10m Early Laning Deaths (from local timelines)
  if (timedLocal.length >= 2) {
    const earlyDeathGames = timedLocal.filter(g => (g.stats?.earlyDeaths || 0) > 0)
    const earlyRate = earlyDeathGames.length / timedLocal.length
    if (earlyRate >= 0.5) {
      const vod = earlyDeathGames.find(g => g.mediaCount > 0) || earlyDeathGames[0]
      candidates.push({
        score: 88 + earlyRate * 15,
        tag: 'Early Laning',
        status: 'bad',
        title: `Eliminate pre-10:00 lane deaths (${earlyDeathGames.length}/${timedLocal.length} VODs)`,
        metric: `Died before 10:00 in ${Math.round(100 * earlyRate)}% of tracked VODs → Target <20%`,
        body: `Respect the 2:45–3:30 first jungle gank timer and enemy level 2/3/6 all-in spikes so you don't drop early waves to turret.`,
        vodLink: vod ? { id: vod.id, kind: 'opening', label: `Watch ${vod.player.champion} opening laning` } : null
      })
    }
  }

  // Priority Candidate F: Champion Pool / Counter-Pick Strategy (from OP.GG + Lolalytics benchmark)
  const bench = opgg?.mainBenchmark
  if (bench?.toughCounters?.length && mainSeasonChamp) {
    const worst = bench.toughCounters[0]
    candidates.push({
      score: 62,
      tag: `${targetTier.label} Meta Intel`,
      status: 'info',
      title: `Ban or prep counter-plan vs ${worst.champion} (${worst.winRate}% ${bench.champion} WR)`,
      metric: `${targetTier.label} ${bench.champion} hardest counters: ${bench.toughCounters.map(c => `${c.champion} (${c.winRate}%)`).join(' · ')}`,
      body: `In ${targetTier.label} lobbies, ${bench.champion} holds ${bench.winRate ?? 50}% WR${bench.kda ? ` (${bench.kda} KDA)` : ''} overall${bench.bestMatchups?.length ? ` and thrives into ${bench.bestMatchups.map(c => c.champion).join(', ')}` : ''}, but drops sharply into ${worst.champion}.`,
      vodLink: null
    })
  }

  // Fallback positive leverage step if player is already beating benchmarks
  if (candidates.length < 3 && timelineGames.length > 0) {
    const vod = confirmedLocal[0] || null
    candidates.push({
      score: 50,
      tag: 'Climb Leverage',
      status: 'good',
      title: `Convert won fights straight into towers & Baron (${targetTier.targetRank} push)`,
      metric: `${opgg?.rankLabel || 'Current form'} → Next milestone: ${targetTier.targetRank}`,
      body: `Keep your champion pool tight around ${baseline.mainChampion || 'your highest-win-rate picks'} and review every loss with 6+ deaths before queuing the next block.`,
      vodLink: vod ? { id: vod.id, kind: 'fight', label: `Review ${vod.player.champion} mid-game macro` } : null
    })
  }

  const climbPlan = candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((c, idx) => ({ ...c, priority: idx + 1 }))

  // Build concise overarching player archetype headline
  const strengths = []
  if (baseline.soloKillsPerGame != null && baseline.soloKillsPerGame >= 1.5) {
    strengths.push(`${baseline.soloKillsPerGame} solo kills/game`)
  }
  if (baseline.laneWinRate != null && baseline.laneWinRate >= 50.5) {
    strengths.push(`${baseline.laneWinRate}% lane lead rate`)
  }
  const improvedLabels = deltas.filter(d => d.direction === 'improved').map(d => `${d.label} (${d.deltaLabel})`)
  const worseLabels = deltas.filter(d => d.direction === 'worse').map(d => `${d.label} (${d.deltaLabel})`)

  let archetypeTitle = baseline.mainChampion
    ? `${baseline.mainChampion} ${primaryRole[0] + primaryRole.slice(1).toLowerCase()} Climb Profile`
    : 'Ranked Climb Profile'
  if (baseline.soloKillsPerGame >= 1.8 && effDeaths > targets.deaths) {
    archetypeTitle = `Aggressive Lane Duelist — Mid-Game Survival Bottleneck`
  } else if (worseLabels.length === 0 && improvedLabels.length >= 2) {
    archetypeTitle = `Upward Climb Momentum (${improvedLabels.length} Metrics Improving)`
  } else if (lpFromPeak != null && lpFromPeak <= -120) {
    archetypeTitle = `Reclimbing Toward ${peakRank.rankLabel} Peak`
  }

  const archetypeSummary = [
    peakRank && opgg?.rankLabel && peakRank.rankLabel !== opgg.rankLabel
      ? `Currently ${opgg.rankLabel} with a proven ${peakRank.rankLabel} peak this season.`
      : (opgg?.rankLabel && opgg.rankLabel !== 'Unranked' ? `Currently ${opgg.rankLabel}, targeting ${targetTier.targetRank}.` : ''),
    strengths.length && mainSeasonChamp
      ? `Across ${mainSeasonChamp.games} ${mainSeasonChamp.champion} games you average ${strengths.join(' and ')}.`
      : '',
    improvedLabels.length ? `Improving: ${improvedLabels.slice(0, 3).join(', ')}.` : '',
    worseLabels.length ? `Needs attention: ${worseLabels.slice(0, 3).join(', ')}.` : ''
  ].filter(Boolean).join(' ')

  return {
    hasData: timelineGames.length > 0 || !!opgg,
    timelineGames,
    rankJourney: {
      currentRank: opgg?.rankLabel || 'Unranked',
      tier: opgg?.tier || '',
      peakRank: peakRank?.rankLabel || null,
      lpFromPeak,
      recentLpDelta,
      recentLpSummary,
      seasonSteps,
      targetTier,
      benchmark: bench || null
    },
    archetype: {
      title: archetypeTitle,
      summary: archetypeSummary
    },
    deltas,
    improved: deltas.filter(d => d.direction === 'improved'),
    regressed: deltas.filter(d => d.direction === 'worse'),
    steady: deltas.filter(d => d.direction === 'steady'),
    climbPlan,
    baseline
  }
}

export function evaluateMatchAgainstClimb({ detail, pairedMatch = null, matchup = null, climb = null }) {
  if (!detail?.player || !climb?.hasData || isNonRiftMode(detail)) return null
  const p = detail.player
  const st = detail.stats || {}
  const base = climb.baseline || {}
  const targets = base.targets || roleTargets(normalizeRole(p.role))
  const role = normalizeRole(p.role)
  const items = []
  let positiveScore = 0
  let negativeScore = 0

  // 1. Deaths vs player's recent/season baseline & climb target
  if (p.deaths != null && base.deathsPerGame != null) {
    const diff = round(p.deaths - base.deathsPerGame, 1)
    if (p.deaths <= targets.deaths && diff <= -0.8) {
      positiveScore += 2
      items.push({
        status: 'improved',
        label: `Death discipline improved (${p.deaths} vs ${base.deathsPerGame}/g avg)`,
        detail: `Held deaths to ${p.deaths} — ${Math.abs(diff)} fewer than your ${base.deathsPerGame}/g average and inside the ≤${targets.deaths} ${climb.rankJourney.targetTier.label} target.`
      })
    } else if (p.deaths >= Math.max(targets.deaths + 1.5, base.deathsPerGame + 0.5)) {
      negativeScore += 2
      items.push({
        status: 'worse',
        label: `Repeated high-death climb blocker (${p.deaths} deaths)`,
        detail: `${p.deaths} deaths exceeds both your ${base.deathsPerGame}/g average and the ≤${targets.deaths} ${climb.rankJourney.targetTier.label} climb target${(detail.habits?.overstays || 0) > 0 ? ` (${detail.habits.overstays} post-kill overstay)` : ''}.`
      })
    } else if (p.deaths > targets.deaths) {
      negativeScore += 1
      items.push({
        status: 'worse',
        label: `Above death target (${p.deaths} deaths vs ≤${targets.deaths} goal)`,
        detail: `Close to your ${base.deathsPerGame}/g average, which is still holding win rate back — cutting 2 mid-game deaths flips close losses.`
      })
    }
  }

  // 2. CS/min vs player's baseline & CS@10 curve
  if (role !== 'SUPPORT' && st.csPerMin != null && base.csPerMin != null) {
    const diff = round(st.csPerMin - base.csPerMin, 1)
    if (st.csPerMin >= targets.csPerMin || diff >= 0.6) {
      positiveScore += 1.5
      items.push({
        status: 'improved',
        label: `Farm pace beat your baseline (${st.csPerMin} vs ${base.csPerMin}/m avg)`,
        detail: `+${Math.max(0, diff).toFixed(1)} CS/min above your ${base.csPerMin}/min average${st.csPerMin >= targets.csPerMin ? `, hitting the ${targets.csPerMin}+ ${climb.rankJourney.targetTier.label} benchmark` : ''}.`
      })
    } else if (diff <= -0.5 || st.csPerMin < targets.csPerMin - 0.7) {
      negativeScore += 1.5
      items.push({
        status: 'worse',
        label: `Farm slipped below climb target (${st.csPerMin} CS/min)`,
        detail: `Finished at ${st.csPerMin}/min (your avg: ${base.csPerMin}/min${base.csAt10 ? `, ${base.csAt10} CS @ 10m` : ''}; ${climb.rankJourney.targetTier.label} target: ${targets.csPerMin}+/min).`
      })
    }
  }

  // 3. Early -> Mid/Late Phase Conversion (from OP.GG paired timeline or KP)
  if (pairedMatch?.earlyOpScore != null && pairedMatch?.lateOpScore != null) {
    const drop = round(pairedMatch.lateOpScore - pairedMatch.earlyOpScore, 1)
    if (drop <= -0.8) {
      negativeScore += 1.5
      items.push({
        status: 'worse',
        label: `Mid-game throw pattern (${pairedMatch.earlyOpScore} early → ${pairedMatch.lateOpScore} late OP)`,
        detail: `Strong early game (${pairedMatch.earlyOpScore}/10 pre-14m), then dropped ${Math.abs(drop)} points after laning — protect your lead by catching side waves before forcing fights.`
      })
    } else if (drop >= 0.7 && pairedMatch.lateOpScore >= 6.0) {
      positiveScore += 1.5
      items.push({
        status: 'improved',
        label: `Strong mid/late scaling (${pairedMatch.earlyOpScore} → ${pairedMatch.lateOpScore} OP Score)`,
        detail: `Grew your lobby impact after 14:00 instead of throwing mid-game tempo.`
      })
    }
  } else if (st.kp != null && base.kp != null) {
    const kpDiff = round(st.kp - base.kp, 1)
    if (kpDiff >= 7) {
      positiveScore += 1
      items.push({
        status: 'improved',
        label: `Higher map connection (${st.kp}% KP vs ${base.kp}% avg)`,
        detail: `Connected to ${st.kp}% of team kills (+${kpDiff}% over your baseline).`
      })
    } else if (st.kp < targets.kp - 6) {
      negativeScore += 1
      items.push({
        status: 'worse',
        label: `Isolated from team plays (${st.kp}% KP vs ${targets.kp}% target)`,
        detail: `${st.kp}% KP reflects your overarching ${base.kp}% KP pattern — rotate 35–45s earlier on Dragon/Baron timers after crashing side waves.`
      })
    }
  }

  // 4. Control Ward habit check + Matchup benchmark check
  if (pairedMatch?.controlWards != null && base.controlWardsPerGame != null) {
    if (pairedMatch.controlWards === 0 && base.controlWardsPerGame < 0.5 && detail.duration >= 1200) {
      negativeScore += 1
      items.push({
        status: 'worse',
        label: `Chronic 0-Control-Ward habit (${base.controlWardsPerGame}/g avg)`,
        detail: `0 Control Wards bought again — matches your ${base.controlWardsPerGame}/game season habit and leaves side-lane pushes exposed.`
      })
    } else if (pairedMatch.controlWards >= 2 && base.controlWardsPerGame < 1.0) {
      positiveScore += 1
      items.push({
        status: 'improved',
        label: `Broke 0-pink habit (${pairedMatch.controlWards} Control Wards bought)`,
        detail: `Bought ${pairedMatch.controlWards} Control Wards vs your ${base.controlWardsPerGame}/game baseline — keep this up on objective resets.`
      })
    }
  }

  if (matchup?.opponent && matchup?.champWinRate != null && items.length < 4) {
    const favored = matchup.laneAdvantage
      ? normChamp(matchup.laneAdvantage) === normChamp(p.champion)
      : matchup.champWinRate >= 50.5
    items.push({
      status: 'note',
      label: `${p.champion} vs ${matchup.opponent} meta expectation (${matchup.champWinRate}% WR)`,
      detail: favored
        ? `${p.champion} holds the ${climb.rankJourney.targetTier.label} statistical edge here${matchup.tip ? ` — ${matchup.tip}` : ''}`
        : `${matchup.opponent} is a tougher lane (${matchup.laneAdvantage || matchup.opponent} favored)${matchup.tip ? ` — ${matchup.tip}` : ' — prioritize XP and wave catches over forcing 1v1s.'}`
    })
  }

  if (!items.length) return null

  const verdict = positiveScore > negativeScore + 0.5 ? 'good'
    : negativeScore > positiveScore + 0.5 ? 'bad'
      : 'mixed'
  const badge = verdict === 'good'
    ? 'Climb Progress'
    : verdict === 'bad'
      ? 'Repeated Climb Blocker'
      : 'Mixed vs Trends'
  const headline = verdict === 'good'
    ? `Outperformed your overarching ${p.champion} trends toward ${climb.rankJourney.targetTier.targetRank}`
    : verdict === 'bad'
      ? `This game repeated active habits holding back your ${climb.rankJourney.targetTier.targetRank} climb`
      : `Improved in parts of your game while one overarching climb habit persisted`

  const topBlocker = items.find(i => i.status === 'worse') || climb.climbPlan?.[0]
  const nextQueueGoal = topBlocker?.label
    ? `Next game rule: Fix "${topBlocker.label.replace(/\s*\(.*\)$/, '')}" before queuing another block.`
    : (climb.climbPlan?.[0]?.title ? `Next game rule: ${climb.climbPlan[0].title}.` : '')

  return {
    verdict,
    badge,
    headline,
    currentRank: climb.rankJourney.currentRank,
    peakRank: climb.rankJourney.peakRank,
    targetRank: climb.rankJourney.targetTier.targetRank,
    items: items.slice(0, 4),
    nextQueueGoal
  }
}

export function enrichMomentsWithClimb({ moments = [], detail, pairedMatch = null, matchup = null, climb = null }) {
  if (!Array.isArray(moments) || !moments.length || !climb?.hasData || isNonRiftMode(detail)) return moments
  const base = climb.baseline || {}
  const targets = base.targets || roleTargets(normalizeRole(detail?.player?.role))
  const st = detail?.stats || {}
  const p = detail?.player || {}
  const deathRegressed = climb.deltas?.find(d => d.key === 'deaths')?.direction === 'worse'
  const highBaselineDeaths = base.deathsPerGame != null && base.deathsPerGame > targets.deaths + 0.4

  return moments.map(m => {
    let climbNote = ''
    let climbTone = 'info'

    if (m.kind === 'opening') {
      if (matchup?.opponent && (matchup.tip || matchup.laneAdvantage)) {
        const edge = matchup.laneAdvantage ? `${matchup.laneAdvantage} has early lane advantage. ` : ''
        climbNote = `Matchup plan (${p.champion} vs ${matchup.opponent}): ${edge}${matchup.tip || 'Play around wave bounce and level-up timers.'}`.trim()
        climbTone = m.verdict === 'bad' ? 'bad' : 'info'
      } else if (m.verdict === 'good' && base.soloKillsPerGame >= 1.5) {
        climbNote = `Matches your overarching laning strength (${base.soloKillsPerGame} solo kills/g${base.laneWinRate ? `, ${base.laneWinRate}% lane lead` : ''}) — focus on keeping this lead alive past 14:00.`
        climbTone = 'good'
      }
    } else if (m.kind === 'kill' && m.verdict === 'bad' && /Overstay/i.test(m.verdictLabel || '')) {
      if (highBaselineDeaths || deathRegressed) {
        climbNote = `Recurring Climb Blocker: Your deaths sit at ${base.deathsPerGame}/g${base.seasonDeathsPerGame && deathRegressed ? ` (up from ${base.seasonDeathsPerGame}/g season avg)` : ''} despite strong kill pressure — cutting 1-for-1 overstays is your fastest path to ${climb.rankJourney.targetTier.targetRank}.`
        climbTone = 'bad'
      }
    } else if (m.kind === 'death' && m.verdict === 'bad') {
      if (/Outnumbered/i.test(m.verdictLabel || '') && base.controlWardsPerGame != null && base.controlWardsPerGame < 0.5) {
        climbNote = `Overarching Pattern: You average ${base.controlWardsPerGame} Control Wards/game${pairedMatch?.controlWards === 0 ? ' (0 this game)' : ''} and ${base.deathsPerGame ?? p.deaths} deaths/game — dark side-lane flanks repeatedly create these outnumbered collapses.`
        climbTone = 'bad'
      } else if (highBaselineDeaths || deathRegressed) {
        climbNote = `Climb Trend Alert: ${deathRegressed ? `Deaths recently climbed to ${base.deathsPerGame}/g` : `You average ${base.deathsPerGame} deaths/g`} (${climb.rankJourney.targetTier.label} target: ≤${targets.deaths}/g). Surviving mid-game windows preserves your early laning leads.`
        climbTone = 'bad'
      }
    } else if (m.kind === 'farm') {
      if (m.verdict === 'bad' && base.csPerMin != null) {
        climbNote = base.csAt10
          ? `Overarching Farm Pattern: You average ${base.csAt10} CS @ 10m in lane, then drop to ${base.csPerMin} CS/min overall — catching these post-14:00 side waves is how you reach ${targets.csPerMin}+ CS/min.`
          : `Overarching Farm Gap: Your average sits at ${base.csPerMin} CS/min (${climb.rankJourney.targetTier.label} target: ${targets.csPerMin}+/min). Prioritize guaranteed tower waves over coin-flip fights.`
        climbTone = 'bad'
      } else if (m.verdict === 'good' && st.csPerMin != null && base.csPerMin != null && st.csPerMin >= base.csPerMin + 0.4) {
        climbNote = `Climb Improvement: ${st.csPerMin} CS/min this match beats your ${base.csPerMin} CS/min baseline (+${(st.csPerMin - base.csPerMin).toFixed(1)}/min)!`
        climbTone = 'good'
      }
    } else if ((m.kind === 'fight' || m.kind === 'trade') && base.kp != null) {
      if (m.verdict === 'bad' && !m.involved && base.kp < targets.kp) {
        climbNote = `Overarching Macro Trend: Your season KP is ${base.kp}% (target ${targets.kp}%+) — push side waves 40s before objective spawns so you arrive in time or trade a full turret.`
        climbTone = 'bad'
      } else if (m.verdict === 'good' && st.kp != null && st.kp >= base.kp + 6) {
        climbNote = `Climb Improvement: ${st.kp}% KP this game is +${(st.kp - base.kp).toFixed(1)}% above your ${base.kp}% baseline — great timing connecting with your team.`
        climbTone = 'good'
      }
    }

    return climbNote ? { ...m, climbNote, climbTone } : m
  })
}

export function buildAiClimbBrief({ detail, pairedMatch = null, matchup = null, climb = null, matchClimb = null }) {
  if (isNonRiftMode(detail) || (!climb?.hasData && !matchup)) return ''
  const lines = []
  const rj = climb?.rankJourney
  if (rj && rj.currentRank && rj.currentRank !== 'Unranked') {
    lines.push(
      `Player rank trajectory: ${rj.currentRank}` +
      (rj.peakRank ? ` (Season peak: ${rj.peakRank})` : '') +
      ` · Climb target: ${rj.targetTier?.label || 'Next tier'}.`
    )
  }
  if (climb?.improved?.length) {
    lines.push(
      'Recent improvements over baseline: ' +
      climb.improved.slice(0, 3).map(d => `${d.label} ${d.baselineLabel} -> ${d.recentLabel}`).join('; ') + '.'
    )
  }
  if (climb?.regressed?.length) {
    lines.push(
      'Recent regressions over baseline: ' +
      climb.regressed.slice(0, 3).map(d => `${d.label} ${d.baselineLabel} -> ${d.recentLabel}`).join('; ') + '.'
    )
  }
  if (climb?.climbPlan?.length) {
    lines.push(
      'Top rank-climb priorities: ' +
      climb.climbPlan.slice(0, 2).map(p => `${p.priority}) ${p.title}`).join('; ') + '.'
    )
  }
  if (matchClimb?.items?.length) {
    lines.push(
      'This match vs player baseline: ' +
      matchClimb.items.slice(0, 3).map(i => i.label).join('; ') + '.'
    )
  }
  if (matchup?.opponent) {
    const parts = [`Matchup context: ${detail?.player?.champion || 'Player'} vs ${matchup.opponent}`]
    if (matchup.laneAdvantage) parts.push(`(${matchup.laneAdvantage} early lane edge)`)
    if (matchup.tip) parts.push(`Counter-play: ${matchup.tip}`)
    lines.push(parts.join(' '))
  }
  return lines.join('\n').slice(0, 1200)
}
