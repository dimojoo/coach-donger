import assert from 'node:assert/strict'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import zlib from 'node:zlib'
import { readRofl } from '../lib/rofl.mjs'

async function fixture(t, data, filename = 'NA1-123.rofl') {
  const dir = await mkdtemp(join(tmpdir(), 'rofl-test-'))
  const path = join(dir, filename)
  await writeFile(path, data)
  t.after(async () => {
    await unlink(path)
    await rmdir(dir)
  })
  return path
}

function scoreboard() {
  return Array.from({ length: 10 }, (_, i) => ({
    TEAM: i < 5 ? '100' : '200', WIN: i < 5 ? 'Win' : 'Fail',
    SKIN: 'Example' + i, TEAM_POSITION: 'TOP', RIOT_ID_GAME_NAME: 'Démo ' + i,
    RIOT_ID_TAG_LINE: 'ABC', PUUID: 'example-' + i,
    MINIONS_KILLED: '81', NEUTRAL_MINIONS_KILLED: '5', GOLD_EARNED: '5300',
    VISION_SCORE: '16', TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: '9200',
    CHAMPIONS_KILLED: i === 1 || i === 7 ? '1' : '0',
    NUM_DEATHS: [2, 5, 7].includes(i) ? '1' : '0', ASSISTS: i === 3 ? '1' : '0'
  }))
}

function replay(players = scoreboard(), compress = false) {
  const version = Buffer.from('16.7.123.456')
  const header = Buffer.alloc(15)
  header.write('RIOT')
  header.writeUInt16LE(2, 4)
  header[14] = version.length
  const metadata = Buffer.from(JSON.stringify({ gameLength: 1000500, statsJson: JSON.stringify(players) }))
  const end = Buffer.alloc(4)
  end.writeUInt32LE(metadata.length)

  // Synthetic ROFL2 stream. The first two deaths happen at the same time.
  // The last is an execution. Exercise both absolute and relative fields.
  const records = []
  let prevId = 0, prevOpcode = 0
  function record(id, opcode, delta = 0) {
    const n = opcode === 17 ? 3 : 37
    let block
    if (!records.length) {
      block = Buffer.alloc(15)
      block.writeFloatLE(500.25, 1)
      block.writeUInt32LE(n, 5)
      block.writeUInt16LE(opcode, 9)
      block.writeUInt32LE(0x40000048 + id, 11)
    } else {
      const same = opcode === prevOpcode
      block = Buffer.from([same ? 0xf0 : 0xb0, delta, n, ...same ? [] : [opcode, 0], id - prevId])
    }
    records.push(block, Buffer.alloc(n))
    prevId = id
    prevOpcode = opcode
  }
  record(8, 17)
  record(4, 17)
  record(2, 17)
  record(8, 35)
  record(3, 17)
  record(8, 17)
  record(3, 35)
  record(6, 17, 125)
  record(6, 35)
  const raw = Buffer.concat(records)
  const body = compress ? zlib.zstdCompressSync(raw) : raw
  const chunk = Buffer.alloc(17)
  chunk[8] = 1
  chunk.writeUInt32LE(raw.length, 9)
  if (compress) chunk.writeUInt32LE(body.length, 13)
  return Buffer.concat([header, version, chunk, body, Buffer.alloc(256), metadata, end])
}

const events = [
  { time: 500.25, killer: 2, victim: 8, assists: [4] },
  { time: 500.25, killer: 8, victim: 3, assists: [] },
  { time: 500.375, killer: 0, victim: 6, assists: [] }
]

test('ROFL2 reads real scoreboard field names, relative times, signed ID deltas and executions', async t => {
  const match = await readRofl(await fixture(t, replay()))
  assert.equal(match.id, 'NA1_123')
  assert.equal(match.patch, '16.7')
  assert.equal(match.duration, 1000.5)
  assert.equal(match.queue, 'Unknown')
  assert.equal(match.participants[1].name, 'Démo 1#ABC')
  assert.equal(match.participants[1].cs, 86)
  assert.equal(match.participants[1].damage, 9200)
  assert.equal(match.participants[1].vision, 16)
  assert.equal(match.participants[1].win, true)
  assert.equal(match.participants[7].win, false)
  assert.equal(match.hasTimeline, true)
  assert.deepEqual(match.events, events)
})

test('Zstandard game chunks produce the same timeline', { skip: !zlib.zstdCompressSync }, async t => {
  const match = await readRofl(await fixture(t, replay(scoreboard(), true)))
  assert.deepEqual(match.events, events)
})

test('a plausible but mismatched score stream never produces speculative events', async t => {
  const players = scoreboard()
  players[1].CHAMPIONS_KILLED = '0'
  players[3].CHAMPIONS_KILLED = '1'
  const match = await readRofl(await fixture(t, replay(players), 'renamed.rofl'))
  assert.match(match.id, /^LOCAL_\d+$/)
  assert.equal(match.participants[3].kills, 1)
  assert.equal(match.hasTimeline, false)
  assert.deepEqual(match.events, [])
})

test('invalid chunk bounds still permit the scoreboard but no events', async t => {
  const data = replay()
  data.writeUInt32LE(0xffffffff, 15 + data[14] + 9)
  const match = await readRofl(await fixture(t, data))
  assert.equal(match.hasTimeline, false)
  assert.equal(match.participants.length, 10)
})

test('invalid header and oversized metadata are rejected before decoding', async t => {
  const data = replay()
  data.writeUInt32LE(0xffffffff, data.length - 4)
  await assert.rejects(readRofl(await fixture(t, data)), /footer/)
  data[0] = 0
  await assert.rejects(readRofl(await fixture(t, data)), /ROFL2/)
})
