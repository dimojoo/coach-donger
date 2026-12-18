import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { providers } from './vision.mjs'

const clampInt = (value, min, max, fallback) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback
}

const cleanDir = value => {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().slice(0, 512)
  if (!trimmed || /[\x00-\x1f]/.test(trimmed) || /^[\\/]{2}/.test(trimmed)) return ''
  return trimmed
}

export function defaultConfig() {
  const models = {}
  for (const [key, info] of Object.entries(providers)) {
    models[key] = key === 'ollama'
      ? (process.env.OLLAMA_MODEL?.trim() || info.defaultModel)
      : info.defaultModel
  }
  return {
    version: 1,
    league: {
      installDir: '',
      replaysDir: '',
      extraReplayDirs: [],
      autoDownloadReplays: false,
      includeCasualModes: false,
      replayLimit: 10
    },
    recording: {
      autoRecordLive: true,
      deleteRawAfterSlicing: true,
      fps: 30,
      maxWidth: 1600,
      maxHeight: 900,
      backgroundReplayWidth: 1280,
      backgroundReplayHeight: 720,
      tuckReplayOffscreen: true
    },
    ai: {
      provider: 'ollama',
      cloudConsent: false,
      models,
      customUrl: ''
    },
    updates: {
      autoCheck: true,
      autoDownload: false,
      feedUrl: 'https://github.com/dimojoo/coach-donger'
    },
    window: {
      width: 1320,
      height: 880,
      maximized: false
    }
  }
}

export function normalizeConfig(raw = {}) {
  const base = defaultConfig()
  const league = raw?.league && typeof raw.league === 'object' ? raw.league : {}
  const rec = raw?.recording && typeof raw.recording === 'object' ? raw.recording : {}
  const ai = raw?.ai && typeof raw.ai === 'object' ? raw.ai : {}
  const upd = raw?.updates && typeof raw.updates === 'object' ? raw.updates : {}
  const win = raw?.window && typeof raw.window === 'object' ? raw.window : {}

  const extra = Array.isArray(league.extraReplayDirs)
    ? [...new Set(league.extraReplayDirs.map(cleanDir).filter(Boolean))]
    : []

  const models = { ...base.ai.models }
  if (ai.models && typeof ai.models === 'object') {
    for (const [key, info] of Object.entries(providers)) {
      if (typeof ai.models[key] === 'string' && ai.models[key].trim()) {
        models[key] = ai.models[key].trim().slice(0, 128)
      } else {
        models[key] = models[key] || info.defaultModel
      }
    }
  }

  return {
    version: 1,
    league: {
      installDir: cleanDir(league.installDir),
      replaysDir: cleanDir(league.replaysDir),
      extraReplayDirs: extra,
      autoDownloadReplays: typeof league.autoDownloadReplays === 'boolean'
        ? league.autoDownloadReplays
        : base.league.autoDownloadReplays,
      includeCasualModes: typeof league.includeCasualModes === 'boolean'
        ? league.includeCasualModes
        : base.league.includeCasualModes,
      replayLimit: [3, 5, 10].includes(Number(league.replayLimit))
        ? Number(league.replayLimit)
        : base.league.replayLimit
    },
    recording: {
      autoRecordLive: typeof rec.autoRecordLive === 'boolean' ? rec.autoRecordLive : base.recording.autoRecordLive,
      deleteRawAfterSlicing: typeof rec.deleteRawAfterSlicing === 'boolean'
        ? rec.deleteRawAfterSlicing
        : base.recording.deleteRawAfterSlicing,
      fps: clampInt(rec.fps, 15, 60, base.recording.fps),
      maxWidth: clampInt(rec.maxWidth, 640, 3840, base.recording.maxWidth),
      maxHeight: clampInt(rec.maxHeight, 360, 2160, base.recording.maxHeight),
      backgroundReplayWidth: clampInt(rec.backgroundReplayWidth, 800, 1920, base.recording.backgroundReplayWidth),
      backgroundReplayHeight: clampInt(rec.backgroundReplayHeight, 450, 1080, base.recording.backgroundReplayHeight),
      tuckReplayOffscreen: typeof rec.tuckReplayOffscreen === 'boolean'
        ? rec.tuckReplayOffscreen
        : base.recording.tuckReplayOffscreen
    },
    ai: {
      provider: Object.hasOwn(providers, ai.provider) ? ai.provider : base.ai.provider,
      cloudConsent: typeof ai.cloudConsent === 'boolean'
        ? ai.cloudConsent
        : (Object.hasOwn(providers, ai.provider) && providers[ai.provider]?.local === false ? true : base.ai.cloudConsent),
      models,
      customUrl: typeof ai.customUrl === 'string' ? ai.customUrl.trim().slice(0, 512) : ''
    },
    updates: {
      autoCheck: typeof upd.autoCheck === 'boolean' ? upd.autoCheck : base.updates.autoCheck,
      autoDownload: typeof upd.autoDownload === 'boolean' ? upd.autoDownload : base.updates.autoDownload,
      feedUrl: typeof upd.feedUrl === 'string'
        ? upd.feedUrl.trim().replace(/^https:\/\/github\.com\/dimojoo\/(?:league-of-legends-coach|coachheimer|coach-heimer)\/?$/i, 'https://github.com/dimojoo/coach-donger').slice(0, 512)
        : ''
    },
    window: {
      width: clampInt(win.width, 960, 3840, base.window.width),
      height: clampInt(win.height, 680, 2160, base.window.height),
      maximized: typeof win.maximized === 'boolean' ? win.maximized : false
    }
  }
}

export function openConfig(root, db) {
  mkdirSync(root, { recursive: true })
  const configPath = path.join(root, 'config.json')
  let loaded = null
  let existed = false
  if (existsSync(configPath)) {
    existed = true
    try {
      loaded = JSON.parse(readFileSync(configPath, 'utf8'))
    } catch {
      loaded = null
    }
  }

  // First-time migration from legacy library.json settings/ai if config.json didn't exist yet
  if (!loaded && db) {
    loaded = {
      league: {
        extraReplayDirs: Array.isArray(db.settings?.extraDirs) ? db.settings.extraDirs : [],
        autoDownloadReplays: typeof db.settings?.auto === 'boolean' ? db.settings.auto : true,
        includeCasualModes: typeof db.settings?.includeCasualModes === 'boolean' ? db.settings.includeCasualModes : false,
        replayLimit: db.settings?.keep ?? 10
      },
      recording: {
        autoRecordLive: typeof db.settings?.autoRecord === 'boolean' ? db.settings.autoRecord : true,
        deleteRawAfterSlicing: typeof db.settings?.deleteRawRecording === 'boolean'
          ? db.settings.deleteRawRecording
          : true
      },
      ai: db.ai && typeof db.ai === 'object' ? db.ai : {}
    }
  }

  const config = normalizeConfig(loaded || {})

  const save = () => {
    const json = JSON.stringify(config, null, 2) + '\n'
    writeFileSync(configPath + '.tmp', json, { mode: 0o600, flush: true })
    renameSync(configPath + '.tmp', configPath)
  }

  const syncToDb = () => {
    if (!db) return
    db.settings ??= {}
    db.settings.auto = config.league.autoDownloadReplays
    db.settings.includeCasualModes = config.league.includeCasualModes
    db.settings.keep = config.league.replayLimit
    db.settings.autoRecord = config.recording.autoRecordLive
    db.settings.deleteRawRecording = config.recording.deleteRawAfterSlicing
    db.settings.extraDirs = [...config.league.extraReplayDirs]
    db.settings.installDir = config.league.installDir
    db.settings.replaysDir = config.league.replaysDir
    db.settings.recording = { ...config.recording }
    db.ai = {
      provider: config.ai.provider,
      cloudConsent: !!config.ai.cloudConsent,
      models: { ...config.ai.models },
      customUrl: config.ai.customUrl
    }
  }

  syncToDb()
  if (!existed) save()

  return { config, configPath, save, syncToDb }
}
