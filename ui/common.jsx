import React, { useEffect, useRef } from 'react'
import { ChevronDown, X, LoaderCircle } from 'lucide-react'
import champions from '../assets/champions.json'

export const names = id => champions[id]?.name || id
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
    'NORMAL DRAFT': 'Normal Draft',
    'NORMAL BLIND': 'Normal Blind',
    ARAM: 'ARAM',
    SWIFTPLAY: 'Swiftplay',
    QUICKPLAY: 'Quickplay',
    CLASH: 'Clash',
    'ARAM CLASH': 'ARAM Clash'
  }
  return map[raw.toUpperCase()] || raw
}
export const clock = time => Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0')
export const date = time => time ? new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Unknown'
export const fmt = (n, suffix = '') => n == null ? '—' : n + suffix
export const ratio = stats => stats.kda == null && stats.deaths === 0 ? 'Perfect' : fmt(stats.kda)
export const avatarStyle = id => ['Riven', 'Ahri', 'DrMundo', 'Fizz', 'Kayle'].includes(id) ?
  { backgroundImage: 'url(/assets/' + id + '_0.jpg)' } : {}

export function Avatar({ id, size = 38 }) {
  const c = champions[id]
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
  prepareWebPack: (id, player, key) => invoke('coach:prepareWebPack', { id, player, key }),
  copyWebPack: (id, what, prompt) => invoke('coach:copyWebPack', { id, what, prompt }),
  jumpReplay: (id, player, time) => invoke('coach:jumpReplay', { id, player, time }),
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
