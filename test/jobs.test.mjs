import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { Jobs } from '../lib/jobs.mjs'

const id = 'NA1_123'
const analysis = { player: { id: 1 }, moments: [{ kind: 'opening' }], clips: [{ start: 0, end: 75 }] }
const mp4 = Buffer.from('000000146674797069736f6d0000000069736f6d', 'hex')
function request(body = mp4, type = 'video/mp4') {
  const req = Readable.from([body.subarray(0, 3), body.subarray(3)])
  req.headers = { 'content-type': type, 'content-length': String(body.length) }
  return req
}

async function fixture(t, runners, save = () => {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'coach-jobs-'))
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()))
    assert.match(path.basename(root), /^coach-jobs-[\w-]+$/)
    await rm(root, { recursive: true, force: true })
  })
  const db = { cuts: {}, reviews: {} }
  const media = []
  const jobs = new Jobs({ db, root, save, mediaFor: () => media, runners })
  return { jobs, root, db, media }
}

test('upload resolves before encoding finishes and replacement only unlinks prior generated clips', async t => {
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  let source, received, options
  const { jobs, root, db } = await fixture(t, {
    cut: async args => {
      options = args
      source = args.file
      received = await readFile(source)
      args.onProgress({ index: 1, total: 1, progress: 0.5 })
      started.resolve()
      await gate.promise
      const file = path.join(args.folder, 'review-test-01-0s.mp4')
      await writeFile(file, 'clip')
      return [{ start: 0, end: 75, file }]
    }
  })
  const old = path.join(root, 'clips-' + id + '-ABCD')
  await mkdir(old)
  const stale = path.join(old, 'review-test-01-0s.mp4')
  const manual = path.join(root, 'highlight.webm')
  await writeFile(stale, 'old clip')
  await writeFile(manual, 'keep')
  db.cuts[id] = [{ file: stale }, { file: manual }]
  const state = jobs.start({ kind: 'cut', id, analysis, req: request(), offset: -3 })
  assert.equal(state.status, 'running')
  assert.throws(() => jobs.start({}), { status: 409 })
  await jobs.uploaded
  await started.promise
  assert.equal(options.offset, -3)
  assert.deepEqual(received, mp4)
  assert.ok(Math.abs(state.progress - 0.6) < 0.001)
  assert.ok(existsSync(stale))
  gate.resolve()
  await jobs.done
  assert.equal(state.status, 'done')
  assert.equal(state.progress, 1)
  assert.equal(existsSync(source), false)
  assert.equal(existsSync(stale), false)
  assert.equal(await readFile(manual, 'utf8'), 'keep')
  assert.equal(await readFile(db.cuts[id][0].file, 'utf8'), 'clip')
})

test('bad headers, invalid bodies, and oversized uploads never reach the cutter', async t => {
  let runs = 0
  const { jobs, root } = await fixture(t, { cut: () => { runs++ } })
  const start = req => jobs.start({ kind: 'cut', id, analysis, req })
  const huge = request()
  huge.headers['content-length'] = String(13 * 1024 ** 3)
  assert.throws(() => start(huge), { status: 413 })
  assert.throws(() => start(request(mp4, 'text/html')), { status: 415 })
  for (const body of [Buffer.alloc(32), Buffer.alloc(2)]) {
    start(request(body))
    await jobs.uploaded
    assert.equal(jobs.state.status, 'error')
    assert.deepEqual(await readdir(root), [])
  }
  assert.equal(runs, 0)
})

test('failed save retains existing cuts and removes the new media and temporary input', async t => {
  const { jobs, db, root } = await fixture(t, {
    cut: async ({ folder }) => {
      const file = path.join(folder, 'review-new-01-0s.mp4')
      await writeFile(file, 'clip')
      return [{ file, start: 0, end: 75 }]
    }
  }, () => { throw new Error('C:\\private\\library.json') })
  const previous = db.cuts[id] = [{ file: 'manual.webm' }]
  jobs.start({ kind: 'cut', id, analysis, req: request() })
  await jobs.done
  assert.equal(jobs.state.status, 'error')
  assert.doesNotMatch(jobs.state.message, /private/)
  assert.equal(db.cuts[id], previous)
  assert.deepEqual(await readdir(root), [])
})

test('a cancelled upload releases the waiting handler and deletes the partial copy', async t => {
  const { jobs, root } = await fixture(t)
  const started = Promise.withResolvers()
  const req = new Readable({ read() { started.resolve() } })
  req.headers = { 'content-type': 'video/webm' }
  jobs.start({ kind: 'cut', id, analysis, req })
  await started.promise
  jobs.cancel()
  await jobs.uploaded
  assert.equal(jobs.state.status, 'error')
  assert.match(jobs.state.message, /cancel/i)
  assert.deepEqual(await readdir(root), [])
})

test('capture passes match identity, converts per-clip progress and respects cancellation', async t => {
  const started = Promise.withResolvers()
  const { jobs, db } = await fixture(t, {
    capture: args => {
      args.onProgress({ index: 2, total: 2, progress: 0.5 })
      started.resolve(args)
      return new Promise((_, reject) => args.signal.addEventListener('abort', () => reject(args.signal.reason)))
    }
  })
  const previous = db.cuts[id] = [{ file: 'old.webm' }]
  jobs.start({ kind: 'capture', id, analysis, duration: 1800 })
  const args = await started.promise
  assert.equal(args.matchId, id)
  assert.equal(args.duration, 1800)
  assert.equal(jobs.state.progress, 0.75)
  jobs.cancel()
  await jobs.done
  assert.equal(jobs.state.status, 'error')
  assert.match(jobs.state.message, /cancel/i)
  assert.equal(db.cuts[id], previous)
})

test('vision uses one chosen highlight or generated cuts, preserving player notes', async t => {
  const calls = []
  const ai = { model: 'fake-local', text: 'Review saved.', frames: 4 }
  const { jobs, media, db } = await fixture(t, {
    vision: async args => { calls.push(args); return ai }
  })
  const start = mediaKey => jobs.start({ kind: 'vision', id, analysis, mediaKey })
  const cut = { file: 'clip.mp4', start: 0, end: 75 }
  const highlight = { file: 'highlight.webm', start: null, end: null }
  db.cuts[id] = [cut]
  db.reviews[id] = { 1: { done: true }, 2: { notes: 'other' } }
  media.push({ ...cut, key: 'a' }, { ...highlight, key: 'b' })
  assert.throws(() => start('unknown'), /Select a highlight/)
  start('b')
  await jobs.done
  start()
  await jobs.done
  assert.deepEqual(calls.map(c => c.sources), [[highlight], [cut]])
  assert.deepEqual(db.reviews[id], { 1: { done: true, ai }, 2: { notes: 'other' } })
  assert.equal(jobs.state.status, 'done')
})

test('local filePath cuts directly from disk without copying or removing source video', async t => {
  const sourceDir = await mkdtemp(path.join(tmpdir(), 'coach-src-'))
  t.after(() => rm(sourceDir, { recursive: true, force: true }))
  const videoFile = path.join(sourceDir, 'recording.mp4')
  await writeFile(videoFile, mp4)
  let passedFile
  const { jobs, db } = await fixture(t, {
    cut: async args => {
      passedFile = args.file
      args.onProgress({ index: 1, total: 1, progress: 0.5 })
      const out = path.join(args.folder, 'review-local-01-0s.mp4')
      await writeFile(out, 'clip')
      return [{ start: 0, end: 75, file: out }]
    }
  })
  const state = jobs.start({ kind: 'cut', id, analysis, filePath: videoFile, offset: 5 })
  assert.equal(state.status, 'running')
  await jobs.done
  assert.equal(state.status, 'done')
  assert.equal(passedFile, videoFile)
  assert.equal(existsSync(videoFile), true)
  assert.equal(await readFile(db.cuts[id][0].file, 'utf8'), 'clip')
})

test('single-moment autoCapture pulls only the selected moment and merges with prior clips', async t => {
  const { jobs, root, db } = await fixture(t, {
    autoCapture: async args => {
      args.onStage('Locking camera on Riven…')
      const sub = await mkdtemp(path.join(args.folder, 'clip-1-'))
      const out = path.join(sub, '16-24_NA1-123_01.webm')
      await writeFile(out, 'new-moment')
      return args.clips.map(c => ({ ...c, file: out }))
    }
  })
  const priorDir = await mkdtemp(path.join(root, `clips-${id}-`))
  const priorSub = await mkdtemp(path.join(priorDir, 'clip-1-'))
  const priorClip = path.join(priorSub, '16-24_NA1-123_00.webm')
  await writeFile(priorClip, 'opening-clip')
  db.cuts[id] = [{ start: 0, end: 75, file: priorClip }]

  const fullAnalysis = {
    player: { id: 1, champion: 'Riven' },
    moments: [
      { id: 'm1', kind: 'opening', start: 0, end: 75 },
      { id: 'm2', kind: 'death', start: 210, end: 235 }
    ],
    clips: [{ start: 0, end: 75 }, { start: 210, end: 235 }]
  }

  jobs.start({ kind: 'autoCapture', id, analysis: fullAnalysis, duration: 1800, patch: '16.24', momentId: 'm2' })
  await jobs.done
  assert.equal(jobs.state.status, 'done')
  assert.equal(db.cuts[id].length, 2)
  assert.deepEqual(db.cuts[id].map(c => [c.start, c.end]), [[0, 75], [210, 235]])
  assert.equal(existsSync(priorClip), true)
})

test('pruneOldVods deletes VOD files older than the configured keep limit while preserving match reviews', async t => {
  const { jobs, root, db } = await fixture(t)
  db.settings = { keep: 2 }
  db.matches = {
    NA1_1: { id: 'NA1_1', playedAt: 1000 },
    NA1_2: { id: 'NA1_2', playedAt: 2000 },
    NA1_3: { id: 'NA1_3', playedAt: 3000 }
  }
  db.reviews = { NA1_1: { 1: { notes: 'keep my notes' } } }
  const files = {}
  for (const mid of ['NA1_1', 'NA1_2', 'NA1_3']) {
    const dir = await mkdtemp(path.join(root, `clips-${mid}-`))
    const f = path.join(dir, `review-${mid}-full.mp4`)
    await writeFile(f, 'video-data')
    files[mid] = f
    db.cuts[mid] = [{ file: f, start: 0, end: 1800, fullGame: true }]
  }

  const removed = await jobs.pruneOldVods()
  assert.equal(removed, 1)
  assert.equal(existsSync(files.NA1_1), false)
  assert.equal(db.cuts.NA1_1, undefined)
  assert.equal(existsSync(files.NA1_2), true)
  assert.equal(existsSync(files.NA1_3), true)
  assert.equal(db.reviews.NA1_1[1].notes, 'keep my notes')
})

test('vision job snapshots replay stills directly when no saved MP4 VOD exists for a past match', async t => {
  let snapshotCalled = 0
  let receivedFrames = null
  const ai = { model: 'Gemini · gemini-2.5-flash', text: '3:30 [WRONG] Overextended.', frames: 2 }
  const { jobs, db } = await fixture(t, {
    snapshotStills: async args => {
      snapshotCalled++
      assert.equal(args.matchId, id)
      return [
        { time: 205, kind: 'death', buffer: Buffer.from('f1') },
        { time: 210, kind: 'death', buffer: Buffer.from('f2') }
      ]
    },
    vision: async args => {
      receivedFrames = args.preCapturedFrames
      return ai
    }
  })

  const replayAnalysis = {
    ...analysis,
    duration: 1800,
    patch: '16.24',
    replay: { canOpen: true }
  }
  jobs.start({ kind: 'vision', id, analysis: replayAnalysis, duration: 1800, patch: '16.24' })
  await jobs.done
  assert.equal(jobs.state.status, 'done')
  assert.equal(snapshotCalled, 1)
  assert.equal(receivedFrames.length, 2)
  assert.equal(db.cuts[id], undefined)
  assert.deepEqual(db.reviews[id][1].ai, ai)
})

test('vision job uses clientFrames from embedded live replay without invoking snapshotStills or requiring MP4s', async t => {
  let snapshotCalled = 0
  let receivedFrames = null
  const ai = { model: 'Gemini · gemini-2.5-flash', text: '5:10 [RIGHT] Clean combo.', frames: 2 }
  const { jobs, db } = await fixture(t, {
    snapshotStills: async () => {
      snapshotCalled++
      return []
    },
    vision: async args => {
      receivedFrames = args.preCapturedFrames
      return ai
    }
  })

  jobs.start({
    kind: 'vision',
    id,
    analysis,
    duration: 1800,
    patch: '16.24',
    clientFrames: [
      { time: 310, kind: 'kill', buffer: Buffer.from('live-jpg-1') },
      { time: 455, kind: 'fight', buffer: Buffer.from('live-jpg-2') }
    ]
  })
  await jobs.done
  assert.equal(jobs.state.status, 'done')
  assert.equal(snapshotCalled, 0)
  assert.equal(receivedFrames.length, 2)
  assert.deepEqual(db.reviews[id][1].ai, ai)
})
