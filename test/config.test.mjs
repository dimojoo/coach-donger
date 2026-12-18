import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { normalizeConfig, openConfig } from '../lib/config.mjs'
import {
  detectLeagueInstallDir,
  parseProductSettingsYaml,
  parseRiotClientInstalls,
  resolveLeagueInstallDir,
  setConfiguredLeaguePaths
} from '../lib/league-paths.mjs'

test('parseProductSettingsYaml extracts League install path on any drive', () => {
  const sample = 'locale_data:\n  default_locale: en_US\nproduct_install_full_path: "D:/Games/Riot Games/League of Legends"\n'
  assert.equal(parseProductSettingsYaml(sample), 'D:/Games/Riot Games/League of Legends')
})

test('parseRiotClientInstalls matches associated_client or rc_live for auto-launching League', () => {
  const json = JSON.stringify({
    associated_client: {
      'D:/Games/League of Legends/': 'D:/Games/Riot Client/RiotClientServices.exe'
    },
    rc_live: 'C:/Riot Games/Riot Client/RiotClientServices.exe'
  })
  assert.equal(parseRiotClientInstalls(json, 'D:/Games/League of Legends'), 'D:/Games/Riot Client/RiotClientServices.exe')
  assert.equal(parseRiotClientInstalls(json, 'E:/Other'), 'C:/Riot Games/Riot Client/RiotClientServices.exe')
})

test('detectLeagueInstallDir reads Riot metadata YAML from ProgramData', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-riotmeta-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const fakeLeague = path.join(dir, 'CustomDrive', 'League of Legends')
  const metaDir = path.join(dir, 'ProgramData', 'Riot Games', 'Metadata', 'league_of_legends.live')
  await mkdir(path.join(fakeLeague, 'Config'), { recursive: true })
  await mkdir(metaDir, { recursive: true })
  await writeFile(path.join(fakeLeague, 'Config', 'game.cfg'), '[General]\n', 'utf8')
  await writeFile(
    path.join(metaDir, 'league_of_legends.live.product_settings.yaml'),
    `product_install_full_path: "${fakeLeague.replace(/\\/g, '/')}"\n`,
    'utf8'
  )

  const found = detectLeagueInstallDir({ programData: path.join(dir, 'ProgramData'), drives: [] })
  assert.equal(path.resolve(found), path.resolve(fakeLeague))
})

test('resolveLeagueInstallDir prefers configured config.json path over auto-detect', () => {
  const prevEnv = process.env.LEAGUE_INSTALL_DIR
  delete process.env.LEAGUE_INSTALL_DIR
  try {
    setConfiguredLeaguePaths({ installDir: 'E:/MyGames/League of Legends' })
    assert.equal(resolveLeagueInstallDir(), 'E:/MyGames/League of Legends')
  } finally {
    setConfiguredLeaguePaths({ installDir: '' })
    if (prevEnv !== undefined) process.env.LEAGUE_INSTALL_DIR = prevEnv
  }
})

test('openConfig creates pretty config.json, migrates legacy db settings, and persists edits', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-config-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const db = {
    settings: { auto: false, keep: 5, autoRecord: true, deleteRawRecording: false, extraDirs: ['D:/Replays'] },
    ai: { provider: 'gemini', models: { gemini: 'gemini-2.5-pro' }, customUrl: '' }
  }

  const store = openConfig(dir, db)
  assert.ok(existsSync(store.configPath))
  assert.equal(store.config.league.autoDownloadReplays, false)
  assert.equal(store.config.league.replayLimit, 5)
  assert.equal(store.config.recording.deleteRawAfterSlicing, false)
  assert.equal(store.config.ai.provider, 'gemini')
  assert.equal(store.config.ai.models.gemini, 'gemini-2.5-pro')

  store.config.league.installDir = 'D:/Riot Games/League of Legends'
  store.config.recording.fps = 60
  store.syncToDb()
  store.save()

  const rawText = await readFile(store.configPath, 'utf8')
  assert.match(rawText, /"installDir": "D:\/Riot Games\/League of Legends"/)
  assert.equal(db.settings.recording.fps, 60)

  // Reloading reads saved config.json cleanly
  const reloaded = openConfig(dir, {})
  assert.equal(reloaded.config.league.installDir, 'D:/Riot Games/League of Legends')
  assert.equal(reloaded.config.recording.fps, 60)

  // Invalid values clamp safely
  const clamped = normalizeConfig({ recording: { fps: 999, maxWidth: 10 }, window: { width: 100 } })
  assert.equal(clamped.recording.fps, 60)
  assert.equal(clamped.recording.maxWidth, 640)
  assert.equal(clamped.window.width, 960)
})
