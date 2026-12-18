import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMatch, fetchTimeline, syncSeason, RiotError } from '../lib/riot.mjs';

const example = { riotId: 'Some Player#XYZ', platform: 'NA1', from: '2025-01-01' };
const game = matchId => ({ metadata: { matchId }, info: { participants: [] } });
const timeline = matchId => ({ metadata: { matchId }, info: { frames: [] } });

// Keep all calls offline, with distinct simulated time windows for rate limiting.
let epoch = Date.UTC(2026, 0, 1);
function stub(t, ...responses) {
  const env = process.env;
  process.env = { RIOT_API_KEY: 'test-token' };
  t.after(() => { process.env = env; });
  const clock = { now: epoch += 180_000 };
  t.mock.method(Date, 'now', () => clock.now);
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    urls.push({ url: new URL(url), options });
    const body = responses.shift();
    if (body instanceof Error) throw body;
    return body instanceof Response ? body : Response.json(body);
  });
  return { urls, clock };
}

test('timeline uses the Match-v5 region, canonical ID and header-only token', async t => {
  const { urls } = stub(t, timeline('EUW1_123'), game('KR_789'));
  assert.deepEqual(await fetchTimeline('euw1-123'), timeline('EUW1_123'));
  assert.deepEqual(await fetchMatch('KR_789'), game('KR_789'));
  assert.equal(urls[0].url.href, 'https://europe.api.riotgames.com/lol/match/v5/matches/EUW1_123/timeline');
  assert.equal(urls[1].url.href, 'https://asia.api.riotgames.com/lol/match/v5/matches/KR_789');
  assert.equal(urls[0].options.headers['X-Riot-Token'], 'test-token');
  assert.equal(urls[0].options.redirect, 'error');
});

test('season uses UTC seconds and advances past known or unavailable games', async t => {
  const { urls } = stub(t, { puuid: 'abc-123' }, ['NA1_4', 'NA1_3', 'NA1_2', 'NA1_1'],
    new Response(null, { status: 404 }), game('NA1_2'));
  const result = await syncSeason({ ...example, knownIds: ['NA1_4'], start: 10, count: 3, queue: 420 });
  assert.deepEqual(result, { matches: [game('NA1_2')], skipped: 2, puuid: 'abc-123', nextStart: 13 });
  assert.equal(urls.length, 4);
  assert.equal(urls[0].url.href, 'https://americas.api.riotgames.com/riot/account/v1/accounts/by-riot-id/Some%20Player/XYZ');
  assert.equal(urls[1].url.pathname, '/lol/match/v5/matches/by-puuid/abc-123/ids');
  assert.deepEqual(Object.fromEntries(urls[1].url.searchParams), {
    startTime: '1735689600', start: '10', count: '4', queue: '420',
  });
});

test('OCE uses Asia account lookup and SEA history with no queue filter', async t => {
  const { urls } = stub(t, { puuid: 'xyz' }, ['OC1_1'], game('OC1_1'));
  const result = await syncSeason({ ...example, platform: 'oc1', count: 1 });
  assert.equal(result.nextStart, null);
  assert.equal(urls[0].url.hostname, 'asia.api.riotgames.com');
  assert.equal(urls[1].url.hostname, 'sea.api.riotgames.com');
  assert.equal(urls[1].url.searchParams.has('queue'), false);
  assert.equal(urls[2].url.hostname, 'sea.api.riotgames.com');
});

test('invalid inputs and missing key do not issue requests', async t => {
  const { urls } = stub(t);
  for (const id of ['XX1_1', 'NA1_1/../', null]) await assert.rejects(fetchMatch(id), { status: 400 });
  for (const fields of [{ riotId: 'who' }, { riotId: '..#NA1' }, { platform: 'x' }, { count: 11 },
    { queue: 'NaN' }, { start: -1 }, { from: '2025-02-29' }]) {
    await assert.rejects(syncSeason({ ...example, ...fields }), { status: 400 });
  }
  delete process.env.RIOT_API_KEY;
  await assert.rejects(fetchTimeline('NA1_1'), { status: 503 });
  assert.equal(urls.length, 0);
});

test('upstream errors are redacted and unrelated or malformed matches rejected', async t => {
  stub(t, new Error('test-token'), new Response('test-token', { status: 403 }),
    new Response('test-token'), game('NA1_2'), timeline('NA1_1'));
  for (const status of [502, 403, 502, 502, 502]) {
    await assert.rejects(fetchMatch('NA1_1'), error =>
      error instanceof RiotError && error.status === status && !error.message.includes('test-token'));
  }
});

test('Retry-After blocks requests to the same region until the cooldown expires', async t => {
  const { urls, clock } = stub(t,
    new Response(null, { status: 429, headers: { 'Retry-After': '10' } }), game('NA1_2'));
  await assert.rejects(fetchMatch('NA1_1'), { status: 429, retryAfter: 10 });
  clock.now += 8_000;
  await assert.rejects(fetchTimeline('BR1_1'), { status: 429, retryAfter: 2 });
  assert.equal(urls.length, 1);
  clock.now += 2_000;
  assert.deepEqual(await fetchMatch('NA1_2'), game('NA1_2'));
});

test('local ceilings apply across calls even before receiving a 429', async t => {
  const { urls, clock } = stub(t, ...Array(101).fill(game('NA1_1')));
  for (let second = 0; second < 5; second++) {
    for (let i = 0; i < 20; i++) await fetchMatch('NA1_1');
    if (second === 0) await assert.rejects(fetchMatch('NA1_1'), { status: 429, retryAfter: 1 });
    clock.now += 1000;
  }
  await assert.rejects(fetchMatch('NA1_1'), { status: 429, retryAfter: 115 });
  assert.equal(urls.length, 100);
  clock.now += 115_000;
  await fetchMatch('NA1_1');
});
