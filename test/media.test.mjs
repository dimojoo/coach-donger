import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, unlink, rmdir } from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import ffmpeg from 'ffmpeg-static'
import { probe, frame, contactSheet, cutHighlights } from '../lib/media.mjs'

const exec = args => execFileSync(process.env.FFMPEG_PATH || ffmpeg, [
  '-nostdin', '-loglevel', 'error', '-n', ...args
], { windowsHide: true })

// A tiny synthetic two-color video allows testing precise seeks and both
// offset directions without private gameplay or a checked-in binary.
async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'league media-'))
  const file = join(folder, 'local & test.mp4')
  t.after(async () => {
    for (const name of await readdir(folder)) await unlink(join(folder, name))
    await rmdir(folder)
  })
  exec(['-f', 'lavfi', '-i', 'color=red:size=320x180:rate=20:d=1',
    '-f', 'lavfi', '-i', 'color=blue:size=320x180:rate=20:d=1',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'libx264', file])
  return { folder, file }
}

function pixel(file) {
  return exec(['-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
}

test('probe reads MP4 dimensions and frame returns a 1280px JPEG', async t => {
  const { file } = await fixture(t)
  assert.deepEqual(await probe(file), { duration: 2, width: 320, height: 180 })
  const picture = await frame(file, 1.5)
  assert.equal(picture.readUInt16BE(0), 0xffd8)
  const marker = picture.indexOf(Buffer.from([0xff, 0xc0]))
  assert.ok(marker > 0)
  assert.equal(picture.readUInt16BE(marker + 7), 1280)
  await assert.rejects(frame(file, 10), /No frame/)
  await assert.rejects(frame(file, -1), /Invalid/)
})

test('clips track game time, account for offset, report progress and never replace files', async t => {
  const source = await fixture(t)
  const clips = [{ start: 0, end: 1 }, { start: 2, end: 3.5 }, { start: 3.6, end: 5 }]
  const updates = []
  const late = await cutHighlights({ ...source, offset: -0.5, clips, onProgress: u => updates.push(u) })
  assert.deepEqual(late.map(c => [c.start, c.end]), [[0.5, 1], [2, 2.5]])
  assert.ok(late.every(c => isAbsolute(c.file)))
  assert.equal((await probe(late[0].file)).duration, 0.5)
  assert.ok(pixel(late[0].file)[0] > 225)
  assert.ok(pixel(late[1].file)[2] > 225)
  assert.deepEqual(updates.at(-1), { index: 2, total: 2, progress: 1 })
  assert.ok(updates.every(({ progress }, i) => i === 0 || updates[i - 1].progress <= progress))
  const early = await cutHighlights({ ...source, offset: 1.5, clips, duration: 2 })
  assert.equal(early.length, 1)
  assert.equal(early[0].start, 0)
  assert.equal(early[0].end, 0.5)
  assert.ok(pixel(early[0].file)[2] > 225)
  assert.deepEqual(await cutHighlights({ ...source, offset: 8, clips }), [])
  assert.equal((await readdir(source.folder)).length, 4)
  assert.equal((await probe(source.file)).duration, 2)
})

test('cancellation rolls back only this export and remote inputs are rejected', async t => {
  const source = await fixture(t)
  const controller = new AbortController()
  const clips = [{ start: 0, end: 0.5 }, { start: 1, end: 1.5 }]
  await assert.rejects(cutHighlights({
    ...source, clips, signal: controller.signal,
    onProgress: ({ index }) => { if (index === 2) controller.abort() }
  }), { name: 'AbortError' })
  assert.equal((await readdir(source.folder)).length, 1)
  await assert.rejects(frame(source.file, 1, controller.signal), { name: 'AbortError' })
  await assert.rejects(probe('https://example.invalid/video.mp4'), /local/)
  await assert.rejects(probe('//host/share/file.webm'), /local/)
})

test('contactSheet stitches extracted JPEG frames into a tiled image and cleans staging files', async t => {
  const { folder, file } = await fixture(t)
  const f1 = await frame(file, 0.3)
  const f2 = await frame(file, 1.3)
  const f3 = await frame(file, 1.7)
  const out = join(folder, 'sheet.jpg')
  await contactSheet([f1, f2, f3], out)
  const names = await readdir(folder)
  assert.ok(names.includes('sheet.jpg'))
  assert.ok(!names.some(n => n.startsWith('sheet-')))
})
