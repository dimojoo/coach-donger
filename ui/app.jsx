import React,{useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {LayoutGrid, Clapperboard, ChartNoAxesCombined, Settings2, Settings, Radio, Upload, RefreshCw, Check, AlertCircle, X, LibraryBig, ChevronRight, HardDrive, Wifi, WifiOff, CloudDownload, Power, FileUp, Download, FolderOpen, Sparkles, CircleHelp, KeyRound, Trash2} from 'lucide-react'
import {api,desktop,Avatar,Modal,Spinner,Select} from './common'
import {Overview} from './overview'
import {Review} from './review'
import './app.css'

function Header({data,page,go,modal,winState,winAct}) {
  const on=data?.settings.auto
  const linked=data?.watch.connected
  const rec=data?.recorder
  const upd=data?.update
  const job=data?.job
  const jobPct=Math.round((job?.progress||0)*100)
  const accountParts=(data?.account||data?.opgg?.riotId||'').split('#')
  const displayName=accountParts[0] || 'Local Summoner'
  const tagLine=data?.opgg?.rankLabel && data.opgg.rankLabel!=='Unranked'
    ? data.opgg.rankLabel
    : (accountParts[1] ? '#'+accountParts[1] : 'LOCAL')
  const latestPatch=data?.games?.[0]?.patch
  const ddVer=/^\d+\.\d+$/.test(latestPatch||'') ? `${latestPatch}.1` : '16.24.1'
  const iconUrls=[
    data?.accountIconId!=null ? `https://ddragon.leagueoflegends.com/cdn/${ddVer}/img/profileicon/${data.accountIconId}.png` : '',
    data?.accountIconId!=null && ddVer!=='16.24.1' ? `https://ddragon.leagueoflegends.com/cdn/16.24.1/img/profileicon/${data.accountIconId}.png` : '',
    data?.opgg?.profileIconUrl || ''
  ].filter(Boolean)
  const iconKey=iconUrls.join('|')
  const [iconIdx,setIconIdx]=useState(0)
  useEffect(()=>{setIconIdx(0)},[iconKey])
  const iconSrc=iconUrls[iconIdx] || ''
  return <header className="clientHeader" onDoubleClick={e=>{if(!e.target.closest('button'))winAct('toggleMaximize')}}>
    <div className="headerBar">
      <button className="brand" onClick={()=>go('home')} title="Coach Donger Home">
        <span className="brandCrest"><img src="/assets/icon.png" width="32" height="32" alt=""/></span>
        <span className="brandText"><b>COACH DONGER</b></span>
      </button>
      <nav aria-label="Primary navigation">{[['home',LayoutGrid,'Overview'],['reviews',Clapperboard,'Match Reviews'],['trends',ChartNoAxesCombined,'Climb & Trends']].map(([k,Icon,title])=>
        <button key={k} className={k===page?'active':''} onClick={()=>go(k)}><Icon size={15}/><span>{title}</span></button>)}</nav>
      <div className="headerRight">
        {data&&<div className="account">
          {upd?.status==='downloaded'&&<button className="updatePill ready" onClick={()=>modal('settings')} title={upd.message}><Download size={13}/><span>Restart to Update</span></button>}
          {upd?.status==='available'&&<button className="updatePill" onClick={()=>modal('settings')} title={upd.message}><Download size={13}/><span>Update {upd.availableVersion?'v'+upd.availableVersion:''}</span></button>}
          {upd?.status==='downloading'&&<button className="updatePill" onClick={()=>modal('settings')} title={upd.message}><Spinner/><span>{Math.round((upd.progress||0)*100)}%</span></button>}
          {job?.status==='running'&&<button className="recPill busy" onClick={()=>go('reviews/'+job.id)} title={job.message}><Spinner/><span>{job.kind==='vision'?'AI Review':'Replay'} · {jobPct}%</span></button>}
          {rec?.status==='recording'&&<button className="recPill" onClick={()=>modal('settings')} title={rec.message}><i/><span>REC{rec.champion?' · '+rec.champion:''}</span></button>}
          {(rec?.status==='finalizing'||rec?.status==='slicing')&&<button className="recPill busy" onClick={()=>modal('settings')} title={rec.message}><Spinner/><span>Slicing MP4</span></button>}
          <button className="connection" onClick={()=>modal('settings')} title={data.watch.message}>
            <i className={linked?'live':'idle'}/><span>{linked?(on?'Client Linked · Auto-DL':'Client Linked'):'Waiting for League'}</span>
          </button>
          <button className="identity" title="Summoner & Riot Sync" onClick={()=>modal('sync')}>
            <span className="summonerRing">
              {iconSrc
                ? <img src={iconSrc} alt={displayName} onError={()=>setIconIdx(i=>i+1)}/>
                : <em>{displayName[0]?.toUpperCase() || 'L'}</em>}
              <i className={on?(linked?'live':'idle'):''}/>
            </span>
            <span className="summonerMeta">
              <b>{displayName}</b>
              <small>{tagLine}</small>
            </span>
          </button>
        </div>}
        <div className="winControls">
          <button title="Settings" aria-label="Settings" className="winBtn" onClick={()=>modal('settings')}><Settings size={15}/></button>
          <button title="Minimize" aria-label="Minimize" className="winBtn" onClick={()=>winAct('minimize')}>
            <svg width="11" height="11" viewBox="0 0 11 11"><path d="M1 6h9" stroke="currentColor" strokeWidth="1.4"/></svg>
          </button>
          <button title={winState.maximized?'Restore':'Maximize'} aria-label={winState.maximized?'Restore':'Maximize'} className="winBtn" onClick={()=>winAct('toggleMaximize')}>
            {winState.maximized
              ? <svg width="11" height="11" viewBox="0 0 11 11"><path d="M3 3V1.5h6.5V8H8M1.5 3.5H8V10H1.5Z" fill="none" stroke="currentColor" strokeWidth="1.2"/></svg>
              : <svg width="11" height="11" viewBox="0 0 11 11"><rect x="1.5" y="1.5" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="1.2"/></svg>}
          </button>
          <button title="Close" aria-label="Close" className="winBtn close" onClick={()=>winAct('close')}>
            <svg width="11" height="11" viewBox="0 0 11 11"><path d="M1.5 1.5l8 8m0-8l-8 8" stroke="currentColor" strokeWidth="1.4"/></svg>
          </button>
        </div>
      </div>
    </div>
  </header>
}

function Tools({tools}) {
  if(!tools) return <p><Spinner/> Checking reviewer & capture status…</p>
  const v=tools.vision
  const title=v.providerLabel?`${v.providerLabel} · ${v.model}`:`Ollama · ${v.model}`
  const extra=!v.ready && (!v.provider || v.provider==='ollama') && !/ollama pull/i.test(v.reason || '')
    ? ' The default local model is installed with ollama pull gemma3:4b.'
    : ''
  return <div className="toolInfo">
    <h3><Sparkles size={16}/> {title}</h3>
    <p>{v.ready?'Ready to review your match VOD and key timestamps.':(v.reason || 'Not ready.')+extra}</p>
    <h3><Clapperboard size={16}/> Replay capture</h3><p>{tools.capture.ready?'League has an open replay.':tools.capture.reason}</p>
  </div>
}

const defaultCatalog = {
  ollama: { label: 'Ollama (Local — Default)', defaultModel: 'gemma3:4b', presets: ['gemma3:4b', 'gemma3:12b', 'qwen2.5vl:7b'] },
  'agy-cli': { label: 'Antigravity Subscription (Neon & Carbon — agy CLI)', cli: 'agy', defaultModel: 'gemini-4-carbon-medium', presets: ['gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-4-neon-high', 'gemini-4-neon-medium', 'gemini-4-hydrogen-medium'] },
  'gemini-cli': { label: 'Gemini Subscription (Gemini CLI)', cli: 'gemini', defaultModel: 'auto', presets: ['auto', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-pro'] },
  'claude-cli': { label: 'Claude Subscription (Claude CLI)', cli: 'claude', defaultModel: 'sonnet', presets: ['sonnet', 'opus', 'claude-sonnet-4-0'] },
  'codex-cli': { label: 'ChatGPT Subscription (Codex CLI)', cli: 'codex', defaultModel: 'auto', presets: ['auto', 'gpt-5', 'o4-mini', 'gpt-4.1'] },
  gemini: { label: 'Google Gemini (API Key)', needsKey: true, defaultModel: 'gemini-2.5-flash', presets: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'] },
  openai: { label: 'OpenAI / ChatGPT (API Key)', needsKey: true, defaultModel: 'gpt-4o', presets: ['gpt-4o', 'gpt-4.1', 'gpt-4.1-mini', 'o4-mini'] },
  anthropic: { label: 'Anthropic / Claude (API Key)', needsKey: true, defaultModel: 'claude-sonnet-4-0', presets: ['claude-sonnet-4-0', 'claude-opus-4-0', 'claude-3-7-sonnet-latest'] },
  custom: { label: 'OpenAI-Compatible (API Key)', defaultModel: 'gpt-4o', presets: [] }
}

function Sheet({kind,data,modal,open,reload,report,stop,tools,checkTools}) {
  const [busy,setBusy]=useState(false)
  const [input,setInput]=useState({riotId:data.account || '',platform:data.games[0]?.id.split('_')[0] || 'NA1',queue:'420',from:new Date().getFullYear()+'-01-01',batch:'80'})
  const [riotApiKey,setRiotApiKey]=useState('')
  const [msg,setMsg]=useState('')
  const [start,setStart]=useState(0)
  const [keep,setKeep]=useState(data.settings.keep)
  const [auto,setAuto]=useState(data.settings.auto)
  const [includeCasualModes,setIncludeCasualModes]=useState(!!data.settings.includeCasualModes)
  const [autoRecord,setAutoRecord]=useState(data.settings.autoRecord!==false)
  const [installDir,setInstallDir]=useState(data.config?.league?.installDir || '')
  const [updateFeedUrl,setUpdateFeedUrl]=useState(data.config?.updates?.feedUrl || '')
  const [autoCheckUpdates,setAutoCheckUpdates]=useState(data.config?.updates?.autoCheck!==false)
  const [autoDownloadUpdates,setAutoDownloadUpdates]=useState(!!data.config?.updates?.autoDownload)
  const upd=data.update || {}
  const aiInit=data.ai || {}
  const catalog=aiInit.catalog || defaultCatalog
  const cliInstalled=aiInit.cliInstalled || {}
  const [aiProvider,setAiProvider]=useState(aiInit.provider || 'ollama')
  const [cloudConsent,setCloudConsent]=useState(!!aiInit.cloudConsent)
  const [aiMode,setAiMode]=useState((aiInit.provider && aiInit.provider!=='ollama') ? 'cloud' : 'local')
  const [aiModels,setAiModels]=useState(()=>({
    ollama:'gemma3:4b', 'agy-cli':'gemini-4-carbon-medium', 'gemini-cli':'auto', 'claude-cli':'sonnet', 'codex-cli':'auto',
    gemini:'gemini-2.5-flash', openai:'gpt-4o', anthropic:'claude-sonnet-4-0', custom:'gpt-4o',
    ...(aiInit.models || {})
  }))
  const [customUrl,setCustomUrl]=useState(aiInit.customUrl || '')
  const [apiKeys,setApiKeys]=useState({})
  const [clearedKeys,setClearedKeys]=useState({})
  const [liveTools,setLiveTools]=useState(tools)
  const currentMeta=catalog[aiProvider] || defaultCatalog.ollama
  const savedHint=!clearedKeys[aiProvider] ? (aiInit.keyHints?.[aiProvider] || '') : ''
  const currentModel=aiModels[aiProvider] ?? currentMeta.defaultModel
  const activeKey=apiKeys[aiProvider] || ''
  const isCleared=!!clearedKeys[aiProvider]
  useEffect(()=>{setLiveTools(tools)},[tools])
  useEffect(()=>{
    if(kind!=='settings') return
    let active=true
    const t=setTimeout(()=>{
      api('tools',{ai:{provider:aiProvider,cloudConsent,model:currentModel,customUrl,apiKey:activeKey,cleared:isCleared}})
        .then(res=>{if(active)setLiveTools(res)})
        .catch(()=>{})
    },200)
    return ()=>{active=false;clearTimeout(t)}
  },[kind,aiProvider,cloudConsent,currentModel,customUrl,activeKey,isCleared])
  const chooseAiMode=mode=>{
    setAiMode(mode)
    if(mode==='local'){
      setAiProvider('ollama')
    } else if(aiProvider==='ollama'){
      const firstInstalledCli=['agy-cli','gemini-cli','claude-cli','codex-cli'].find(k=>cliInstalled[k])
      setAiProvider(firstInstalledCli || 'gemini')
    }
  }
  const setModel=val=>setAiModels(m=>({...m,[aiProvider]:val}))
  const setKey=val=>{
    setApiKeys(k=>({...k,[aiProvider]:val}))
    if(val) setClearedKeys(c=>({...c,[aiProvider]:false}))
  }
  const removeKey=()=>{
    setApiKeys(k=>({...k,[aiProvider]:''}))
    setClearedKeys(c=>({...c,[aiProvider]:true}))
  }
  const close=()=>modal('')
  const run=async fn=>{setBusy(true); setMsg(''); try{await fn()}catch(e){setMsg(e.message)}finally{setBusy(false)}}
  const field=k=>({value:input[k],onChange:e=>{setInput({...input,[k]:e.target.value});setStart(0);setMsg('')}})
  const pickFiles=()=>run(async()=>{
    const result=await desktop.pickImportFiles()
    if(result.canceled) return
    await reload()
    if(result.id){close();open(result)}
  })
  const dropFiles=files=>run(async()=>{
    const paths=[...files].map(f=>desktop.pathForFile(f)).filter(Boolean)
    if(!paths.length) throw new Error('Could not read the dropped file path.')
    const result=await desktop.importPaths(paths)
    await reload()
    if(result.id){close();open(result)}
  })
  const sync=()=>run(async()=>{
    const r=await api('sync',{...input,start,batch:Number(input.batch||80),...(riotApiKey.trim()?{riotApiKey:riotApiKey.trim()}:{})})
    if(riotApiKey.trim()) setRiotApiKey('')
    await reload()
    setStart(r.nextStart)
    setMsg(r.count+' games imported. '+r.skipped+' already saved or unavailable.'+(r.rateLimited?' '+r.rateLimited:'')+(r.nextStart==null?' History complete for this filter.':''))
  })
  return <Modal title={{settings:'Settings',sync:'Sync match history',import:'Import match'}[kind]} close={close}>
    {kind==='settings'?<>
      <div className="config"><div><h3>Auto-record live matches</h3><p>Saves full-game VODs automatically while you play ({data.recorder?.encoder || 'detecting…'}).</p></div>
        <button type="button" className={'switch '+(autoRecord?'enabled':'')} role="switch" aria-label="Auto-record live matches" aria-checked={autoRecord} onClick={()=>setAutoRecord(!autoRecord)}><span/></button></div>
      <div className="config"><div><h3>Pre-download past replays</h3><p>Off by default to save CPU &amp; disk. Replays load when you click a match.</p></div>
        <button type="button" className={'switch '+(auto?'enabled':'')} role="switch" aria-label="Automatic downloads" aria-checked={auto} onClick={()=>setAuto(!auto)}><span/></button></div>
      <div className="config"><div><h3>Include ARAM &amp; Normal games</h3><p>Off by default (Ranked Solo/Duo &amp; Flex only). Turn on to also review ARAM and Normal games.</p></div>
        <button type="button" className={'switch '+(includeCasualModes?'enabled':'')} role="switch" aria-label="Include ARAM and Normal games" aria-checked={includeCasualModes} onClick={()=>setIncludeCasualModes(!includeCasualModes)}><span/></button></div>
      <div className="config"><div><h3>VOD &amp; replay storage limit</h3><p>Keeps the newest {keep} games of VODs &amp; replays ({data.stored} replays stored)</p></div>
        <Select label="Replay limit" options={[3,5,10].map(n=>[n,n+' games'])} value={keep} change={v=>setKeep(Number(v))}/></div>
      <small>Older MP4 VODs and auto-downloaded replays are pruned automatically. Match stats, AI verdicts, and notes always stay saved.</small>
      <div className="aiBox">
        <h3><Sparkles size={16}/>AI reviewer</h3>
        <p>Choose <strong>Local AI</strong> if your PC has a capable GPU/RAM, or <strong>Cloud AI</strong> as an optional, consent-based alternative with zero local model overhead.</p>
        <div className="aiModeGrid" role="radiogroup" aria-label="AI processing mode">
          <button type="button" role="radio" aria-checked={aiMode==='local'} className={'aiModeCard'+(aiMode==='local'?' active':'')} onClick={()=>chooseAiMode('local')}>
            <div className="between"><b><HardDrive size={14}/> Local AI</b><span className="verdictBadge">{aiMode==='local'?'Selected':'100% Local'}</span></div>
            <small>Runs Ollama on your own hardware. Zero data leaves your PC; requires a local vision model &amp; VRAM.</small>
          </button>
          <button type="button" role="radio" aria-checked={aiMode==='cloud'} className={'aiModeCard'+(aiMode==='cloud'?' active':'')} onClick={()=>chooseAiMode('cloud')}>
            <div className="between"><b><Wifi size={14}/> Cloud AI</b><span className="verdictBadge">{aiMode==='cloud'?'Selected':'Fast · No GPU Req.'}</span></div>
            <small>Optional, consent-based. Sends up to 12 selected 1280px match frames (usernames omitted from prompt).</small>
          </button>
        </div>
        {aiMode==='cloud'&&<div className="config consentRow">
          <div>
            <h3>Consent to send selected match frames to Cloud AI</h3>
            <p>Required for Cloud AI. Only up to 12 selected JPEG stills and match timestamps are sent when you click Review.</p>
          </div>
          <button type="button" className={'switch '+(cloudConsent?'enabled':'')} role="switch" aria-label="Consent to send selected frames to Cloud AI" aria-checked={cloudConsent} onClick={()=>setCloudConsent(!cloudConsent)}><span/></button>
        </div>}
        {aiMode==='cloud'&&<label>Cloud provider
          <select value={aiProvider==='ollama'?'gemini':aiProvider} onChange={e=>setAiProvider(e.target.value)}>
            <optgroup label="Use Your Subscription (No API Key)">
              <option value="agy-cli">Antigravity (Gemini 4 Neon &amp; Carbon — agy CLI{cliInstalled['agy-cli']?' — Installed':''})</option>
              <option value="gemini-cli">Gemini Subscription (Gemini CLI{cliInstalled['gemini-cli']?' — Installed':''})</option>
              <option value="claude-cli">Claude Pro / Max (Claude CLI{cliInstalled['claude-cli']?' — Installed':''})</option>
              <option value="codex-cli">ChatGPT Plus / Pro (Codex CLI{cliInstalled['codex-cli']?' — Installed':''})</option>
            </optgroup>
            <optgroup label="Developer API Keys">
              <option value="gemini">Google Gemini (API Key)</option>
              <option value="openai">OpenAI / ChatGPT (API Key)</option>
              <option value="anthropic">Anthropic / Claude (API Key)</option>
              <option value="custom">OpenAI-Compatible (OpenRouter, xAI, LM Studio…)</option>
            </optgroup>
          </select>
        </label>}
        {aiMode==='cloud'&&aiProvider==='custom'&&<label>Endpoint base URL
          <input value={customUrl} onChange={e=>setCustomUrl(e.target.value)} placeholder="https://openrouter.ai/api/v1"/>
        </label>}
        <label>{aiMode==='local'?'Local Ollama vision model':'Vision model'}
          <input value={currentModel} onChange={e=>setModel(e.target.value)} placeholder={currentMeta.defaultModel}/>
        </label>
        {currentMeta.presets?.length>0&&<div className="chips">
          {currentMeta.presets.map(preset=><button type="button" key={preset} className={'chip'+(currentModel===preset?' active':'')} onClick={()=>setModel(preset)}>{preset}</button>)}
        </div>}
        {aiMode==='local'&&<small>Runs locally via <code>127.0.0.1:11434</code>. Don&apos;t want local hardware overhead? Switch to <strong>Cloud AI</strong> above.</small>}
        {aiMode==='cloud'&&currentMeta.cli&&<small>{cliInstalled[aiProvider]
          ? `Detected "${currentMeta.cli}" CLI on this PC. Selected frames are reviewed through your signed-in subscription.`
          : (currentMeta.setupHint || `Install "${currentMeta.cli}" CLI and sign in to use your subscription.`)}</small>}
        {aiMode==='cloud'&&(currentMeta.needsKey || aiProvider==='custom')&&<label>
          <span className="keyMeta">
            <span><KeyRound size={14}/> API key {aiProvider==='custom'&&<small>(optional for localhost)</small>}</span>
            {savedHint&&<span className="row"><span className="keyBadge">Saved: {savedHint}</span>
              {savedHint!=='From .env'&&<button type="button" className="link muted" onClick={removeKey}><Trash2 size={13}/>Clear</button>}</span>}
          </span>
          <input type="password" autoComplete="off" spellCheck="false" value={apiKeys[aiProvider] || ''} onChange={e=>setKey(e.target.value)}
            placeholder={savedHint?`Keep saved key (${savedHint}) or paste a new key`:`Paste your ${currentMeta.label} key`}/>
          <small>Encrypted locally on this PC with Windows Data Protection (DPAPI).</small>
        </label>}
      </div>
      <div className="aiBox">
        <div className="between">
          <h3><CloudDownload size={16}/>App updates <small>v{upd.version || '1.0.0'}</small></h3>
          <button type="button" className="link" disabled={busy||upd.status==='checking'||upd.status==='downloading'} onClick={()=>run(async()=>{
            const s=await desktop.checkUpdate()
            await reload()
            if(s?.message) setMsg(s.message)
          })}>{upd.status==='checking'?<Spinner/>:<RefreshCw size={14}/>}Check now</button>
        </div>
        <p>{upd.message || 'Automatically checks for new Coach Donger releases.'}</p>
        {upd.status==='downloading'&&<progress className="wide" value={upd.progress||0} max={1}/>}
        {upd.status==='available'&&<button type="button" className="primary wide" disabled={busy} onClick={()=>run(async()=>{await desktop.downloadUpdate();await reload()})}><Download size={16}/>Download update v{upd.availableVersion}</button>}
        {upd.status==='downloaded'&&<button type="button" className="primary wide" disabled={busy} onClick={()=>run(async()=>{await desktop.installUpdate()})}><Download size={16}/>Restart &amp; install v{upd.availableVersion}</button>}
        <div className="config"><div><h3>Check for updates on startup</h3><p>Notifies you when a new release is available.</p></div>
          <button type="button" className={'switch '+(autoCheckUpdates?'enabled':'')} role="switch" aria-label="Check for updates on startup" aria-checked={autoCheckUpdates} onClick={()=>setAutoCheckUpdates(!autoCheckUpdates)}><span/></button></div>
        <div className="config"><div><h3>Download updates automatically</h3><p>Downloads in the background when a new version is published.</p></div>
          <button type="button" className={'switch '+(autoDownloadUpdates?'enabled':'')} role="switch" aria-label="Download updates automatically" aria-checked={autoDownloadUpdates} onClick={()=>setAutoDownloadUpdates(!autoDownloadUpdates)}><span/></button></div>
      </div>
      <details className="advBox">
        <summary className="advSummary">
          <span className="row" style={{gap:8}}><Settings2 size={15}/>Advanced &amp; Diagnostics</span>
          <ChevronRight size={15} className="advChevron"/>
        </summary>
        <div className="advBody">
          <div className="between">
            <h3><FolderOpen size={15}/>League path &amp; config</h3>
            <button type="button" className="link" onClick={()=>desktop.openConfig().then(()=>report('Opened config.json in Explorer.')).catch(e=>report(e.message))}><FolderOpen size={14}/>Open config.json</button>
          </div>
          <label>League of Legends install folder <small>(leave blank to auto-detect)</small>
            <div className="row">
              <input value={installDir} onChange={e=>setInstallDir(e.target.value)} placeholder={`Auto-detected: ${data.detectedInstallDir || 'C:/Riot Games/League of Legends'}`}/>
              <button type="button" className="secondary" onClick={()=>desktop.pickLeagueDir().then(r=>{if(!r.canceled){setInstallDir(r.folder);reload()}}).catch(e=>report(e.message))}>Browse</button>
            </div>
          </label>
          <label>Update feed URL or GitHub repo
            <input value={updateFeedUrl} onChange={e=>setUpdateFeedUrl(e.target.value)} placeholder="https://github.com/owner/repo or https://host/releases/"/>
          </label>
          <div className="notice"><Radio size={17}/><div><b>{data.watch.phase || 'Client status'}</b><p>{data.watch.message}</p></div></div>
          {data.errors.map(e=><p key={e}>{e}</p>)}
          <Tools tools={liveTools}/>
        </div>
      </details>
      {msg&&<p role="status" className="notice">{msg}</p>}
      <div className="between modalActions"><button type="button" className="link muted" disabled={busy} onClick={()=>run(async()=>{await desktop.quit()})}><Power size={15}/>Quit Coach Donger</button>
        <button type="button" className="primary" disabled={busy} onClick={()=>run(async()=>{
          const clearKeys=Object.entries(clearedKeys).filter(([,v])=>v).map(([k])=>k)
          const finalProvider=aiMode==='local'?'ollama':(aiProvider==='ollama'?'gemini':aiProvider)
          await api('settings',{keep,auto,includeCasualModes,autoRecord,installDir,updates:{feedUrl:updateFeedUrl,autoCheck:autoCheckUpdates,autoDownload:autoDownloadUpdates},ai:{provider:finalProvider,cloudConsent,models:aiModels,customUrl,apiKeys,clearKeys}})
          await reload()
          await checkTools?.()
          close()
          report('Settings saved.')
        })}>{busy?<Spinner/>:<Check size={15}/>} Save settings</button></div>
    </>:kind==='import'?<>
      <p>Choose downloaded replays or Riot Match-v5 JSON. Coach Donger reads the files directly from disk and saves the analysis.</p>
      <button type="button" className="drop" disabled={busy} onClick={pickFiles} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();dropFiles(e.dataTransfer.files)}}>
        {busy?<Spinner/>:<FileUp size={30}/>}<b>Choose files or drop them here</b><small>.rofl · .json</small>
      </button>
      <p>For MP4 and WebM video, open its match first and choose <strong>Add video</strong> to cut highlights.</p>
      <button className="secondary wide" onClick={()=>modal('sync')}><CloudDownload size={17}/>Sync from Riot history</button>
      <button className="link" onClick={()=>{close();open({id:'DEMO_2026'})}}>Explore a sample match <ChevronRight size={15}/></button>
    </>:<>
      <p>Sync your live Rank, LP, and match history from <strong>OP.GG</strong> (free, no key needed), or pull older games from Riot.</p>
      <label>Riot ID<input {...field('riotId')} placeholder="Name#Tag"/></label>
      <div className="fieldRow"><label>Region<select {...field('platform')}>{[
        ['NA1','North America'],
        ['EUW1','Europe West'],
        ['EUN1','Europe Nordic & East'],
        ['KR','Korea'],
        ['JP1','Japan'],
        ['OC1','Oceania'],
        ['BR1','Brazil'],
        ['LA1','Latin America North'],
        ['LA2','Latin America South'],
        ['TR1','Turkey'],
        ['RU','Russia'],
        ['ME1','Middle East'],
        ['SG2','Singapore'],
        ['TW2','Taiwan'],
        ['VN2','Vietnam'],
        ['TH2','Thailand'],
        ['PH2','Philippines']
      ].map(([code,name])=><option key={code} value={code}>{name}</option>)}</select></label>
      <label>Queue<select {...field('queue')}><option value="420">Ranked Solo/Duo</option><option value="440">Ranked Flex</option><option value="400">Normal Draft</option><option value="480">Swiftplay</option><option value="450">ARAM</option><option value="2400">ARAM: Mayhem</option><option value="">All queues (Ranked, Normal, ARAM)</option></select></label></div>
      <button type="button" className="primary wide" disabled={busy||!input.riotId.includes('#')} onClick={()=>run(async()=>{
        const prof=await desktop.refreshOpgg(input.riotId,input.platform)
        await reload()
        setMsg(`Synced OP.GG profile for ${prof.riotId} (${prof.rankLabel}${prof.winRate!=null?' · '+prof.winRate+'% WR':''}).`)
      })}>{busy?<Spinner/>:<RefreshCw size={16}/>}Sync OP.GG Profile &amp; Stats (Free)</button>
      <div className="aiBox">
        <div className="between">
          <h3>Older Season History (Riot Key)</h3>
          <a className="link" href="https://developer.riotgames.com/" target="_blank" rel="noreferrer">Get free key ↗</a>
        </div>
        <p>Optional: add a free Riot key to import hundreds of older ranked games from earlier in the season.</p>
        <label>Riot API key {data.riotKeyHint&&<small>(saved: {data.riotKeyHint})</small>}
          <div className="row">
            <input type="password" value={riotApiKey} onChange={e=>setRiotApiKey(e.target.value)} placeholder={data.hasKey?'Saved — paste new key to replace':'RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'}/>
            {data.hasKey&&<button type="button" className="secondary" disabled={busy} onClick={()=>run(async()=>{await api('sync',{clearRiotKey:true});await reload();setMsg('Saved Riot API key removed.')})}>Clear</button>}
          </div>
        </label>
        <div className="fieldRow">
          <label>Since<input type="date" {...field('from')}/></label>
          <label>Games per sync<select {...field('batch')}><option value="20">20 games</option><option value="50">50 games</option><option value="80">80 games (recommended)</option><option value="150">150 games</option></select></label>
        </div>
        <button className="secondary wide" disabled={busy||(!data.hasKey&&!riotApiKey.trim())||start===null} onClick={sync}>{busy?<Spinner/>:<CloudDownload size={17}/>}{start?`Sync next ${input.batch} games from Riot (offset ${start})`:`Sync ${input.batch} games from Riot`}</button>
      </div>
    </>}
    {kind!=='settings'&&msg&&<p role="status" className="notice">{msg}</p>}
  </Modal>
}

function App(){
  const [data,setData]=useState(null)
  const [route,setRoute]=useState(location.hash.slice(1)||'home')
  const [sheet,modal]=useState('')
  const [tools,setTools]=useState(null)
  const [checking,setChecking]=useState(false)
  const [toast,report]=useState('')
  const [stopped,setStopped]=useState(false)
  const [revision,bump]=useState(0)
  const [winState,setWinState]=useState({maximized:false,focused:true})
  const bodyRef=useRef()
  const prevJobStatusRef=useRef('')
  const go=(name)=>{location.hash=name}
  const open=(g,kind='')=>go('reviews/'+g.id+(kind?'/'+kind:''))
  const [page,id,kind]=route.split('/')
  const reload=async()=>{
    const d=await api('library')
    const prev=prevJobStatusRef.current
    const curr=d?.job?.status||''
    prevJobStatusRef.current=curr
    if(prev==='running'&&curr&&curr!=='running'){
      bump(v=>v+1)
      if(d.job?.message) report(d.job.message)
    }
    setData(d)
    return d
  }
  const winAct=action=>desktop.windowAction(action).then(s=>{if(s)setWinState(s)}).catch(e=>report(e.message))
  const refresh=async()=>{
    setChecking(true)
    try {const d=await api('check',{});setData(d);report(d.watch.message)}catch(e){report(e.message)}
    finally{setChecking(false)}
  }
  const toggleCasual=async()=>{
    const next=!data?.settings?.includeCasualModes
    try {
      const d=await api('settings',{includeCasualModes:next})
      setData(d)
      report(next?'Showing ARAM & Normal games alongside Ranked.':'Showing Ranked Solo/Duo & Flex only.')
    } catch(e) { report(e.message) }
  }
  const checkTools=()=>api('tools').then(setTools).catch(e=>report(e.message))
  useEffect(()=>{
    function update(){setRoute(location.hash.slice(1)||'home');bodyRef.current?.scrollTo(0,0)}
    window.addEventListener('hashchange',update)
    const off=window.leagueCoach?.onUpdate?.(()=>{
      reload().then(()=>bump(v=>v+1)).catch(()=>{})
    })
    const offWin=desktop.onWindowState?.(s=>{if(s)setWinState(s)})
    desktop.windowAction('state').then(s=>{if(s)setWinState(s)}).catch(()=>{})
    reload().catch(e=>report(e.message))
    return ()=>{window.removeEventListener('hashchange',update);off?.();offWin?.()}
  },[])
  useEffect(()=>{if(sheet==='settings'||id) checkTools()},[sheet,id])
  useEffect(()=>{
    if(stopped) return
    let active=true
    const timer=setInterval(async()=>{
      try{
        const s=await api('status')
        if(!active)return
        if(s.job?.status!==data?.job?.status || s.watch.checked!==data?.watch?.checked ||
           s.recorder?.status!==data?.recorder?.status || s.recorder?.message!==data?.recorder?.message ||
           s.update?.status!==data?.update?.status || s.update?.progress!==data?.update?.progress ||
           (typeof s.matchCount==='number' && s.matchCount!==data?.games?.length)){
          await reload()
          bump(v=>v+1)
        } else if(s.job?.status==='running')setData(d=>({...d,...s}))
      }catch{if(active)report('Lost connection to the Coach Donger backend.')}
    },data?.job?.status==='running'?1000:4500)
    return ()=>{active=false;clearInterval(timer)}
  },[data?.job?.status,data?.watch?.checked,stopped])
  useEffect(()=>{if(toast){const t=setTimeout(()=>report(''),5500);return ()=>clearTimeout(t)}},[toast])
  const job=data?.job
  if(stopped) return <div className="clientShell focused"><div className="empty"><h1>Coach Donger closed</h1><p>Reopen Coach Donger to resume.</p></div></div>
  return <div className={'clientShell'+(winState.maximized?' maximized':'')+(winState.focused?' focused':'')}>
    <span className="frameCorner tl" aria-hidden="true"/><span className="frameCorner tr" aria-hidden="true"/>
    <span className="frameCorner bl" aria-hidden="true"/><span className="frameCorner br" aria-hidden="true"/>
    <Header {...{data,page,go,modal,winState,winAct}}/>
    <div className="clientBody" ref={bodyRef}>
      <main className="container">
        {job?.status==='running'&&(()=>{
          const jobGame=data?.games?.find(g=>g.id===job.id)
          const jobLabel=jobGame?`${jobGame.player.champion}${jobGame.opponent?' vs '+jobGame.opponent:''}`:job.id
          const pct=Math.round((job.progress||0)*100)
          const isOther=id && job.id!==id
          return <div className="running">
            <Spinner/>
            <div className="runningMeta">
              <b>{isOther?`Another replay is in progress (${jobLabel})`:`${jobLabel}`}</b>
              <small>{job.message}</small>
            </div>
            <div className="runningBar">
              <progress value={job.progress||0} max={1}/>
              <span>{pct}%</span>
            </div>
            {job.id!==id&&<button className="link" onClick={()=>go('reviews/'+job.id)}>View match</button>}
            <button className="link muted" onClick={()=>api('cancel',{}).catch(e=>report(e.message))}>Cancel</button>
          </div>
        })()}
        {!data?<div className="empty"><Spinner/> Reading matches…</div>:id?<Review key={id} {...{id,kind,go,open,report,modal,data,reload,tools,revision,checkTools}}/>:
          <Overview {...{data,page,go,open,modal,refresh,checking,toggleCasual}}/>}
        {data&&sheet&&<Sheet key={sheet} {...{data,modal,open,reload,report,tools,checkTools}} kind={sheet} stop={()=>setStopped(true)}/>}
      </main>
      <footer className="container appFooter">
        <b>Powered by OP.GG &amp; Lolalytics</b>
        <span className="footerDot">·</span>
        <span>Coach Donger is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</span>
      </footer>
    </div>
    {toast&&<button className="toast" role="status" onClick={()=>report('')}>{toast} <X size={16}/></button>}
  </div>
}
createRoot(document.getElementById('root')).render(<App/>)
