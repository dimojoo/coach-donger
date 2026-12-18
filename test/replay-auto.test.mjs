import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  applyBackgroundReplayCfg,
  autoRecordHighlights,
  captureReplayReviewStills,
  ensureLeagueClientReady,
  ensureReplayApiEnabled,
  focusPlayerCamera,
  getReplayPlayback,
  openReplayForMatch,
  readInstalledPatch,
  recoverGameCfgBackup,
  setReplayCamera,
  setReplayPlayback,
  waitForSeekAndFocus
} from '../lib/replay-auto.mjs'

test('ensureReplayApiEnabled enables EnableReplayApi=1 while preserving CRLF and CfgVersion', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-cfg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cfgDir = path.join(dir, 'Config')
  await mkdir(cfgDir, { recursive: true })
  const cfgFile = path.join(cfgDir, 'game.cfg')
  await writeFile(cfgFile, '[General]\r\nEnableReplayApi=0\r\nCfgVersion=16.24.846.9498\r\nWidth=5120\r\n', 'utf8')

  assert.equal(readInstalledPatch(dir), '16.24')
  const res = await ensureReplayApiEnabled(dir)
  assert.equal(res.updated, true)
  const updated = await readFile(cfgFile, 'utf8')
  assert.match(updated, /EnableReplayApi=1\r\n/)
  assert.match(updated, /Width=5120\r\n/)
  const second = await ensureReplayApiEnabled(dir)
  assert.equal(second.updated, false)
})

test('applyBackgroundReplayCfg switches to 1280x720 windowed and restores exact fullscreen settings', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-bgcfg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cfgDir = path.join(dir, 'Config')
  await mkdir(cfgDir, { recursive: true })
  const cfgFile = path.join(cfgDir, 'game.cfg')
  const original = '[General]\r\nEnableReplayApi=1\r\nHeight=1440\r\nWidth=5120\r\nWindowMode=0\r\n[HUD]\r\nWidth=100\r\n'
  await writeFile(cfgFile, original, 'utf8')

  const bg = await applyBackgroundReplayCfg(dir)
  assert.equal(bg.applied, true)
  assert.equal(existsSync(cfgFile + '.coach-bak'), true)

  const during = await readFile(cfgFile, 'utf8')
  assert.match(during, /WindowMode=1\r\n/)
  assert.match(during, /Width=1280\r\n/)
  assert.match(during, /Height=720\r\n/)
  // Must not alter other sections
  assert.match(during, /\[HUD\]\r\nWidth=100\r\n/)

  await bg.restore()
  assert.equal(existsSync(cfgFile + '.coach-bak'), false)
  assert.equal(await readFile(cfgFile, 'utf8'), original)
})

test('recoverGameCfgBackup restores leftover backup after an interrupted conversion', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-recover-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cfgDir = path.join(dir, 'Config')
  await mkdir(cfgDir, { recursive: true })
  const cfgFile = path.join(cfgDir, 'game.cfg')
  const original = '[General]\r\nEnableReplayApi=1\r\nWidth=5120\r\nHeight=1440\r\nWindowMode=0\r\n'
  await writeFile(cfgFile, '[General]\r\nWindowMode=1\r\nWidth=1280\r\nHeight=720\r\n', 'utf8')
  await writeFile(cfgFile + '.coach-bak', original, 'utf8')

  const recovered = await recoverGameCfgBackup(dir)
  assert.equal(recovered, true)
  assert.equal(existsSync(cfgFile + '.coach-bak'), false)
  assert.equal(await readFile(cfgFile, 'utf8'), original)
})

test('openReplayForMatch rejects older patch replays before launching League', async () => {
  let launched = false
  await assert.rejects(openReplayForMatch({
    matchId: 'NA1_100',
    duration: 1800,
    patch: '16.2',
    player: { champion: 'Riven' },
    deps: {
      replayStatus: async () => ({ ready: false, reason: 'closed' }),
      readInstalledPatch: () => '16.24',
      connectClient: async () => ({ launchReplay: async () => { launched = true } })
    }
  }), /Patch 16\.2.*Patch 16\.24/)
  assert.equal(launched, false)
})

test('autoRecordHighlights launches in background windowed mode, tucks window, records, closes and restores config', async () => {
  const stages = []
  let polls = 0
  let launchedId = null
  let focused = null
  let recordedArgs = null
  let tucked = 0
  let closed = false
  let restored = false

  const out = await autoRecordHighlights({
    matchId: 'NA1_5700557265',
    duration: 2111,
    patch: '16.24',
    player: { champion: 'Riven', team: 100 },
    clips: [{ start: 110, end: 132 }],
    folder: path.resolve(tmpdir()),
    onStage: s => stages.push(s),
    deps: {
      readInstalledPatch: () => '16.24',
      applyBackgroundReplayCfg: async () => ({
        applied: true,
        restore: async () => { restored = true }
      }),
      tuckReplayWindow: async () => { tucked++; return true },
      closeReplay: async () => { closed = true; return true },
      replayStatus: async () => {
        polls++
        return polls === 1 ? { ready: false } : { ready: true, duration: 2111, time: 5 }
      },
      connectClient: async () => ({
        launchReplay: async id => { launchedId = id }
      }),
      focusPlayerCamera: async p => { focused = p.champion; return true },
      recordHighlights: async args => {
        recordedArgs = args
        return [{ start: 110, end: 132, file: 'clip.webm' }]
      },
      toMp4: async () => {}
    }
  })

  assert.equal(launchedId, 'NA1_5700557265')
  assert.equal(focused, 'Riven')
  assert.equal(recordedArgs.matchId, 'NA1_5700557265')
  assert.equal(out.length, 1)
  assert.ok(tucked >= 1)
  assert.equal(closed, true)
  assert.equal(restored, true)
  assert.ok(stages.some(s => /Opening replay/.test(s)))
})

test('ensureLeagueClientReady auto-launches League when offline and waits until signed-in ready', async () => {
  const stages = []
  let clientLaunched = 0
  let connectAttempts = 0

  const client = await ensureLeagueClientReady({
    installDir: 'C:/Riot Games/League of Legends',
    onStage: s => stages.push(s),
    pollMs: 20,
    timeoutMs: 2000,
    deps: {
      launchLeagueClient: () => { clientLaunched++; return true },
      connectClient: async () => {
        connectAttempts++
        if (connectAttempts < 3) {
          throw Object.assign(new Error('offline'), { code: 'OFFLINE' })
        }
        return {
          ready: async () => {
            if (connectAttempts === 3) throw new Error('booting')
            return 'None'
          },
          launchReplay: async () => {}
        }
      }
    }
  })

  assert.ok(client)
  assert.equal(clientLaunched, 1)
  assert.ok(connectAttempts >= 4)
  assert.ok(stages.some(s => /Launching League of Legends client automatically/i.test(s)))
})

test('captureReplayReviewStills grabs selected micro-burst stills directly from replay without encoding MP4 video', async () => {
  let recordedClips = null
  let mp4Calls = 0
  let frameExtractions = 0

  const frames = await captureReplayReviewStills({
    matchId: 'NA1_5700557265',
    duration: 1800,
    patch: '16.24',
    player: { champion: 'Riven', team: 100 },
    moments: [
      { kind: 'death', time: 210 },
      { kind: 'fight', time: 740, involved: true }
    ],
    deps: {
      readInstalledPatch: () => '16.24',
      applyBackgroundReplayCfg: async () => ({ applied: true, restore: async () => {} }),
      tuckReplayWindow: async () => true,
      closeReplay: async () => true,
      replayStatus: async () => ({ ready: true, duration: 1800, time: 0 }),
      focusPlayerCamera: async () => true,
      recordHighlights: async args => {
        recordedClips = args.clips
        return args.clips.map((c, idx) => ({ ...c, file: `micro-${idx}.webm` }))
      },
      toMp4: async () => { mp4Calls++ },
      frame: async (_file, pos) => {
        frameExtractions++
        return Buffer.from(`still-${Math.round(pos)}`)
      }
    }
  })

  assert.equal(mp4Calls, 0)
  assert.ok(Array.isArray(recordedClips) && recordedClips.length === 2)
  // Total recorded replay window across both moments is only ~20s instead of 1800s full video
  const totalSec = recordedClips.reduce((s, c) => s + (c.end - c.start), 0)
  assert.ok(totalSec < 30)
  assert.equal(frames.length, 6)
  assert.equal(frameExtractions, 6)
  assert.ok(frames.every(f => Buffer.isBuffer(f.buffer) && Number.isFinite(f.time)))
})

test('live embedded replay controls query playback, clamp seek/speed, switch camera, and keep game.cfg audio configurable', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-embcfg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cfgDir = path.join(dir, 'Config')
  await mkdir(cfgDir, { recursive: true })
  const cfgFile = path.join(cfgDir, 'game.cfg')
  const original = '[General]\r\nEnableReplayApi=1\r\nWidth=2560\r\nHeight=1440\r\nWindowMode=0\r\n[Volume]\r\nMasterMute=0\r\nMasterVolume=0.5000\r\n'
  await writeFile(cfgFile, original, 'utf8')

  const bg = await applyBackgroundReplayCfg(dir, { muteInCfg: false })
  const during = await readFile(cfgFile, 'utf8')
  assert.match(during, /WindowMode=1\r\n/)
  assert.match(during, /MasterMute=0\r\n/)
  await bg.restore()
  assert.equal(await readFile(cfgFile, 'utf8'), original)

  const sent = []
  const mockApi = async (endpoint, body) => {
    sent.push({ endpoint, body })
    if (!body) return { time: 420, length: 1800, paused: false, speed: 1, seeking: false }
    return { ...body, seeking: false }
  }

  const state = await getReplayPlayback(undefined, { replayApi: mockApi })
  assert.equal(state.time, 420)
  assert.equal(state.length, 1800)

  const updated = await setReplayPlayback({ time: 9999, length: 1800, speed: 16, paused: true }, undefined, { replayApi: mockApi })
  assert.equal(updated.time, 1800)
  assert.equal(updated.speed, 8)
  assert.equal(updated.paused, true)

  let focusedChamp = ''
  await setReplayCamera({ player: { champion: 'Riven' }, cameraAttached: true }, undefined, {
    focusPlayerCamera: async p => { focusedChamp = p.champion; return true }
  })
  assert.equal(focusedChamp, 'Riven')

  let tuckBehindCalled = false
  await openReplayForMatch({
    matchId: 'NA1_5700557265',
    duration: 1800,
    patch: '16.24',
    player: { champion: 'Riven' },
    background: true,
    muteInCfg: false,
    tuckOffscreen: false,
    tuckBehind: true,
    deps: {
      installDir: dir,
      readInstalledPatch: () => '16.24',
      applyBackgroundReplayCfg: async () => ({ applied: true, restore: async () => {} }),
      tuckReplayBehind: async () => { tuckBehindCalled = true; return true },
      tuckReplayWindow: async () => { throw new Error('Should not tuck offscreen when tuckBehind=true') },
      setLeagueAudioMuted: async () => true,
      replayStatus: (() => {
        let n = 0
        return async () => (++n === 1 ? { ready: false } : { ready: true, duration: 1800, time: 0 })
      })(),
      connectClient: async () => ({ launchReplay: async () => {} }),
      focusPlayerCamera: async () => true
    }
  })
  assert.equal(tuckBehindCalled, true)
})

test('focusPlayerCamera strips #TAG from Riot ID so Replay API locks camera instead of reverting to Directed mode, and re-locks after seek', async () => {
  const attempted = []
  let seekedTo = null
  let isSeeking = true
  let attached = false
  let selected = ''

  const mockApi = async (endpoint, body) => {
    if (endpoint === '/liveclientdata/playerlist') {
      return [
        {
          championName: 'Riven',
          riotIdGameName: 'E R1 Auto W Q',
          riotIdTagLine: 'R2Q3',
          riotId: 'E R1 Auto W Q#R2Q3',
          summonerName: 'E R1 Auto W Q#R2Q3',
          team: 'ORDER'
        }
      ]
    }
    if (endpoint === '/replay/render') {
      if (body?.selectionName) {
        attempted.push(body.selectionName)
        if (body.selectionName.includes('#')) {
          selected = ''
          attached = false
        } else {
          selected = body.selectionName
          attached = true
        }
      }
      return { selectionName: selected, cameraAttached: attached }
    }
    if (endpoint === '/replay/playback') {
      if (body?.time != null) {
        seekedTo = body.time
        selected = ''
        attached = false
        isSeeking = true
        return { time: 0, seeking: true }
      }
      const wasSeeking = isSeeking
      isSeeking = false
      return { time: wasSeeking ? 100 : seekedTo, seeking: wasSeeking }
    }
    return {}
  }

  const ok = await focusPlayerCamera({ champion: 'Riven', name: 'E R1 Auto W Q#R2Q3', team: 100 }, undefined, { replayApi: mockApi })
  assert.equal(ok, true)
  assert.equal(attempted[0], 'E R1 Auto W Q')
  assert.equal(selected, 'E R1 Auto W Q')
  assert.equal(attached, true)

  // Simulate a seek resetting cameraAttached to false, then verify waitForSeekAndFocus restores lock
  await mockApi('/replay/playback', { time: 256 })
  assert.equal(attached, false)
  const relocked = await waitForSeekAndFocus({ champion: 'Riven', name: 'E R1 Auto W Q#R2Q3', team: 100 }, 256, undefined, { replayApi: mockApi })
  assert.equal(relocked, true)
  assert.equal(attached, true)
  assert.equal(selected, 'E R1 Auto W Q')
})

test('openReplayForMatch automatically closes a leftover replay from a different match before opening the requested match', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-stale-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cfgDir = path.join(dir, 'Config')
  await mkdir(cfgDir, { recursive: true })
  await writeFile(path.join(cfgDir, 'game.cfg'), '[General]\r\nEnableReplayApi=1\r\n', 'utf8')

  let closedOld = 0
  let launchedId = null
  let statusCalls = 0

  const res = await openReplayForMatch({
    matchId: 'NA1_5700557265',
    duration: 1800,
    patch: '16.24',
    player: { champion: 'Riven' },
    background: true,
    tuckBehind: true,
    deps: {
      installDir: dir,
      readInstalledPatch: () => '16.24',
      applyBackgroundReplayCfg: async () => ({ applied: true, restore: async () => {} }),
      tuckReplayBehind: async () => true,
      setLeagueAudioMuted: async () => true,
      closeReplay: async ({ forceReplay }) => {
        assert.equal(forceReplay, false)
        closedOld++
        return true
      },
      replayStatus: async () => {
        statusCalls++
        if (statusCalls === 1) return { ready: true, duration: 900, time: 100 }
        return { ready: true, duration: 1800, time: 0 }
      },
      connectClient: async () => ({
        launchReplay: async id => { launchedId = id }
      }),
      focusPlayerCamera: async () => true
    }
  })

  assert.equal(closedOld, 1)
  assert.equal(launchedId, 'NA1_5700557265')
  assert.equal(res.launchedByUs, true)
})
