import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import https from 'node:https'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { recordHighlights, replayStatus } from '../lib/record.mjs'

const initial = { time: 62, length: 1800, paused: true, speed: 2 }
const clips = [{ start: 60, end: 70 }]

async function fixture(t) {
  const root = path.resolve(tmpdir())
  const folder = await mkdtemp(path.join(root, 'league-replay-test-'))
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(folder)), root)
    assert.match(path.basename(folder), /^league-replay-test-[\w-]+$/)
    await rm(folder, { recursive: true, force: true })
  })
  const state = { playback: { ...initial }, recording: { recording: false }, calls: [], status: 200 }
  t.mock.method(https, 'request', (options, reply) => {
    const request = new EventEmitter()
    request.end = async payload => {
      try {
        const body = payload && JSON.parse(payload)
        const resource = options.path.split('/').at(-1)
        state.calls.push({ ...options, body })
        if (state.fail) throw new Error('private details of transport failure')
        if (body) Object.assign(state[resource], body)
        if (resource === 'recording' && !body && state.recording.recording) await state.poll?.()
        const result = Readable.from([JSON.stringify(state[resource])])
        result.statusCode = state.status
        reply(result)
      } catch (error) { request.emit('error', error) }
    }
    return request
  })
  return { state, folder, posts: () => state.calls.filter(call => call.method === 'POST') }
}

test('status checks only the local replay API and handles an unavailable client safely', async t => {
  const { state, posts } = await fixture(t)
  assert.deepEqual(await replayStatus(), { ready: true, duration: 1800, time: 62 })
  state.fail = true
  const failure = await replayStatus()
  assert.equal(failure.ready, false)
  assert.match(failure.reason, /EnableReplayApi=1/)
  assert.doesNotMatch(failure.reason, /private details/)
  state.fail = false
  state.status = 302
  assert.equal((await replayStatus()).ready, false)
  assert.equal(posts().length, 0)
  assert.ok(state.calls.every(c => c.hostname === '127.0.0.1' && c.port === 2999 && !c.agent))
})

test('busy, mismatched and invalid captures cannot modify playback or start recording', async t => {
  const { folder, state, posts } = await fixture(t)
  state.recording.recording = true
  assert.equal((await replayStatus()).ready, false)
  await assert.rejects(recordHighlights({ clips, folder }), /already in progress/)
  state.recording.recording = false
  await assert.rejects(recordHighlights({ clips, folder, duration: 1900 }), /differs/)
  await assert.rejects(recordHighlights({ clips: [{ start: 10, end: 5 }], folder }), /outside/)
  await assert.rejects(recordHighlights({ clips, folder: 'relative' }), /absolute/)
  await assert.rejects(recordHighlights({ clips, folder, signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(posts().length, 0)
})

test('merged windows use fresh output directories, report progress and restore playback', async t => {
  const { folder, state, posts } = await fixture(t)
  const sentinel = path.join(folder, 'clip.webm')
  await writeFile(sentinel, 'existing')
  state.poll = async () => {
    const r = state.recording
    r.currentTime = r.endTime
    r.recording = false
    r.path = path.join(r.path, 'clip.webm')
    await writeFile(r.path, Buffer.from('1a45dfa30000', 'hex'), { flag: 'wx' })
  }
  const progress = []
  const results = await recordHighlights({
    clips: [...clips, { start: 1780, end: 1802 }, { start: 50, end: 65 }], duration: 1802,
    folder, onProgress: event => progress.push(event)
  })
  assert.deepEqual(results.map(({ start, end }) => [start, end]), [[50, 70], [1780, 1800]])
  assert.notEqual(results[0].file, results[1].file)
  assert.ok(results.every(({ file }) => path.dirname(path.dirname(file)) === folder))
  assert.equal(await readFile(sentinel, 'utf8'), 'existing')
  assert.deepEqual(progress.at(-1), { index: 2, total: 2, progress: 1 })
  const captures = posts().filter(c => c.body.recording)
  assert.equal(captures.length, 2)
  assert.equal(captures[0].body.codec, 'webm')
  assert.equal(captures[0].body.startTime, 50)
  assert.equal(captures[0].body.endTime, 70)
  assert.deepEqual(state.playback, initial)
})

test('cancellation stops only this job and blocks concurrent capture requests', async t => {
  const { state, folder, posts } = await fixture(t)
  const stop = new AbortController()
  state.poll = () => { state.recording.currentTime = 65 }
  const job = recordHighlights({
    clips, folder, signal: stop.signal,
    onProgress: ({ progress }) => { if (progress === 0.5) stop.abort() }
  })
  await assert.rejects(recordHighlights({ clips, folder }), /already in progress/)
  await assert.rejects(job, { name: 'AbortError' })
  assert.equal(posts().filter(c => c.body.recording === false).length, 1)
  assert.deepEqual(state.playback, initial)
})

test('a change to another output path never cancels the unrelated recording', async t => {
  const { state, folder, posts } = await fixture(t)
  state.poll = () => { state.recording.path = path.join(folder, 'other.webm') }
  await assert.rejects(recordHighlights({ clips, folder }), /Another recording/)
  assert.equal(posts().length, 2)
  assert.equal(state.recording.recording, true)
})

test('a League-generated filename can detect the wrong match even at the same duration', async t => {
  const { state, folder } = await fixture(t)
  state.poll = () => {
    state.recording.path = path.join(state.recording.path, '16-7_NA1-99999_01.webm')
    state.poll = null
  }
  await assert.rejects(recordHighlights({ clips, folder, matchId: 'NA1_123', duration: 1800 }), /different match/)
  assert.equal(state.recording.recording, false)
  assert.deepEqual(state.playback, initial)
})
