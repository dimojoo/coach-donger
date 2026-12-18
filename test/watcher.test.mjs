import assert from 'node:assert/strict'
import fs, { link, lstat, mkdtemp, readFile, realpath, rmdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Watcher } from '../lib/watcher.mjs'

const hour = 3_600_000
const game = n => ({ id: 'NA1_' + n, queue: 'Ranked Solo/Duo', playedAt: 1_770_000_000_000 + n * hour })

async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'league-watcher-test-')))
  const files = new Set()
  t.after(async () => {
    for (const file of files) {
      await unlink(file).catch(e => { if (e.code !== 'ENOENT') throw e })
    }
    await rmdir(dir)
  })
  const env = {
    dir, now: Date.now(), calls: [], scans: 0, response: 'requested',
    snapshot: { phase: 'Lobby', player: { name: 'Example#TEST', puuid: 'local' }, replayDir: dir, games: [] },
    db: { settings: { auto: true, keep: 10 }, files: {}, matches: {},
      tracking: { requests: {}, attempts: [], managed: {}, retired: {} } }
  }
  t.mock.method(Date, 'now', () => env.now)
  env.file = n => {
    const file = join(dir, 'NA1-' + n + '.rofl')
    files.add(file)
    return file
  }
  // Seed accepted requests, then let the real watcher compute the file
  // fingerprints and claim only the entries it sees in the synthetic scan.
  env.seed = async (...numbers) => {
    for (const n of numbers) {
      await writeFile(env.file(n), 'replay-' + n)
      env.db.tracking.requests[game(n).id] = {
        dir, playedAt: game(n).playedAt, last: env.now, accepted: env.now, count: 1
      }
    }
  }
  function start() {
    const lib = {
      db: env.db,
      save() { env.saved = JSON.stringify(this.db) },
      async scan() {
        // Ignore all supplied paths, including the user's default replay path.
        env.scans++
        const current = {}
        for (const file of files) {
          const stat = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e })
          if (!stat?.isFile()) continue
          const id = /NA1-(\d+)\.rofl$/.exec(file)?.[1]
          if (!id) continue
          const match = game(+id)
          current[file] = { id: match.id, size: stat.size, mtimeMs: stat.mtimeMs }
          this.db.matches[match.id] ??= match
        }
        this.db.files = current
      }
    }
    env.watcher = new Watcher(lib, async () => {
      if (env.offline) throw Object.assign(new Error('offline'), { code: 'OFFLINE' })
      return {
        snapshot: async () => env.snapshot,
        async download(id) {
          env.calls.push(id)
          if (env.response instanceof Error) throw env.response
          return { state: env.response }
        }
      }
    })
  }
  env.restart = () => {
    env.db = JSON.parse(env.saved)
    start()
  }
  start()
  return env
}

test('manual saves stay unowned, and only an accepted download with a stable local file is claimed', async t => {
  const f = await fixture(t)
  const { tracking } = f.db
  f.snapshot.games = [game(3), game(2), game(1)]
  await writeFile(f.file(3), 'manual')
  f.response = 'downloaded'
  await f.watcher.tick()
  assert.deepEqual(f.calls, ['NA1_2'])
  await writeFile(f.file(2), 'already downloaded by League')
  f.response = 'requested'
  await f.watcher.tick()
  assert.deepEqual(f.calls, ['NA1_2', 'NA1_1'])
  assert.deepEqual(tracking.managed, {})
  await writeFile(f.file(1), 'requested')
  await f.watcher.tick()
  assert.deepEqual(Object.keys(tracking.managed), ['NA1_1'])
  assert.equal(tracking.managed.NA1_1.playedAt, game(1).playedAt)
  assert.equal(await readFile(f.file(3), 'utf8'), 'manual')
  assert.equal(await readFile(f.file(2), 'utf8'), 'already downloaded by League')
})

test('rotation keeps the latest ten by game date, preserves summaries and ignores a manual save', async t => {
  const f = await fixture(t)
  await writeFile(f.file(99), 'manual')
  await f.seed(4, 9, 11, 1, 6, 10, 5, 8, 2, 3, 7)
  await f.watcher.tick()
  const { managed, retired } = f.db.tracking
  assert.equal(Object.keys(managed).length, 10)
  assert.deepEqual(retired, { NA1_1: 'rotated' })
  assert.equal(f.db.files[f.file(1)], undefined)
  assert.equal(f.db.matches.NA1_1.id, 'NA1_1')
  assert.equal(JSON.parse(f.saved).matches.NA1_1.id, 'NA1_1')
  await assert.rejects(lstat(f.file(1)), { code: 'ENOENT' })
  for (let i = 2; i <= 11; i++) assert.equal(await readFile(f.file(i), 'utf8'), 'replay-' + i)
  assert.equal(await readFile(f.file(99), 'utf8'), 'manual')
  f.snapshot.games = [game(1)]
  await f.watcher.tick()
  assert.deepEqual(f.calls, [])
})

test('changed, replaced, hard-linked and redirected files are never removed on rotation', async t => {
  const f = await fixture(t)
  await f.seed(1, 2, 3, 4)
  await f.watcher.tick()
  await writeFile(f.file(1), 'edited-1')
  // Isolate content verification from timestamps in the first case.
  const { mtimeMs } = await lstat(f.file(1))
  f.db.tracking.managed.NA1_1.mtimeMs = mtimeMs
  await unlink(f.file(2))
  await writeFile(f.file(2), 'replacement')
  // Some Windows test runners disallow creating links. Only in that case,
  // supply equivalent stat results on the temporary fixture paths.
  const hard = f.file(3), symbolic = f.file(4)
  await writeFile(f.file(98), 'manual target')
  const denied = error => {
    if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error
    return false
  }
  const hardOK = await link(hard, f.file(97)).then(() => true, denied)
  await unlink(symbolic)
  const symbolicOK = await symlink(f.file(98), symbolic, 'file').then(() => true, denied)
  if (!hardOK || !symbolicOK) {
    t.diagnostic('Using synthetic link metadata where link creation is restricted.')
    if (!symbolicOK) await writeFile(symbolic, 'replay-4')
    const stat = fs.lstat, resolve = fs.realpath
    const mocks = [
      t.mock.method(fs, 'lstat', async file => {
        const info = await stat(file)
        if (!hardOK && file === hard) info.nlink = 2
        if (!symbolicOK && file === symbolic) {
          info.isSymbolicLink = () => true
          info.isFile = () => false
        }
        return info
      }),
      t.mock.method(fs, 'realpath', file => resolve(!symbolicOK && file === symbolic ? f.file(98) : file))
    ]
    syncBuiltinESMExports()
    t.after(() => {
      for (const method of mocks) method.mock.restore()
      syncBuiltinESMExports()
    })
  }
  await f.seed(5, 6, 7, 8, 9, 10, 11, 12, 13, 14)
  await f.watcher.tick()
  assert.equal(await readFile(f.file(1), 'utf8'), 'edited-1')
  assert.equal(await readFile(f.file(2), 'utf8'), 'replacement')
  assert.equal((await lstat(f.file(3))).nlink, 2)
  assert.ok((await lstat(f.file(4))).isSymbolicLink())
  assert.equal(await readFile(f.file(98), 'utf8'), 'manual target')
  for (let i = 1; i <= 4; i++) assert.equal(f.db.tracking.retired[game(i).id], 'protected')
})

test('while playing, no scan, download or rotation runs', async t => {
  const f = await fixture(t)
  f.snapshot = { phase: 'InProgress', player: null, games: [game(1)] }
  await f.watcher.tick()
  assert.equal(f.watcher.state.phase, 'InProgress')
  assert.equal(f.scans, 0)
  assert.deepEqual(f.calls, [])
})

test('a concurrent refresh is coalesced and backoff persists across restarts', async t => {
  const f = await fixture(t)
  f.snapshot.games = [game(1)]
  await Promise.all([f.watcher.poll(), f.watcher.poll()])
  assert.deepEqual(f.calls, ['NA1_1'])
  f.restart()
  f.now += 89_999
  await f.watcher.tick()
  assert.equal(f.calls.length, 1)
  f.now++
  await f.watcher.tick()
  assert.equal(f.calls.length, 2)
  f.restart()
  f.now += 299_999
  await f.watcher.tick()
  assert.equal(f.calls.length, 2)
  f.now++
  await f.watcher.tick()
  assert.equal(f.calls.length, 3)
})

test('the hourly limit persists, expires and excludes pending availability checks', async t => {
  const f = await fixture(t)
  f.snapshot.games = [game(1)]
  f.db.tracking.attempts = Array(10).fill(f.now)
  await f.watcher.tick()
  f.restart()
  f.now += hour - 1
  await f.watcher.tick()
  assert.deepEqual(f.calls, [])
  f.now++
  f.response = Object.assign(new Error('checking'), { code: 'PENDING' })
  await f.watcher.tick()
  assert.deepEqual(f.calls, ['NA1_1'])
  assert.deepEqual(f.db.tracking.attempts, [])
  f.response = 'requested'
  f.now += 15_000
  await f.watcher.tick()
  assert.deepEqual(f.db.tracking.attempts, [f.now])
})

test('offline scan expires stale requests without claiming a late manual save or pruning files', async t => {
  const f = await fixture(t)
  f.offline = true
  const old = f.now - 25 * hour
  f.db.tracking.requests.NA1_1 = { dir: f.dir, last: old, accepted: old, count: 1 }
  await writeFile(f.file(1), 'manual')
  await f.watcher.tick()
  assert.equal(f.watcher.state.connected, false)
  assert.equal(f.scans, 1)
  assert.deepEqual(f.db.tracking.requests, {})
  assert.deepEqual(f.db.tracking.managed, {})
  assert.equal(await readFile(f.file(1), 'utf8'), 'manual')
  assert.deepEqual(f.calls, [])
})

test('backfills older match history summaries while keeping replay downloads capped to latest keep games', async t => {
  const f = await fixture(t)
  const older = Array.from({ length: 15 }, (_, i) => game(20 - i))
  f.snapshot.games = older.slice(0, 10)
  const fetched = []
  const downloaded = []
  f.watcher.connect = async () => ({
    snapshot: async () => f.snapshot,
    fetchHistory: async () => older,
    fetchGame: async id => {
      fetched.push(id)
      return { id, playedAt: f.now, duration: 1800, queue: 'Ranked Solo/Duo', participants: [], hasTimeline: false, events: [], dated: true }
    },
    download: async id => {
      downloaded.push(id)
      return { state: 'requested' }
    }
  })
  await f.watcher.tick()
  // All 10 recent + up to 5 older games (within 8/tick cap) backfilled into db.matches
  assert.equal(Object.keys(f.db.matches).length, 15)
  assert.ok(f.db.matches.NA1_6)
  // Replay download only requested for the top recent game (never older than top 10)
  assert.deepEqual(downloaded, ['NA1_20'])
})

test('when auto download is off, syncs match history stats without downloading replays', async t => {
  const f = await fixture(t)
  f.db.settings.auto = false
  f.snapshot.games = [game(10), game(9)]
  const downloaded = []
  f.watcher.connect = async () => ({
    snapshot: async () => f.snapshot,
    fetchGame: async id => ({ id, playedAt: f.now, duration: 1800, queue: 'Ranked Solo/Duo', participants: [], hasTimeline: false, events: [], dated: true }),
    download: async id => {
      downloaded.push(id)
      return { state: 'requested' }
    }
  })
  await f.watcher.tick()
  assert.equal(f.watcher.state.connected, true)
  assert.ok(f.db.matches.NA1_10)
  assert.ok(f.db.matches.NA1_9)
  assert.deepEqual(downloaded, [])
})
