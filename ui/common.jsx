import React, { useEffect, useRef } from 'react'
import { ChevronDown, X, LoaderCircle } from 'lucide-react'
import champions from '../assets/champions.json'

function resolveChampKey(id) {
  if (!id) return ''
  if (champions[id]) return id
  const rawLower = String(id).trim().toLowerCase()
  const norm = rawLower.replace(/[\s'.&-]/g, '')
  if (norm === 'wukong') return 'MonkeyKing'
  if (norm.startsWith('nunu')) return 'Nunu'
  if (norm.startsWith('renata')) return 'Renata'
  const found = Object.keys(champions).find(k =>
    k.toLowerCase() === norm ||
    champions[k]?.name?.toLowerCase() === rawLower ||
    champions[k]?.name?.replace(/[\s'.&-]/g, '').toLowerCase() === norm
  )
  return found || String(id).replace(/[\s'.&-]/g, '')
}

export const names = id => {
  const key = resolveChampKey(id)
  return champions[key]?.name || id
}
export const roleName = { TOP: 'Top', MIDDLE: 'Mid', JUNGLE: 'Jungle', UTILITY: 'Support', BOTTOM: 'Bot', SUPPORT: 'Support' }
export function formatQueue(q) {
  const raw = String(q || '').trim()
  if (!raw || raw.toLowerCase() === 'unknown') return ''
  const map = {
    SOLORANKED: 'Ranked Solo/Duo',
    'RANKED SOLO/DUO': 'Ranked Solo/Duo',
    FLEXRANKED: 'Ranked Flex',
    'RANKED FLEX': 'Ranked Flex',
    NORMAL: 'Normal',
    NORMAL_DRAFT: 'Normal Draft',
    'NORMAL DRAFT': 'Normal Draft',
    BLIND: 'Normal Blind',
    'NORMAL BLIND': 'Normal Blind',
    ARAM: 'ARAM',
    'ARAM: MAYHEM': 'ARAM: Mayhem',
    KIWI: 'ARAM: Mayhem',
    SWIFTPLAY: 'Swiftplay',
    SWIFT_PLAY: 'Swiftplay',
    QUICKPLAY: 'Quickplay',
    QUICK_PLAY: 'Quickplay',
    CLASH: 'Clash',
    'ARAM CLASH': 'ARAM Clash',
    'ARURF CLASH': 'ARURF Clash',
    ARURF: 'ARURF',
    URF: 'URF',
    ARENA: 'Arena',
    CHERRY: 'Arena',
    BRAWL: 'Brawl'
  }
  return map[raw.toUpperCase()] || raw
}
export const clock = time => Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0')
export function date(time) {
  if (!time) return 'Unknown'
  const ms = typeof time === 'number' ? time : new Date(time).getTime()
  if (!Number.isFinite(ms) || ms <= 0) return 'Unknown'
  const diffMs = Date.now() - ms
  if (diffMs >= 0 && diffMs < 48 * 3600 * 1000) {
    const mins = Math.floor(diffMs / 60000)
    if (mins < 2) return 'Just now'
    if (mins < 60) return `${mins}m ago`
    const hours = Math.floor(diffMs / 3600000)
    if (hours < 24) return `${hours}h ago`
    return 'Yesterday'
  }
  const d = new Date(ms)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString('en-US', sameYear
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' })
}
export const fmt = (n, suffix = '') => n == null ? '—' : n + suffix
export const ratio = stats => stats.kda == null && stats.deaths === 0 ? 'Perfect' : fmt(stats.kda)

export function avatarStyle(id) {
  const key = resolveChampKey(id)
  if (!key) return {}
  if (champions[key]) return { backgroundImage: 'url(/assets/splashes/' + key + '_0.jpg)' }
  return { backgroundImage: `url(https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${key}_0.jpg)` }
}

export function Avatar({ id, size = 38 }) {
  const key = resolveChampKey(id)
  const c = champions[key]
  return <span className="avatar" aria-label={names(id)} style={{ width: size, height: size }}>
    {c ? <span style={{ backgroundImage: 'url(/assets/' + c.sprite + ')', backgroundPosition: -c.x + 'px ' + (-c.y) + 'px', transform: 'scale(' + (size / 48 * 1.06) + ')' }} /> : id?.[0] || '?'}
  </span>
}

export function Score({ p }) {
  return <b className="score">{fmt(p.kills)}<i>/</i><span>{fmt(p.deaths)}</span><i>/</i>{fmt(p.assists)}</b>
}

export function Select({ label, value, change, options, icon: Icon, className = '' }) {
  return <label className={'select ' + className}>{Icon && <Icon size={16} />}
    {options.find(o => String(o[0]) === String(value))?.[1]}<ChevronDown size={15} />
    <select value={value} onChange={e => change(e.target.value)} aria-label={label}>
      {options.map(([v, n]) => <option value={v} key={v}>{n}</option>)}
    </select>
  </label>
}

export function Modal({ title, close, children }) {
  const ref = useRef()
  useEffect(() => { ref.current.showModal() }, [])
  return <dialog ref={ref} onCancel={close} onClick={e => { if (e.target === ref.current) close() }}>
    <div className="modal">
      <div className="between modalHead"><h2>{title}</h2><button className="icon" onClick={close} aria-label="Close"><X size={20} /></button></div>
      <div className="modalBody">{children}</div>
    </div>
  </dialog>
}

export function Spinner() { return <LoaderCircle className="spin" size={18} /> }

async function invoke(channel, payload) {
  const res = await window.leagueCoach.invoke(channel, payload)
  if (!res?.ok) throw new Error(res?.error || 'Could not complete this action.')
  return res.data
}

export const desktop = {
  pickImportFiles: () => invoke('coach:pickImportFiles'),
  pickReplayFolder: () => invoke('coach:pickReplayFolder'),
  pickLeagueDir: () => invoke('coach:pickLeagueDir'),
  openConfig: () => invoke('coach:openConfig'),
  refreshOpgg: (riotId, platform) => invoke('coach:opggRefresh', { riotId, platform }),
  checkUpdate: () => invoke('coach:updateCheck'),
  downloadUpdate: () => invoke('coach:updateDownload'),
  installUpdate: () => invoke('coach:updateInstall'),
  importPaths: paths => invoke('coach:importPaths', { paths }),
  pickVideoFile: () => invoke('coach:pickVideoFile'),
  saveClip: (id, key) => invoke('coach:saveClip', { id, key }),
  showClip: (id, key) => invoke('coach:showClip', { id, key }),
  exportHighlights: (id, content) => invoke('coach:exportHighlights', { id, content }),
  prepareWebPack: (id, player, key, clientFrames) => invoke('coach:prepareWebPack', { id, player, key, clientFrames }),
  copyWebPack: (id, what, prompt) => invoke('coach:copyWebPack', { id, what, prompt }),
  jumpReplay: (id, player, time) => invoke('coach:jumpReplay', { id, player, time }),
  replayStart: (id, player, startTime) => invoke('coach:replayStart', { id, player, startTime }),
  replayState: () => invoke('coach:replayState'),
  replayControl: payload => invoke('coach:replayControl', payload),
  replayStop: () => invoke('coach:replayStop'),
  replayPlanSamples: (id, player) => invoke('coach:replayPlanSamples', { id, player }),
  mediaUrl: (id, key) => window.leagueCoach.mediaUrl(id, key),
  pathForFile: file => window.leagueCoach.pathForFile(file),
  windowAction: action => invoke('coach:window', { action }),
  onWindowState: cb => window.leagueCoach?.onWindowState?.(cb),
  quit: () => invoke('coach:quit')
}

export async function api(endpoint, data) {
  const [name, query = ''] = endpoint.split('?')
  const params = Object.fromEntries(new URLSearchParams(query))
  const channel = name === 'stop' ? 'coach:quit' : 'coach:' + name
  const payload = data && typeof data === 'object' ? { ...params, ...data } : params
  return invoke(channel, payload)
}
