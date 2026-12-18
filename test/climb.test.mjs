import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildAiClimbBrief,
  buildClimbProfile,
  enrichMomentsWithClimb,
  evaluateMatchAgainstClimb,
  mergeTimelineGames
} from '../lib/climb.mjs'

function sampleOpgg() {
  const now = Date.now()
  return {
    schemaVersion: 2,
    riotId: 'Player#NA1',
    region: 'NA',
    rankLabel: 'Platinum III · 64 LP',
    tier: 'PLATINUM',
    division: 3,
    lp: 64,
    rankScore: 1864,
    climbTarget: { tierKey: 'emerald_plus', label: 'Emerald+', targetRank: 'Emerald IV' },
    peakRank: { tier: 'EMERALD', division: 2, lp: 7, rankLabel: 'Emerald II · 7 LP', score: 2207 },
    lpHistory: [
      { atMs: now - 5 * 86400_000, tier: 'PLATINUM', division: 4, lp: 20, rankLabel: 'Platinum IV · 20 LP', score: 1620 },
      { atMs: now - 86400_000, tier: 'PLATINUM', division: 3, lp: 64, rankLabel: 'Platinum III · 64 LP', score: 1764 }
    ],
    previousSeasons: [
      { seasonId: 27, tier: 'BRONZE', division: 1, rankLabel: 'Bronze I' },
      { seasonId: 29, tier: 'SILVER', division: 3, rankLabel: 'Silver III' },
      { seasonId: 31, tier: 'GOLD', division: 4, rankLabel: 'Gold IV' }
    ],
    wins: 537,
    losses: 521,
    winRate: 50.8,
    champions: [{
      champion: 'Riven',
      games: 1058,
      wins: 537,
      losses: 521,
      winRate: 50.8,
      kda: 1.84,
      csPerMin: 6.1,
      killsPerGame: 6.4,
      deathsPerGame: 6.3,
      assistsPerGame: 5.2,
      csAt10: 63.4,
      laneWinRate: 50.9,
      soloKillsPerGame: 2.65,
      kp: 35.1,
      controlWardsPerGame: 0.04,
      opScore: 4.45
    }],
    recentChampions: [{
      champion: 'Riven',
      games: 28,
      wins: 11,
      losses: 17,
      winRate: 39.3,
      killsPerGame: 6.4,
      deathsPerGame: 7.4,
      assistsPerGame: 3.6,
      kda: 1.35
    }],
    mainBenchmark: {
      champion: 'Riven',
      position: 'top',
      targetTier: 'emerald_plus',
      targetLabel: 'Emerald+',
      winRate: 50.0,
      kda: 1.82,
      bestMatchups: [{ champion: 'Yasuo', winRate: 59 }],
      toughCounters: [{ champion: 'Olaf', winRate: 40 }]
    },
    recentMatches: Array.from({ length: 10 }, (_, idx) => {
      const isRecent = idx < 5
      return {
        id: `OPGG_${idx}`,
        createdAtMs: now - idx * 3600_000,
        duration: 1800,
        queue: 'SOLORANKED',
        averageTier: 'Platinum III',
        champion: 'Riven',
        position: 'TOP',
        win: !isRecent,
        kills: 8,
        deaths: isRecent ? 8 : 5,
        assists: 4,
        kda: isRecent ? 1.5 : 2.4,
        cs: isRecent ? 204 : 180,
        csPerMin: isRecent ? 6.8 : 6.0,
        kp: isRecent ? 49 : 34,
        damagePerMin: 750,
        controlWards: 0,
        opScore: isRecent ? 6.1 : 4.8,
        earlyOpScore: 6.6,
        lateOpScore: 5.1,
        phaseDrop: -1.5
      }
    })
  }
}

test('buildClimbProfile detects improvements, regressions, season climb trail and VOD-linked priorities', () => {
  const opgg = sampleOpgg()
  const now = opgg.recentMatches[0].createdAtMs
  const localGames = [{
    id: 'NA1_5700557265',
    confirmed: true,
    playedAt: now - 10_000,
    duration: 1800,
    hasTimeline: true,
    mediaCount: 4,
    opponent: 'Ornn',
    player: { champion: 'Riven', role: 'TOP', win: false, kills: 8, deaths: 8, assists: 4 },
    stats: { csPerMin: 6.8, kp: 49, damagePerMin: 760, visionPerMin: 0.45, earlyDeaths: 0, kda: 1.5 },
    habits: { overstays: 1, outnumberedDeaths: 1, backToBackDeaths: 1, waveSkips: 1, badTrades: 0 }
  }]

  const merged = mergeTimelineGames(localGames, opgg)
  // First OP.GG match pairs with NA1_5700557265 instead of duplicating
  assert.equal(merged.length, 10)
  assert.equal(merged[0].localId, 'NA1_5700557265')
  assert.equal(merged[0].source, 'both')

  const climb = buildClimbProfile({ localGames, opgg })
  assert.equal(climb.hasData, true)
  assert.equal(climb.rankJourney.peakRank, 'Emerald II · 7 LP')
  assert.equal(climb.rankJourney.seasonSteps.length, 4)

  // Recent 28g winRate (39.3%) and deaths (7.4/g) regressed vs season (50.8% WR, 6.3/g)
  const wrDelta = climb.deltas.find(d => d.key === 'winRate')
  const deathDelta = climb.deltas.find(d => d.key === 'deaths')
  const csDelta = climb.deltas.find(d => d.key === 'csPerMin')
  const kpDelta = climb.deltas.find(d => d.key === 'kp')

  assert.equal(wrDelta.direction, 'worse')
  assert.equal(deathDelta.direction, 'worse')
  // Recent 5g CS/min (6.8) and KP (49%) improved vs season (6.1 CS/m, 35.1% KP)
  assert.equal(csDelta.direction, 'improved')
  assert.equal(kpDelta.direction, 'improved')

  assert.equal(climb.climbPlan.length, 3)
  assert.match(climb.climbPlan[0].title, /Cut deaths/i)
  assert.equal(climb.climbPlan[0].vodLink.id, 'NA1_5700557265')
})

test('evaluateMatchAgainstClimb, enrichMomentsWithClimb and buildAiClimbBrief tie VOD plays to trends without leaking usernames', () => {
  const opgg = sampleOpgg()
  const climb = buildClimbProfile({ localGames: [], opgg })

  // 1) A match repeating high-death & mid-game drop habits
  const badDetail = {
    duration: 1850,
    player: { name: 'SecretSummoner#NA1', puuid: 'secret-puuid-999', champion: 'Riven', role: 'TOP', kills: 9, deaths: 8, assists: 3 },
    stats: { csPerMin: 5.5, kp: 31 },
    habits: { overstays: 1 }
  }
  const pairedMatch = { controlWards: 0, earlyOpScore: 6.9, lateOpScore: 5.0 }
  const matchup = { opponent: 'Ornn', champWinRate: 51.4, laneAdvantage: 'Riven', tip: 'Trade after Ornn W expires.' }

  const evalBad = evaluateMatchAgainstClimb({ detail: badDetail, pairedMatch, matchup, climb })
  assert.equal(evalBad.verdict, 'bad')
  assert.ok(evalBad.items.some(i => i.status === 'worse' && /deaths/i.test(i.label)))
  assert.ok(evalBad.items.some(i => i.status === 'worse' && /Farm/i.test(i.label)))
  assert.ok(evalBad.items.some(i => i.status === 'worse' && /Mid-game throw/i.test(i.label)))

  const rawMoments = [
    { id: 'opening-0', kind: 'opening', time: 0, verdict: 'good', verdictLabel: 'Won Early Laning', title: 'Opening', detail: 'Clean lane.' },
    { id: 'kill-1', kind: 'kill', time: 420, verdict: 'bad', verdictLabel: 'Bad Trade (1-for-1 Overstay)', title: 'Kill on Ornn', detail: 'Died right after.' },
    { id: 'death-2', kind: 'death', time: 920, verdict: 'bad', verdictLabel: 'Bad Fight (1v2 Outnumbered)', title: 'Death to Vi', detail: 'Collapsed on.' },
    { id: 'farm-3', kind: 'farm', time: 840, verdict: 'bad', verdictLabel: 'Low Farm (5.5 CS/min)', title: 'Farm drop', detail: 'Missed waves.' }
  ]
  const enriched = enrichMomentsWithClimb({ moments: rawMoments, detail: badDetail, pairedMatch, matchup, climb })
  assert.match(enriched[0].climbNote, /Ornn/)
  assert.match(enriched[1].climbNote, /Recurring Climb Blocker/)
  assert.match(enriched[2].climbNote, /Control Wards/)
  assert.match(enriched[3].climbNote, /63\.4 CS @ 10m/)

  const brief = buildAiClimbBrief({ detail: badDetail, pairedMatch, matchup, climb, matchClimb: evalBad })
  assert.match(brief, /Platinum III/)
  assert.match(brief, /Emerald II/)
  assert.match(brief, /Ornn/)
  assert.doesNotMatch(brief, /SecretSummoner|secret-puuid/i)

  // 2) A match where the player improved on their baseline
  const goodDetail = {
    duration: 1800,
    player: { champion: 'Riven', role: 'TOP', kills: 9, deaths: 2, assists: 8 },
    stats: { csPerMin: 7.4, kp: 58 },
    habits: { overstays: 0 }
  }
  const evalGood = evaluateMatchAgainstClimb({
    detail: goodDetail,
    pairedMatch: { controlWards: 3, earlyOpScore: 6.2, lateOpScore: 7.6 },
    matchup,
    climb
  })
  assert.equal(evalGood.verdict, 'good')
  assert.ok(evalGood.items.every(i => i.status !== 'worse'))
})
