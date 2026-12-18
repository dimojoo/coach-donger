import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

// Parse either a GitHub repo ("https://github.com/owner/repo" or "github:owner/repo"
// or "owner/repo") or a direct HTTPS update feed URL hosting latest.yml.
export function parseFeedSpec(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) return null

  const ghPrefix = /^(?:github:)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(value)
  if (ghPrefix) {
    return { provider: 'github', owner: ghPrefix[1], repo: ghPrefix[2] }
  }

  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('Enter a valid HTTPS update URL or GitHub owner/repo.')
  }

  const isLocal = ['127.0.0.1', 'localhost'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('Update feed URL must use HTTPS.')
  }

  if (parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parts.length >= 2) {
      return {
        provider: 'github',
        owner: parts[0],
        repo: parts[1].replace(/\.git$/i, '')
      }
    }
  }

  return { provider: 'generic', url: parsed.toString() }
}

function cleanReleaseNotes(notes) {
  if (!notes) return ''
  if (typeof notes === 'string') {
    return notes.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)
  }
  if (Array.isArray(notes)) {
    return notes
      .map(n => cleanReleaseNotes(n?.note || n))
      .filter(Boolean)
      .join(' · ')
      .slice(0, 600)
  }
  return ''
}

function cleanUpdateError(err) {
  const msg = String(err?.message || '')
  if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|EAI_AGAIN/i.test(msg)) {
    return 'Could not reach the update server. Check your internet connection.'
  }
  if (/404|Cannot find latest\.yml/i.test(msg)) {
    return 'No release manifest (latest.yml) found at the configured update URL.'
  }
  if (/sha512|checksum/i.test(msg)) {
    return 'Update download failed integrity verification. Try again.'
  }
  return msg.slice(0, 180) || 'Update check failed.'
}

export class AppUpdater {
  constructor({ version, isPackaged, config, onChange, onBeforeInstall, autoUpdater } = {}) {
    this.version = version || '1.0.0'
    this.isPackaged = !!isPackaged
    this.onChange = onChange
    this.onBeforeInstall = onBeforeInstall
    this.engine = autoUpdater || null
    this.wired = false
    this.startupTimer = null

    this.state = {
      version: this.version,
      status: 'idle',
      availableVersion: '',
      releaseNotes: '',
      progress: 0,
      bytesPerSecond: 0,
      transferred: 0,
      total: 0,
      autoCheck: config?.autoCheck !== false,
      autoDownload: !!config?.autoDownload,
      feedUrl: config?.feedUrl || '',
      checkedAt: null,
      message: ''
    }
    this.configure(config || {})
  }

  ensureEngine() {
    if (!this.engine) {
      const mod = require('electron-updater')
      this.engine = mod.autoUpdater
    }
    if (!this.wired && this.engine) {
      this.wired = true
      this.engine.autoInstallOnAppQuit = true
      this.engine.on('checking-for-update', () => {
        this.update({ status: 'checking', progress: 0, message: 'Checking for updates…' })
      })
      this.engine.on('update-available', info => {
        const ver = info?.version || ''
        this.update({
          status: 'available',
          availableVersion: ver,
          releaseNotes: cleanReleaseNotes(info?.releaseNotes),
          checkedAt: Date.now(),
          message: ver ? `Update v${ver} is available.` : 'An update is available.'
        })
      })
      this.engine.on('update-not-available', () => {
        this.update({
          status: 'up-to-date',
          availableVersion: '',
          releaseNotes: '',
          progress: 0,
          checkedAt: Date.now(),
          message: `You are on the latest version (v${this.version}).`
        })
      })
      this.engine.on('download-progress', p => {
        const pct = Math.max(0, Math.min(1, Number(p?.percent || 0) / 100))
        this.update({
          status: 'downloading',
          progress: pct,
          bytesPerSecond: Number(p?.bytesPerSecond || 0),
          transferred: Number(p?.transferred || 0),
          total: Number(p?.total || 0),
          message: `Downloading update… ${Math.round(pct * 100)}%`
        })
      })
      this.engine.on('update-downloaded', info => {
        const ver = info?.version || this.state.availableVersion
        this.update({
          status: 'downloaded',
          availableVersion: ver,
          releaseNotes: cleanReleaseNotes(info?.releaseNotes) || this.state.releaseNotes,
          progress: 1,
          message: ver
            ? `Update v${ver} downloaded — restart to install.`
            : 'Update downloaded — restart to install.'
        })
      })
      this.engine.on('error', err => {
        this.update({
          status: 'error',
          progress: 0,
          message: cleanUpdateError(err)
        })
      })
    }
    return this.engine
  }

  update(patch) {
    Object.assign(this.state, patch)
    this.onChange?.()
  }

  configure({ feedUrl = '', autoCheck = true, autoDownload = false } = {}) {
    const cleanUrl = typeof feedUrl === 'string' ? feedUrl.trim() : ''
    let spec = null
    if (cleanUrl) {
      spec = parseFeedSpec(cleanUrl)
    }
    this.feedSpec = spec
    const nextState = {
      feedUrl: cleanUrl,
      autoCheck: !!autoCheck,
      autoDownload: !!autoDownload
    }
    if (!spec) {
      nextState.status = 'unconfigured'
      nextState.message = 'Set a GitHub repo or HTTPS release URL in Settings to enable auto-updates.'
    } else if (this.state.status === 'unconfigured' || this.state.status === 'idle') {
      nextState.status = 'idle'
      nextState.message = `Ready to check ${spec.provider === 'github' ? `${spec.owner}/${spec.repo}` : spec.url}.`
    }
    if (this.engine) {
      this.engine.autoDownload = !!autoDownload
      if (spec) this.engine.setFeedURL(spec)
    }
    this.update(nextState)
    return this.state
  }

  scheduleAutoCheck(delayMs = 10_000) {
    if (this.startupTimer || !this.isPackaged || !this.state.autoCheck || !this.feedSpec) return
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null
      this.checkForUpdates({ manual: false }).catch(() => {})
    }, delayMs)
    this.startupTimer.unref?.()
  }

  stop() {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
  }

  async checkForUpdates({ manual = true } = {}) {
    if (this.state.status === 'checking' || this.state.status === 'downloading') {
      return this.state
    }
    if (!this.feedSpec) {
      this.update({
        status: 'unconfigured',
        message: 'Set a GitHub repo or HTTPS release URL in Settings or config.json to check for updates.'
      })
      return this.state
    }
    if (!this.isPackaged) {
      if (manual) {
        this.update({
          status: 'idle',
          checkedAt: Date.now(),
          message: `Running in dev mode (v${this.version}). Auto-updates run inside the installed Windows app.`
        })
      }
      return this.state
    }
    const engine = this.ensureEngine()
    engine.autoDownload = !!this.state.autoDownload
    engine.setFeedURL(this.feedSpec)
    try {
      await engine.checkForUpdates()
    } catch (err) {
      this.update({ status: 'error', message: cleanUpdateError(err) })
    }
    return this.state
  }

  async downloadUpdate() {
    if (this.state.status !== 'available') {
      throw new Error('No update is waiting to download.')
    }
    if (!this.isPackaged) {
      throw new Error('Install the packaged Windows app to download updates.')
    }
    const engine = this.ensureEngine()
    this.update({ status: 'downloading', progress: 0, message: 'Starting update download…' })
    try {
      await engine.downloadUpdate()
    } catch (err) {
      this.update({ status: 'error', progress: 0, message: cleanUpdateError(err) })
      throw new Error(cleanUpdateError(err))
    }
    return this.state
  }

  async installUpdate() {
    if (this.state.status !== 'downloaded') {
      throw new Error('Download the update first before installing.')
    }
    await this.onBeforeInstall?.()
    const engine = this.ensureEngine()
    engine.quitAndInstall(false, true)
    return { installing: true }
  }
}
