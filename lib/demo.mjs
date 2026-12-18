// Entirely fictional example. Derive the scoreboard from the same events
// as the review so switching perspectives always agrees with the timeline.
const roles = ['MIDDLE', 'TOP', 'JUNGLE', 'BOTTOM', 'UTILITY']
const participants = [
  ['Northstar', 'Ahri', 197, 12842, 19, 23940],
  ['Raincoat', 'Gnar', 203, 11507, 14, 18521],
  ['Ivy', 'Vi', 168, 12047, 25, 15132],
  ['Nori', 'Jinx', 236, 14980, 18, 28720],
  ['Moss', 'Thresh', 31, 8710, 55, 7214],
  ['Snowfall', 'Viktor', 221, 12118, 17, 22015],
  ['Thistle', 'Ornn', 180, 10719, 11, 13053],
  ['Pinecone', 'Viego', 161, 11018, 21, 14293],
  ['Wren', 'Ezreal', 201, 11530, 16, 23320],
  ['Sundial', 'Nami', 28, 8091, 49, 5237]
].map(([name, champion, cs, gold, vision, damage], i) => ({
  id: i + 1, name: name + '#DEMO', puuid: 'demo-' + i, team: i < 5 ? 100 : 200,
  champion, role: roles[i % 5], win: i < 5, kills: 0, deaths: 0, assists: 0,
  cs, gold, vision, damage
}))

const events = [
  [194, 8, 1, 6], [267, 4, 10, 5], [336, 2, 7, 3], [412, 1, 6, 3],
  [483, 9, 5, 10], [532, 3, 8, 1], [626, 7, 2, 8], [695, 1, 8, 3, 5],
  [701, 6, 3, 9, 10], [709, 4, 10, 1, 5], [811, 6, 1, 8], [864, 3, 7, 2],
  [939, 1, 6], [982, 8, 4, 9, 10], [1045, 4, 7, 1, 5], [1054, 9, 2, 7, 10],
  [1059, 1, 9, 3, 4], [1064, 3, 10, 1, 4, 5], [1166, 7, 2], [1223, 4, 8, 5],
  [1307, 6, 5, 7, 8], [1310, 8, 1, 6, 9], [1319, 4, 6, 1, 2, 3],
  [1421, 1, 10, 3], [1483, 9, 3, 8], [1556, 2, 7, 1], [1645, 3, 9, 1, 5],
  [1648, 4, 8, 2, 3, 5], [1653, 1, 6, 2, 4], [1658, 4, 10, 1, 5]
].map(([time, killer, victim, ...assists]) => {
  participants[killer - 1].kills++
  participants[victim - 1].deaths++
  for (const id of assists) participants[id - 1].assists++
  return { time, killer, victim, assists }
})

export const demo = {
  id: 'DEMO_2026', demo: true, duration: 1708, patch: '16.7',
  playedAt: Date.parse('2026-04-04T19:22:00Z'), queue: 'Ranked Solo/Duo',
  participants, events, hasTimeline: true
}
