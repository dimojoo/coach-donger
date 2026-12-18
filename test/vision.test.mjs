import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { humanizeAiText, prepareReviewPack, reviewVision, visionStatus } from '../lib/vision.mjs'

const model = 'gemma3:4b'
const local = { name: model, model, size: 3400000000 }
const show = { capabilities: ['completion', 'vision'] }
const answer = { message: { content: '  1:30 Check your spacing.  ' } }

function mockOllama(t, responses = {}) {
  const original = process.env.OLLAMA_MODEL
  delete process.env.OLLAMA_MODEL
  t.after(() => {
    if (original == null) delete process.env.OLLAMA_MODEL
    else process.env.OLLAMA_MODEL = original
  })
  const calls = []
  const fixtures = { '/api/tags': { models: [local] }, '/api/show': show, '/api/chat': answer, ...responses }
  t.mock.method(http, 'request', (options, respond) => {
    const req = new EventEmitter()
    req.end = data => {
      calls.push({ ...options, body: data ? JSON.parse(data) : undefined })
      const response = Readable.from([JSON.stringify(fixtures[options.path])])
      response.statusCode = responses.statusCode ?? 200
      respond(response)
    }
    return req
  })
  return calls
}

function mockMedia(duration) {
  const frames = []
  return {
    frames,
    probe: async () => ({ duration }),
    frame: async (file, position) => {
      frames.push({ file, position })
      return Buffer.from('mock-' + frames.length)
    }
  }
}

test('local model check rejects cloud tags, remote aliases and text-only models before reading media', async t => {
  for (const [name, responses, reason] of [
    ['remote tag', { '/api/tags': { models: [{ ...local, remote_host: 'https://example.invalid' }] } }, /Cloud/],
    ['remote alias', { '/api/show': { ...show, remote_model: 'other' } }, /Cloud/],
    ['text model', { '/api/show': { capabilities: ['completion'] } }, /vision/],
    ['missing', { '/api/tags': { models: [] } }, /ollama pull/],
    ['redirect', { statusCode: 302 }, /Start Ollama/]
  ]) {
    await t.test(name, async t => {
      const calls = mockOllama(t, responses)
      const io = mockMedia(5)
      await assert.rejects(reviewVision({ sources: [{ file: 'mock.mp4' }] }, io), reason)
      assert.equal(io.frames.length, 0)
      assert.ok(calls.every(c => c.path !== '/api/chat'))
    })
  }
})

test('cloud model names are refused without connecting', async t => {
  const calls = mockOllama(t)
  process.env.OLLAMA_MODEL = 'gemma3:4b-cloud'
  const status = await visionStatus()
  assert.equal(status.ready, false)
  assert.match(status.reason, /Cloud/)
  assert.equal(calls.length, 0)
})

test('caps the sample budget, prioritizes first death and uses cut-relative seeks', async t => {
  const calls = mockOllama(t)
  const io = mockMedia()
  const sources = [
    { file: 'private-open.mp4', start: 0, end: 300 },
    { file: 'private-death.mp4', start: 400, end: 430 },
    { file: 'private-other.mp4', start: 480, end: 530 },
    { file: 'private-fight.mp4', start: 900, end: 950 },
    { file: 'private-kill.mp4', start: 1200, end: 1240 }
  ]
  const moments = [
    { kind: 'opening', time: 0, end: 300 },
    { kind: 'death', time: 425, detail: 'Private annotation' },
    { kind: 'death', time: 500 },
    { kind: 'fight', time: 925 },
    { kind: 'kill', time: 1220 }
  ]
  const progress = []
  const result = await reviewVision({
    sources, moments, player: { name: 'PrivateName', puuid: 'privateID', champion: 'Ahri', kills: 9182 },
    onProgress: status => progress.push(status.progress)
  }, io)
  assert.deepEqual(result, { text: answer.message.content.trim(), model, frames: 12 })
  assert.deepEqual(calls.map(c => c.path), ['/api/tags', '/api/show', '/api/chat'])
  assert.ok(calls.every(c => c.hostname === '127.0.0.1' && c.port === 11434 && c.agent === false))
  assert.equal(io.frames.length, 12)
  assert.deepEqual(io.frames.slice(3, 6).map(f => f.position), [18, 24, 27])
  assert.ok(!io.frames.some(f => f.file === 'private-other.mp4'))
  const { body } = calls.at(-1)
  assert.equal(body.stream, false)
  assert.equal(body.messages[0].images.length, 12)
  assert.match(body.messages[0].content, /Ahri/)
  assert.match(body.messages[0].content, /7:04 near death/)
  assert.match(body.messages[0].content, /near fight/)
  assert.match(body.messages[0].content, /near kill/)
  assert.doesNotMatch(JSON.stringify(body), /private|9182/i)
  assert.equal(progress[0], 0)
  assert.equal(progress.at(-1), 1)
})

test('standalone highlights ignore game events and use relative timestamps', async t => {
  const calls = mockOllama(t)
  const io = mockMedia(0.88)
  const result = await reviewVision({
    sources: [{ file: 'saved.webm', start: null, end: null }],
    moments: [{ kind: 'death', time: 520 }]
  }, io)
  assert.equal(result.frames, 1)
  assert.equal(io.frames[0].position, 0.44)
  const prompt = calls.at(-1).body.messages[0].content
  assert.match(prompt, /relative to the start/)
  assert.doesNotMatch(prompt, /death/)
})

test('overlapping events share frames and cancellation prevents generation', async t => {
  const calls = mockOllama(t)
  const io = mockMedia()
  const input = {
    sources: [{ file: 'first.mp4', start: 400, end: 430 }, { file: 'second.mp4', start: 404, end: 428 }],
    moments: [{ kind: 'death', time: 415 }, { kind: 'kill', time: 414 }]
  }
  await reviewVision(input, io)
  const times = io.frames.map(f => f.position + (f.file === 'first.mp4' ? 400 : 404))
  assert.ok(times.every((time, i) => i === 0 || time - times[i - 1] >= 1.5))
  const controller = new AbortController()
  await assert.rejects(reviewVision({
    ...input, signal: controller.signal, onProgress: () => controller.abort()
  }, io), { name: 'AbortError' })
  assert.equal(calls.filter(c => c.path === '/api/chat').length, 1)
})

function mockHttps(t, handler) {
  const calls = []
  t.mock.method(https, 'request', (options, respond) => {
    const req = new EventEmitter()
    req.end = data => {
      const call = { ...options, body: data ? JSON.parse(data) : undefined }
      calls.push(call)
      const { status = 200, json = {} } = handler(call)
      const response = Readable.from([JSON.stringify(json)])
      response.statusCode = status
      respond(response)
    }
    return req
  })
  return calls
}

test('cloud providers require API keys and validate custom endpoints before reading media', async () => {
  const io = mockMedia(5)
  for (const provider of ['gemini', 'openai', 'anthropic']) {
    const status = await visionStatus(undefined, { provider })
    assert.equal(status.ready, false)
    assert.match(status.reason, /API key/i)
    await assert.rejects(reviewVision({ sources: [{ file: 'mock.mp4' }], config: { provider } }, io), /API key/i)
  }
  const insecure = await visionStatus(undefined, { provider: 'custom', baseUrl: 'http://remote.example/v1', apiKey: 'sk-1' })
  assert.equal(insecure.ready, false)
  assert.match(insecure.reason, /HTTPS/i)
  const localCustom = await visionStatus(undefined, { provider: 'custom', baseUrl: 'http://127.0.0.1:1234/v1' })
  assert.equal(localCustom.ready, true)
  assert.equal(io.frames.length, 0)
})

test('Gemini sends header auth, base64 inline_data and skips internal thought parts', async t => {
  const calls = mockHttps(t, () => ({
    json: {
      candidates: [{
        content: {
          parts: [
            { thought: true, text: 'Internal reasoning...' },
            { text: '  1:30 Hold the wave near river.  ' }
          ]
        }
      }]
    }
  }))
  const io = mockMedia(4)
  const result = await reviewVision({
    sources: [{ file: 'clip.mp4', start: 60, end: 120 }],
    moments: [{ kind: 'kill', time: 90 }],
    player: { champion: 'Ahri', role: 'MIDDLE' },
    config: { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'secret-gem-key' }
  }, io)
  assert.deepEqual(result, {
    text: '1:30 Hold the wave near river.',
    model: 'Gemini · gemini-2.5-flash',
    frames: 3
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].hostname, 'generativelanguage.googleapis.com')
  assert.equal(calls[0].path, '/v1beta/models/gemini-2.5-flash:generateContent')
  assert.equal(calls[0].headers['x-goog-api-key'], 'secret-gem-key')
  assert.doesNotMatch(calls[0].path, /secret-gem-key/)
  assert.equal(calls[0].body.contents[0].parts.length, 4)
  assert.equal(calls[0].body.contents[0].parts[1].inline_data.mime_type, 'image/jpeg')
})

test('OpenAI and Anthropic format multimodal payloads and handle reasoning models and auth errors', async t => {
  let mode = 'openai'
  const calls = mockHttps(t, call => {
    if (mode === 'unauthorized') return { status: 401, json: { error: { message: 'leaked sk-secret' } } }
    if (call.hostname === 'api.anthropic.com') {
      return { json: { content: [{ type: 'text', text: '  2:10 Ward pixel brush. ' }] } }
    }
    return { json: { choices: [{ message: { content: '  1:45 Track jungle start. ' } }] } }
  })
  const io = mockMedia(4)
  const sources = [{ file: 'clip.mp4', start: 90, end: 120 }]

  const oai = await reviewVision({
    sources,
    config: { provider: 'openai', model: 'o4-mini', apiKey: 'sk-oai-test' }
  }, io)
  assert.equal(oai.model, 'OpenAI · o4-mini')
  assert.equal(oai.text, '1:45 Track jungle start.')
  assert.equal(calls[0].headers.Authorization, 'Bearer sk-oai-test')
  assert.equal(calls[0].body.temperature, undefined)
  assert.equal(calls[0].body.max_completion_tokens, 1500)

  const claude = await reviewVision({
    sources,
    config: { provider: 'anthropic', model: 'claude-sonnet-4-0', apiKey: 'sk-ant-test' }
  }, io)
  assert.equal(claude.model, 'Claude · claude-sonnet-4-0')
  assert.equal(claude.text, '2:10 Ward pixel brush.')
  assert.equal(calls[1].headers['x-api-key'], 'sk-ant-test')
  assert.equal(calls[1].headers['anthropic-version'], '2023-06-01')

  mode = 'unauthorized'
  await assert.rejects(reviewVision({
    sources,
    config: { provider: 'custom', baseUrl: 'https://openrouter.ai/api/v1/', model: 'google/gemini-2.5-pro', apiKey: 'sk-secret' }
  }, io), err => {
    assert.match(err.message, /rejected the API key/)
    assert.doesNotMatch(err.message, /sk-secret/)
    return true
  })
  assert.equal(calls[2].path, '/api/v1/chat/completions')
})

test('subscription CLI providers stage isolated frames, pass read-only flags and clean up', async () => {
  const missingIo = { ...mockMedia(4), findCli: () => null }
  const missingStatus = await visionStatus(undefined, { provider: 'claude-cli' }, missingIo)
  assert.equal(missingStatus.ready, false)
  assert.match(missingStatus.reason, /claude login/i)
  await assert.rejects(reviewVision({
    sources: [{ file: 'clip.mp4', start: 60, end: 100 }],
    config: { provider: 'claude-cli' }
  }, missingIo), /claude login/i)
  assert.equal(missingIo.frames.length, 0)

  const runs = []
  let lastCwd
  const cliIo = {
    ...mockMedia(4),
    findCli: name => `/fake/bin/${name}`,
    runCli: async opts => {
      lastCwd = opts.cwd
      const files = await readdir(opts.cwd)
      runs.push({ ...opts, files })
      return '  1:20 Freeze wave near tower.  '
    }
  }
  const sources = [{ file: 'clip.mp4', start: 60, end: 100 }]
  const gem = await reviewVision({ sources, config: { provider: 'gemini-cli', model: 'auto' } }, cliIo)
  assert.equal(gem.model, 'Gemini Sub · auto')
  assert.equal(gem.text, '1:20 Freeze wave near tower.')
  assert.ok(runs[0].args.includes('--approval-mode'))
  assert.ok(!runs[0].args.includes('-m'))
  assert.match(runs[0].stdin, /@frame-01\.jpg/)
  assert.equal(existsSync(lastCwd), false)

  const codex = await reviewVision({ sources, config: { provider: 'codex-cli', model: 'gpt-5' } }, cliIo)
  assert.equal(codex.model, 'ChatGPT Sub · gpt-5')
  assert.ok(runs[1].args.includes('--image'))
  assert.ok(runs[1].args.includes('read-only'))

  const agy = await reviewVision({ sources, config: { provider: 'agy-cli', model: 'gemini-4-neon-high' } }, cliIo)
  assert.equal(agy.model, 'Antigravity · gemini-4-neon-high')
  assert.ok(runs[2].args.includes('--mode'))
  assert.ok(runs[2].args.includes('auto'))
  assert.ok(runs[2].args.includes('gemini-4-neon-high'))
  assert.ok(runs[2].args.includes('--dangerously-skip-permissions'))
  assert.match(runs[2].args.at(-1), /frame-01\.jpg/)
  assert.equal(runs[2].stdin, '')

  const quotaIo = {
    ...mockMedia(4),
    findCli: name => `/fake/bin/${name}`,
    runCli: async () => 'error: Individual quota reached. Resets in 20m.\nAGY_ERROR: {"error_code":429}'
  }
  await assert.rejects(
    reviewVision({ sources, config: { provider: 'agy-cli', model: 'gemini-4-carbon-medium' } }, quotaIo),
    /Individual quota reached/i
  )
})

test('prepareReviewPack creates a contact sheet and panel-mapped web chat prompt', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coach-pack-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let savedSheet
  const io = {
    ...mockMedia(4),
    contactSheet: async (buffers, dest) => {
      savedSheet = { count: buffers.length, dest }
    }
  }
  const pack = await prepareReviewPack({
    sources: [{ file: 'clip.mp4', start: 60, end: 120 }],
    moments: [{ kind: 'death', time: 90 }],
    player: { champion: 'Ahri', role: 'MIDDLE' },
    climbContext: 'Player rank trajectory: Platinum III · Climb target: Emerald+.',
    folder: dir,
    matchId: 'NA1_555'
  }, io)
  assert.equal(pack.frames, 3)
  assert.equal(savedSheet.count, 3)
  assert.ok(pack.sheetPath.endsWith('NA1_555-review-sheet.jpg'))
  assert.match(pack.prompt, /Panel 1:/)
  assert.match(pack.prompt, /2x2 contact sheet/)
  assert.match(pack.prompt, /Platinum III/)
})

test('reviewVision scales seek positions when actual MP4 clip duration is shorter than game-clock span', async t => {
  const calls = mockOllama(t)
  const io = mockMedia(48)
  const result = await reviewVision({
    sources: [{ file: 'opening-sped-up.mp4', start: 0, end: 300 }],
    moments: [{ kind: 'opening', time: 0, end: 300 }],
    player: { champion: 'Riven', role: 'TOP' }
  }, io)
  assert.equal(result.frames, 3)
  assert.equal(calls.at(-1).path, '/api/chat')
  // Original positions 90, 120, 150 out of 300s span scale proportionally into 48s clip
  assert.ok(io.frames.every(f => f.position >= 0 && f.position <= 47.75))
  assert.ok(Math.abs(io.frames[0].position - 14.4) < 0.05)
  assert.ok(Math.abs(io.frames[1].position - 19.2) < 0.05)
  assert.ok(Math.abs(io.frames[2].position - 24.0) < 0.05)
})

test('humanizeAiText removes frame and telemetry jargon and prompt instructs human coaching voice', async t => {
  const sample = '3:25 [WRONG] Pre-10 lane death: Frames 04–06 again show bot lane rather than top, and In Frame 07 you see the bounce; using the 3:26 full-map telemetry and the replay stills, fix your wave.'
  const clean = humanizeAiText(sample)
  assert.doesNotMatch(clean, /\bFrames?\s*0?\d/i)
  assert.doesNotMatch(clean, /\btelemetry\b/i)
  assert.doesNotMatch(clean, /\breplay stills\b/i)
  assert.match(clean, /These moments again show bot lane/)
  assert.match(clean, /At this timestamp you see the bounce/)
  assert.match(clean, /full-map state/)

  const calls = mockOllama(t)
  const io = mockMedia(300)
  await reviewVision({
    sources: [{ file: 'match.mp4', start: 0, end: 300 }],
    moments: [{ kind: 'opening', time: 0, end: 300 }],
    player: { champion: 'Riven', role: 'TOP' }
  }, io)
  const sentPrompt = calls.at(-1).body.messages[0].content
  assert.match(sentPrompt, /HUMAN COACHING VOICE \(STRICT\)/)
  assert.match(sentPrompt, /NEVER mention "Frame 04", "Frames 04–06"/)
  assert.doesNotMatch(sentPrompt, /FIRST 3 WAVES PRIORITY/)
})

test('ARAM AI prompt uses casual brawl recap persona ([HIGHLIGHT], [LIMIT TEST], [RESET]) and drops ranked climb lectures', async t => {
  const calls = mockOllama(t)
  const io = mockMedia(300)
  await reviewVision({
    sources: [{ file: 'aram.mp4', start: 0, end: 300 }],
    moments: [
      { kind: 'death', time: 60 },
      { kind: 'fight', time: 140, involved: true, killCount: 7 },
      { kind: 'fight', time: 210, involved: true, killCount: 3 }
    ],
    queue: 'ARAM: Mayhem',
    player: { champion: 'Riven', role: '' },
    climbContext: 'Should be ignored on ARAM'
  }, io)
  const aramPrompt = calls.at(-1).body.messages[0].content
  assert.match(aramPrompt, /NOT a sweaty Ranked climb lecture/)
  assert.match(aramPrompt, /\[HIGHLIGHT\]/)
  assert.match(aramPrompt, /\[LIMIT TEST\]/)
  assert.match(aramPrompt, /\[RESET\]/)
  assert.match(aramPrompt, /ARAM: Mayhem augments/)
  assert.doesNotMatch(aramPrompt, /WAVE STATE & LOW-LEVEL LANING MICRO/)
  assert.doesNotMatch(aramPrompt, /Should be ignored on ARAM/)
})

test('cloud AI requires explicit cloudConsent before sending selected frames, while local custom endpoints remain exempt', async t => {
  const io = mockMedia(5)
  const blockedCloud = await visionStatus(undefined, {
    provider: 'gemini',
    apiKey: 'AIzaSyFakeKey123',
    cloudConsent: false
  })
  assert.equal(blockedCloud.ready, false)
  assert.equal(blockedCloud.needsConsent, true)
  assert.match(blockedCloud.reason, /Cloud AI consent/i)
  await assert.rejects(
    reviewVision({
      preCapturedFrames: [{ time: 90, kind: 'fight', buffer: Buffer.from('jpg') }],
      config: { provider: 'gemini', apiKey: 'AIzaSyFakeKey123', cloudConsent: false }
    }, io),
    /Cloud AI consent/i
  )

  const localCustom = await visionStatus(undefined, {
    provider: 'custom',
    baseUrl: 'http://127.0.0.1:1234/v1',
    cloudConsent: false
  })
  assert.equal(localCustom.ready, true)

  const remoteCustomNoConsent = await visionStatus(undefined, {
    provider: 'custom',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: 'sk-or-123',
    cloudConsent: false
  })
  assert.equal(remoteCustomNoConsent.ready, false)
  assert.equal(remoteCustomNoConsent.needsConsent, true)

  // Pre-captured replay frames work directly without any MP4/WebM video file
  mockHttps(t, () => ({
    json: {
      candidates: [{ content: { parts: [{ text: '1:30 [RIGHT] Clean trade: Nice spacing.' }] } }]
    }
  }))
  const res = await reviewVision({
    preCapturedFrames: [
      { time: 90, kind: 'kill', buffer: Buffer.from('jpeg-1') },
      { time: 185, kind: 'fight', buffer: Buffer.from('jpeg-2') }
    ],
    player: { champion: 'Riven', role: 'TOP' },
    config: { provider: 'gemini', apiKey: 'AIzaSyFakeKey123', cloudConsent: true }
  }, io)
  assert.equal(res.frames, 2)
  assert.equal(io.frames.length, 0)
  assert.match(res.text, /1:30 \[RIGHT\]/)
})
