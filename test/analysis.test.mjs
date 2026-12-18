import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, normalizeMatch, normalizeTimeline, season } from '../lib/analysis.mjs'
import { demo } from '../lib/demo.mjs'

const metadata = { matchId: 'NA1_123' }
const raw = {
  metadata,
  info: {
    gameVersion: '16.7.102.45', queueId: 420, gameDuration: 1800,
    gameStartTimestamp: 1775220000000, gameEndTimestamp: 1775221800000,
    participants: [
      { participantId: 1, teamId: 100, championName: 'Ahri', riotIdGameName: 'Example',
        riotIdTagline: 'TEST', puuid: 'abc', teamPosition: 'MIDDLE', win: true,
        kills: 1, deaths: 1, assists: 0, totalMinionsKilled: 174, neutralMinionsKilled: 6,
        totalDamageDealtToChampions: 12000, goldEarned: 9600, visionScore: 15 },
      { participantId: 6, teamId: 200, championName: 'Viktor', teamPosition: 'MIDDLE', kills: 0, win: false }
    ]
  }
}
const kill = {
  type: 'CHAMPION_KILL', timestamp: 590050, killerId: 1, victimId: 6,
  assistingParticipantIds: [2, 3], position: { x: 4000, y: 5000 }
}
const execution = { type: 'CHAMPION_KILL', timestamp: 600000, killerId: 0, victimId: 1 }
const timeline = {
  metadata, info: { frames: [
    { events: [{ type: 'ITEM_SOLD' }, execution] },
    { events: [kill, kill] }
  ] }
}

test('imports Match-v5, converts game and event clocks, and drops repeated kill records', () => {
  const match = normalizeMatch(raw, timeline)
  assert.equal(match.patch, '16.7')
  assert.equal(match.playedAt, raw.info.gameStartTimestamp)
  assert.equal(match.queue, 'Ranked Solo/Duo')
  assert.deepEqual(match.events, [
    { time: 590.05, killer: 1, victim: 6, assists: [2, 3], x: 4000, y: 5000 },
    { time: 600, killer: 0, victim: 1, assists: [] }
  ])
  assert.equal(match.participants[0].name, 'Example#TEST')
  assert.equal(match.participants[0].cs, 180)
  assert.equal(match.participants[1].cs, null)
  const { stats, moments, clips } = analyze(match, '1')
  assert.equal(stats.earlyDeaths, 0)
  assert.equal(stats.kda, 1)
  assert.equal(stats.kp, 100)
  assert.equal(stats.csPerMin, 6)
  assert.equal(stats.visionPerMin, 0.5)
  assert.equal(stats.damagePerMin, 400)
  assert.equal(stats.goldPerMin, 320)
  assert.ok(moments.some(m => m.title === 'Execution'))
  assert.ok(moments.some(m => m.kind === 'farm'))
  assert.ok(!moments.some(m => m.kind === 'opening'))
  assert.deepEqual(clips[0], { start: 570, end: 608, momentIds: [moments[0].id, moments[1].id] })
  const older = structuredClone(raw)
  delete older.info.gameEndTimestamp
  older.info.gameVersion = '11.19.0'
  older.info.gameDuration = 1_800_000
  assert.equal(normalizeMatch(older).duration, 1800)
})

test('no event source differs from a complete zero-kill timeline', () => {
  const match = normalizeMatch(raw)
  const unknown = analyze(match, 1)
  assert.equal(unknown.hasTimeline, false)
  assert.equal(unknown.stats.earlyDeaths, null)
  assert.deepEqual(unknown.moments.map(m => m.kind), ['opening'])
  const zero = normalizeMatch(raw, { metadata, info: { frames: [{ events: [] }] } })
  const result = analyze(zero, 6)
  assert.equal(result.hasTimeline, true)
  assert.equal(result.stats.earlyDeaths, 0)
  assert.equal(result.stats.kp, null)
  assert.equal(result.stats.csPerMin, null)
})

test('rejects mismatched match IDs, malformed imports and unknown player IDs', () => {
  assert.throws(() => normalizeMatch(raw, { ...timeline, metadata: { matchId: 'NA1_456' } }), /different match/)
  assert.throws(() => normalizeMatch(timeline), /Match-v5/)
  assert.throws(() => normalizeTimeline(raw), /frames/)
  assert.throws(() => normalizeTimeline({ info: { frames: [{ events: [{ ...kill, timestamp: -1 }] }] } }), /kill/)
  assert.throws(() => normalizeMatch({ ...raw, info: { ...raw.info, gameDuration: 0 } }), /duration/)
  assert.throws(() => analyze(demo, 99), /participant/)
})

test('groups nearby deaths but keeps simultaneous fights in different places distinct', () => {
  const events = [
    { time: 391, killer: 1, victim: 6, assists: [2], x: 990, y: 1000 },
    { time: 394, killer: 4, victim: 10, assists: [5], x: 9800, y: 9500 },
    { time: 399, killer: 8, victim: 2, assists: [7], x: 1500, y: 900 },
    { time: 401, killer: 9, victim: 4, assists: [10, 7], x: 9800, y: 9320 }
  ]
  const result = analyze({ ...demo, hasTimeline: false, events }, 1)
  assert.equal(result.hasTimeline, true)
  const fights = result.moments.filter(m => m.kind === 'fight')
  assert.deepEqual(fights.map(m => m.time), [391, 394])
  assert.deepEqual(fights.map(m => m.end), [411, 413])
  assert.ok(!result.moments.some(m => m.kind === 'opening'))
  assert.equal(result.clips.length, 1)
  assert.equal(result.reviewSeconds, 42)
  const separated = analyze({ ...demo, events: [events[0], events[3]] }, 1)
  assert.ok(!separated.moments.some(m => m.kind === 'fight'))
  const late = analyze({ ...demo, events: [events[0], { ...events[2], time: 406 }] }, 1)
  assert.ok(!late.moments.some(m => m.kind === 'fight'))
})

test('opening, personal moments and inferred teamfights share clipped review windows', () => {
  const review = analyze(demo, 1)
  assert.equal(review.moments.filter(m => m.kind === 'fight').length, 4)
  assert.ok(review.moments.some(m => m.kind === 'farm'))
  assert.ok(review.moments.some(m => m.kind === 'trade'))
  assert.equal(review.stats.earlyDeaths, 1)
  assert.equal(review.reviewSeconds, 706)
  for (const p of demo.participants) {
    const { clips, moments, reviewSeconds, tips } = analyze(demo, p.id)
    assert.equal(moments.filter(m => m.kind === 'death').length, p.deaths)
    assert.equal(moments.filter(m => m.kind === 'kill').length, p.kills)
    assert.ok(reviewSeconds <= demo.duration)
    assert.ok(tips.every(t => t.time == null || moments.some(m => m.time === t.time)))
    assert.equal(clips.flatMap(c => c.momentIds).length, moments.length)
    for (const [i, c] of clips.entries()) {
      assert.ok(c.start >= 0 && c.start < c.end && c.end <= demo.duration)
      if (i) assert.ok(c.start > clips[i - 1].end)
      for (const id of c.momentIds) {
        const m = moments.find(m => m.id === id)
        assert.ok(c.start <= m.start && c.end >= m.end)
      }
    }
  }
  const short = analyze({ ...demo, duration: 60, events: [
    { time: 4, killer: 1, victim: 9, assists: [] },
    { time: 59, killer: 6, victim: 1, assists: [] }
  ] }, 1)
  assert.equal(short.reviewSeconds, 60)
  assert.equal(short.moments[1].start, 0)
  assert.equal(short.moments[2].end, 60)
})

test('ARAM and ARAM: Mayhem matches never emit First 3 Waves, Wave 1-2 spikes, CS/min deficits, or warding tips', () => {
  const aramRaw = {
    metadata: { matchId: 'NA1_5700662966' },
    info: {
      gameVersion: '16.24.1',
      queueId: 2400,
      gameMode: 'KIWI',
      gameDuration: 1180,
      gameStartTimestamp: 1775220000000,
      gameEndTimestamp: 1775221180000,
      participants: [
        { participantId: 1, teamId: 100, championName: 'Riven', riotIdGameName: 'Player', riotIdTagline: 'NA1', puuid: 'p1', teamPosition: '', win: true, kills: 12, deaths: 8, assists: 19, totalMinionsKilled: 34, neutralMinionsKilled: 0, totalDamageDealtToChampions: 38000, goldEarned: 14200, visionScore: 0 },
        { participantId: 2, teamId: 100, championName: 'Jinx', teamPosition: '', win: true, kills: 9, deaths: 6, assists: 22, totalDamageDealtToChampions: 31000 },
        { participantId: 3, teamId: 100, championName: 'Lux', teamPosition: '', win: true, kills: 7, deaths: 7, assists: 25, totalDamageDealtToChampions: 28000 },
        { participantId: 4, teamId: 100, championName: 'Braum', teamPosition: '', win: true, kills: 2, deaths: 9, assists: 28, totalDamageDealtToChampions: 14000 },
        { participantId: 5, teamId: 100, championName: 'Ziggs', teamPosition: '', win: true, kills: 8, deaths: 5, assists: 21, totalDamageDealtToChampions: 34000 },
        { participantId: 6, teamId: 200, championName: 'Kayle', teamPosition: '', win: false, kills: 10, deaths: 8, assists: 14, totalDamageDealtToChampions: 29000 },
        { participantId: 7, teamId: 200, championName: 'Ashe', teamPosition: '', win: false, kills: 6, deaths: 9, assists: 18, totalDamageDealtToChampions: 24000 },
        { participantId: 8, teamId: 200, championName: 'Nautilus', teamPosition: '', win: false, kills: 4, deaths: 10, assists: 19, totalDamageDealtToChampions: 15000 },
        { participantId: 9, teamId: 200, championName: 'Viktor', teamPosition: '', win: false, kills: 9, deaths: 6, assists: 15, totalDamageDealtToChampions: 33000 },
        { participantId: 10, teamId: 200, championName: 'Sona', teamPosition: '', win: false, kills: 6, deaths: 5, assists: 22, totalDamageDealtToChampions: 16000 }
      ]
    }
  }
  const aramTimeline = {
    metadata: { matchId: 'NA1_5700662966' },
    info: {
      frames: [
        { timestamp: 60000, participantFrames: { '1': { participantId: 1, level: 3, totalGold: 1400, minionsKilled: 2, position: { x: 4500, y: 4500 } }, '6': { participantId: 6, level: 3, totalGold: 1400, minionsKilled: 3, position: { x: 5100, y: 5100 } } }, events: [] },
        { timestamp: 120000, participantFrames: { '1': { participantId: 1, level: 4, totalGold: 1800, minionsKilled: 5, position: { x: 5200, y: 5200 } }, '6': { participantId: 6, level: 4, totalGold: 2100, minionsKilled: 6, position: { x: 5400, y: 5400 } } }, events: [
          { type: 'CHAMPION_KILL', timestamp: 68000, killerId: 6, victimId: 1, assistingParticipantIds: [7, 8], position: { x: 5200, y: 5200 } }
        ] },
        { timestamp: 180000, participantFrames: { '1': { participantId: 1, level: 5, totalGold: 2400, minionsKilled: 8, position: { x: 5800, y: 5800 } }, '6': { participantId: 6, level: 5, totalGold: 2600, minionsKilled: 9, position: { x: 6000, y: 6000 } } }, events: [
          { type: 'CHAMPION_KILL', timestamp: 165000, killerId: 1, victimId: 6, assistingParticipantIds: [2, 3, 4], position: { x: 6100, y: 6100 } },
          { type: 'CHAMPION_KILL', timestamp: 169000, killerId: 1, victimId: 8, assistingParticipantIds: [2, 4, 5], position: { x: 6200, y: 6200 } }
        ] },
        { timestamp: 240000, participantFrames: { '1': { participantId: 1, level: 6, totalGold: 3300, minionsKilled: 12, position: { x: 6400, y: 6400 } }, '6': { participantId: 6, level: 6, totalGold: 2900, minionsKilled: 11, position: { x: 6600, y: 6600 } } }, events: [] }
      ]
    }
  }

  const aramMatch = normalizeMatch(aramRaw, aramTimeline)
  assert.equal(aramMatch.queue, 'ARAM: Mayhem')
  const res = analyze(aramMatch, 1)

  assert.ok(!res.moments.some(m => m.kind === 'opening'))
  assert.ok(!res.moments.some(m => m.kind === 'farm'))
  const serialized = JSON.stringify({ moments: res.moments, tips: res.tips })
  assert.doesNotMatch(serialized, /First 3 Waves|Wave 1[–-]2|Lv2 Spike|side wave|side-lane|Control Ward|vision score|CS\/min|Baron|Dragon/i)
})

test('season counts each game once and weights rates by playtime and participation by team kills', () => {
  const match = normalizeMatch(raw)
  const other = structuredClone(match)
  other.id = 'NA1_124'
  other.duration = 600
  Object.assign(other.participants[0], { champion: 'Lux', cs: 40, vision: null, kills: 1, assists: 0, deaths: 0, win: false })
  other.participants.push({ team: 100, id: 2, kills: 2 })
  const rows = [match, other, match].map(match => ({ match, playerId: 1 }))
  const summary = season(rows)
  assert.equal(summary.games, 2)
  assert.equal(summary.winRate, 50)
  assert.equal(summary.kda, 2)
  assert.equal(summary.csPerMin, 5.5)
  assert.equal(summary.kp, 50)
  assert.equal(summary.visionPerMin, 0.5)
  assert.deepEqual(summary.champions.map(c => c.champion), ['Ahri', 'Lux'])
  assert.equal(summary.champions[1].kda, null)
  assert.equal(season([]).winRate, null)
})

test('coaching breakdown delivers direct good/bad verdicts without asking self-quiz questions', () => {
  for (const p of demo.participants) {
    const { tips, moments } = analyze(demo, p.id)
    assert.ok(tips.length >= 2)
    for (const tip of tips) {
      assert.ok(['good', 'bad', 'note'].includes(tip.verdict))
      assert.doesNotMatch(tip.body, /\?/)
      assert.doesNotMatch(tip.title, /Check the cost|Count missed last hits|Review a likely teamfight/i)
    }
    for (const m of moments) {
      assert.doesNotMatch(m.detail, /\?/)
      assert.ok(['good', 'bad', 'mixed'].includes(m.verdict))
      assert.ok(typeof m.verdictLabel === 'string' && m.verdictLabel.length > 0)
      assert.ok(typeof m.coaching === 'string' && m.coaching.length > 0)
    }
  }
  const riven = analyze(demo, 1)
  assert.ok(riven.tips.some(t => t.verdict === 'bad'))
  assert.ok(riven.tips.some(t => t.verdict === 'good'))
  assert.ok(riven.moments.some(m => m.verdict === 'bad'))
  assert.ok(riven.moments.some(m => m.verdict === 'good'))
})

test('flags 1-for-1 post-kill overstays and rapid re-engage wave skips explicitly on moments', () => {
  const overstayMatch = {
    ...demo,
    events: [
      { time: 520, killer: 1, victim: 6, assists: [] },
      { time: 529, killer: 8, victim: 1, assists: [6] },
      { time: 575, killer: 6, victim: 1, assists: [] }
    ]
  }
  const res = analyze(overstayMatch, 1)
  const killMoment = res.moments.find(m => m.kind === 'kill')
  assert.equal(killMoment.verdict, 'bad')
  assert.match(killMoment.verdictLabel, /Bad Trade/i)
  const farmSkip = res.moments.find(m => m.kind === 'farm' && /Skipped wave catch/i.test(m.title))
  assert.ok(farmSkip)
  assert.equal(farmSkip.verdict, 'bad')
})
