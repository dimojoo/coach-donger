import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeFirstThreeWaves, buildFullGameStateBrief, mapZone, normalizeTimelineState, snapshotGameStateAt } from '../lib/gamestate.mjs'

test('mapZone classifies Summoner Rift coordinates into accurate map zones', () => {
  assert.equal(mapZone(1200, 1200), 'Blue Base')
  assert.equal(mapZone(13500, 13500), 'Red Base')
  assert.equal(mapZone(4950, 10400), 'Baron/Herald Pit')
  assert.equal(mapZone(9837, 4397), 'Dragon Pit')
  assert.match(mapZone(2300, 12900), /Top Lane/)
  assert.match(mapZone(7400, 7400), /Mid Lane/)
  assert.match(mapZone(12600, 2100), /Bot Lane/)
})

test('normalizeTimelineState and buildFullGameStateBrief produce omniscient 10-player state without PII', () => {
  const rawTimeline = {
    frames: [
      {
        timestamp: 180000,
        participantFrames: {
          '1': { participantId: 1, level: 3, totalGold: 1120, currentGold: 420, minionsKilled: 22, jungleMinionsKilled: 0, position: { x: 2400, y: 12800 } },
          '2': { participantId: 2, level: 3, totalGold: 1200, currentGold: 600, minionsKilled: 0, jungleMinionsKilled: 20, position: { x: 10200, y: 3900 } },
          '6': { participantId: 6, level: 4, totalGold: 1350, currentGold: 150, minionsKilled: 26, jungleMinionsKilled: 0, position: { x: 2800, y: 12600 } },
          '7': { participantId: 7, level: 3, totalGold: 1280, currentGold: 300, minionsKilled: 0, jungleMinionsKilled: 24, position: { x: 4400, y: 10900 } }
        },
        events: [
          { type: 'ELITE_MONSTER_KILL', timestamp: 195000, killerId: 7, killerTeamId: 200, monsterType: 'HORDE' }
        ]
      },
      {
        timestamp: 240000,
        participantFrames: {
          '1': { participantId: 1, level: 4, totalGold: 1400, currentGold: 700, minionsKilled: 28, jungleMinionsKilled: 0, position: { x: 2500, y: 12850 } },
          '2': { participantId: 2, level: 4, totalGold: 1500, currentGold: 800, minionsKilled: 0, jungleMinionsKilled: 24, position: { x: 10500, y: 3700 } },
          '6': { participantId: 6, level: 4, totalGold: 1650, currentGold: 350, minionsKilled: 34, jungleMinionsKilled: 0, position: { x: 2700, y: 12650 } },
          '7': { participantId: 7, level: 4, totalGold: 1580, currentGold: 500, minionsKilled: 0, jungleMinionsKilled: 28, position: { x: 3500, y: 11800 } }
        },
        events: [
          { type: 'BUILDING_KILL', timestamp: 220000, killerId: 6, teamId: 100, buildingType: 'TOWER_BUILDING', towerType: 'OUTER_TURRET', laneType: 'TOP_LANE' }
        ]
      }
    ]
  }
  const timelineState = normalizeTimelineState(rawTimeline)
  assert.equal(timelineState.frames.length, 2)
  assert.equal(timelineState.objectives.length, 2)

  const match = {
    id: 'NA1_999',
    duration: 1800,
    participants: [
      { id: 1, name: 'SecretPlayer#NA1', champion: 'Riven', team: 100, role: 'TOP' },
      { id: 2, name: 'AllyJgl#NA1', champion: 'ChoGath', team: 100, role: 'JUNGLE' },
      { id: 6, name: 'EnemyTop#NA1', champion: 'Jayce', team: 200, role: 'TOP' },
      { id: 7, name: 'EnemyJgl#NA1', champion: 'Briar', team: 200, role: 'JUNGLE' }
    ],
    events: [{ time: 205, killer: 7, victim: 1, assists: [6], x: 2600, y: 12700 }],
    timelineState
  }

  const snap = snapshotGameStateAt(match, 1, 200)
  assert.equal(snap.hasFrameTelemetry, true)
  assert.equal(snap.taken.enemyGrubs, 1)
  assert.ok(snap.teamGoldDiff < 0)

  const brief = buildFullGameStateBrief(match, 1, [198, 204, 210])
  assert.match(brief, /Full-Map State/)
  assert.match(brief, /Riven TOP/)
  assert.match(brief, /vs Jayce/)
  assert.match(brief, /Briar\(JGL\).*\[NEARBY\]/)
  assert.match(brief, /Voidgrub/)
  assert.doesNotMatch(brief, /SecretPlayer|AllyJgl|EnemyTop|EnemyJgl/)
})

test('analyzeFirstThreeWaves skips ARAM/non-Rift modes and omits boilerplate opening cards on quiet SR lanes', () => {
  const frames = [
    { timestamp: 60000, players: { 1: { lv: 1, g: 500, cg: 0, cs: 0, xp: 0, x: 2400, y: 12800 }, 6: { lv: 1, g: 500, cg: 0, cs: 0, xp: 0, x: 2700, y: 12650 } } },
    { timestamp: 120000, players: { 1: { lv: 2, g: 640, cg: 140, cs: 7, xp: 340, x: 2450, y: 12820 }, 6: { lv: 2, g: 650, cg: 150, cs: 7, xp: 345, x: 2680, y: 12680 } } },
    { timestamp: 180000, players: { 1: { lv: 3, g: 820, cg: 320, cs: 15, xp: 710, x: 2480, y: 12810 }, 6: { lv: 3, g: 830, cg: 330, cs: 16, xp: 730, x: 2650, y: 12700 } } },
    { timestamp: 240000, players: { 1: { lv: 4, g: 1050, cg: 550, cs: 23, xp: 1150, x: 2460, y: 12800 }, 6: { lv: 4, g: 1060, cg: 560, cs: 24, xp: 1170, x: 2660, y: 12690 } } }
  ].map(f => ({ t: f.timestamp / 1000, players: f.players }))

  const participants = [
    { id: 1, champion: 'Riven', team: 100, role: 'TOP' },
    { id: 6, champion: 'Kayle', team: 200, role: 'TOP' }
  ]

  // 1. ARAM match with early death at 1:08 -> must return null and omit SR map zones
  const aramMatch = {
    id: 'NA1_5700662966',
    queue: 'ARAM: Mayhem',
    duration: 1200,
    participants: participants.map(p => ({ ...p, role: '' })),
    events: [{ time: 68, killer: 6, victim: 1, assists: [], x: 5200, y: 5200 }],
    timelineState: { frames, objectives: [] }
  }
  assert.equal(analyzeFirstThreeWaves(aramMatch, 1), null)
  const aramBrief = buildFullGameStateBrief(aramMatch, 1, [68])
  assert.match(aramBrief, /ARAM: Mayhem State/)
  assert.doesNotMatch(aramBrief, /Top Lane|Mid Lane|Bot Lane|Jungle|River|Drakes|Grubs/)

  // 2. Even, quiet Summoner's Rift lane with 0 kills/deaths -> returns null instead of hardcoded First 3 Waves card
  const quietSr = {
    id: 'NA1_1001',
    queue: 'Ranked Solo/Duo',
    duration: 1800,
    participants,
    events: [],
    timelineState: { frames, objectives: [] }
  }
  assert.equal(analyzeFirstThreeWaves(quietSr, 1), null)
})
