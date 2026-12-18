import fs from 'node:fs/promises'
import https from 'node:https'
import { join } from 'node:path'
import { resolveLeagueInstallDir } from './league-paths.mjs'

// Riot's public LoL Game Engineering CA, scoped only to this loopback client.
// https://static.developer.riotgames.com/docs/lol/riotgames.pem
const leagueCA = `-----BEGIN CERTIFICATE-----
MIIEIDCCAwgCCQDJC+QAdVx4UDANBgkqhkiG9w0BAQUFADCB0TELMAkGA1UEBhMC
VVMxEzARBgNVBAgTCkNhbGlmb3JuaWExFTATBgNVBAcTDFNhbnRhIE1vbmljYTET
MBEGA1UEChMKUmlvdCBHYW1lczEdMBsGA1UECxMUTG9MIEdhbWUgRW5naW5lZXJp
bmcxMzAxBgNVBAMTKkxvTCBHYW1lIEVuZ2luZWVyaW5nIENlcnRpZmljYXRlIEF1
dGhvcml0eTEtMCsGCSqGSIb3DQEJARYeZ2FtZXRlY2hub2xvZ2llc0ByaW90Z2Ft
ZXMuY29tMB4XDTEzMTIwNDAwNDgzOVoXDTQzMTEyNzAwNDgzOVowgdExCzAJBgNV
BAYTAlVTMRMwEQYDVQQIEwpDYWxpZm9ybmlhMRUwEwYDVQQHEwxTYW50YSBNb25p
Y2ExEzARBgNVBAoTClJpb3QgR2FtZXMxHTAbBgNVBAsTFExvTCBHYW1lIEVuZ2lu
ZWVyaW5nMTMwMQYDVQQDEypMb0wgR2FtZSBFbmdpbmVlcmluZyBDZXJ0aWZpY2F0
ZSBBdXRob3JpdHkxLTArBgkqhkiG9w0BCQEWHmdhbWV0ZWNobm9sb2dpZXNAcmlv
dGdhbWVzLmNvbTCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBAKoJemF/
6PNG3GRJGbjzImTdOo1OJRDI7noRwJgDqkaJFkwv0X8aPUGbZSUzUO23cQcCgpYj
21ygzKu5dtCN2EcQVVpNtyPuM2V4eEGr1woodzALtufL3Nlyh6g5jKKuDIfeUBHv
JNyQf2h3Uha16lnrXmz9o9wsX/jf+jUAljBJqsMeACOpXfuZy+YKUCxSPOZaYTLC
y+0GQfiT431pJHBQlrXAUwzOmaJPQ7M6mLfsnpHibSkxUfMfHROaYCZ/sbWKl3lr
ZA9DbwaKKfS1Iw0ucAeDudyuqb4JntGU/W0aboKA0c3YB02mxAM4oDnqseuKV/CX
8SQAiaXnYotuNXMCAwEAATANBgkqhkiG9w0BAQUFAAOCAQEAf3KPmddqEqqC8iLs
lcd0euC4F5+USp9YsrZ3WuOzHqVxTtX3hR1scdlDXNvrsebQZUqwGdZGMS16ln3k
WObw7BbhU89tDNCN7Lt/IjT4MGRYRE+TmRc5EeIXxHkQ78bQqbmAI3GsW+7kJsoO
q3DdeE+M+BUJrhWorsAQCgUyZO166SAtKXKLIcxa+ddC49NvMQPJyzm3V+2b1roP
SvD2WV8gRYUnGmy/N0+u6ANq5EsbhZ548zZc+BI4upsWChTLyxt2RxR7+uGlS1+5
EcGfKZ+g024k/J32XP4hdho7WYAS2xMiV83CfLR/MNi8oSMaVQTdKD8cpgiWJk3L
XWehWA==
-----END CERTIFICATE-----`

// LCU is version-dependent. See https://lcu.kebs.dev/ for the endpoint schema.
const safePhases = new Set(['None', 'Lobby', 'WaitingForStats', 'PreEndOfGame', 'EndOfGame'])
const queues = new Map([
  [400, 'Normal Draft'],
  [420, 'Ranked Solo/Duo'],
  [430, 'Normal Blind'],
  [440, 'Ranked Flex'],
  [450, 'ARAM'],
  [480, 'Swiftplay'],
  [490, 'Quickplay'],
  [700, 'Clash'],
  [701, 'Clash'],
  [720, 'ARAM Clash'],
  [721, 'ARAM Clash'],
  [740, 'ARURF Clash'],
  [741, 'ARURF Clash'],
  [843, 'Swiftplay'],
  [900, 'ARURF'],
  [1700, 'Arena'],
  [1750, 'Arena'],
  [1900, 'URF'],
  [2300, 'Brawl'],
  [2400, 'ARAM: Mayhem'],
  [3270, 'ARAM: Mayhem'],
  [3500, 'ARAM: Mayhem'],
  [4310, 'Normal'],
  [4400, 'ARAM: Mayhem'],
  [4450, 'ARAM']
])

function resolveClientQueue(game) {
  const qid = game?.queueId
  if (queues.has(qid)) return queues.get(qid)
  if (!Number.isInteger(qid) || qid <= 0) return ''
  // Exclude Co-op vs AI bots, Tutorials, Practice Tool, and TFT
  if ((qid >= 800 && qid <= 899) || (qid >= 2000 && qid <= 2099) ||
      (qid >= 1090 && qid <= 1299) || qid === 2210 || qid === 3140 || qid === 4320 || qid === 6110) {
    return ''
  }
  const mode = text(game?.gameMode).toUpperCase()
  if (!mode || mode === 'TFT' || mode === 'PRACTICETOOL' || mode.startsWith('TUTORIAL') || game?.mapId === 22) {
    return ''
  }
  if (mode === 'KIWI') return 'ARAM: Mayhem'
  if (mode === 'ARAM' || game?.mapId === 12) return 'ARAM'
  if (mode === 'SWIFTPLAY') return 'Swiftplay'
  if (mode === 'URF') return 'URF'
  if (mode === 'BRAWL') return 'Brawl'
  if (mode === 'CHERRY') return 'Arena'
  if (mode === 'CLASSIC' || mode === 'JADE') return 'Normal'
  return ''
}
const text = v => typeof v === 'string' ? v.trim().slice(0, 128) : ''
const region = v => /^[a-z]{2,4}\d{0,2}$/i.test(text(v)) ? text(v).toUpperCase() : ''
const localDirectory = path => typeof path === 'string' && !/[\x00-\x1f]/.test(path) &&
  (/^[a-z]:[\\/]/i.test(path) || (process.platform !== 'win32' && /^\/[^/\\]/.test(path)))
const failure = (code, message) => Object.assign(new Error(message), { code })
const offline = () => failure('OFFLINE', 'Open League of Legends and sign in to enable replay downloads.')
const invalid = () => failure('CLIENT', 'League returned an unexpected response. Try again after the client loads.')

async function transport() {
  const install = resolveLeagueInstallDir()
  if (!localDirectory(install)) throw failure('INSTALL', 'Set your League of Legends install folder in Settings or config.json.')
  const lock = await fs.readFile(join(install, 'lockfile'), 'utf8').catch(() => { throw offline() })
  const parsed = /^LeagueClient:\d{1,10}:(\d{1,5}):([a-zA-Z0-9_+=/.-]{1,256}):https$/.exec(lock.trim())
  if (!parsed || +parsed[1] < 1024 || +parsed[1] > 65535) throw offline()

  // No proxy, redirects or remote hosts. Keep auth entirely inside this closure.
  // Never propagate bodies, paths, credentials or underlying exceptions to callers.
  return (path, payload) => new Promise((resolve, reject) => {
    const fail = () => reject(offline())
    try {
      const body = payload && JSON.stringify(payload)
      const req = https.request({
        hostname: '127.0.0.1', port: +parsed[1], agent: false, ca: leagueCA, rejectUnauthorized: true,
        auth: 'riot:' + parsed[2], path, method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(6000),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' }
      }, response => {
        const status = response.statusCode
        response.on('error', fail)
        if (status < 200 || status >= 300) {
          response.resume()
          if (status === 401 || status === 403) return fail()
          return reject(failure(status === 404 ? 'MISSING' : 'CLIENT',
            'League could not complete the replay request. Try again after the client loads.'))
        }
        let size = 0
        const chunks = []
        response.on('data', chunk => {
          size += chunk.length
          if (size > 4 * 1024 * 1024) {
            reject(invalid())
            response.destroy()
          } else chunks.push(chunk)
        })
        response.on('end', () => {
          try {
            const value = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null
            if (value?.errorCode) reject(invalid())
            else resolve(value)
          } catch { reject(invalid()) }
        })
      })
      req.on('error', fail)
      req.end(body)
    } catch { fail() }
  })
}

function playerFor(summoner) {
  const puuid = text(summoner?.puuid)
  if (!/^[a-zA-Z0-9_-]+$/.test(puuid)) throw offline()
  const name = text(summoner.gameName) || text(summoner.displayName)
  const tag = text(summoner.tagLine)
  const profileIconId = Number.isSafeInteger(summoner?.profileIconId) && summoner.profileIconId >= 0
    ? summoner.profileIconId
    : null
  return {
    name: name && tag ? name + '#' + tag : name,
    puuid,
    ...(profileIconId != null ? { profileIconId } : {})
  }
}

function recentGames(rows, player, platform, limit = 10) {
  const found = new Map()
  for (const game of rows) {
    const id = game?.gameId
    const playedAt = game?.gameCreation || Date.parse(game?.gameCreationDate)
    const duration = game?.gameDuration
    const queue = resolveClientQueue(game)
    // The current-summoner summary normally contains one participant. Some
    // versions return the full roster, so match by identity in that case.
    if (!platform || !queue || game.gameType !== 'MATCHED_GAME' ||
        (game.platformId && region(game.platformId) !== platform) ||
        !Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(playedAt) || playedAt <= 0 ||
        !Number.isFinite(duration) || duration <= 0 || duration > 86400 ||
        !/^\d+\.\d+(?:\.\d+)*$/.test(text(game.gameVersion)) || !Array.isArray(game.participants)) continue
    const identities = Array.isArray(game.participantIdentities) ? game.participantIdentities : []
    const mine = identities.find(i => i?.player?.puuid === player.puuid)
    if (!mine && identities.some(i => i?.player?.puuid)) continue
    const p = game.participants.length === 1 ? game.participants[0] :
      game.participants.find(c => c?.puuid === player.puuid || (mine && c?.participantId === mine.participantId))
    if (!p || (p.puuid && p.puuid !== player.puuid) || p.bot) continue
    const stats = p.stats ?? {}
    found.set(id, {
      id: platform + '_' + id, playedAt, duration, queue, queueId: game.queueId,
      gameVersion: text(game.gameVersion), gameType: game.gameType,
      patch: text(game.gameVersion).split('.').slice(0, 2).join('.'),
      win: typeof stats.win === 'boolean' ? stats.win : null, championId: p.championId,
      kills: stats.kills, deaths: stats.deaths, assists: stats.assists
    })
  }
  const sorted = [...found.values()].sort((a, b) => b.playedAt - a.playedAt)
  return Number.isFinite(limit) ? sorted.slice(0, limit) : sorted
}

export async function connectClient() {
  const request = await transport()
  const phaseNow = () => request('/lol-gameflow/v1/gameflow-phase')
  const who = async () => playerFor(await request('/lol-summoner/v1/current-summoner'))
  let owner = ''
  let lastPlatform = ''
  const eligible = new Map()
  const historyCache = new Map()

  async function snapshot() {
    eligible.clear()
    const phase = await phaseNow()
    if (typeof phase !== 'string') throw invalid()
    if (!safePhases.has(phase)) return { phase, player: null, platform: '', replayDir: '', games: [] }
    const player = await who()
    const history = id => request('/lol-match-history/v1/products/lol/' + id + '/matches?begIndex=0&endIndex=20')
    const results = await history('current-summoner').catch(error => {
      if (error.code === 'MISSING') return history(player.puuid)
      throw error
    })
    const rows = results?.games?.games
    if (!Array.isArray(rows)) throw invalid()
    const platform = region(results.platformId) || region(rows.find(g => region(g?.platformId))?.platformId) ||
      region((await request('/lol-lobby/v1/parties/player').catch(() => null))?.platformId)
    const folder = await request('/lol-replays/v1/rofls/path').catch(() => '')
    const replayDir = localDirectory(folder) ? folder : ''
    const games = recentGames(rows, player, platform, 25)
    owner = player.puuid
    lastPlatform = platform
    for (const game of games) {
      eligible.set(game.id, { ...game })
      historyCache.set(game.id, { ...game })
    }
    return { phase, player, platform, replayDir, games }
  }

  async function fetchHistory(maxGames = 100) {
    await ensureIdle()
    const player = await who()
    if (owner && player.puuid !== owner) {
      eligible.clear()
      historyCache.clear()
      throw failure('ACCOUNT', 'The signed-in account changed. Refresh match history.')
    }
    owner = player.puuid
    const pageSize = 20
    const allRows = []
    const seenIds = new Set()
    let platform = lastPlatform
    for (let beg = 0; beg < maxGames; beg += pageSize) {
      await ensureIdle()
      const end = beg + pageSize
      const load = id => request(`/lol-match-history/v1/products/lol/${id}/matches?begIndex=${beg}&endIndex=${end}`)
      const results = await load('current-summoner').catch(error => {
        if (error.code === 'MISSING') return load(player.puuid)
        throw error
      })
      const rows = results?.games?.games
      if (!Array.isArray(rows) || !rows.length) break
      if (!platform) {
        platform = region(results.platformId) || region(rows.find(g => region(g?.platformId))?.platformId)
      }
      let added = 0
      for (const row of rows) {
        if (row?.gameId != null && seenIds.has(row.gameId)) continue
        if (row?.gameId != null) seenIds.add(row.gameId)
        allRows.push(row)
        added++
      }
      if (!added || rows.length < pageSize) break
    }
    const parsed = recentGames(allRows, player, platform, maxGames)
    for (const game of parsed) historyCache.set(game.id, { ...game })
    return parsed
  }

  async function ensureIdle() {
    if (!safePhases.has(await phaseNow())) {
      eligible.clear()
      throw failure('ACTIVE', 'Downloads resume after the game.')
    }
  }
  async function check(id) {
    const game = eligible.get(id)
    if (!game) throw failure('MATCH', 'Choose a recent game from the signed-in account.')
    await ensureIdle()
    if ((await who()).puuid !== owner) {
      eligible.clear()
      throw failure('ACCOUNT', 'The signed-in account changed. Refresh match history.')
    }
    return game
  }
  async function readState(number) {
    const value = await request('/lol-replays/v1/metadata/' + number).catch(error => {
      if (error.code === 'MISSING') return null
      throw error
    })
    if (!value) return null
    if (!text(value.state) || (value.gameId && String(value.gameId) !== number)) throw invalid()
    return { state: text(value.state) }
  }
  async function metadata(id) {
    await check(id)
    return readState(id.split('_')[1])
  }
  async function download(id) {
    const { gameVersion, gameType, queueId, playedAt, duration } = await check(id)
    const number = id.split('_')[1]
    let info = await readState(number)
    if (!info) {
      // Match history may not have been opened in the client yet.
      await ensureIdle()
      await request('/lol-replays/v2/metadata/' + number + '/create', {
        gameVersion, gameType, queueId, gameEnd: playedAt + Math.round(duration * 1000)
      })
      info = await readState(number)
    }
    const state = info?.state
    if (state === 'watch') return { state: 'downloaded' }
    if (state === 'downloading' || state === 'found') return { state: 'downloading' }
    if (['unsupported', 'lost', 'missingOrExpired', 'incompatible'].includes(state)) return { state: 'unavailable' }
    if (!state || state === 'checking') throw failure('PENDING', 'League is checking replay availability.')
    if (state !== 'download' && state !== 'retryDownload') throw invalid()
    await ensureIdle()
    await request('/lol-replays/v1/rofls/' + number + '/download/graceful', {
      componentType: 'replay-button_match-history'
    })
    return { state: 'requested' }
  }
  async function timeline(id) {
    let meta = eligible.get(id) || historyCache.get(id)
    if (!meta) throw failure('MATCH', 'Choose a recent game from the signed-in account.')
    await ensureIdle()
    if ((await who()).puuid !== owner) {
      eligible.clear()
      historyCache.clear()
      throw failure('ACCOUNT', 'The signed-in account changed. Refresh match history.')
    }
    return request('/lol-match-history/v1/game-timelines/' + id.split('_')[1])
  }
  async function fetchTimelineById(id) {
    const m = /^[A-Z0-9]{2,5}_(\d{1,20})$/i.exec(text(id))
    if (!m) throw failure('MATCH', 'Invalid match ID.')
    await ensureIdle()
    await who()
    return request('/lol-match-history/v1/game-timelines/' + m[1])
  }
  async function watch(id) {
    const info = await metadata(id)
    if (info?.state !== 'watch') throw failure('UNAVAILABLE', 'League cannot play this replay on the current patch.')
    await ensureIdle()
    await request('/lol-replays/v1/rofls/' + id.split('_')[1] + '/watch', {
      componentType: 'replay-button_match-history'
    })
  }
  let champMap = null
  async function fetchGame(id) {
    let meta = eligible.get(id) || historyCache.get(id)
    if (!meta) throw failure('MATCH', 'Choose a recent game from the signed-in account.')
    await ensureIdle()
    if ((await who()).puuid !== owner) {
      eligible.clear()
      historyCache.clear()
      throw failure('ACCOUNT', 'The signed-in account changed. Refresh match history.')
    }
    const num = id.split('_')[1]
    if (!champMap) {
      const list = await request('/lol-game-data/assets/v1/champion-summary.json').catch(() => [])
      champMap = new Map(Array.isArray(list) ? list.filter(c => Number.isInteger(c?.id) && text(c.alias)).map(c => [c.id, text(c.alias)]) : [])
    }
    const raw = await request('/lol-match-history/v1/games/' + num)
    if (!Array.isArray(raw?.participants) || !raw.participants.length) throw invalid()
    const identities = new Map(
      (Array.isArray(raw.participantIdentities) ? raw.participantIdentities : [])
        .map(i => [i?.participantId, i?.player])
    )
    const numVal = v => Number.isFinite(v) && v >= 0 ? v : null
    const participants = raw.participants.map((p, idx) => {
      const pid = Number.isInteger(p?.participantId) && p.participantId > 0 ? p.participantId : idx + 1
      const who = identities.get(pid) || {}
      const gName = text(who.gameName) || text(who.summonerName)
      const tag = text(who.tagLine)
      const st = p?.stats || {}
      const lane = numVal(st.totalMinionsKilled)
      const jungle = numVal(st.neutralMinionsKilled)
      const champ = champMap.get(p?.championId) || (p?.championId ? 'Champion' + p.championId : 'Unknown')
      const pos = text(p?.timeline?.lane)
      const roleRaw = text(p?.timeline?.role)
      const mappedRole = pos === 'TOP' ? 'TOP'
        : pos === 'MIDDLE' || pos === 'MID' ? 'MIDDLE'
        : pos === 'JUNGLE' ? 'JUNGLE'
        : pos === 'BOTTOM' ? (roleRaw === 'DUO_SUPPORT' ? 'UTILITY' : 'BOTTOM')
        : ''
      return {
        id: pid,
        name: gName && tag ? gName + '#' + tag : gName,
        puuid: text(who.puuid) || text(p?.puuid),
        champion: champ,
        team: Number.isInteger(p?.teamId) ? p.teamId : (pid <= 5 ? 100 : 200),
        role: mappedRole,
        win: typeof st.win === 'boolean' ? st.win : null,
        kills: numVal(st.kills),
        deaths: numVal(st.deaths),
        assists: numVal(st.assists),
        cs: lane == null && jungle == null ? null : (lane ?? 0) + (jungle ?? 0),
        gold: numVal(st.goldEarned),
        vision: numVal(st.visionScore),
        damage: numVal(st.totalDamageDealtToChampions),
        level: numVal(st.champLevel),
        timeDead: numVal(st.totalTimeSpentDead),
        wardsPlaced: numVal(st.wardsPlaced),
        wardsKilled: numVal(st.wardsKilled),
        items: Array.from({ length: 7 }, (_, i) => numVal(st['item' + i]) ?? 0)
      }
    })
    return {
      id,
      duration: meta.duration,
      patch: meta.patch,
      playedAt: meta.playedAt,
      queue: meta.queue,
      participants,
      hasTimeline: false,
      events: [],
      source: 'client',
      dated: true
    }
  }
  async function launchReplay(id, onStage) {
    const m = /^[A-Z0-9]{2,5}_(\d{1,20})$/i.exec(text(id))
    if (!m) throw failure('MATCH', 'Invalid match ID.')
    await ensureIdle()
    const num = m[1]
    let info = await readState(num)
    // If League hasn't created replay metadata for this game yet (common when
    // background auto-downloads are off), create metadata first so /download and /watch work.
    if (!info) {
      onStage?.('Preparing replay in League…')
      let meta = eligible.get(id) || historyCache.get(id)
      if (!meta) {
        const raw = await request('/lol-match-history/v1/games/' + num).catch(() => null)
        if (raw?.gameVersion && raw?.queueId && raw?.gameDuration) {
          const playedAt = raw.gameCreation || Date.parse(raw.gameCreationDate) || Date.now()
          meta = {
            gameVersion: text(raw.gameVersion),
            gameType: text(raw.gameType) || 'MATCHED_GAME',
            queueId: raw.queueId,
            playedAt,
            duration: raw.gameDuration
          }
        }
      }
      if (meta) {
        await request('/lol-replays/v2/metadata/' + num + '/create', {
          gameVersion: meta.gameVersion,
          gameType: meta.gameType || 'MATCHED_GAME',
          queueId: meta.queueId,
          gameEnd: meta.playedAt + Math.round(meta.duration * 1000)
        }).catch(() => {})
        info = await readState(num)
      }
    }
    const waitUntil = Date.now() + 45_000
    let requestedDownload = false
    while (Date.now() < waitUntil) {
      const st = info?.state
      if (st && ['unsupported', 'lost', 'missingOrExpired', 'incompatible'].includes(st)) {
        throw failure('UNAVAILABLE', 'League cannot play this replay on the current patch.')
      }
      if (st === 'watch') break
      if ((st === 'download' || st === 'retryDownload') && !requestedDownload) {
        requestedDownload = true
        onStage?.('Downloading replay from League…')
        await request('/lol-replays/v1/rofls/' + num + '/download/graceful', {
          componentType: 'replay-button_match-history'
        }).catch(() => {})
      } else if (st === 'downloading' || st === 'found') {
        onStage?.('Downloading replay from League…')
      } else if (!st || st === 'checking' || requestedDownload) {
        // Poll until ready
      } else {
        break
      }
      await new Promise(r => setTimeout(r, 1200))
      await ensureIdle()
      info = await readState(num)
    }
    if (info && info.state !== 'watch' && !['downloading', 'found'].includes(info.state)) {
      throw failure('UNAVAILABLE', 'League could not download this replay. Confirm it is from the current patch.')
    }
    onStage?.('Launching replay in background…')
    await request('/lol-replays/v1/rofls/' + num + '/watch', {
      componentType: 'replay-button_match-history'
    })
  }
  async function ready() {
    const phase = await phaseNow()
    if (typeof phase !== 'string') throw invalid()
    await who()
    return phase
  }
  return { snapshot, fetchHistory, metadata, download, timeline, fetchTimelineById, watch, launchReplay, fetchGame, phase: phaseNow, ready }
}
