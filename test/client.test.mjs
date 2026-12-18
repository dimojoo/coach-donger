import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import https from 'node:https'
import { Readable } from 'node:stream'
import test from 'node:test'
import { connectClient } from '../lib/client.mjs'

const phasePath = '/lol-gameflow/v1/gameflow-phase'
const profilePath = '/lol-summoner/v1/current-summoner'
const historyPath = '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=20'
const directoryPath = '/lol-replays/v1/rofls/path'
const infoPath = '/lol-replays/v1/metadata/123'
const createPath = '/lol-replays/v2/metadata/123/create'
const downloadPath = '/lol-replays/v1/rofls/123/download/graceful'
const example = {
  gameId: 123, gameVersion: '16.11.123.456', gameType: 'MATCHED_GAME', gameDuration: 1200,
  gameCreation: 1_770_000_000_000, queueId: 420, platformId: 'NA1',
  participants: [{ participantId: 4, championId: 10, stats: { win: false, kills: 1, deaths: 2, assists: 3 } }]
}

// No installation, client, account, replay folder or actual socket is used.
function mockLeague(t) {
  const calls = []
  const stub = {
    calls, lock: 'LeagueClient:8040:51234:fake_secret:https',
    responses: {
      [phasePath]: 'EndOfGame',
      [profilePath]: { gameName: 'Example', tagLine: 'NA', puuid: 'test-player' },
      [historyPath]: { games: { games: [example] } },
      [directoryPath]: 'C:/Local/Replays',
      [infoPath]: { state: 'download' },
      [downloadPath]: null
    }
  }
  t.mock.method(fs, 'readFile', async () => stub.lock)
  t.mock.method(https, 'request', (options, callback) => {
    const req = new EventEmitter()
    req.end = payload => {
      const path = options.path
      calls.push({ options, payload: payload && JSON.parse(payload) })
      let value = stub.responses[path]
      if (typeof value === 'function') value = value()
      if (value === undefined) throw new Error('Unexpected endpoint')
      const body = value === null ? [] : [Buffer.from(JSON.stringify(value))]
      const stream = Readable.from(body)
      stream.statusCode = value?.httpStatus ?? (value === null ? 204 : 200)
      callback(stream)
    }
    return req
  })
  return stub
}

test('local authenticated requests are scoped to the League loopback service and use its CA', async t => {
  const mock = mockLeague(t)
  const client = await connectClient()
  const snapshot = await client.snapshot()
  assert.deepEqual(snapshot.player, { name: 'Example#NA', puuid: 'test-player' })
  assert.equal(snapshot.replayDir, 'C:/Local/Replays')
  assert.equal(snapshot.platform, 'NA1')
  assert.equal(snapshot.games[0].queue, 'Ranked Solo/Duo')
  assert.equal(snapshot.games[0].patch, '16.11')
  assert.equal(snapshot.games[0].duration, 1200)
  assert.equal(snapshot.games[0].win, false)
  assert.doesNotMatch(JSON.stringify([snapshot, client]), /fake_secret/)
  for (const { options } of mock.calls) {
    assert.equal(options.hostname, '127.0.0.1')
    assert.equal(options.port, 51234)
    assert.equal(options.agent, false)
    assert.equal(options.auth, 'riot:fake_secret')
    assert.equal(options.rejectUnauthorized, true)
    const ca = new X509Certificate(options.ca)
    assert.equal(ca.serialNumber, 'C90BE400755C7850')
    assert.ok(ca.verify(ca.publicKey))
  }
})

test('malformed lockfiles and redirects fail closed without leaking credentials or making other calls', async t => {
  const mock = mockLeague(t)
  const lock = mock.lock
  for (const altered of [lock.replace('https', 'http'), lock.replace('51234', '65536'), lock.replace('LeagueClient', 'Riot Client')]) {
    mock.lock = altered
    await assert.rejects(connectClient(), { code: 'OFFLINE' })
  }
  assert.equal(mock.calls.length, 0)
  mock.lock = lock
  const client = await connectClient()
  mock.responses[phasePath] = { httpStatus: 302, message: 'fake_secret' }
  await assert.rejects(client.snapshot(), e => e.code === 'CLIENT' && !e.message.includes('fake_secret'))
  assert.equal(mock.calls.length, 1)
})

test('during active play, champ select or unknown phases only phase is requested', async t => {
  const mock = mockLeague(t)
  const client = await connectClient()
  for (const phase of ['InProgress', 'Reconnect', 'ChampSelect', 'GameStart', 'Unknown']) {
    mock.responses[phasePath] = phase
    const snapshot = await client.snapshot()
    assert.deepEqual(snapshot.games, [])
    assert.equal(snapshot.player, null)
  }
  assert.ok(mock.calls.every(c => c.options.path === phasePath))
})

test('keeps recent own-account matches only, deduped and sorted, and rejects network folders', async t => {
  const mock = mockLeague(t)
  const rows = mock.responses[historyPath].games.games
  rows.push(example, { ...example, gameId: 1, gameType: 'CUSTOM_GAME' },
    { ...example, gameId: 2, queueId: 830 }, { ...example, gameId: 3, platformId: 'EUW1' },
    { ...example, gameId: 4, participantIdentities: [{ player: { puuid: 'other' } }] },
    { ...example, gameId: 5, gameCreation: example.gameCreation + 1000,
      participantIdentities: [{ participantId: 4, player: { puuid: 'test-player' } }],
      participants: [{ participantId: 1, stats: { win: true } }, ...example.participants] })
  mock.responses[directoryPath] = '//server/share'
  const client = await connectClient()
  const snapshot = await client.snapshot()
  assert.deepEqual(snapshot.games.map(g => g.id), ['NA1_5', 'NA1_123'])
  assert.equal(snapshot.games[0].win, false)
  assert.equal(snapshot.replayDir, '')
  const count = mock.calls.length
  for (const id of ['NA1_1', 'NA1_4', '../123', 'EUW1_123']) {
    await assert.rejects(client.download(id), { code: 'MATCH' })
  }
  assert.equal(mock.calls.length, count)
})

test('creates missing metadata and requests the numeric game ID through the graceful download endpoint', async t => {
  const mock = mockLeague(t)
  mock.responses[infoPath] = { httpStatus: 404 }
  mock.responses[createPath] = () => {
    mock.responses[infoPath] = { gameId: 123, state: 'download' }
    return null
  }
  const client = await connectClient()
  await client.snapshot()
  assert.equal(await client.metadata('NA1_123'), null)
  assert.deepEqual(await client.download('NA1_123'), { state: 'requested' })
  const posts = mock.calls.filter(c => c.options.method === 'POST')
  assert.deepEqual(posts.map(c => c.options.path), [createPath, downloadPath])
  assert.deepEqual(posts[0].payload, {
    gameVersion: example.gameVersion, gameType: 'MATCHED_GAME', queueId: 420,
    gameEnd: example.gameCreation + 1_200_000
  })
  assert.deepEqual(posts[1].payload, { componentType: 'replay-button_match-history' })
})

test('no download for existing, incompatible, in-progress or pending replays', async t => {
  const mock = mockLeague(t)
  const client = await connectClient()
  await client.snapshot()
  for (const [state, expected] of Object.entries({
    watch: 'downloaded', downloading: 'downloading', found: 'downloading', incompatible: 'unavailable',
    unsupported: 'unavailable', missingOrExpired: 'unavailable'
  })) {
    mock.responses[infoPath] = { state }
    assert.deepEqual(await client.download('NA1_123'), { state: expected })
  }
  mock.responses[infoPath] = { state: 'checking' }
  await assert.rejects(client.download('NA1_123'), { code: 'PENDING' })
  assert.ok(mock.calls.every(c => c.options.method === 'GET'))
})

test('re-checks account and phase before downloading from a prior snapshot', async t => {
  const mock = mockLeague(t)
  const client = await connectClient()
  await client.snapshot()
  mock.responses[profilePath].puuid = 'changed'
  await assert.rejects(client.download('NA1_123'), { code: 'ACCOUNT' })
  await client.snapshot()
  mock.responses[infoPath] = () => {
    mock.responses[phasePath] = 'InProgress'
    return { state: 'download' }
  }
  await assert.rejects(client.download('NA1_123'), { code: 'ACTIVE' })
  assert.ok(mock.calls.every(c => c.options.method === 'GET'))
})

test('parses ARAM Mayhem (queue 2400), Swiftplay, and gameMode fallbacks while excluding bots and TFT', async t => {
  const mock = mockLeague(t)
  mock.responses[historyPath] = {
    games: {
      games: [
        { ...example, gameId: 501, queueId: 2400, gameMode: 'KIWI', mapId: 12, gameCreation: example.gameCreation + 4000 },
        { ...example, gameId: 502, queueId: 843, gameMode: 'SWIFTPLAY', mapId: 11, gameCreation: example.gameCreation + 3000 },
        { ...example, gameId: 503, queueId: 9999, gameMode: 'ARAM', mapId: 12, gameCreation: example.gameCreation + 2000 },
        { ...example, gameId: 504, queueId: 1090, gameMode: 'TFT', mapId: 22, gameCreation: example.gameCreation + 1500 },
        { ...example, gameId: 505, queueId: 890, gameMode: 'SWIFTPLAY', mapId: 11, gameCreation: example.gameCreation + 1000 }
      ]
    }
  }
  const client = await connectClient()
  const snapshot = await client.snapshot()
  assert.deepEqual(
    snapshot.games.map(g => [g.id, g.queue]),
    [
      ['NA1_501', 'ARAM: Mayhem'],
      ['NA1_502', 'Swiftplay'],
      ['NA1_503', 'ARAM']
    ]
  )
})
