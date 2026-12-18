import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { findMatchForRecording, LiveRecorder, probeLiveGame } from '../lib/live-recorder.mjs'

test('probeLiveGame detects live game and ignores open replays', async () => {
  const liveRes = await probeLiveGame(async endpoint => {
    if (endpoint === '/liveclientdata/gamestats') return { gameTime: 42.5, gameMode: 'CLASSIC' }
    if (endpoint === '/replay/playback') throw new Error('HTTP 404')
    if (endpoint === '/liveclientdata/activeplayername') return 'Omid#NA1'
    if (endpoint === '/liveclientdata/playerlist') {
      return [{ riotIdGameName: 'Omid', championName: 'Ahri' }]
    }
    throw new Error('HTTP 404')
  })
  assert.equal(liveRes.live, true)
  assert.equal(liveRes.isReplay, false)
  assert.equal(liveRes.gameTime, 42.5)
  assert.equal(liveRes.champion, 'Ahri')

  const replayRes = await probeLiveGame(async endpoint => {
    if (endpoint === '/liveclientdata/gamestats') return { gameTime: 100, gameMode: 'CLASSIC' }
    if (endpoint === '/replay/playback') return { length: 1800, time: 100, paused: false }
    throw new Error('HTTP 404')
  })
  assert.equal(replayRes.live, false)
  assert.equal(replayRes.isReplay, true)
})

test('findMatchForRecording pairs recording by time, duration, and champion while skipping cut games', () => {
  const startMs = Date.now() - 25 * 60_000
  const endMs = startMs + 24 * 60_000
  const matches = {
    NA1_100: {
      id: 'NA1_100',
      playedAt: startMs,
      duration: 1440,
      hasTimeline: true,
      participants: [{ id: 3, name: 'Omid#NA1', champion: 'Ahri' }]
    },
    NA1_101: {
      id: 'NA1_101',
      playedAt: startMs,
      duration: 1440,
      hasTimeline: true,
      participants: [{ id: 1, name: 'Other#NA1', champion: 'Garen' }]
    }
  }
  const rec = {
    file: 'C:/tmp/live-1.mp4',
    startedAt: startMs + 10_000,
    endedAt: endMs,
    startGameTime: 10,
    endGameTime: 1438,
    champion: 'Ahri',
    playerName: 'Omid#NA1'
  }
  const hit = findMatchForRecording(matches, {}, rec)
  assert.equal(hit?.game.id, 'NA1_100')
  assert.equal(hit?.playerId, 3)

  // Already-cut game is skipped
  const skipped = findMatchForRecording(matches, { NA1_100: [{ file: 'done.mp4' }] }, rec)
  assert.equal(skipped, null)
})

test('LiveRecorder records a live match, slices highlights with exact offset, and removes raw file', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-live-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const gameStart = Date.now() - 20_000
  const db = {
    matches: {},
    cuts: {},
    settings: { autoRecord: true, deleteRawRecording: true },
    pendingRecordings: []
  }
  let saved = 0
  let cutCall = null
  const jobs = {
    state: null,
    done: Promise.resolve(),
    start(args) {
      cutCall = args
      this.state = { status: 'done', message: '3 clips ready.' }
      this.done = Promise.resolve()
      return this.state
    }
  }
  const library = {
    detail: (id, playerId) => ({
      id,
      demo: false,
      player: { id: playerId || 1, champion: 'Riven' },
      clips: [{ start: 10, end: 30 }]
    })
  }

  let isLive = true
  let spawnedFile = ''
  const fakeSpawn = (_bin, args) => {
    spawnedFile = args.at(-1)
    const child = new EventEmitter()
    child.stdin = {
      write() {
        writeFile(spawnedFile, Buffer.alloc(128 * 1024, 1)).then(() => child.emit('close', 0))
      },
      end() {}
    }
    child.stderr = new EventEmitter()
    child.stderr.setEncoding = () => {}
    child.kill = () => child.emit('close', 0)
    return child
  }

  const recorder = new LiveRecorder({
    db,
    save: () => { saved++ },
    root: dir,
    library,
    jobs,
    deps: {
      detectEncoder: async () => ({ id: 'h264_nvenc', label: 'NVIDIA NVENC (GPU)', hardware: true, args: [] }),
      probeLiveGame: async () => isLive
        ? { live: true, isReplay: false, gameTime: 14.5, champion: 'Riven', playerName: 'Omid#NA1' }
        : { live: false, isReplay: false },
      spawn: fakeSpawn
    }
  })

  await recorder.init()
  assert.equal(recorder.state.encoder, 'NVIDIA NVENC (GPU)')

  // Poll 1: live game starts recording
  await recorder.tick()
  assert.equal(recorder.state.status, 'recording')
  assert.equal(recorder.state.champion, 'Riven')

  // Simulate recording running for >= 15s
  recorder.active.startedAt = gameStart

  // Poll 2 & 3: match ends (2 consecutive misses)
  isLive = false
  await recorder.tick()
  assert.equal(recorder.state.status, 'recording')
  await recorder.tick()
  assert.equal(recorder.state.status, 'idle')
  assert.equal(db.pendingRecordings.length, 1)
  assert.equal(db.pendingRecordings[0].offset, -14.5)
  assert.ok(existsSync(spawnedFile))

  // Match appears in library with timeline -> processPending slices and deletes raw file
  db.matches.NA1_999 = {
    id: 'NA1_999',
    playedAt: gameStart - 14_500,
    duration: 40,
    hasTimeline: true,
    participants: [{ id: 2, name: 'Omid#NA1', champion: 'Riven' }]
  }
  await recorder.processPending()

  assert.equal(cutCall?.kind, 'cut')
  assert.equal(cutCall?.id, 'NA1_999')
  assert.equal(cutCall?.offset, -14.5)
  assert.equal(db.pendingRecordings.length, 0)
  assert.equal(existsSync(spawnedFile), false)
  assert.ok(saved >= 2)
})
