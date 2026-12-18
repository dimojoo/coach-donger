import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildOpggVerdicts,
  fetchOpggMatchup,
  fetchOpggProfile,
  OpggService,
  pairOpggMatch,
  parseOpggPayload,
  platformToOpggRegion,
  toUpperSnakeChampion
} from '../lib/opgg.mjs'

test('parseOpggPayload parses OP.GG class-tuple notation and plain JSON', () => {
  const raw = [
    'class LolGetSummonerProfile: data',
    'class Data: summoner',
    'class Summoner: game_name,tagline,level,league_stats',
    'class LeagueStat: game_type,tier_info,win,lose,is_hot_streak',
    'class TierInfo: tier,division,lp',
    '',
    'LolGetSummonerProfile(Data(Summoner("E R1 Auto W Q","R2Q3",833,[LeagueStat("SOLORANKED",TierInfo("PLATINUM",3,0),624,615,false)])))'
  ].join('\n')

  const parsed = parseOpggPayload(raw)
  assert.equal(parsed.data.summoner.game_name, 'E R1 Auto W Q')
  assert.equal(parsed.data.summoner.level, 833)
  assert.equal(parsed.data.summoner.league_stats[0].tier_info.tier, 'PLATINUM')
  assert.equal(parsed.data.summoner.league_stats[0].tier_info.division, 3)

  const jsonParsed = parseOpggPayload('{"data":{"ok":true}}')
  assert.equal(jsonParsed.data.ok, true)
})

test('platformToOpggRegion and toUpperSnakeChampion normalize regions and DataDragon names', () => {
  assert.equal(platformToOpggRegion('NA1_5700557265'), 'NA')
  assert.equal(platformToOpggRegion('EUN1_123'), 'EUNE')
  assert.equal(platformToOpggRegion('OC1_999'), 'OCE')
  assert.equal(toUpperSnakeChampion('DrMundo'), 'DR_MUNDO')
  assert.equal(toUpperSnakeChampion('MonkeyKing'), 'WUKONG')
  assert.equal(toUpperSnakeChampion('AurelionSol'), 'AURELION_SOL')
  assert.equal(toUpperSnakeChampion("Kai'Sa"), 'KAISA')
})

test('fetchOpggProfile, fetchOpggMatchup, pairOpggMatch and buildOpggVerdicts enrich coaching verdicts', async () => {
  const now = Date.now()
  const mockCall = async (tool) => {
    if (tool === 'lol_get_summoner_profile') {
      return parseOpggPayload([
        'class Root: data',
        'class Data: summoner',
        'class Summoner: game_name,tagline,level,league_stats,most_champions,ladder_rank',
        'class LeagueStat: game_type,tier_info,win,lose,is_hot_streak',
        'class TierInfo: tier,division,lp',
        'class MostChampions: champion_stats',
        'class Champ: champion_name,play,win,lose,kill,death,assist,minion_kill,neutral_minion_kill,game_length_second',
        'class Ladder: rank,total',
        '',
        'Root(Data(Summoner("Player","NA1",420,[LeagueStat("SOLORANKED",TierInfo("PLATINUM",3,55),100,80,true)],MostChampions([Champ("Riven",50,30,20,300,200,250,9000,500,90000)]),Ladder(1000,10000))))'
      ].join('\n'))
    }
    if (tool === 'lol_list_summoner_matches') {
      return {
        data: {
          game_history: [{
            created_at: new Date(now).toISOString(),
            game_length_second: 1800,
            game_type: 'SOLORANKED',
            average_tier_info: { tier: 'PLATINUM', division: 3 },
            participants: [{
              champion_name: 'Riven',
              position: 'TOP',
              team_key: 'BLUE',
              items_names: ['Warmogs Armor', 'Thornmail', 'Randuins Omen'],
              stats: {
                result: 'WIN',
                op_score: 8.6,
                op_score_rank: 1,
                vision_wards_bought_in_game: 0,
                op_score_timeline: [{ second: 600, score: 6.2 }, { second: 1500, score: 9.1 }]
              }
            }],
            teams: [{ key: 'BLUE', game_stat: { dragon_kill: 3, baron_kill: 1, tower_kill: 9 } }]
          }]
        }
      }
    }
    if (tool === 'lol_get_lane_matchup_guide') {
      return {
        data: {
          opponent_champion_tip: 'Shield Jayce poke with E then engage.',
          lane_advantage_champion: 'Jayce',
          summary: { positions: [{ name: 'TOP', stats: { win_rate: 0.512, tier_data: { tier: 2 } } }] },
          core_items: [{ ids_names: ['Axiom Arc', 'Endless Hunger', "Death's Dance"], play: 100, win: 62 }],
          boots: [{ ids_names: ['Ionian Boots of Lucidity'] }],
          runes: [{ primary_rune_names: ['Conqueror', 'Triumph'] }],
          skill_masteries: [{ ids: ['Q', 'E', 'W'] }]
        }
      }
    }
    return null
  }

  const profile = await fetchOpggProfile({ riotId: 'Player#NA1', region: 'NA', deps: { callOpggMcp: mockCall } })
  assert.equal(profile.rankLabel, 'Platinum III · 55 LP')
  assert.equal(profile.winRate, 55.6)
  assert.equal(profile.ladderTopPct, 10)
  assert.equal(profile.champions[0].champion, 'Riven')
  assert.equal(profile.recentMatches.length, 1)

  const matchup = await fetchOpggMatchup({ champion: 'Riven', opponent: 'Jayce', role: 'TOP', deps: { callOpggMcp: mockCall } })
  assert.equal(matchup.laneAdvantage, 'Jayce')
  assert.equal(matchup.skillOrder, 'Q → E → W')
  assert.match(matchup.tip, /Shield Jayce poke/)

  const paired = pairOpggMatch(profile.recentMatches, { playedAt: now - 1800_000, duration: 1805 }, { champion: 'Riven' })
  assert.ok(paired)
  assert.equal(paired.opRank, 1)

  const verdicts = buildOpggVerdicts({ pairedMatch: paired, matchup, player: { champion: 'Riven' }, duration: 1805 })
  assert.ok(verdicts.some(v => v.verdict === 'good' && /MVP/.test(v.title)))
  assert.ok(verdicts.some(v => v.verdict === 'bad' && /0 Control Wards/.test(v.title)))
  assert.ok(verdicts.some(v => v.verdict === 'note' && /Off-meta build/.test(v.title)))

  const db = { account: { name: 'Player#NA1' }, matches: { NA1_1: { id: 'NA1_1' } } }
  let saves = 0
  const svc = new OpggService({ db, save: () => { saves++ }, deps: { callOpggMcp: mockCall } })
  const p1 = await svc.refreshProfile()
  assert.equal(p1.rankLabel, 'Platinum III · 55 LP')
  assert.equal(saves, 1)
})
