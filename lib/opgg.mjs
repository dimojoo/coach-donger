import { createRequire } from 'node:module'
import https from 'node:https'

const require = createRequire(import.meta.url)
const championsCatalog = require('../assets/champions.json')

const OPGG_MCP_URL = 'https://mcp-api.op.gg/mcp'
const PROFILE_TTL_MS = 15 * 60_000
const MATCHUP_TTL_MS = 6 * 3600_000
export const PROFILE_SCHEMA_VERSION = 3

const TIER_ORDER = [
  'IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'
]

export function tierScore(tier, division = 4, lp = 0) {
  const t = String(tier || '').trim().toUpperCase()
  const idx = TIER_ORDER.indexOf(t)
  if (idx < 0) return null
  if (idx >= 7) return idx * 400 + (Number.isFinite(lp) ? lp : 0)
  const divNum = Number(division) >= 1 && Number(division) <= 4 ? Number(division) : 4
  return idx * 400 + (4 - divNum) * 100 + (Number.isFinite(lp) ? lp : 0)
}

export function nextClimbTier(tier = '') {
  const t = String(tier || '').trim().toUpperCase()
  const idx = TIER_ORDER.indexOf(t)
  if (idx < 0 || idx <= 2) {
    return { tierKey: 'gold_plus', label: 'Gold+', targetRank: 'Gold IV' }
  }
  if (idx === 3) {
    return { tierKey: 'platinum_plus', label: 'Platinum+', targetRank: 'Platinum IV' }
  }
  if (idx === 4) {
    return { tierKey: 'emerald_plus', label: 'Emerald+', targetRank: 'Emerald IV' }
  }
  return { tierKey: 'diamond_plus', label: 'Diamond+', targetRank: idx === 5 ? 'Diamond IV' : 'Master' }
}

const PLATFORM_TO_REGION = {
  NA1: 'NA',
  EUW1: 'EUW',
  EUN1: 'EUNE',
  KR: 'KR',
  JP1: 'JP',
  OC1: 'OCE',
  BR1: 'BR',
  LA1: 'LAN',
  LA2: 'LAS',
  TR1: 'TR',
  RU: 'RU',
  SG2: 'SG',
  TW2: 'TW',
  VN2: 'VN',
  PH2: 'PH',
  TH2: 'TH',
  ME1: 'ME'
}

const ROLE_TO_POSITION = {
  TOP: 'top',
  JUNGLE: 'jungle',
  MIDDLE: 'mid',
  MID: 'mid',
  BOTTOM: 'adc',
  ADC: 'adc',
  UTILITY: 'support',
  SUPPORT: 'support'
}

export function platformToOpggRegion(platformOrMatchId = '') {
  const prefix = String(platformOrMatchId || '').split('_')[0].trim().toUpperCase()
  if (PLATFORM_TO_REGION[prefix]) return PLATFORM_TO_REGION[prefix]
  if (Object.values(PLATFORM_TO_REGION).includes(prefix)) return prefix
  return 'NA'
}

const VOID_NO_UNDERSCORE = new Set([
  'kaisa', 'ksante', 'khazix', 'velkoz', 'belveth', 'chogath', 'reksai', 'kogmaw', 'leblanc'
])

export function toUpperSnakeChampion(champ = '') {
  const raw = String(champ || '').trim()
  if (!raw) return ''
  const lower = raw.toLowerCase().replace(/[\s'.&-]+/g, '')
  if (lower === 'monkeyking' || lower === 'wukong') return 'WUKONG'
  if (lower.startsWith('nunu')) return 'NUNU'
  if (lower.startsWith('renata')) return 'RENATA'
  if (VOID_NO_UNDERSCORE.has(lower)) return lower.toUpperCase()

  const display = championsCatalog[raw]?.name || raw
  if (display.includes("'")) {
    return display.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  }
  if (/[\s-]/.test(display)) {
    return display
      .replace(/[.']/g, '')
      .trim()
      .replace(/[\s-]+/g, '_')
      .toUpperCase()
  }
  return display
    .replace(/[.']/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toUpperCase()
}

// Parse both pure JSON responses and OP.GG MCP's compact class-tuple serialization:
//   class Foo: a,b
//   Foo("bar", 123)
export function parseOpggPayload(rawText) {
  const text = String(rawText || '').trim()
  if (!text) return null
  if (text.startsWith('{') || text.startsWith('[')) {
    return JSON.parse(text)
  }

  const schemas = new Map()
  const lines = text.split(/\r?\n/)
  let bodyStart = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) {
      bodyStart = i + 1
      continue
    }
    const m = /^class\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line)
    if (m) {
      schemas.set(m[1], m[2].split(',').map(s => s.trim()).filter(Boolean))
      bodyStart = i + 1
    } else {
      bodyStart = i
      break
    }
  }

  const expr = lines.slice(bodyStart).join('\n').trim()
  if (!expr) return null
  let pos = 0

  const skipWs = () => {
    while (pos < expr.length && /\s/.test(expr[pos])) pos++
  }

  function parseValue() {
    skipWs()
    if (pos >= expr.length) return null
    const ch = expr[pos]

    if (ch === '"') {
      let end = pos + 1
      while (end < expr.length) {
        if (expr[end] === '\\') { end += 2; continue }
        if (expr[end] === '"') break
        end++
      }
      const literal = expr.slice(pos, end + 1)
      pos = end + 1
      return JSON.parse(literal)
    }

    if (ch === '[') {
      pos++
      const arr = []
      skipWs()
      while (pos < expr.length && expr[pos] !== ']') {
        arr.push(parseValue())
        skipWs()
        if (expr[pos] === ',') pos++
        skipWs()
      }
      if (expr[pos] === ']') pos++
      return arr
    }

    if (ch === '{') {
      pos++
      const obj = {}
      skipWs()
      while (pos < expr.length && expr[pos] !== '}') {
        const key = parseValue()
        skipWs()
        if (expr[pos] === ':') pos++
        const val = parseValue()
        obj[String(key)] = val
        skipWs()
        if (expr[pos] === ',') pos++
        skipWs()
      }
      if (expr[pos] === '}') pos++
      return obj
    }

    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      const m = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(expr.slice(pos))
      if (m) {
        pos += m[0].length
        return Number(m[0])
      }
    }

    const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(expr.slice(pos))
    if (ident) {
      const token = ident[0]
      pos += token.length
      skipWs()
      if (expr[pos] === '(') {
        pos++
        const args = []
        skipWs()
        while (pos < expr.length && expr[pos] !== ')') {
          args.push(parseValue())
          skipWs()
          if (expr[pos] === ',') pos++
          skipWs()
        }
        if (expr[pos] === ')') pos++
        const fields = schemas.get(token)
        if (!fields) return args
        const out = {}
        for (let i = 0; i < fields.length; i++) {
          out[fields[i]] = i < args.length ? args[i] : null
        }
        return out
      }
      if (token === 'true' || token === 'True') return true
      if (token === 'false' || token === 'False') return false
      if (token === 'null' || token === 'None') return null
      return token
    }

    pos++
    return null
  }

  return parseValue()
}

export function callOpggMcp(toolName, args, { timeoutMs = 10_000, postJson } = {}) {
  if (postJson) return postJson(toolName, args)
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: toolName,
      arguments: {
        ...args,
        client_app: 'LeagueOfLegendsCoach/1.0'
      }
    }
  })
  const url = new URL(OPGG_MCP_URL)
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: url.hostname,
      port: 443,
      path: url.pathname,
      method: 'POST',
      agent: false,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('error', reject)
      res.on('data', chunk => {
        body += chunk
        if (body.length > 2 * 1024 * 1024) res.destroy(new Error('Oversized OP.GG response'))
      })
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`OP.GG HTTP ${res.statusCode}`))
        }
        try {
          const rpc = JSON.parse(body)
          if (rpc?.error) return reject(new Error(rpc.error.message || 'OP.GG RPC error'))
          const text = rpc?.result?.content?.find(c => c?.type === 'text')?.text
          if (!text) return resolve(null)
          if (/^Error:/i.test(text.trim())) return reject(new Error(text.trim().slice(0, 160)))
          resolve(parseOpggPayload(text))
        } catch (err) {
          reject(err)
        }
      })
    })
    req.on('error', reject)
    req.end(payload)
  })
}

const roman = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV' }
function formatTier(tier, division, lp) {
  if (!tier) return 'Unranked'
  const niceTier = tier[0].toUpperCase() + tier.slice(1).toLowerCase()
  const masterPlus = ['Master', 'Grandmaster', 'Challenger'].includes(niceTier)
  const div = !masterPlus && division ? ' ' + (roman[division] || division) : ''
  const pts = Number.isFinite(lp) ? ` · ${lp} LP` : ''
  return `${niceTier}${div}${pts}`
}

export async function fetchOpggProfile({ riotId, region = 'NA', deps = {} } = {}) {
  const raw = String(riotId || '').trim()
  const hashIdx = raw.indexOf('#')
  if (hashIdx <= 0 || hashIdx === raw.length - 1) return null
  const gameName = raw.slice(0, hashIdx).trim()
  const tagLine = raw.slice(hashIdx + 1).trim()
  const call = deps.callOpggMcp || callOpggMcp

  const [profileRes, matchesRes] = await Promise.all([
    call('lol_get_summoner_profile', {
      game_name: gameName,
      tag_line: tagLine,
      region,
      desired_output_fields: [
        'data.summoner.game_name',
        'data.summoner.tagline',
        'data.summoner.level',
        'data.summoner.profile_image_url',
        'data.summoner.lp_histories',
        'data.summoner.recent_champion_stats',
        'data.summoner.ladder_rank.rank',
        'data.summoner.ladder_rank.total',
        'data.summoner.current_season_high_tiers.rank_entries[].game_type',
        'data.summoner.current_season_high_tiers.rank_entries[].high_rank_info.tier',
        'data.summoner.current_season_high_tiers.rank_entries[].high_rank_info.division',
        'data.summoner.current_season_high_tiers.rank_entries[].high_rank_info.lp',
        'data.summoner.previous_seasons[].season_id',
        'data.summoner.previous_seasons[].tier_info.tier',
        'data.summoner.previous_seasons[].tier_info.division',
        'data.summoner.previous_seasons[].tier_info.lp',
        'data.summoner.league_stats[].game_type',
        'data.summoner.league_stats[].win',
        'data.summoner.league_stats[].lose',
        'data.summoner.league_stats[].is_hot_streak',
        'data.summoner.league_stats[].tier_info.tier',
        'data.summoner.league_stats[].tier_info.division',
        'data.summoner.league_stats[].tier_info.lp',
        'data.summoner.most_champions.champion_stats[].champion_name',
        'data.summoner.most_champions.champion_stats[].play',
        'data.summoner.most_champions.champion_stats[].win',
        'data.summoner.most_champions.champion_stats[].lose',
        'data.summoner.most_champions.champion_stats[].kill',
        'data.summoner.most_champions.champion_stats[].death',
        'data.summoner.most_champions.champion_stats[].assist',
        'data.summoner.most_champions.champion_stats[].minion_kill',
        'data.summoner.most_champions.champion_stats[].neutral_minion_kill',
        'data.summoner.most_champions.champion_stats[].game_length_second',
        'data.summoner.ranked_most_champions.my_champion_stats[].champion_name',
        'data.summoner.ranked_most_champions.my_champion_stats[].play',
        'data.summoner.ranked_most_champions.my_champion_stats[].win',
        'data.summoner.ranked_most_champions.my_champion_stats[].lose',
        'data.summoner.ranked_most_champions.my_champion_stats[].game_second',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.kill',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.death',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.assist',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.cs',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.gold',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.kill_participation',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.damage_participation',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.op_score',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.lane_lead',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.lane_score',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.lane_score_count',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.vision_score',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.vision_ward',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.mvp',
        'data.summoner.ranked_most_champions.my_champion_stats[].basic.ace',
        'data.summoner.ranked_most_champions.my_champion_stats[].extend.lane_cs_10_minute',
        'data.summoner.ranked_most_champions.my_champion_stats[].extend.jungle_cs_10_minute',
        'data.summoner.ranked_most_champions.my_champion_stats[].extend.solo_kill',
        'data.summoner.ranked_most_champions.my_champion_stats[].extend.damage_to_turret'
      ]
    }),
    call('lol_list_summoner_matches', {
      game_name: gameName,
      tag_line: tagLine,
      region,
      limit: 20,
      desired_output_fields: ['data.game_history']
    }).catch(() => null)
  ])

  const s = profileRes?.data?.summoner
  if (!s?.game_name) return null

  const leagues = Array.isArray(s.league_stats) ? s.league_stats : []
  const solo = leagues.find(l => l?.game_type === 'SOLORANKED' && l?.tier_info?.tier)
  const flex = leagues.find(l => l?.game_type === 'FLEXRANKED' && l?.tier_info?.tier)
  const primary = solo || flex

  const wins = Number(primary?.win || 0)
  const losses = Number(primary?.lose || 0)
  const totalGames = wins + losses
  const winRate = totalGames > 0 ? Number((100 * wins / totalGames).toFixed(1)) : null
  const ladderTopPct = s.ladder_rank?.rank && s.ladder_rank?.total
    ? Number((100 * s.ladder_rank.rank / s.ladder_rank.total).toFixed(1))
    : null

  const highEntries = Array.isArray(s.current_season_high_tiers?.rank_entries)
    ? s.current_season_high_tiers.rank_entries
    : []
  const soloPeak = highEntries.find(e => e?.game_type === 'SOLORANKED' && e?.high_rank_info?.tier) ||
    highEntries.find(e => e?.high_rank_info?.tier)
  const peakRank = soloPeak?.high_rank_info?.tier
    ? {
        tier: soloPeak.high_rank_info.tier,
        division: soloPeak.high_rank_info.division ?? null,
        lp: soloPeak.high_rank_info.lp ?? null,
        rankLabel: formatTier(soloPeak.high_rank_info.tier, soloPeak.high_rank_info.division, soloPeak.high_rank_info.lp),
        score: tierScore(soloPeak.high_rank_info.tier, soloPeak.high_rank_info.division, soloPeak.high_rank_info.lp)
      }
    : null

  const lpHistory = (Array.isArray(s.lp_histories) ? s.lp_histories : [])
    .filter(h => h?.tier_info?.tier)
    .map(h => ({
      atMs: Date.parse(h.created_at) || 0,
      tier: h.tier_info.tier,
      division: h.tier_info.division ?? null,
      lp: h.tier_info.lp ?? null,
      elo: Number.isFinite(h.elo_point) ? h.elo_point : null,
      rankLabel: formatTier(h.tier_info.tier, h.tier_info.division, h.tier_info.lp),
      score: tierScore(h.tier_info.tier, h.tier_info.division, h.tier_info.lp)
    }))
    .sort((a, b) => a.atMs - b.atMs)

  const previousSeasons = (Array.isArray(s.previous_seasons) ? s.previous_seasons : [])
    .filter(ps => ps?.tier_info?.tier)
    .map(ps => ({
      seasonId: ps.season_id ?? null,
      tier: ps.tier_info.tier,
      division: ps.tier_info.division ?? null,
      lp: ps.tier_info.lp ?? null,
      rankLabel: formatTier(ps.tier_info.tier, ps.tier_info.division),
      score: tierScore(ps.tier_info.tier, ps.tier_info.division, ps.tier_info.lp || 0)
    }))
    .sort((a, b) => (a.seasonId || 0) - (b.seasonId || 0))

  const recentChampions = (Array.isArray(s.recent_champion_stats) ? s.recent_champion_stats : [])
    .filter(c => c?.champion_name && c.play > 0)
    .map(c => {
      const w = Number(c.win || 0)
      const l = Math.max(0, Number(c.play) - w)
      return {
        champion: c.champion_name,
        games: c.play,
        wins: w,
        losses: l,
        winRate: Number((100 * w / c.play).toFixed(1)),
        killsPerGame: Number(((c.kill || 0) / c.play).toFixed(1)),
        deathsPerGame: Number(((c.death || 0) / c.play).toFixed(1)),
        assistsPerGame: Number(((c.assist || 0) / c.play).toFixed(1)),
        kda: c.death > 0 ? Number((((c.kill || 0) + (c.assist || 0)) / c.death).toFixed(2)) : null
      }
    })
  const recentChampByKey = new Map(recentChampions.map(rc => [normChamp(rc.champion), rc]))

  const rankedByKey = new Map(
    (s.ranked_most_champions?.my_champion_stats || [])
      .filter(rc => rc?.champion_name && rc.play > 0)
      .map(rc => [normChamp(rc.champion_name), rc])
  )

  const baseChampSource = (s.most_champions?.champion_stats?.length
    ? s.most_champions.champion_stats
    : (s.ranked_most_champions?.my_champion_stats || []).map(rc => ({
        champion_name: rc.champion_name,
        play: rc.play,
        win: rc.win,
        lose: rc.lose,
        kill: rc.basic?.kill,
        death: rc.basic?.death,
        assist: rc.basic?.assist,
        minion_kill: rc.basic?.cs,
        neutral_minion_kill: 0,
        game_length_second: rc.game_second
      })))

  const champions = baseChampSource
    .filter(c => c?.champion_name && c.play > 0)
    .slice(0, 8)
    .map(c => {
      const rc = rankedByKey.get(normChamp(c.champion_name))
      const plays = rc?.play > 0 ? rc.play : c.play
      const b = rc?.basic || {}
      const ex = rc?.extend || {}
      const kills = b.kill ?? c.kill ?? 0
      const deaths = b.death ?? c.death ?? 0
      const assists = b.assist ?? c.assist ?? 0
      const secs = (rc?.game_second > 0 ? rc.game_second : c.game_length_second) || 0
      const totalCs = b.cs != null ? b.cs : ((c.minion_kill || 0) + (c.neutral_minion_kill || 0))
      const kda = deaths > 0 ? Number(((kills + assists) / deaths).toFixed(2)) : null
      const csPerMin = secs > 0 ? Number((60 * totalCs / secs).toFixed(1)) : null
      const cs10Raw = (ex.lane_cs_10_minute || 0) + (ex.jungle_cs_10_minute || 0)
      return {
        champion: c.champion_name,
        games: plays,
        wins: (rc?.win ?? c.win) || 0,
        losses: (rc?.lose ?? c.lose) || Math.max(0, plays - ((rc?.win ?? c.win) || 0)),
        winRate: Number((100 * ((rc?.win ?? c.win) || 0) / plays).toFixed(1)),
        kda,
        csPerMin,
        killsPerGame: Number((kills / plays).toFixed(1)),
        deathsPerGame: Number((deaths / plays).toFixed(1)),
        assistsPerGame: Number((assists / plays).toFixed(1)),
        csAt10: cs10Raw > 0 ? Number((cs10Raw / plays).toFixed(1)) : null,
        laneWinRate: Number.isFinite(b.lane_lead) ? Number((100 * b.lane_lead / plays).toFixed(1)) : null,
        laneScore: Number.isFinite(b.lane_score) ? Number((b.lane_score / (b.lane_score_count || plays)).toFixed(1)) : null,
        soloKillsPerGame: Number.isFinite(ex.solo_kill) ? Number((ex.solo_kill / plays).toFixed(2)) : null,
        turretDamagePerGame: Number.isFinite(ex.damage_to_turret) ? Math.round(ex.damage_to_turret / plays) : null,
        kp: Number.isFinite(b.kill_participation) ? Number((100 * b.kill_participation / plays).toFixed(1)) : null,
        damageShare: Number.isFinite(b.damage_participation) ? Number((100 * b.damage_participation / plays).toFixed(1)) : null,
        visionPerGame: Number.isFinite(b.vision_score) ? Number((b.vision_score / plays).toFixed(1)) : null,
        controlWardsPerGame: Number.isFinite(b.vision_ward) ? Number((b.vision_ward / plays).toFixed(2)) : null,
        opScore: Number.isFinite(b.op_score) ? Number((b.op_score / plays).toFixed(2)) : null,
        mvpRate: (Number.isFinite(b.mvp) || Number.isFinite(b.ace))
          ? Number((100 * ((b.mvp || 0) + (b.ace || 0)) / plays).toFixed(1))
          : null,
        recent: recentChampByKey.get(normChamp(c.champion_name)) || null
      }
    })

  const recentMatches = (matchesRes?.data?.game_history || [])
    .map(g => {
    const p = Array.isArray(g?.participants) ? g.participants[0] : null
    const st = p?.stats || {}
    const timeline = Array.isArray(st.op_score_timeline) ? st.op_score_timeline : []
    let peak = null
    let dip = null
    const earlyPts = []
    const latePts = []
    for (const pt of timeline) {
      if (!Number.isFinite(pt?.second) || !Number.isFinite(pt?.score)) continue
      if (!peak || pt.score > peak.score) peak = pt
      if (!dip || pt.score < dip.score) dip = pt
      if (pt.second <= 840) earlyPts.push(pt.score)
      else latePts.push(pt.score)
    }
    const avgArr = arr => arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null
    const earlyOpScore = avgArr(earlyPts)
    const lateOpScore = avgArr(latePts)
    const myTeam = (g?.teams || []).find(t => t?.key === p?.team_key)?.game_stat || {}
    const duration = Number(g?.game_length_second || 0)
    const kills = Number.isFinite(st.kill) ? st.kill : null
    const deaths = Number.isFinite(st.death) ? st.death : null
    const assists = Number.isFinite(st.assist) ? st.assist : null
    const cs = (Number.isFinite(st.minion_kill) || Number.isFinite(st.neutral_minion_kill))
      ? (st.minion_kill || 0) + (st.neutral_minion_kill || 0)
      : null
    const csPerMin = cs != null && duration > 0 ? Number((60 * cs / duration).toFixed(1)) : null
    const kp = kills != null && assists != null && myTeam.champion_kill > 0
      ? Number((100 * (kills + assists) / myTeam.champion_kill).toFixed(1))
      : null
    const damage = Number.isFinite(st.total_damage_dealt_to_champions) ? st.total_damage_dealt_to_champions : null
    const damagePerMin = damage != null && duration > 0 ? Math.round(60 * damage / duration) : null
    const gold = Number.isFinite(st.gold_earned) ? st.gold_earned : null
    const goldPerMin = gold != null && duration > 0 ? Math.round(60 * gold / duration) : null
    const goldShare = gold != null && myTeam.gold_earned > 0
      ? Number((100 * gold / myTeam.gold_earned).toFixed(1))
      : null
    const wardsPlaced = Number.isFinite(st.ward_place) ? st.ward_place : null
    const wardsPerMin = wardsPlaced != null && duration > 0 ? Number((60 * wardsPlaced / duration).toFixed(2)) : null
    const kda = kills != null && assists != null && deaths != null
      ? (deaths > 0 ? Number(((kills + assists) / deaths).toFixed(2)) : kills + assists)
      : null
    const ta = st.op_score_timeline_analysis || {}

    return {
      id: g?.id ? String(g.id) : '',
      createdAtMs: Date.parse(g?.created_at) || 0,
      duration,
      queue: g?.game_type || '',
      averageTier: g?.average_tier_info?.tier
        ? formatTier(g.average_tier_info.tier, g.average_tier_info.division)
        : '',
      averageTierScore: g?.average_tier_info?.tier
        ? tierScore(g.average_tier_info.tier, g.average_tier_info.division || 4, 50)
        : null,
      champion: p?.champion_name || '',
      position: p?.position || '',
      items: Array.isArray(p?.items_names) ? p.items_names.filter(Boolean) : [],
      kills,
      deaths,
      assists,
      kda,
      cs,
      csPerMin,
      kp,
      damage,
      damagePerMin,
      gold,
      goldPerMin,
      goldShare,
      wardsPlaced,
      wardsPerMin,
      opScore: Number.isFinite(st.op_score) ? Number(st.op_score.toFixed(1)) : null,
      opRank: Number.isInteger(st.op_score_rank) ? st.op_score_rank : null,
      controlWards: Number.isFinite(st.vision_wards_bought_in_game) ? st.vision_wards_bought_in_game : null,
      ccSeconds: Number.isFinite(st.time_ccing_others) ? Math.round(st.time_ccing_others) : null,
      result: st.result || '',
      win: st.result === 'WIN' ? true : st.result === 'LOSE' ? false : null,
      peakMinute: peak ? Math.round(peak.second / 60) : null,
      peakScore: peak ? Number(peak.score.toFixed(1)) : null,
      dipMinute: dip ? Math.round(dip.second / 60) : null,
      dipScore: dip ? Number(dip.score.toFixed(1)) : null,
      earlyOpScore,
      lateOpScore,
      phaseDrop: earlyOpScore != null && lateOpScore != null ? Number((lateOpScore - earlyOpScore).toFixed(2)) : null,
      phaseTrend: (ta.left || ta.right || ta.last)
        ? { early: ta.left || '', mid: ta.right || '', closing: ta.last || '' }
        : null,
      objectives: {
        dragons: myTeam.dragon_kill ?? null,
        barons: myTeam.baron_kill ?? null,
        voidgrubs: myTeam.horde_kill ?? null,
        towers: myTeam.tower_kill ?? null
      }
    }
  })

  const currentTier = primary?.tier_info?.tier || ''
  const climbTarget = nextClimbTier(currentTier)
  const mainChampName = champions[0]?.champion || recentMatches[0]?.champion || ''
  let inferredRole = 'TOP'
  if (mainChampName) {
    const posCounts = new Map()
    for (const m of recentMatches) {
      if (normChamp(m.champion) === normChamp(mainChampName) && m.position) {
        const key = String(m.position).toUpperCase()
        posCounts.set(key, (posCounts.get(key) || 0) + 1)
      }
    }
    const topPos = [...posCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    if (topPos) inferredRole = topPos
  }
  const mainBenchmark = mainChampName
    ? await fetchChampionBenchmark({
        champion: mainChampName,
        role: inferredRole,
        targetTier: climbTarget.tierKey,
        targetLabel: climbTarget.label,
        deps
      }).catch(() => null)
    : null

  const opggRegionSlug = region.toLowerCase()
  const lolalyticsRegionSlug = region.toLowerCase()
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    fetchedAt: Date.now(),
    riotId: `${s.game_name}#${s.tagline}`,
    profileIconUrl: typeof s.profile_image_url === 'string' ? s.profile_image_url.trim() : '',
    region,
    level: s.level || null,
    queueLabel: solo ? 'Ranked Solo/Duo' : flex ? 'Ranked Flex' : 'Unranked',
    rankLabel: primary ? formatTier(primary.tier_info.tier, primary.tier_info.division, primary.tier_info.lp) : 'Unranked',
    tier: currentTier,
    division: primary?.tier_info?.division || null,
    lp: primary?.tier_info?.lp ?? null,
    rankScore: primary ? tierScore(primary.tier_info.tier, primary.tier_info.division, primary.tier_info.lp) : null,
    climbTarget,
    peakRank,
    lpHistory,
    previousSeasons,
    wins,
    losses,
    winRate,
    hotStreak: !!primary?.is_hot_streak,
    ladderRank: s.ladder_rank?.rank || null,
    ladderTopPct,
    champions,
    recentChampions,
    recentMatches,
    mainBenchmark,
    opggUrl: `https://www.op.gg/summoners/${opggRegionSlug}/${encodeURIComponent(s.game_name)}-${encodeURIComponent(s.tagline)}`,
    lolalyticsUrl: mainChampName
      ? `https://lolalytics.com/lol/${mainChampName.toLowerCase().replace(/[^a-z0-9]/g, '')}/build/?lane=${(ROLE_TO_POSITION[inferredRole] || 'top') === 'adc' ? 'bottom' : (ROLE_TO_POSITION[inferredRole] || 'top') === 'mid' ? 'middle' : (ROLE_TO_POSITION[inferredRole] || 'top')}&tier=${climbTarget.tierKey}`
      : `https://lolalytics.com/lol/tierlist/?tier=${climbTarget.tierKey}&region=${encodeURIComponent(lolalyticsRegionSlug)}`
  }
}

export async function fetchChampionBenchmark({ champion, role = 'TOP', targetTier = 'emerald_plus', targetLabel = 'Emerald+', deps = {} } = {}) {
  const myChamp = toUpperSnakeChampion(champion)
  if (!myChamp) return null
  const pos = ROLE_TO_POSITION[String(role || '').toUpperCase()] || 'top'
  const call = deps.callOpggMcp || callOpggMcp
  const res = await call('lol_get_champion_analysis', {
    game_mode: 'ranked',
    champion: myChamp,
    position: pos,
    ...(targetTier ? { tier: targetTier } : {}),
    desired_output_fields: [
      'champion',
      'position',
      'data.summary.average_stats.win_rate',
      'data.summary.average_stats.kda',
      'data.summary.average_stats.pick_rate',
      'data.summary.average_stats.ban_rate',
      'data.summary.average_stats.tier',
      'data.core_items.ids_names[]',
      'data.core_items.play',
      'data.core_items.win',
      'data.strong_counters[].champion_name',
      'data.strong_counters[].my_win_rate',
      'data.weak_counters[].champion_name',
      'data.weak_counters[].my_win_rate'
    ]
  }).catch(() => null)
  const d = res?.data
  if (!d?.summary?.average_stats) return null
  const avg = d.summary.average_stats
  const core = d.core_items
  const laneSlug = pos === 'adc' ? 'bottom' : pos === 'mid' ? 'middle' : pos
  return {
    champion,
    position: pos,
    targetTier,
    targetLabel,
    winRate: Number.isFinite(avg.win_rate) ? Number((100 * avg.win_rate).toFixed(1)) : null,
    kda: Number.isFinite(avg.kda) ? Number(avg.kda.toFixed(2)) : null,
    tier: avg.tier ?? null,
    coreItems: Array.isArray(core?.ids_names) ? core.ids_names : [],
    coreWinRate: core?.play > 0 ? Number((100 * core.win / core.play).toFixed(1)) : null,
    bestMatchups: (Array.isArray(d.strong_counters) ? d.strong_counters : [])
      .filter(c => c?.champion_name && Number.isFinite(c.my_win_rate))
      .slice(0, 3)
      .map(c => ({ champion: c.champion_name, winRate: Number((100 * c.my_win_rate).toFixed(1)) })),
    toughCounters: (Array.isArray(d.weak_counters) ? d.weak_counters : [])
      .filter(c => c?.champion_name && Number.isFinite(c.my_win_rate))
      .slice(0, 3)
      .map(c => ({ champion: c.champion_name, winRate: Number((100 * c.my_win_rate).toFixed(1)) })),
    lolalyticsUrl: `https://lolalytics.com/lol/${champion.toLowerCase().replace(/[^a-z0-9]/g, '')}/build/?lane=${laneSlug}&tier=${targetTier}`
  }
}

export async function fetchOpggMatchup({ champion, opponent, role, targetTier = '', deps = {} } = {}) {
  const myChamp = toUpperSnakeChampion(champion)
  const pos = ROLE_TO_POSITION[String(role || '').toUpperCase()] || 'top'
  if (!myChamp) return null
  const oppChamp = toUpperSnakeChampion(opponent)
  const call = deps.callOpggMcp || callOpggMcp
  const tierParam = targetTier ? `&tier=${encodeURIComponent(targetTier)}` : ''

  if (oppChamp) {
    const res = await call('lol_get_lane_matchup_guide', {
      position: pos,
      my_champion: myChamp,
      opponent_champion: oppChamp
    }).catch(() => null)
    const d = res?.data
    if (d) {
      const core = d.core_items?.[0]
      const boots = d.boots?.[0]
      const rune = d.runes?.[0]
      const skills = d.skill_masteries?.[0]
      const posEntry = (d.summary?.positions || []).find(p => p?.name?.toLowerCase() === pos.toUpperCase().toLowerCase()) ||
        d.summary?.positions?.[0]
      const champWinRate = Number.isFinite(posEntry?.stats?.win_rate)
        ? Number((100 * posEntry.stats.win_rate).toFixed(1))
        : (Number.isFinite(d.summary?.average_stats?.win_rate) ? Number((100 * d.summary.average_stats.win_rate).toFixed(1)) : null)
      const champTier = posEntry?.stats?.tier_data?.tier ?? d.summary?.average_stats?.tier ?? null
      const coreWr = core?.play > 0 ? Number((100 * core.win / core.play).toFixed(1)) : null
      return {
        fetchedAt: Date.now(),
        champion,
        opponent,
        position: pos,
        champWinRate,
        champTier,
        tip: typeof d.opponent_champion_tip === 'string' ? d.opponent_champion_tip.trim() : '',
        laneAdvantage: d.lane_advantage_champion || '',
        soloKillAdvantage: d.lane_solo_kill_advantage_champion || '',
        playStyle: d.recommended_play_style || '',
        coreItems: Array.isArray(core?.ids_names) ? core.ids_names : [],
        coreWinRate: coreWr,
        boots: boots?.ids_names?.[0] || '',
        keystone: rune?.primary_rune_names?.[0] || '',
        runesPrimary: Array.isArray(rune?.primary_rune_names) ? rune.primary_rune_names : [],
        runesSecondary: Array.isArray(rune?.secondary_rune_names) ? rune.secondary_rune_names : [],
        skillOrder: Array.isArray(skills?.ids) ? skills.ids.join(' → ') : '',
        lolalyticsBuildUrl: `https://lolalytics.com/lol/${champion.toLowerCase().replace(/[^a-z0-9]/g, '')}/vs/${opponent.toLowerCase().replace(/[^a-z0-9]/g, '')}/build/?lane=${pos === 'adc' ? 'bottom' : pos === 'mid' ? 'middle' : pos}${tierParam}`
      }
    }
  }

  // Fallback when opponent is unknown: fetch general champion meta build
  const res = await call('lol_get_champion_analysis', {
    game_mode: 'ranked',
    champion: myChamp,
    position: pos,
    desired_output_fields: [
      'champion', 'position',
      'data.summary.average_stats.win_rate',
      'data.summary.average_stats.tier',
      'data.core_items.ids_names[]',
      'data.core_items.play',
      'data.core_items.win',
      'data.boots.ids_names[]',
      'data.runes.primary_rune_names[]',
      'data.skill_masteries.ids[]'
    ]
  }).catch(() => null)
  const d = res?.data
  if (!d) return null
  const core = d.core_items
  return {
    fetchedAt: Date.now(),
    champion,
    opponent: '',
    position: pos,
    champWinRate: Number.isFinite(d.summary?.average_stats?.win_rate)
      ? Number((100 * d.summary.average_stats.win_rate).toFixed(1))
      : null,
    champTier: d.summary?.average_stats?.tier ?? null,
    tip: '',
    laneAdvantage: '',
    soloKillAdvantage: '',
    playStyle: '',
    coreItems: Array.isArray(core?.ids_names) ? core.ids_names : [],
    coreWinRate: core?.play > 0 ? Number((100 * core.win / core.play).toFixed(1)) : null,
    boots: d.boots?.ids_names?.[0] || '',
    keystone: d.runes?.primary_rune_names?.[0] || '',
    runesPrimary: Array.isArray(d.runes?.primary_rune_names) ? d.runes.primary_rune_names : [],
    runesSecondary: [],
    skillOrder: Array.isArray(d.skill_masteries?.ids) ? d.skill_masteries.ids.join(' → ') : '',
    lolalyticsBuildUrl: `https://lolalytics.com/lol/${champion.toLowerCase().replace(/[^a-z0-9]/g, '')}/build/?lane=${pos === 'adc' ? 'bottom' : pos === 'mid' ? 'middle' : pos}${tierParam}`
  }
}

const normChamp = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')

export function pairOpggMatch(recentMatches, game, player) {
  if (!Array.isArray(recentMatches) || !game) return null
  const wantChamp = normChamp(player?.champion)
  let best = null
  let bestDiff = Infinity
  for (const m of recentMatches) {
    if (wantChamp && normChamp(m.champion) !== wantChamp) continue
    if (Number.isFinite(game.duration) && m.duration && Math.abs(game.duration - m.duration) > 90) continue
    const startEst = m.createdAtMs - (m.duration || 0) * 1000
    const diff = Math.min(
      Math.abs((game.playedAt || 0) - m.createdAtMs),
      Math.abs((game.playedAt || 0) - startEst)
    )
    if (diff < 6 * 3600_000 && diff < bestDiff) {
      best = m
      bestDiff = diff
    }
  }
  return best
}

// Supplement local coaching breakdown verdicts with OP.GG match & matchup insights!
export function buildOpggVerdicts({ pairedMatch, matchup, player, duration, queue = '' }) {
  const nonRift = /\baram\b|kiwi|\barena\b|\bbrawl\b/i.test(String(queue || pairedMatch?.queue || ''))
  const extra = []
  if (pairedMatch) {
    if (pairedMatch.opRank === 1 && pairedMatch.opScore != null) {
      const badge = pairedMatch.result === 'WIN' ? 'MVP' : 'ACE'
      extra.push({
        verdict: 'good',
        title: `OP.GG ${badge} performance (${pairedMatch.opScore}/10 OP Score)`,
        body: `Rated #1 in the ${pairedMatch.averageTier || (nonRift ? (queue || 'ARAM') : 'Ranked')} lobby${pairedMatch.peakMinute ? ` (peaked at ${pairedMatch.peakScore} around ${pairedMatch.peakMinute}:00)` : ''} — you carried your weight even against enemy pressure.`,
        time: null
      })
    } else if (pairedMatch.opScore != null && pairedMatch.opRank != null && pairedMatch.opRank >= 8) {
      extra.push({
        verdict: 'bad',
        title: `Low lobby impact (${pairedMatch.opScore}/10 OP Score · #${pairedMatch.opRank}/10)`,
        body: `OP.GG ranked your impact #${pairedMatch.opRank} of 10 in this ${pairedMatch.averageTier || 'match'} lobby${pairedMatch.dipMinute ? `, dipping to ${pairedMatch.dipScore} around ${pairedMatch.dipMinute}:00` : ''}.`,
        time: null
      })
    }

    if (!nonRift && pairedMatch.controlWards === 0 && (duration || pairedMatch.duration) >= 1200) {
      extra.push({
        verdict: 'bad',
        title: 'Bought 0 Control Wards all game',
        body: `OP.GG recorded 0 Control Wards purchased across ${Math.round((duration || pairedMatch.duration) / 60)} minutes — buy a 75g Control Ward on resets before Dragon/Baron setups to deny enemy flank vision.`,
        time: null
      })
    } else if (!nonRift && pairedMatch.controlWards != null && pairedMatch.controlWards >= 4) {
      extra.push({
        verdict: 'good',
        title: `Invested in vision denial (${pairedMatch.controlWards} Control Wards)`,
        body: `Purchasing ${pairedMatch.controlWards} Control Wards helped sweep river chokes and secure objective pockets.`,
        time: null
      })
    }
  }

  if (!nonRift && matchup?.coreItems?.length && pairedMatch?.items?.length) {
    const builtSet = new Set(pairedMatch.items.map(s => s.toLowerCase()))
    const matchedCore = matchup.coreItems.filter(item => builtSet.has(item.toLowerCase()))
    if (matchedCore.length === 0) {
      extra.push({
        verdict: 'note',
        title: `Off-meta build vs ${matchup.opponent || 'lane'}`,
        body: `You built ${pairedMatch.items.slice(0, 3).join(', ')}, whereas OP.GG's top ${matchup.champion} core in this matchup is ${matchup.coreItems.join(' → ')}${matchup.coreWinRate ? ` (${matchup.coreWinRate}% WR)` : ''}.`,
        time: null
      })
    }
  }

  return extra
}

export class OpggService {
  constructor({ db, save, onChange, deps = {} }) {
    this.db = db
    this.save = save
    this.onChange = onChange
    this.deps = deps
    this.db.opgg ??= { profile: null, matchups: {}, matchArchive: {} }
    this.db.opgg.matchups ??= {}
    this.db.opgg.matchArchive ??= {}
    this.inflightProfile = null
    this.inflightMatchups = new Map()
  }

  detectIdentity() {
    const riotId = this.db.account?.name || this.db.riotName ||
      Object.values(this.db.matches || {})
        .flatMap(m => m?.participants || [])
        .map(p => p?.name)
        .find(n => typeof n === 'string' && n.includes('#')) || ''
    const sampleId = Object.keys(this.db.matches || {}).find(id => id !== 'DEMO_2026') || 'NA1_0'
    const region = platformToOpggRegion(sampleId)
    return { riotId, region }
  }

  mergeArchive(profile) {
    if (!profile) return null
    const isRankedSr = q => ['SOLORANKED', 'FLEXRANKED'].includes(String(q || '').toUpperCase())
    const includeCasual = !!this.db.settings?.includeCasualModes
    const keepQueue = q => includeCasual || isRankedSr(q)
    const archive = this.db.opgg.matchArchive ??= {}
    const rawRecent = Array.isArray(profile.recentMatches) ? profile.recentMatches : []
    for (const m of rawRecent) {
      if (!m?.id && !m?.createdAtMs) continue
      const key = m.id || `${m.createdAtMs}_${m.champion || ''}_${m.duration || 0}`
      archive[key] = m
    }
    // Keep up to 2,000 accumulated OP.GG match records on disk
    const entries = Object.entries(archive)
    if (entries.length > 2000) {
      entries.sort((a, b) => (b[1].createdAtMs || 0) - (a[1].createdAtMs || 0))
      this.db.opgg.matchArchive = Object.fromEntries(entries.slice(0, 2000))
    }
    const filteredRecent = rawRecent.filter(m => keepQueue(m?.queue))
    const allMatches = Object.values(this.db.opgg.matchArchive)
      .filter(m => keepQueue(m?.queue))
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
    return { ...profile, recentMatches: filteredRecent, allMatches }
  }

  getProfileSnapshot() {
    const profile = this.db.opgg?.profile || null
    if (!profile) return null
    return this.mergeArchive(profile)
  }

  async refreshProfile({ force = false, riotId, region } = {}) {
    const id = this.detectIdentity()
    const targetId = (riotId || id.riotId || '').trim()
    const targetRegion = (region || id.region || 'NA').trim().toUpperCase()
    if (!targetId.includes('#')) return null

    const cached = this.db.opgg?.profile
    if (!force && cached && cached.schemaVersion === PROFILE_SCHEMA_VERSION &&
        cached.riotId?.toLowerCase() === targetId.toLowerCase() &&
        cached.region === targetRegion && (Date.now() - (cached.fetchedAt || 0)) < PROFILE_TTL_MS) {
      return this.mergeArchive(cached)
    }

    if (this.inflightProfile) return this.inflightProfile
    const fetcher = this.deps.fetchOpggProfile || fetchOpggProfile
    this.inflightProfile = fetcher({ riotId: targetId, region: targetRegion, deps: this.deps })
      .then(profile => {
        if (profile) {
          this.db.opgg.profile = profile
          const merged = this.mergeArchive(profile)
          this.save()
          this.onChange?.()
          return merged
        }
        return this.mergeArchive(cached)
      })
      .catch(() => this.mergeArchive(cached))
      .finally(() => { this.inflightProfile = null })
    return this.inflightProfile
  }

  async getMatchup({ champion, opponent, role, targetTier = '' }) {
    if (!champion) return null
    const autoTier = targetTier || this.db.opgg?.profile?.climbTarget?.tierKey || ''
    const key = `${champion}:${opponent || 'any'}:${role || 'any'}:${autoTier || 'all'}`.toUpperCase()
    const cached = this.db.opgg?.matchups?.[key]
    if (cached && (Date.now() - (cached.fetchedAt || 0)) < MATCHUP_TTL_MS) {
      return cached
    }
    if (this.inflightMatchups.has(key)) return this.inflightMatchups.get(key)
    const fetcher = this.deps.fetchOpggMatchup || fetchOpggMatchup
    const p = fetcher({ champion, opponent, role, targetTier: autoTier, deps: this.deps })
      .then(res => {
        if (res) {
          this.db.opgg.matchups[key] = res
          // Keep cache bounded
          const keys = Object.keys(this.db.opgg.matchups)
          if (keys.length > 40) {
            delete this.db.opgg.matchups[keys[0]]
          }
          this.save()
        }
        return res || cached || null
      })
      .catch(() => cached || null)
      .finally(() => { this.inflightMatchups.delete(key) })
    this.inflightMatchups.set(key, p)
    return p
  }
}
