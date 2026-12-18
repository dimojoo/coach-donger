import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { AppUpdater, parseFeedSpec } from '../lib/updater.mjs'

test('parseFeedSpec supports GitHub repos, HTTPS generic feeds, localhost HTTP, and rejects insecure remote HTTP', () => {
  assert.deepEqual(parseFeedSpec(''), null)
  assert.deepEqual(parseFeedSpec('omid/league-of-legends-coach'), {
    provider: 'github',
    owner: 'omid',
    repo: 'league-of-legends-coach'
  })
  assert.deepEqual(parseFeedSpec('https://github.com/omid/league-of-legends-coach.git'), {
    provider: 'github',
    owner: 'omid',
    repo: 'league-of-legends-coach'
  })
  assert.deepEqual(parseFeedSpec('https://releases.example.com/lol-coach/'), {
    provider: 'generic',
    url: 'https://releases.example.com/lol-coach/'
  })
  assert.deepEqual(parseFeedSpec('http://127.0.0.1:8080/releases/'), {
    provider: 'generic',
    url: 'http://127.0.0.1:8080/releases/'
  })
  assert.throws(() => parseFeedSpec('http://releases.example.com/lol-coach/'), /HTTPS/)
  assert.throws(() => parseFeedSpec('not a url at all'), /valid HTTPS/)
})

test('AppUpdater handles unconfigured state, update check, download progress, and install lifecycle', async () => {
  const engine = new EventEmitter()
  let feedSet = null
  let installedArgs = null
  engine.autoDownload = false
  engine.setFeedURL = spec => { feedSet = spec }
  engine.checkForUpdates = async () => {
    engine.emit('checking-for-update')
    engine.emit('update-available', { version: '1.1.0', releaseNotes: '<p>Faster MP4 slicing</p>' })
  }
  engine.downloadUpdate = async () => {
    engine.emit('download-progress', { percent: 50, transferred: 500, total: 1000, bytesPerSecond: 250 })
    engine.emit('update-downloaded', { version: '1.1.0' })
  }
  engine.quitAndInstall = (...args) => { installedArgs = args }

  let beforeInstallCalled = false
  const updater = new AppUpdater({
    version: '1.0.0',
    isPackaged: true,
    config: { feedUrl: '', autoCheck: true, autoDownload: false },
    onBeforeInstall: async () => { beforeInstallCalled = true },
    autoUpdater: engine
  })

  // Unconfigured initially
  assert.equal(updater.state.status, 'unconfigured')
  await updater.checkForUpdates({ manual: true })
  assert.equal(updater.state.status, 'unconfigured')

  // Configure GitHub feed
  updater.configure({ feedUrl: 'https://github.com/omid/league-of-legends-coach', autoCheck: true, autoDownload: false })
  assert.equal(updater.state.status, 'idle')

  // Check for updates
  await updater.checkForUpdates({ manual: true })
  assert.deepEqual(feedSet, { provider: 'github', owner: 'omid', repo: 'league-of-legends-coach' })
  assert.equal(updater.state.status, 'available')
  assert.equal(updater.state.availableVersion, '1.1.0')
  assert.equal(updater.state.releaseNotes, 'Faster MP4 slicing')

  // Download update
  await updater.downloadUpdate()
  assert.equal(updater.state.status, 'downloaded')
  assert.equal(updater.state.progress, 1)

  // Install update
  await updater.installUpdate()
  assert.equal(beforeInstallCalled, true)
  assert.deepEqual(installedArgs, [false, true])
})

test('AppUpdater skips check cleanly in unpackaged dev mode', async () => {
  const updater = new AppUpdater({
    version: '1.0.0',
    isPackaged: false,
    config: { feedUrl: 'https://releases.example.com/lol-coach/', autoCheck: true, autoDownload: false }
  })
  await updater.checkForUpdates({ manual: true })
  assert.equal(updater.state.status, 'idle')
  assert.match(updater.state.message, /dev mode/i)
})
