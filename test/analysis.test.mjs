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
  assert.deepEqual(clips[1], { start: 570, end: 608, momentIds: [moments[1].id, moments[2].id] })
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
  assert.equal(result.clips.length, 3)
  assert.equal(result.reviewSeconds, 387)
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
