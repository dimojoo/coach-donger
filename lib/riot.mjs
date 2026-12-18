// Regional clusters for Match-v5. Account-v1 has no separate SEA host.
const clusters = {
  americas: ['NA1', 'BR1', 'LA1', 'LA2'],
  europe: ['EUW1', 'EUN1', 'ME1', 'TR1', 'RU'],
  asia: ['KR', 'JP1'],
  sea: ['OC1', 'SG2', 'TW2', 'VN2', 'PH2', 'TH2'],
};
const matchPath = '/lol/match/v5/matches';

export class RiotError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.name = 'RiotError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function regionFor(platform) {
  const code = typeof platform === 'string' && platform.trim().toUpperCase();
  const region = Object.keys(clusters).find(key => clusters[key].includes(code));
  if (!region) throw new RiotError(400, 'Select a supported League platform, such as NA1.');
  return region;
}

// Apply personal-key ceilings across all callers in this process. A server
// cooldown takes precedence even if our own request count is below the limit.
const limits = new Map();
function limited(seconds) {
  return new RiotError(429, `Riot request limit reached. Try again in ${seconds}s.`, seconds);
}

function reserve(region) {
  const now = Date.now();
  const state = limits.get(region) ?? { calls: [], until: 0 };
  state.calls = state.calls.filter(time => time > now - 120_000);
  const until = Math.max(state.until, (state.calls.at(-20) ?? -Infinity) + 1000,
    (state.calls.at(-100) ?? -Infinity) + 120_000);
  if (now < until) throw limited(Math.ceil((until - now) / 1000));
  state.calls.push(now);
  limits.set(region, state);
  return state;
}

function invalidResponse() {
  return new RiotError(502, 'Riot returned unexpected data. Try again later.');
}

let runtimeApiKey = ''
export function setRiotApiKey(key) {
  runtimeApiKey = typeof key === 'string' ? key.trim() : ''
}

async function request(region, path, resource, apiKey) {
  const key = (typeof apiKey === 'string' && apiKey.trim()) || runtimeApiKey || process.env.RIOT_API_KEY?.trim();
  if (!key) throw new RiotError(503, 'Add a free Riot API key in Sync Match History (from developer.riotgames.com) to load your full season history.');
  const state = reserve(region);
  let response;
  try {
    response = await fetch(`https://${region}.api.riotgames.com${path}`, {
      headers: { 'X-Riot-Token': key }, redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new RiotError(502, 'Unable to reach Riot. Check your connection and try again.');
  }
  const { status } = response;
  if (status !== 200) {
    // Never pass upstream bodies or raw transport errors to the browser.
    response.body?.cancel().catch(() => {});
    if (status === 429) {
      const delay = Number(response.headers.get('retry-after'));
      const seconds = Number.isFinite(delay) && delay > 0 ? Math.ceil(delay) : 120;
      state.until = Math.max(state.until, Date.now() + seconds * 1000);
      throw limited(seconds);
    }
    if (status === 401 || status === 403)
      throw new RiotError(status, 'Riot denied access. Check whether RIOT_API_KEY has expired.');
    if (status === 404) throw new RiotError(404, `Riot could not find this ${resource}.`);
    if (status === 400) throw new RiotError(400, 'Riot rejected the request. Check your search settings.');
    throw new RiotError(502, 'Riot is temporarily unavailable. Try again later.');
  }
  try { return await response.json(); }
  catch { throw invalidResponse(); }
}

async function getGame(matchId, timeline, apiKey) {
  const id = typeof matchId === 'string' && matchId.toUpperCase().replace('-', '_');
  if (!id || !/^[A-Z0-9]{2,4}_\d{1,20}$/.test(id)) throw new RiotError(400, 'Invalid match ID.');
  const region = regionFor(id.split('_')[0]);
  const data = await request(region, `${matchPath}/${id}${timeline ? '/timeline' : ''}`,
    timeline ? 'match timeline' : 'match', apiKey);
  if (data?.metadata?.matchId !== id || !Array.isArray(data.info?.[timeline ? 'frames' : 'participants']))
    throw invalidResponse();
  return data;
}

export const fetchTimeline = (matchId, apiKey) => getGame(matchId, true, apiKey);
export const fetchMatch = (matchId, apiKey) => getGame(matchId, false, apiKey);

export async function syncSeason({
  riotId, platform, from = `${new Date().getUTCFullYear()}-01-01`,
  queue, start = 0, count = 5, knownIds = [], apiKey,
} = {}) {
  const region = regionFor(platform);
  const parts = typeof riotId === 'string' && riotId.split('#').map(part => part.trim());
  if (!parts || parts.length !== 2 || parts.some(part => !part || part.length > 64 ||
      /^\.{1,2}$/.test(part) || !part.isWellFormed() || /[\x00-\x1f/\\]/.test(part)))
    throw new RiotError(400, 'Enter your Riot ID as Name#Tag.');
  const date = typeof from === 'string' ? Date.parse(from) : NaN;
  if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== from || date > Date.now())
    throw new RiotError(400, 'Enter a valid start date through today in YYYY-MM-DD format.');
  if (!Number.isSafeInteger(start) || start < 0 || start > 1_000_000 ||
      !Number.isInteger(count) || count < 1 || count > 10)
    throw new RiotError(400, 'Use a nonnegative offset and a batch size of 1 to 10 games.');

  // One extra ID signals if there is another page without fetching an extra game.
  const params = new URLSearchParams({ startTime: date / 1000, start, count: count + 1 });
  if (queue != null && queue !== '') {
    if (!['number', 'string'].includes(typeof queue) || !/^\d{1,5}$/.test(queue))
      throw new RiotError(400, 'Use a numeric queue ID.');
    params.set('queue', queue);
  }
  const account = await request(region === 'sea' ? 'asia' : region,
    `/riot/account/v1/accounts/by-riot-id/${parts.map(encodeURIComponent).join('/')}`, 'Riot ID', apiKey);
  const puuid = account?.puuid;
  if (typeof puuid !== 'string' || !/^[\w-]+$/.test(puuid)) throw invalidResponse();
  const ids = await request(region, `${matchPath}/by-puuid/${puuid}/ids?${params}`, 'match history', apiKey);
  if (!Array.isArray(ids)) throw invalidResponse();
  const seen = new Set(knownIds);
  const matches = [];
  let skipped = 0;
  for (const id of ids.slice(0, count)) {
    if (seen.has(id)) { skipped++; continue; }
    seen.add(id);
    try { matches.push(await fetchMatch(id, apiKey)); }
    catch (error) {
      if (error.status !== 404) throw error;
      skipped++; // A missing game should not prevent the next page from loading.
    }
  }
  return { matches, puuid, skipped, nextStart: ids.length > count ? start + count : null };
}
