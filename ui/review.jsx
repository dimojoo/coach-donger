import React,{useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Camera,Check,ChevronLeft,ChevronRight,Clapperboard,ClipboardCopy,Coins,Compass,Copy,Download,ExternalLink,Film,Flag,FolderOpen,HardDrive,Image,Lightbulb,Pause,Play,RefreshCw,RotateCcw,RotateCw,Scale,Settings2,Skull,Sparkles,Square,Swords,Target,TrendingDown,TrendingUp,Upload,Users,Video,Volume2,VolumeX,Wifi} from 'lucide-react'
import {api,desktop,Avatar,fmt,names,Modal,Score,Select,Spinner,clock,date,roleName,formatQueue,avatarStyle} from './common'

const kinds={ai:['AI Review',Sparkles],opening:['Opening',Flag],farm:['Farming',Coins],trade:['Trades',Scale],kill:['Kills',Swords],death:['Deaths',Skull],fight:['Teamfights',Users]}
const roleRank={TOP:0,JUNGLE:1,MIDDLE:2,BOTTOM:3,UTILITY:4,SUPPORT:4}
const DD_FALLBACK='16.24.1'
const itemUrl=(id,ver)=>`https://ddragon.leagueoflegends.com/cdn/${ver}/img/item/${id}.png`
const fmtK=n=>n==null?'—':n>=1000?(n/1000).toFixed(1)+'k':String(Math.round(n))
const isNonRiftQueue=q=>/\baram\b|kiwi|\barena\b|\bbrawl\b/i.test(String(q||''))

function Scoreboard({game,player,ownPlayerId,demo,onSelectPlayer}) {
  const parts=Array.isArray(game.participants)?game.participants:[]
  if(!parts.length) return null
  const ddVer=/^\d+\.\d+$/.test(game.patch||'') ? `${game.patch}.1` : DD_FALLBACK
  const durationMin=Math.max(1,(game.duration||1800)/60)
  const maxDmg=Math.max(1,...parts.map(x=>x.damage||0))
  const nonRift=isNonRiftQueue(game.queue)
  const sortTeam=list=>[...list].sort((a,b)=>(roleRank[a.role]??9)-(roleRank[b.role]??9)||a.id-b.id)
  const blue=sortTeam(parts.filter(x=>x.team===100))
  const red=sortTeam(parts.filter(x=>x.team===200))
  const teams=[
    {id:100,label:'Blue Team',cls:'blue',rows:blue},
    {id:200,label:'Red Team',cls:'red',rows:red}
  ].filter(t=>t.rows.length)

  return <section className="panel scoreboard">
    <div className="panelHead between">
      <h2><Users size={18}/>Match Scoreboard</h2>
      <small>Click any player to switch perspective · Patch {game.patch || 'Live'}</small>
    </div>
    <div className="sbTeams">
      {teams.map(team=>{
        const won=team.rows.some(r=>r.win===true)
        const lost=team.rows.some(r=>r.win===false)
        const tKills=team.rows.reduce((s,r)=>s+(r.kills||0),0)
        const tDeaths=team.rows.reduce((s,r)=>s+(r.deaths||0),0)
        const tAssists=team.rows.reduce((s,r)=>s+(r.assists||0),0)
        const tGold=team.rows.reduce((s,r)=>s+(r.gold||0),0)
        const tDmg=team.rows.reduce((s,r)=>s+(r.damage||0),0)
        return <div key={team.id} className={'sbTeam '+team.cls}>
          <div className="sbTeamHead between">
            <div className="row" style={{gap:10}}>
              <b className={won?'green':lost?'red':''}>{won?'Victory':lost?'Defeat':team.label}</b>
              <span className="sbSide">{team.label}</span>
            </div>
            <div className="row sbTeamTotals">
              <span><strong>{tKills}</strong> / {tDeaths} / {tAssists}</span>
              <span>{fmtK(tGold)} gold</span>
              <span>{fmtK(tDmg)} dmg</span>
            </div>
          </div>
          <div className="sbRow sbCols">
            <span>Champion</span>
            <span>Items</span>
            <span>K / D / A</span>
            <span>Damage</span>
            <span>CS</span>
            <span>Gold</span>
            <span>Vision</span>
          </div>
          {team.rows.map(r=>{
            const isViewing=r.id===player.id
            const isMe=r.id===(ownPlayerId || player.id)
            const kda=r.deaths>0?((r.kills+r.assists)/r.deaths).toFixed(2):(r.kills!=null?'Perfect':'—')
            const kp=tKills>0&&r.kills!=null&&r.assists!=null?Math.round(100*(r.kills+r.assists)/tKills):null
            const csMin=r.cs!=null?(r.cs/durationMin).toFixed(1):null
            const dmgPct=Math.max(2,Math.round(100*(r.damage||0)/maxDmg))
            const items=Array.isArray(r.items)?r.items:[0,0,0,0,0,0,0]
            const core=items.slice(0,6)
            const trinket=items[6]||0
            return <button key={r.id} type="button" className={'sbRow sbPlayer'+(isViewing?' me':'')} onClick={()=>onSelectPlayer(r.id)}>
              <span className="sbChamp">
                <span className="sbPortrait">
                  <Avatar id={r.champion} size={34}/>
                  {r.level!=null&&<em className="sbLvl">{r.level}</em>}
                </span>
                <span className="sbIdent">
                  <b>{names(r.champion)} {isMe&&<span className="sbYou">YOU</span>}{isViewing&&!isMe&&<span className="sbYou">POV</span>}</b>
                  <small>{roleName[r.role] || (nonRift ? (formatQueue(game.queue) || 'ARAM') : 'Flex')}{r.name?` · ${r.name.split('#')[0]}`:''}</small>
                </span>
              </span>
              <span className="sbItems">
                {core.map((itemId,idx)=>itemId>0
                  ? <img key={idx} className="sbItem" src={itemUrl(itemId,ddVer)} alt="" loading="lazy"
                      onError={e=>{if(!e.currentTarget.dataset.fb){e.currentTarget.dataset.fb='1';e.currentTarget.src=itemUrl(itemId,DD_FALLBACK)}else{e.currentTarget.style.visibility='hidden'}}}/>
                  : <span key={idx} className="sbItem sbEmpty"/>)}
                {trinket>0
                  ? <img className="sbItem trinket" src={itemUrl(trinket,ddVer)} alt="" loading="lazy"
                      onError={e=>{if(!e.currentTarget.dataset.fb){e.currentTarget.dataset.fb='1';e.currentTarget.src=itemUrl(trinket,DD_FALLBACK)}else{e.currentTarget.style.visibility='hidden'}}}/>
                  : <span className="sbItem trinket sbEmpty"/>}
              </span>
              <span className="sbKda">
                <Score p={r}/>
                <small>{kda} KDA{kp!=null?` · ${kp}%`:''}</small>
              </span>
              <span className="sbDmg">
                <b>{fmtK(r.damage)}</b>
                <span className="sbDmgTrack"><span className="sbDmgFill" style={{width:dmgPct+'%'}}/></span>
              </span>
              <span className="sbNum">
                <b>{fmt(r.cs)}</b>
                <small>{csMin!=null?csMin+'/m':'—'}</small>
              </span>
              <span className="sbNum">
                <b>{fmtK(r.gold)}</b>
                <small>{r.gold!=null?Math.round(r.gold/durationMin)+'/m':'—'}</small>
              </span>
              <span className="sbNum">
                <b>{fmt(r.vision)}</b>
                <small>{r.wardsPlaced!=null?`${r.wardsPlaced}w${r.wardsKilled!=null?' / '+r.wardsKilled+'k':''}`:'vision'}</small>
              </span>
            </button>
          })}
        </div>
      })}
    </div>
  </section>
}

function parseClockSec(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function highlightInlineTimes(text, onJump) {
  if (!text) return null
  const parts = String(text).split(/(\b\d{1,2}:\d{2}(?:[–-]\d{1,2}:\d{2})?\b)/g)
  return parts.map((part, idx) => {
    const m = /^(\d{1,2}:\d{2})(?:[–-]\d{1,2}:\d{2})?$/.exec(part)
    if (!m) return <React.Fragment key={idx}>{part}</React.Fragment>
    const sec = parseClockSec(m[1])
    return <button key={idx} type="button" className="aiInlineTime" onClick={() => sec != null && onJump?.(sec)} title={`Jump to ${m[1]}`}>{part}</button>
  })
}

function humanizeAiReviewText(raw) {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/\bIn\s+(?:Frames|Panels)\s*#?\d{1,2}\s*(?:[–—-]|to|and|through)\s*#?\d{1,2}\b/gi, 'At these timestamps')
    .replace(/\b(?:Frames|Panels)\s*#?\d{1,2}\s*(?:[–—-]|to|and|through)\s*#?\d{1,2}\b/gi, 'These moments')
    .replace(/\bIn\s+(?:Frame|Panel)\s*#?\d{1,2}\b/gi, 'At this timestamp')
    .replace(/\b(?:Frame|Panel)\s*#?\d{1,2}\b/gi, 'This moment')
    .replace(/\bframe-\d{1,2}\.jpe?g\b/gi, 'the VOD')
    .replace(/\b(?:the\s+)?replay\s+stills\b/gi, 'the VOD')
    .replace(/\b(?:these|the)\s+stills\b/gi, 'the VOD')
    .replace(/\bpre-lane\s+frames\b/gi, 'pre-lane moments')
    .replace(/\b(?:omniscient\s+full-map|omniscient|full-map)\s+telemetry\b/gi, 'full-map state')
    .replace(/\btelemetry\b/gi, 'map state')
    .trim()
}

function parseAiVerdicts(text) {
  const blocks = humanizeAiReviewText(text).split(/\n\s*\n+/).map(b => b.trim()).filter(Boolean)
  return blocks.map((block, i) => {
    const m = /^(?:\*\*)?(\d{1,2}:\d{2})(?:\*\*)?\s+\[(RIGHT|WRONG|HIGHLIGHT|OUTPLAY|LIMIT\s*TEST|SPICY|RESET)\]\s*([\s\S]+)$/i.exec(block)
    if (!m) {
      return { id: `ai-${i}`, kind: 'ai', isAi: true, note: true, time: null, timeStr: '', verdict: 'mixed', title: 'AI Note', body: block, fix: '' }
    }
    const timeStr = m[1]
    const timeSec = parseClockSec(timeStr)
    const rawTag = m[2].toUpperCase().replace(/\s+/g, ' ').trim()
    const isCasualTag = !['RIGHT', 'WRONG'].includes(rawTag)
    const isRight = rawTag === 'RIGHT' || rawTag === 'HIGHLIGHT' || rawTag === 'OUTPLAY'
    const isNeutral = rawTag === 'RESET'
    const badgeLabel = rawTag === 'RIGHT' ? 'Right'
      : rawTag === 'WRONG' ? 'Wrong'
      : rawTag === 'HIGHLIGHT' || rawTag === 'OUTPLAY' ? 'Highlight'
      : rawTag === 'RESET' ? 'Reset'
      : 'Limit Test'
    let rest = m[3].trim()
    let title = ''
    const colonIdx = rest.indexOf(':')
    if (colonIdx > 0 && colonIdx <= 90 && !/^(?:Fix|Try|Tip|http)/i.test(rest.slice(0, colonIdx))) {
      title = rest.slice(0, colonIdx).replace(/^\*\*|\*\*$/g, '').trim()
      rest = rest.slice(colonIdx + 1).trim()
    }
    let body = rest
    let fix = ''
    let fixLabel = isCasualTag ? 'Try' : 'Fix'
    const fixMatch = /\s+(?:\*\*)?(Fix|Try|Tip):(?:\*\*)?\s+([\s\S]+)$/i.exec(rest)
    if (fixMatch) {
      fixLabel = /^fix$/i.test(fixMatch[1]) ? (isCasualTag ? 'Try' : 'Fix') : fixMatch[1][0].toUpperCase() + fixMatch[1].slice(1).toLowerCase()
      body = rest.slice(0, fixMatch.index).trim()
      fix = fixMatch[2].trim()
    }
    const t = timeSec ?? 0
    const verdict = isRight ? 'good' : isNeutral ? 'mixed' : 'bad'
    return {
      id: `ai-${i}`,
      kind: 'ai',
      isAi: true,
      isCasualTag,
      note: false,
      time: timeSec,
      start: Math.max(0, t - 8),
      end: t + 12,
      timeStr,
      isRight,
      badgeLabel,
      fixLabel,
      verdict,
      verdictLabel: `AI · ${badgeLabel}`,
      title: title || (isRight ? (isCasualTag ? 'Clutch Play' : 'AI: Good play') : isNeutral ? 'Gold Reset Check' : (isCasualTag ? 'Limit Test' : 'AI: Mistake')),
      detail: body,
      coaching: fix,
      body,
      fix
    }
  })
}

function AiVerdicts({ text, onJump }) {
  const items = parseAiVerdicts(text)
  if (!items.length) return null
  return <div className="aiVerdictList">
    {items.map((item, i) => {
      if (item.note) {
        return <div key={i} className="aiCard note">
          <p className="aiBody">{highlightInlineTimes(item.body, onJump)}</p>
        </div>
      }
      const tone = item.verdict === 'good' ? 'good' : item.verdict === 'bad' ? 'bad' : ''
      return <div key={i} className={'aiCard ' + (tone || 'note')}>
        <div className="aiCardHead">
          <button type="button" className="aiTimePill" onClick={() => item.time != null && onJump?.(item.time)} title={`Jump video to ${item.timeStr}`}>
            <Play size={11}/>{item.timeStr}
          </button>
          <span className={'verdictBadge ' + tone}>{item.badgeLabel}</span>
          {item.title && <h3>{item.title}</h3>}
        </div>
        {item.body && <p className="aiBody">{highlightInlineTimes(item.body, onJump)}</p>}
        {item.fix && <div className="aiFixBox">
          <span className="aiFixTag">{item.fixLabel || 'Fix'}</span>
          <span>{highlightInlineTimes(item.fix, onJump)}</span>
        </div>}
      </div>
    })}
  </div>
}

function AddVideo({game,tools,close,start,checkTools,report}){
  const [file,choose]=useState(null)
  const [offset,shift]=useState(0)
  const [fullGame,setFullGame]=useState(true)
  const pick=async()=>{
    try{
      const res=await desktop.pickVideoFile()
      if(!res.canceled) choose({filePath:res.filePath,name:res.name})
    }catch(e){report(e.message)}
  }
  const drop=e=>{
    e.preventDefault()
    const dropped=e.dataTransfer.files[0]
    if(!dropped) return
    const filePath=desktop.pathForFile(dropped)
    if(!filePath) return report('Could not read the dropped video path.')
    if(!/\.(mp4|webm)$/i.test(dropped.name)) return report('Choose an MP4 or WebM recording.')
    choose({filePath,name:dropped.name})
  }
  return <Modal title="Add video" close={close}>
    <p>{fullGame
      ? 'Attach your full-game MP4 so every highlight and AI review timestamp can seek anywhere in the match.'
      : `Coach Donger will cut ${game.clips.length} clips totaling ${clock(game.reviewSeconds)} directly from your recording on disk.`}</p>
    <button type="button" className="drop" onClick={pick} onDragOver={e=>e.preventDefault()} onDrop={drop}>
      <Upload size={26}/><b>{file?.name || 'Choose a game recording'}</b><small>MP4 or WebM · reads directly from disk</small>
    </button>
    <div className="config"><div><h3>Keep full-game video</h3><p>Recommended so all AI review timestamps work across the whole match.</p></div>
      <button type="button" className={'switch '+(fullGame?'enabled':'')} role="switch" aria-label="Keep full-game video" aria-checked={fullGame} onClick={()=>setFullGame(!fullGame)}><span/></button></div>
    <label>Game start in recording (seconds)<input type="number" value={offset} step="any" onChange={e=>shift(e.target.value)}/></label>
    <small>Use 30 if the game begins 30 seconds into the video. Use −30 if recording began 30 seconds late.</small>
    <button className="primary wide" disabled={!file} onClick={()=>start('cut',{filePath:file.filePath,offset:Number(offset),fullGame})}>{fullGame?'Attach full-game VOD':'Cut highlights'}</button>
    <div className="between"><h3>Capture from League</h3><button className="icon" onClick={checkTools} aria-label="Check capture status"><RefreshCw size={16}/></button></div>
    <p>{tools?.capture.ready?'Confirm the open replay is '+game.id+' and lock the camera on '+names(game.player.champion)+'. Recording runs at normal speed.':tools?.capture.reason || 'Checking replay…'}</p>
    <button className="secondary wide" disabled={!tools?.capture.ready} onClick={()=>start('capture',{fullGame})}><Video size={17}/> {fullGame?'Record full game from open replay':'Record highlights from open replay'}</button>
  </Modal>
}

export function Review({id,kind,go,open,report,modal,data,reload,tools,revision,checkTools}){
  const [game,setGame]=useState(null)
  const [error,setError]=useState('')
  const [filter,chooseFilter]=useState(kind||'all')
  const [selected,select]=useState(null)
  const [video,play]=useState('')
  const [notes,setNotes]=useState('')
  const [noteStatus,setNoteStatus]=useState('idle')
  const [consoleTab,setConsoleTab]=useState('ai')
  const [playbackRate,setPlaybackRate]=useState(1)
  const [currentGameSec,setCurrentGameSec]=useState(null)
  const [add,showAdd]=useState(false)
  const [busy,setBusy]=useState(false)
  const [webPack,setWebPack]=useState(null)
  const [autoPlayClip,setAutoPlayClip]=useState(false)
  const [playerMode,setPlayerMode]=useState('auto')
  const [embedded,setEmbedded]=useState(null)
  const [liveLaunching,setLiveLaunching]=useState(false)
  const [liveCaptureMsg,setLiveCaptureMsg]=useState('')
  const [streamActive,setStreamActive]=useState(false)
  const videoRef=useRef()
  const liveVideoRef=useRef()
  const liveStreamRef=useRef(null)
  const mediaBox=useRef()
  const wasConvertingRef=useRef(false)
  const lastSavedNotesRef=useRef('')
  const noteTimerRef=useRef(null)
  const keyActionRef=useRef(null)
  const row=data.games.find(g=>g.id===id)
  const jobForThisMatch=data.job?.id===id?data.job:null
  const jobStatus=jobForThisMatch?.status||''
  const query='id='+encodeURIComponent(id)
  const focus=query+'&player='+game?.player.id
  const next=data.games.slice(0,data.settings.keep).find(g=>g.confirmed&&!g.reviewed&&g.id!==id)
  const locked=data.job?.status==='running'||busy
  const findClipFor=(mediaList,moment)=>moment&&mediaList.find(c=>c.start!=null&&c.start<=moment.time&&moment.time<=c.end)
  async function load(player,reset=true) {
    const g=await api('game?'+query+(player?'&player='+player:''))
    setGame(g)
    let targetId=reset?(g.moments.find(m=>m.kind===kind)?.id || g.moments[0]?.id || null):selected
    if(reset&&!kind&&g.media.length){
      const firstWithVod=g.moments.find(m=>findClipFor(g.media,m))
      if(firstWithVod) targetId=firstWithVod.id
    }
    if(reset){
      select(targetId)
      const initialNotes=g.review.notes || ''
      setNotes(initialNotes)
      lastSavedNotesRef.current=initialNotes
      setNoteStatus(initialNotes?'saved':'idle')
    }
    const targetMoment=g.moments.find(m=>m.id===targetId)||g.moments[0]||null
    const matchingClip=findClipFor(g.media,targetMoment)
    if(matchingClip) play(matchingClip.key)
    else if(g.media.some(c=>c.start==null)) play(g.media.find(c=>c.start==null).key)
    else if(reset) play(g.media[0]?.key||'')
    else if(!g.media.some(m=>m.key===video)) play(matchingClip?.key||g.media[0]?.key||'')
    if(player && embedded?.active && embedded.matchId===id){
      desktop.replayControl({id,action:'camera',playerId:player}).catch(()=>{})
    }
  }
  const stopStreamTracks=()=>{
    if(liveStreamRef.current){
      for(const track of liveStreamRef.current.getTracks()) track.stop()
      liveStreamRef.current=null
    }
    if(liveVideoRef.current) liveVideoRef.current.srcObject=null
    setStreamActive(false)
  }
  const connectLiveStream=async()=>{
    stopStreamTracks()
    const stream=await navigator.mediaDevices.getDisplayMedia({
      video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}},
      audio:false
    })
    liveStreamRef.current=stream
    const track=stream.getVideoTracks()[0]
    if(track){
      track.addEventListener('ended',()=>{
        setStreamActive(false)
      },{once:true})
    }
    if(liveVideoRef.current){
      liveVideoRef.current.srcObject=stream
      await liveVideoRef.current.play?.().catch(()=>{})
    }
    setStreamActive(true)
    return true
  }
  const startEmbeddedReplay=async startTime=>{
    if(liveLaunching) return
    setLiveLaunching(true)
    try{
      const state=await desktop.replayStart(id,game?.player?.id,startTime)
      setEmbedded(state)
      setPlayerMode('embedded')
      await reload()
      await new Promise(r=>setTimeout(r,200))
      await connectLiveStream().catch(()=>{})
      await desktop.replayControl({id,action:'tuck'}).catch(()=>{})
      mediaBox.current?.scrollIntoView({behavior:'smooth',block:'nearest'})
    }catch(e){
      report(e.message)
    }finally{
      setLiveLaunching(false)
    }
  }
  const stopEmbeddedReplay=async()=>{
    stopStreamTracks()
    try{await desktop.replayStop()}catch{}
    setEmbedded(null)
    if(media.length) setPlayerMode('mp4')
    await reload().catch(()=>{})
  }
  const replayCtrl=async payload=>{
    try{
      const next=await desktop.replayControl({id,...payload})
      setEmbedded(prev=>prev?{...prev,...next}:next)
    }catch(e){report(e.message)}
  }
  const captureFramesFromLiveStream=async()=>{
    if(!liveVideoRef.current || !streamActive || liveVideoRef.current.readyState<2) return null
    const sampleList=await desktop.replayPlanSamples(id,game?.player?.id)
    if(!sampleList?.length) return null
    const prevState=await desktop.replayState().catch(()=>null)
    const frames=[]
    const canvas=document.createElement('canvas')
    canvas.width=1280
    canvas.height=720
    const ctx=canvas.getContext('2d')
    if(!ctx) return null
    try{
      for(let i=0;i<sampleList.length;i++){
        const s=sampleList[i]
        setLiveCaptureMsg(`Capturing live frame ${i+1} of ${sampleList.length} (${clock(s.time)})…`)
        await desktop.replayControl({id,action:'seek',time:s.time,paused:false})
        for(let waitTry=0;waitTry<8;waitTry++){
          await new Promise(r=>setTimeout(r,180))
          const st=await desktop.replayState().catch(()=>null)
          if(st && !st.seeking && Math.abs((st.time||0)-s.time)<=2.5) break
        }
        await desktop.replayControl({id,action:'pause'}).catch(()=>{})
        await desktop.replayControl({id,action:'camera',playerId:embedded?.playerId||game?.player?.id}).catch(()=>{})
        await new Promise(r=>setTimeout(r,260))
        ctx.drawImage(liveVideoRef.current,0,0,1280,720)
        const dataUrl=canvas.toDataURL('image/jpeg',0.86)
        frames.push({time:s.time,kind:s.kind,dataUrl})
      }
      if(prevState?.active){
        await desktop.replayControl({id,time:prevState.time,paused:prevState.paused,speed:prevState.speed}).catch(()=>{})
      }
      return frames
    }finally{
      setLiveCaptureMsg('')
    }
  }
  useEffect(()=>{
    setAutoPlayClip(false)
    setCurrentGameSec(null)
    clearTimeout(noteTimerRef.current)
    load().catch(e=>setError(e.message))
    return ()=>{
      clearTimeout(noteTimerRef.current)
      stopStreamTracks()
    }
  },[id,kind])
  useEffect(()=>{
    const emb=data.embeddedReplay
    if(emb?.active && emb.matchId===id){
      setEmbedded(prev=>prev?.active&&prev.matchId===id?{...prev,...emb}:emb)
      if(!liveStreamRef.current && playerMode!=='mp4'){
        setPlayerMode('embedded')
        connectLiveStream().catch(()=>{})
      }
    } else if(embedded?.active && embedded.matchId===id){
      stopStreamTracks()
      setEmbedded(null)
    }
  },[id,data.embeddedReplay?.active,data.embeddedReplay?.matchId])
  useEffect(()=>{
    if(!embedded?.active || embedded.matchId!==id) return
    let activePoll=true
    const tick=async()=>{
      const st=await desktop.replayState().catch(()=>null)
      if(!activePoll) return
      if(st?.active && st.matchId===id){
        setEmbedded(prev=>({...prev,...st}))
        setCurrentGameSec(st.time)
      } else {
        stopStreamTracks()
        setEmbedded(null)
      }
    }
    const timer=setInterval(tick,400)
    return ()=>{activePoll=false;clearInterval(timer)}
  },[id,embedded?.active,embedded?.matchId])
  useEffect(()=>{
    if(streamActive && liveVideoRef.current && liveStreamRef.current && liveVideoRef.current.srcObject!==liveStreamRef.current){
      liveVideoRef.current.srcObject=liveStreamRef.current
      liveVideoRef.current.play?.().catch(()=>{})
    }
  },[streamActive,playerMode])
  useEffect(()=>{
    const runningNow=jobStatus==='running'&&jobForThisMatch?.kind==='autoCapture'
    if(wasConvertingRef.current&&!runningNow) setAutoPlayClip(true)
    wasConvertingRef.current=runningNow
    if(game&&jobStatus!=='running'){
      load(game.player.id,false).catch(e=>report(e.message))
    }
  },[revision,row?.mediaCount,jobStatus])
  useEffect(()=>{
    if(videoRef.current) videoRef.current.playbackRate=playbackRate
  },[playbackRate,video])
  useEffect(()=>{
    const onKey=e=>{
      if(e.ctrlKey||e.metaKey||e.altKey) return
      if(document.querySelector('dialog[open]')) return
      if(e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      keyActionRef.current?.(e)
    }
    window.addEventListener('keydown',onKey,true)
    return ()=>window.removeEventListener('keydown',onKey,true)
  },[])
  if(error)return <div className="empty"><p>{error}</p><button className="secondary" onClick={()=>go('reviews')}>Back to matches</button></div>
  if(!game)return <div className="empty"><Spinner/> Preparing highlights…</div>
  const {player:p,stats,moments,review,media,demo,replay,opgg,matchClimb}=game
  const nonRift=isNonRiftQueue(game.queue)
  const aiItems=parseAiVerdicts(review.ai?.text).filter(item=>!item.note && item.time!=null)
  const allMoments=[...moments,...aiItems].sort((a,b)=>(a.time??0)-(b.time??0))
  const visibleMoments=allMoments.filter(m=>filter==='all'||m.kind===filter)
  const clip=media.find(m=>m.key===video)
  const hasFullGame=media.some(c=>c.fullGame || (c.start!=null && c.start<=15 && c.end>=game.duration-30))
  const fallbackMoment={
    id:'match-summary',
    kind:'fight',
    time:0,
    start:0,
    end:game.duration||0,
    verdict:p.win?'good':p.win===false?'mixed':'mixed',
    verdictLabel:game.hasTimeline?'Clean Match':'Match Summary',
    title:`${names(p.champion)} ${formatQueue(game.queue)||'Match'} Overview`,
    detail:game.hasTimeline
      ? 'No major early or fight mistakes stood out on the event timeline — load the VOD or check the Coaching breakdown below.'
      : 'No event timeline is attached to this match yet — fetch the Riot timeline or load the full-game VOD to review timestamps.'
  }
  const active=allMoments.find(m=>m.id===selected)||allMoments[0]||fallbackMoment
  const activeIdx=visibleMoments.findIndex(m=>m.id===active?.id)
  const activeSeconds=Math.max(1,Math.round((active.end??((active.time||0)+12))-(active.start??Math.max(0,(active.time||0)-8))))
  const videoFor=m=>findClipFor(media,m)
  const activeHasVod=!!videoFor(active)
  const isEmbeddedActive=!!(embedded?.active && embedded.matchId===id)
  const showEmbedded=(isEmbeddedActive && playerMode!=='mp4') || (!clip && isEmbeddedActive)
  const converting=data.job?.status==='running'&&data.job?.kind==='autoCapture'&&data.job?.id===id
  const snapshottingAi=data.job?.status==='running'&&data.job?.kind==='vision'&&data.job?.id===id&&!clip
  const otherJob=data.job?.status==='running'&&data.job?.id!==id ? data.job : null
  const otherJobGame=otherJob ? data.games.find(g=>g.id===otherJob.id) : null
  const otherJobName=otherJobGame ? `${names(otherJobGame.player.champion)}${otherJobGame.opponent?' vs '+names(otherJobGame.opponent):''}` : otherJob?.id
  const totalDuration=Math.max(60,embedded?.length||game.duration||1800,...allMoments.map(m=>(m.time||0)+15))
  const jumpToSec=sec=>{
    if(isEmbeddedActive && playerMode!=='mp4'){
      setCurrentGameSec(sec)
      replayCtrl({action:'seek',time:sec,paused:false})
      mediaBox.current?.scrollIntoView({behavior:'smooth',block:'nearest'})
      return true
    }
    const hit=media.find(c=>c.start!=null&&c.start<=sec&&sec<=c.end)
    if(hit){
      setAutoPlayClip(true)
      play(hit.key)
      setTimeout(()=>{
        if(videoRef.current){
          videoRef.current.playbackRate=playbackRate
          videoRef.current.currentTime=Math.max(0,sec-hit.start)
          videoRef.current.play?.().catch(()=>{})
        }
      },video===hit.key?10:80)
      mediaBox.current?.scrollIntoView({behavior:'smooth',block:'nearest'})
      return true
    }
    if(replay?.canOpen){
      startEmbeddedReplay(sec)
      return true
    }
    report(`Timestamp ${clock(sec)} isn't in your current clips — launch the Live Replay or load the full-game MP4 to watch any timestamp.`)
    return false
  }
  const selectMoment=m=>{
    select(m.id)
    const targetSec=m.isAi ? m.time : ((m.kind==='kill'||m.kind==='death') && isEmbeddedActive ? Math.max(m.start??0, (m.time??0)-12) : m.start)
    if(isEmbeddedActive && playerMode!=='mp4' && Number.isFinite(targetSec)){
      setCurrentGameSec(targetSec)
      replayCtrl({action:'seek',time:targetSec,paused:false})
      mediaBox.current?.scrollIntoView({behavior:'smooth',block:'nearest'})
      return
    }
    const found=videoFor(m)
    if(found){
      setAutoPlayClip(true)
      play(found.key)
      if(video===found.key&&videoRef.current){
        videoRef.current.playbackRate=playbackRate
        videoRef.current.currentTime=Math.max(0,targetSec-found.start)
        videoRef.current.play?.().catch(()=>{})
      }
      mediaBox.current?.scrollIntoView({behavior:'smooth',block:'nearest'})
    } else if(m.isAi&&m.time!=null){
      jumpToSec(m.time)
    } else if(!media.some(c=>c.start==null)){
      play('')
    }
  }
  const stepMoment=dir=>{
    if(!visibleMoments.length) return
    const nextIdx=activeIdx<0 ? 0 : Math.max(0,Math.min(visibleMoments.length-1,activeIdx+dir))
    const target=visibleMoments[nextIdx]
    if(target) selectMoment(target)
  }
  keyActionRef.current=e=>{
    if(e.key===' '){
      if(e.target?.closest?.('button, a, summary')) return
      if(showEmbedded){
        e.preventDefault()
        e.stopPropagation()
        replayCtrl({action:'toggle'})
        return
      }
      if(!videoRef.current) return
      e.preventDefault()
      e.stopPropagation()
      if(videoRef.current.paused) videoRef.current.play?.().catch(()=>{})
      else videoRef.current.pause?.()
    } else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      if(showEmbedded){
        e.preventDefault()
        e.stopPropagation()
        replayCtrl({action:'step',time:e.key==='ArrowRight'?5:-5})
        return
      }
      if(!videoRef.current) return
      e.preventDefault()
      e.stopPropagation()
      const delta=e.key==='ArrowRight'?5:-5
      const maxT=Number.isFinite(videoRef.current.duration)?videoRef.current.duration:Infinity
      videoRef.current.currentTime=Math.max(0,Math.min(maxT,videoRef.current.currentTime+delta))
    } else if(e.key==='['){
      e.preventDefault()
      stepMoment(-1)
    } else if(e.key===']'){
      e.preventDefault()
      stepMoment(1)
    }
  }
  const saveNotesQuietly=async val=>{
    if(demo||val===lastSavedNotesRef.current) return
    setNoteStatus('saving')
    try{
      const updated=await api('review?'+query+'&player='+p.id,{notes:val})
      lastSavedNotesRef.current=val
      setGame(g=>g?({...g,review:updated}):g)
      setNoteStatus('saved')
      reload().catch(()=>{})
    }catch(e){
      setNoteStatus('idle')
      report(e.message)
    }
  }
  const onNotesChange=val=>{
    setNotes(val)
    setNoteStatus('saving')
    clearTimeout(noteTimerRef.current)
    noteTimerRef.current=setTimeout(()=>saveNotesQuietly(val),700)
  }
  const edit=async (obj,player=p.id)=>{
    try{
      const updated=await api('review?'+query+'&player='+player,obj)
      if(player===p.id)setGame(g=>({...g,review:updated}))
      else await load(player)
      await reload()
      if('notes' in obj){
        lastSavedNotesRef.current=obj.notes
        setNoteStatus('saved')
      } else if(obj.focus) report('Player selected for this match.')
    }catch(e){report(e.message)}
  }
  const start=async(kind,payload={})=>{
    showAdd(false);setBusy(true)
    try{
      const job=await api('job?kind='+kind+'&'+focus,payload)
      report(job.message)
      await reload()
      if(job.status==='done') await load(p.id,false)
    }catch(e){report(e.message)}
    finally{setBusy(false)}
  }
  const addTimeline=async()=>{
    setBusy(true)
    try{await api('timeline?'+focus,{});await reload();await load()}catch(e){report(e.message)}finally{setBusy(false)}
  }
  const onTimelineBarClick=e=>{
    const rect=e.currentTarget.getBoundingClientRect()
    if(!rect.width) return
    const ratioX=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))
    const targetSec=Math.round(ratioX*totalDuration)
    if(isEmbeddedActive && playerMode!=='mp4'){
      const nearest=allMoments.reduce((best,m)=>!best||Math.abs((m.time||0)-targetSec)<Math.abs((best.time||0)-targetSec)?m:best,null)
      if(nearest&&Math.abs((nearest.time||0)-targetSec)<=15) select(nearest.id)
      jumpToSec(targetSec)
      return
    }
    const hasCov=media.some(c=>c.start!=null&&c.start<=targetSec&&targetSec<=c.end)
    if(hasCov){
      const nearest=allMoments.reduce((best,m)=>!best||Math.abs((m.time||0)-targetSec)<Math.abs((best.time||0)-targetSec)?m:best,null)
      if(nearest&&Math.abs((nearest.time||0)-targetSec)<=15) select(nearest.id)
      jumpToSec(targetSec)
    } else if(allMoments.length){
      const nearest=allMoments.reduce((best,m)=>!best||Math.abs((m.time||0)-targetSec)<Math.abs((best.time||0)-targetSec)?m:best,null)
      if(nearest) selectMoment(nearest)
    }
  }
  const pinClass=m=>{
    if(m.isAi||m.kind==='ai') return 'ai'
    if(m.kind==='kill') return 'kill'
    if(m.kind==='death') return 'death'
    if(m.kind==='trade') return 'trade'
    return 'wave'
  }
  const filters=[
    ['all','All moments · '+allMoments.length],
    ...Object.entries(kinds)
      .filter(([k])=>{
        if(k==='ai') return aiItems.length>0
        if(nonRift&&(k==='opening'||k==='farm')) return false
        return allMoments.some(m=>m.kind===k)
      })
      .map(([k,[title]])=>[k,title+' · '+allMoments.filter(m=>m.kind===k).length])
  ]
  const showVideoSelect=media.length>1||(!clip&&media.length>0)
  const ddVer=/^\d+\.\d+$/.test(game.patch||'') ? `${game.patch}.1` : DD_FALLBACK
  const playerItems=Array.isArray(p.items)?p.items.filter(x=>x>0):[]
  return <>
    <div className="pageTitle between">
      <div className="row" style={{flexWrap:'wrap'}}>
        <button className="link muted" onClick={()=>go('reviews')}><ArrowLeft size={17}/>Match reviews</button>
        {game.participants?.length>1&&<Select label="Player POV" options={game.participants.map(x=>[x.id,names(x.champion)+(x.name?' · '+x.name.split('#')[0]:'')])} value={p.id} change={v=>load(Number(v))}/>}
      </div>
      {!demo&&<div className="actions row">
        {replay?.canOpen&&!isEmbeddedActive&&<button className="primary" disabled={locked||liveLaunching} onClick={()=>startEmbeddedReplay(active?.time)}><Play size={16}/>{liveLaunching?'Launching Replay…':'Launch Live Replay'}</button>}
        {isEmbeddedActive&&media.length>0&&<button className="chip" onClick={()=>setPlayerMode(showEmbedded?'mp4':'embedded')}>{showEmbedded?'Switch to Saved MP4':'Switch to Live Replay'}</button>}
        {replay?.canOpen&&<button className="secondary" disabled={locked||liveLaunching} onClick={()=>start('autoCapture',{fullGame:true})}><Download size={16}/>{hasFullGame?'Re-export MP4':'Export MP4'}</button>}
        <button className="secondary" disabled={locked} onClick={()=>showAdd(true)}><Upload size={16}/>Add video</button>
        <button className={review.done?'secondary':'primary'} onClick={()=>edit({done:!review.done,notes})}><Check size={17}/>{review.done?'Reviewed':'Mark reviewed'}</button></div>}
    </div>
    {demo&&<div className="notice">Sample match · Fictional events for exploring the review.</div>}
    <div className="panel matchTop">
      <Avatar id={p.champion} size={62}/>
      <div>
        <div className="row" style={{flexWrap:'wrap',gap:10}}>
          <h1>{names(p.champion)} <b className={p.win?'green':'red'}>{p.win==null?'':p.win?'Victory':'Defeat'}</b></h1>
          {!demo&&row?.player?.id&&p.id!==row.player.id&&<button className="chip active" onClick={()=>load(row.player.id)}>Back to my POV ({names(row.player.champion)})</button>}
          {!demo&&!row?.confirmed&&<button className="chip active" onClick={()=>edit({focus:true})}>Confirm as my player</button>}
        </div>
        <small>{[roleName[p.role], formatQueue(game.queue) || 'League', date(game.playedAt), clock(game.duration), game.patch ? 'Patch ' + game.patch : ''].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="matchStats">
        <span><Score p={p}/><small>K / D / A</small></span>
        <span>{nonRift ? fmt(stats.damagePerMin) : fmt(stats.csPerMin)}<small>{nonRift ? 'DMG / min' : 'CS / min'}</small></span>
        <span>{fmt(stats.kp,'%')}<small>Kill part.</small></span>
        {!nonRift && <span>{fmt(p.vision)}<small>Vision</small></span>}
      </div>
    </div>
    <div className="reviewLayout">
      <div>
        <section className="panel videoPanel" ref={mediaBox}>
          {showEmbedded?<div className="livePlayerWrap">
            <video ref={liveVideoRef} autoPlay muted playsInline className="liveReplayVideo"/>
            {!streamActive&&<div className="liveOverlayNotice">
              <Spinner/>
              <h3>Connecting to League replay window…</h3>
              <p>If frames appear blank or disconnected, click Reconnect Stream or Pop Out Window below.</p>
              <div className="row" style={{justifyContent:'center'}}>
                <button type="button" className="primary" onClick={()=>connectLiveStream().catch(e=>report(e.message))}>Reconnect Stream</button>
                <button type="button" className="secondary" onClick={()=>replayCtrl({action:'popout'})}>Bring Replay Forward</button>
              </div>
            </div>}
            <div className="liveBadgeBar">
              <span className="livePill"><i/>LIVE REPLAY</span>
              {liveCaptureMsg&&<span className="liveCapturePill"><Spinner/> {liveCaptureMsg}</span>}
              {!liveCaptureMsg&&<small>Zero MP4 wait · Replay API synced</small>}
            </div>
          </div>:
          clip&&!converting?<video key={clip.key} src={desktop.mediaUrl(id,clip.key)} controls autoPlay={autoPlayClip} preload="metadata" playsInline ref={videoRef}
            onLoadedMetadata={e=>{
              e.target.playbackRate=playbackRate
              if(clip.start!=null&&clip.start<=active.time&&active.time<=clip.end){
                e.target.currentTime=Math.max(0,(active.isAi ? active.time : active.start)-clip.start)
              }
              if(clip.start!=null) setCurrentGameSec(clip.start+e.target.currentTime)
              if(autoPlayClip) e.target.play?.().catch(()=>{})
            }}
            onTimeUpdate={e=>{
              if(clip.start!=null) setCurrentGameSec(clip.start+e.target.currentTime)
            }}
            onError={()=>report('Cannot play this clip here. Use Show in folder to open the file locally.')}/>:
            converting?<div className="placeholder" style={avatarStyle(p.champion)}><div><Spinner/>
              <h2>Exporting MP4 clip…</h2>
              <p>{data.job.message} · {Math.round((data.job.progress||0)*100)}%</p>
              <progress value={data.job.progress||0} max={1}/>
              <p><small>Recording in the background — your League settings stay untouched.</small></p>
            </div></div>:
            liveLaunching?<div className="placeholder" style={avatarStyle(p.champion)}><div><Spinner/>
              <h2>Launching embedded League replay…</h2>
              <p>Starting League&apos;s replay engine behind Coach Donger and locking onto {names(p.champion)} — seek anywhere immediately without waiting for MP4 conversion.</p>
            </div></div>:
            snapshottingAi?<div className="placeholder" style={avatarStyle(p.champion)}><div><Spinner/>
              <h2>{liveCaptureMsg?'Capturing live replay frames…':'Fast AI snapshot review in progress…'}</h2>
              <p>{liveCaptureMsg || data.job.message} · {Math.round((data.job.progress||0)*100)}%</p>
              <progress value={data.job.progress||0} max={1}/>
              <p><small>Grabbing selected key frames directly from your replay — zero MP4 encoding.</small></p>
            </div></div>:
            otherJob?<div className="placeholder" style={avatarStyle(p.champion)}><div><Spinner/>
              <h2>Another replay is currently loading</h2>
              <p><strong>{otherJobName}</strong> — {otherJob.message} ({Math.round((otherJob.progress||0)*100)}%)</p>
              <progress value={otherJob.progress||0} max={1}/>
              <div className="vodActions">
                <button className="primary" onClick={()=>open({id:otherJob.id})}>Go to {otherJobName}</button>
                <button className="secondary" onClick={()=>api('cancel',{}).then(()=>reload()).catch(e=>report(e.message))}>Cancel active replay</button>
              </div>
            </div></div>:
            <div className="placeholder" style={avatarStyle(p.champion)}><div><Clapperboard size={28}/>
              <h2>{demo?'Sample timeline':replay?.canOpen?'Embedded Live Replay Ready':replay?.hasRofl&&!replay?.compatible?`Patch ${game.patch} replay expired`:'No replay saved'}</h2>
              <p>{demo?'Choose a moment to see coaching notes.':
                replay?.canOpen?'Launch League\'s replay directly inside Coach Donger with instant seek, speed control, and camera switching — no MP4 wait or extra disk storage required.':
                replay?.hasRofl&&!replay?.compatible?`League updated to Patch ${replay.installedPatch}, so older Patch ${game.patch} replays can’t be loaded.`:
                'No replay file was found for this match. You can still attach your own video recording below.'}</p>
              {!demo&&replay?.canOpen&&<>
                <div className="vodActions">
                  <button className="primary" disabled={locked||liveLaunching} onClick={()=>startEmbeddedReplay(active?.time)}><Play size={16}/>Launch Embedded Replay</button>
                  <button className="secondary" disabled={locked||liveLaunching} onClick={()=>{
                    setConsoleTab('ai')
                    if(tools?.vision?.ready) start('vision',{})
                    else modal('settings')
                  }}><Sparkles size={16}/>{tools?.vision?.ready?(nonRift?'Fast AI Brawl Recap':'Fast AI Review (Frames)'):'Configure AI'}</button>
                </div>
                <div className="vodSub">
                  <button className="link muted" disabled={locked||liveLaunching} onClick={()=>start('autoCapture',{fullGame:true})}><Download size={14}/>Export Full MP4 ({clock(game.duration)})</button>
                  <span className="muted">·</span>
                  <button className="link muted" disabled={locked} onClick={()=>showAdd(true)}><Upload size={14}/>Attach my own MP4</button>
                </div>
              </>}
              {!demo&&!replay?.canOpen&&<button className="secondary" disabled={locked} onClick={()=>showAdd(true)}><Upload size={16}/>Add video recording</button>}
            </div></div>}
          {allMoments.length>0&&<div className="vodTimelineWrap">
            <span className="tlTime">{currentGameSec!=null?clock(currentGameSec):'0:00'}</span>
            <div className="vodTimeline" onClick={onTimelineBarClick} role="slider" aria-label="Match moment timeline"
              aria-valuemin={0} aria-valuemax={Math.round(totalDuration)} aria-valuenow={Math.round(currentGameSec??active?.time??0)}>
              {(showEmbedded ? [{start:0,end:totalDuration,key:'live-full'}] : media.filter(c=>c.start!=null&&c.end!=null)).map(c=>{
                const left=Math.max(0,Math.min(100,(c.start/totalDuration)*100))
                const width=Math.max(1,Math.min(100-left,((c.end-c.start)/totalDuration)*100))
                return <span key={c.key} className="tlCoverage" style={{left:left+'%',width:width+'%'}}/>
              })}
              {currentGameSec!=null&&(showEmbedded||clip?.start!=null)&&<span className="tlPlayhead" style={{left:Math.max(0,Math.min(100,(currentGameSec/totalDuration)*100))+'%'}}/>}
              {allMoments.map(m=>{
                const pct=Math.min(98.5,Math.max(1.5,((m.time||0)/totalDuration)*100))
                const cls=pinClass(m)
                const isPicked=active?.id===m.id
                return <button key={m.id} type="button"
                  className={`tlPin ${cls}${isPicked?' active':''}`}
                  style={{left:pct+'%'}}
                  title={`${m.isAi?m.timeStr:clock(m.time)} · ${m.title}`}
                  aria-label={`${m.isAi?m.timeStr:clock(m.time)} ${m.title}`}
                  onClick={e=>{e.stopPropagation();selectMoment(m)}}/>
              })}
            </div>
            <span className="tlTime">{clock(totalDuration)}</span>
          </div>}
          {showEmbedded&&<div className="between mediaTools">
            <div className="row" style={{flexWrap:'wrap',gap:8}}>
              <button type="button" className="primary" style={{padding:'6px 12px',minHeight:30}} onClick={()=>replayCtrl({action:'toggle'})} title="Play / Pause (Space)">
                {embedded?.paused?<Play size={14}/>:<Pause size={14}/>} {embedded?.paused?'Play':'Pause'}
              </button>
              <button type="button" className="speedBtn" onClick={()=>replayCtrl({action:'step',time:-5})} title="Rewind 5s (←)"><RotateCcw size={13}/> 5s</button>
              <button type="button" className="speedBtn" onClick={()=>replayCtrl({action:'step',time:5})} title="Forward 5s (→)">5s <RotateCw size={13}/></button>
              <div className="speedGroup" role="group" aria-label="Replay speed">
                {[0.5,1,1.5,2,4].map(spd=><button key={spd} type="button" className={'speedBtn'+(Math.abs((embedded?.speed||1)-spd)<0.05?' active':'')} onClick={()=>replayCtrl({action:'speed',speed:spd})}>{spd}x</button>)}
              </div>
              {game.participants?.length>1&&<Select label="Camera POV" icon={Camera} options={game.participants.map(x=>[x.id,names(x.champion)])} value={embedded?.playerId||p.id} change={v=>replayCtrl({action:'camera',playerId:Number(v)})}/>}
              <button type="button" className="speedBtn" onClick={()=>replayCtrl({action:'mute'})} title={embedded?.muted?'Unmute replay audio':'Mute replay audio'}>
                {embedded?.muted?<VolumeX size={14}/>:<Volume2 size={14}/>}
              </button>
              {visibleMoments.length>1&&<div className="momentNav" title="Keyboard: [ previous · ] next · Space play/pause · ←/→ seek 5s">
                <button type="button" className="speedBtn" disabled={activeIdx<=0} onClick={()=>stepMoment(-1)} aria-label="Previous moment ([)"><ChevronLeft size={14}/></button>
                <button type="button" className="speedBtn" disabled={activeIdx>=visibleMoments.length-1} onClick={()=>stepMoment(1)} aria-label="Next moment (])"><ChevronRight size={14}/></button>
              </div>}
            </div>
            <div className="row" style={{flexWrap:'wrap',gap:8}}>
              <button type="button" className="link" onClick={()=>connectLiveStream().catch(e=>report(e.message))} title="Refresh capture stream"><RefreshCw size={14}/>Reconnect</button>
              <button type="button" className="link muted" onClick={stopEmbeddedReplay}><Square size={13}/>Close replay</button>
            </div>
          </div>}
          {!showEmbedded&&(clip||media.length>0)&&!converting&&<div className="between mediaTools">
            <div className="row" style={{flexWrap:'wrap',gap:10}}>
              {showVideoSelect&&<Select label="Video" icon={Film} options={[...(!clip?[['','Select a converted clip ('+media.length+')']]:[]),...media.map((m,i)=>[m.key,m.start==null?'Saved highlight '+(i+1)+' · No game clock':(m.fullGame||(m.start<=15&&m.end>=game.duration-30))?`Full game VOD (${clock(m.start)} – ${clock(m.end)})`:clock(m.start)+' – '+clock(m.end)])]} value={video} change={k=>{if(k){setAutoPlayClip(true);play(k)}}}/>}
              {clip&&<div className="speedGroup" role="group" aria-label="Playback speed">
                {[1,1.25,1.5,2].map(rate=><button key={rate} type="button" className={'speedBtn'+(playbackRate===rate?' active':'')} onClick={()=>setPlaybackRate(rate)}>{rate}x</button>)}
              </div>}
              {visibleMoments.length>1&&<div className="momentNav" title="Keyboard: [ previous · ] next · Space play/pause · ←/→ seek 5s">
                <button type="button" className="speedBtn" disabled={activeIdx<=0} onClick={()=>stepMoment(-1)} aria-label="Previous moment ([)"><ChevronLeft size={14}/></button>
                <button type="button" className="speedBtn" disabled={activeIdx>=visibleMoments.length-1} onClick={()=>stepMoment(1)} aria-label="Next moment (])"><ChevronRight size={14}/></button>
              </div>}
            </div>
            {clip&&<div className="row" style={{flexWrap:'wrap',gap:12}}>
              {!hasFullGame&&replay?.canOpen&&!demo&&<button className="link" disabled={locked} onClick={()=>start('autoCapture',{fullGame:true})}><Video size={15}/>Load full game MP4</button>}
              <button className="link" onClick={()=>desktop.showClip(id,clip.key).catch(e=>report(e.message))}><FolderOpen size={15}/>Show in folder</button>
              <button className="link" onClick={()=>desktop.saveClip(id,clip.key).then(r=>{if(!r.canceled)report('Clip saved.')}).catch(e=>report(e.message))}><Download size={15}/>Save copy</button></div>}</div>}
          <div className={'momentInfo momentVerdict '+(active.verdict||'mixed')}>
            <div className="between">
              <div className="verdictHead">
                <span className={'verdictBadge '+(active.verdict==='good'?'good':active.verdict==='bad'?'bad':'')}>
                  {active.verdictLabel || (active.verdict==='good'?'Good play':active.verdict==='bad'?'Mistake':'Play analysis')}
                </span>
                <h2>{active.title}</h2>
              </div>
              {active.isAi ? <b>{active.timeStr}</b> : <b>{clock(active.start)} – {clock(active.end)}</b>}
            </div>
            <p className="verdictLine">
              <strong className={active.verdict==='good'?'green':active.verdict==='bad'?'red':''}>
                {active.isCasualTag
                  ? (active.badgeLabel==='Highlight'?'Highlight: ':active.badgeLabel==='Reset'?'Gold & reset: ':'Limit test: ')
                  : (active.verdict==='good'?'What you did right: ':active.verdict==='bad'?'What you did wrong: ':'What happened: ')}
              </strong>
              {active.isAi ? highlightInlineTimes(active.detail, jumpToSec) : active.detail}
            </p>
            {active.coaching&&<p className="coachingLine">
              <strong>{active.isAi?((active.fixLabel||'Fix')+': '):active.verdict==='bad'?(nonRift?'Next brawl: ':'What to do instead: '):'Next step: '}</strong>
              {active.isAi ? highlightInlineTimes(active.coaching, jumpToSec) : active.coaching}
            </p>}
            {active.climbNote&&<p className={'climbCallout '+(active.climbTone||'info')}>
              <strong>{active.climbTone==='good'?'▲ Climb progress: ':active.climbTone==='bad'?'▼ Overarching climb trend: ':'◆ Matchup & climb context: '}</strong>
              {active.climbNote}
            </p>}
            {clip&&!activeHasVod&&!showEmbedded&&moments.some(m=>m.id===active.id)&&<div className="between">
              <small>{converting?data.job.message:'This moment hasn’t been converted to MP4 yet — launch Live Replay or convert this moment.'}</small>
              {replay?.canOpen&&!converting&&<button className="link" disabled={locked} onClick={()=>startEmbeddedReplay(active.start)}><Play size={14}/>Watch live at {clock(active.start)}</button>}
            </div>}
          </div>
        </section>

        <section className="panel consolePanel">
          <div className="consoleTabs" role="tablist" aria-label="Coaching Console">
            <button type="button" role="tab" aria-selected={consoleTab==='ai'} className={'consoleTab'+(consoleTab==='ai'?' active':'')} onClick={()=>setConsoleTab('ai')}>
              <Sparkles size={15}/><span>{nonRift?'AI Brawl Recap':'AI Coach'}</span>{aiItems.length>0&&<em className="tabCount">{aiItems.length}</em>}
            </button>
            <button type="button" role="tab" aria-selected={consoleTab==='breakdown'} className={'consoleTab'+(consoleTab==='breakdown'?' active':'')} onClick={()=>setConsoleTab('breakdown')}>
              <Lightbulb size={15}/><span>{nonRift?'Brawl Recap':'Breakdown & Climb'}</span>
            </button>
            <button type="button" role="tab" aria-selected={consoleTab==='matchup'} className={'consoleTab'+(consoleTab==='matchup'?' active':'')} onClick={()=>setConsoleTab('matchup')}>
              <Target size={15}/><span>{nonRift?'Build & Impact':'Matchup & Build'}</span>
            </button>
          </div>

          <div className="consoleBody">
            {consoleTab==='ai'&&(!demo?<>
              <div className="between" style={{flexWrap:'wrap',gap:8}}>
                <h2><Sparkles size={19}/>{nonRift?`AI ${formatQueue(game.queue)||'ARAM'} Recap`:'AI Coach review'}</h2>
                <div className="row">
                  <button className="chip" onClick={()=>modal('settings')} title="Switch between Local AI and consent-based Cloud AI">
                    {tools?.vision?.local===false?<Wifi size={12}/>:<HardDrive size={12}/>}&nbsp;{tools?.vision?.local===false?'Cloud AI':'Local AI'}{tools?.vision?.model?` · ${tools.vision.model}`:''}
                  </button>
                  <button className="icon" onClick={checkTools} title="Refresh AI status"><RefreshCw size={16}/></button>
                </div>
              </div>
              {review.ai&&<AiVerdicts text={review.ai.text} onJump={sec=>{
                const hitAi=aiItems.find(a=>a.time===sec)
                const nearestMoment=hitAi || moments.reduce((best,m)=>!best||Math.abs(m.time-sec)<Math.abs(best.time-sec)?m:best,null)
                if(nearestMoment) select(nearestMoment.id)
                jumpToSec(sec)
              }}/>}
              <p>{nonRift
                ? 'No ranked climb lectures — get a fun, mechanics-first recap of your clutch highlights, spicy limit-tests, combo execution, and tactical gold-spend resets.'
                : 'Get direct timestamped coaching on your highest-impact fights, deaths, and macro/lane decisions using your full map state, climb trends, and matchup.'}</p>
              {!clip&&replay?.canOpen&&<small className="muted">No VOD recorded for this past game — AI review will grab up to 12 key frames directly from your replay without recording a full video.</small>}
              {tools?.vision?.local===false&&tools?.vision?.ready&&<small className="muted">Cloud AI consent active: sends up to 12 selected 1280px frames (usernames omitted from prompt).</small>}
              {tools&&!tools.vision.ready&&<div className="notice" style={{alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:10}}>
                <span>{tools.vision.reason}</span>
                <div className="row">
                  {tools.vision.needsConsent&&<button className="primary" disabled={locked} onClick={async()=>{
                    try{
                      await api('settings',{ai:{cloudConsent:true}})
                      await reload()
                      await checkTools?.()
                      report('Cloud AI frame consent enabled.')
                    }catch(e){report(e.message)}
                  }}>Allow selected frames (Cloud AI)</button>}
                  <button className="secondary" onClick={()=>modal('settings')}>{tools.vision.local?'Switch to Cloud AI or Configure':'Configure AI'}</button>
                </div>
              </div>}
              <div className="row actions">
                <button className="primary" disabled={locked||(!clip&&!replay?.canOpen&&!isEmbeddedActive)||!tools?.vision.ready} onClick={async()=>{
                  if(isEmbeddedActive && streamActive){
                    setBusy(true)
                    try{
                      const frames=await captureFramesFromLiveStream()
                      await start('vision',{...(frames?{clientFrames:frames}:{})})
                    }catch(e){report(e.message)}
                    finally{setBusy(false)}
                  } else {
                    start('vision',clip&&clip.start==null?{key:video}:{})
                  }
                }}><Sparkles size={16}/>{liveCaptureMsg || (review.ai?(nonRift?'Re-run brawl recap':'Re-run AI review'):(isEmbeddedActive&&streamActive?'AI Review from Live Replay':(!clip&&replay?.canOpen?(nonRift?'Fast AI Brawl Recap (Frames only)':'Fast AI Review (Frames only)'):(nonRift?`Recap ${clip?.start!=null?'brawl VOD':'highlight'}`:`Review ${clip?.start!=null?'match VOD':'highlight'}`))))}</button>
                <button className="secondary" disabled={locked||(!clip&&!replay?.canOpen&&!isEmbeddedActive)} onClick={async()=>{
                  setBusy(true)
                  try{
                    const frames=isEmbeddedActive && streamActive ? await captureFramesFromLiveStream() : undefined
                    const pack=await desktop.prepareWebPack(id,p.id,clip&&clip.start==null?video:undefined,frames)
                    setWebPack(pack)
                    report('Copied match snapshot sheet to clipboard! Paste into your web chat, then click Copy prompt.')
                  }catch(e){report(e.message)}
                  finally{setBusy(false)}
                }}><ClipboardCopy size={16}/>Copy for Web Chat</button>
              </div>
              {webPack&&<div className="tip">
                <small>Web chat snapshot pack ready — paste into ChatGPT, Claude, or Gemini web:</small>
                <div className="row actions">
                  <button className="link" onClick={()=>desktop.copyWebPack(id,'image').then(()=>report('Contact sheet image copied to clipboard.')).catch(e=>report(e.message))}><Image size={15}/>1. Copy image</button>
                  <button className="link" onClick={()=>desktop.copyWebPack(id,'prompt',webPack.prompt).then(()=>report('Coaching prompt copied to clipboard.')).catch(e=>report(e.message))}><Copy size={15}/>2. Copy prompt</button>
                  <button className="link muted" onClick={()=>desktop.copyWebPack(id,'show').catch(e=>report(e.message))}><FolderOpen size={15}/>Show file</button>
                </div>
              </div>}
            </>:<div>
              <h2><Sparkles size={19}/>AI Coach review</h2>
              <p>Open any of your own matches with a VOD loaded to generate timestamped AI verdicts, or switch to <strong>Breakdown &amp; Climb</strong> to explore sample takeaways.</p>
            </div>)}

            {consoleTab==='breakdown'&&<>
              {matchClimb&&<div className="consoleSection">
                <div className="between" style={{flexWrap:'wrap',gap:8}}>
                  <h2><Compass size={19}/>This match vs. your climb trends</h2>
                  <div className="row">
                    <span className={'verdictBadge '+(matchClimb.verdict==='good'?'good':matchClimb.verdict==='bad'?'bad':'')}>{matchClimb.badge}</span>
                    {matchClimb.currentRank&&matchClimb.currentRank!=='Unranked'&&<small>{matchClimb.currentRank} → <strong>{matchClimb.targetRank}</strong></small>}
                  </div>
                </div>
                <p className="climbMatchHeadline">{matchClimb.headline}</p>
                {matchClimb.items.map(item=>{
                  const cls=item.status==='improved'?'good':item.status==='worse'?'bad':''
                  const Icon=item.status==='improved'?TrendingUp:item.status==='worse'?TrendingDown:Target
                  const tag=item.status==='improved'?'Improved vs trend':item.status==='worse'?'Recurring habit':'Matchup intel'
                  return <div key={item.label} className={'tip verdictCard '+cls}>
                    <div className="verdictHead">
                      <span className={'verdictBadge '+cls}><Icon size={11}/>&nbsp;{tag}</span>
                      <h3>{item.label}</h3>
                    </div>
                    <p>{item.detail}</p>
                  </div>
                })}
                {matchClimb.nextQueueGoal&&<div className="nextQueueBar"><strong>Climb check before next queue:</strong> {matchClimb.nextQueueGoal}</div>}
              </div>}
              <div className={matchClimb?'consoleSection split':''}>
                <div className="between"><h2><Lightbulb size={19}/>{nonRift?'Brawl takeaways':'Coaching breakdown'}</h2><small>{nonRift?'Highlights, brawls & resets':'What went right & wrong'}</small></div>
                {game.tips.map(t=>{
                  const v=t.verdict||'note'
                  const badge=v==='good'?(nonRift?'Highlight':'What went right'):v==='bad'?(nonRift?'Limit test':'Mistake'):'Takeaway'
                  return <div className={'tip verdictCard '+v} key={t.title}>
                    <div className="verdictHead"><span className={'verdictBadge '+v}>{badge}</span><h3>{t.title}</h3></div>
                    <p>{t.body}</p>
                    {t.time!=null&&<button className="link" onClick={()=>{chooseFilter('all');selectMoment(moments.find(m=>m.time===t.time)||moments[0]);mediaBox.current?.scrollIntoView({behavior:'smooth'})}}>Go to {clock(t.time)} <ArrowRight size={14}/></button>}
                  </div>
                })}
              </div>
            </>}

            {consoleTab==='matchup'&&<>
              <div className="between" style={{flexWrap:'wrap',gap:8}}>
                <h2><Target size={19}/>{nonRift?'Build & lobby impact':'Matchup & build intel'}</h2>
                <div className="row">
                  {opgg?.matchup?.lolalyticsBuildUrl&&<a className="link" href={opgg.matchup.lolalyticsBuildUrl} target="_blank" rel="noreferrer">Lolalytics Build <ExternalLink size={13}/></a>}
                  {opgg?.profileUrl&&<a className="link" href={opgg.profileUrl} target="_blank" rel="noreferrer">OP.GG Profile <ExternalLink size={13}/></a>}
                  {!opgg?.match&&!opgg?.matchup&&<button className="link" onClick={()=>modal('sync')}>Sync OP.GG <ArrowRight size={13}/></button>}
                </div>
              </div>
              {opgg?.match&&<div className="verdictCard good" style={{borderLeftColor:'var(--gold)'}}>
                <div className="verdictHead">
                  {opgg.match.opScore!=null&&<span className={'verdictBadge '+(opgg.match.opRank<=3?'good':opgg.match.opRank>=8?'bad':'')}>OP Score {opgg.match.opScore}/10{opgg.match.opRank?` · #${opgg.match.opRank} in lobby`:''}</span>}
                  {opgg.match.averageTier&&<span className="verdictBadge">{opgg.match.averageTier} Avg</span>}
                  {!nonRift&&opgg.match.controlWards!=null&&<span className={'verdictBadge '+(opgg.match.controlWards===0?'bad':'good')}>{opgg.match.controlWards} Control {opgg.match.controlWards===1?'Ward':'Wards'}</span>}
                </div>
                {opgg.match.items?.length>0&&<p><strong>Your build:</strong> {opgg.match.items.join(' · ')}</p>}
                {(opgg.match.peakMinute!=null||opgg.match.objectives?.towers!=null)&&<small>
                  {opgg.match.peakMinute!=null&&`Impact peaked at ${opgg.match.peakMinute}:00 (${opgg.match.peakScore})`}
                  {opgg.match.dipMinute!=null&&` · dipped at ${opgg.match.dipMinute}:00 (${opgg.match.dipScore})`}
                  {opgg.match.objectives?.dragons!=null&&` · Team objectives: ${opgg.match.objectives.dragons} Drakes, ${opgg.match.objectives.barons??0} Barons, ${opgg.match.objectives.towers??0} Towers`}
                </small>}
              </div>}
              {opgg?.matchup&&<div className="verdictCard">
                <div className="verdictHead">
                  <span className="verdictBadge">{names(p.champion)}{opgg.matchup.opponent?' vs '+names(opgg.matchup.opponent):''}</span>
                  {opgg.matchup.champWinRate!=null&&<span className="verdictBadge">{opgg.matchup.champWinRate}% Patch WR{opgg.matchup.champTier?` · Tier ${opgg.matchup.champTier}`:''}</span>}
                  {opgg.matchup.laneAdvantage&&<span className={'verdictBadge '+(opgg.matchup.laneAdvantage.toLowerCase()===p.champion.toLowerCase()?'good':'bad')}>{opgg.matchup.laneAdvantage} lane edge</span>}
                </div>
                {opgg.matchup.tip&&<p><strong>Counter-play:</strong> {opgg.matchup.tip}</p>}
                {opgg.matchup.coreItems?.length>0&&<p><strong>Meta core{opgg.matchup.coreWinRate?` (${opgg.matchup.coreWinRate}% WR)`:''}:</strong> {opgg.matchup.coreItems.join(' → ')}{opgg.matchup.boots?' · '+opgg.matchup.boots:''}</p>}
                {(opgg.matchup.keystone||opgg.matchup.skillOrder)&&<small>
                  {opgg.matchup.keystone&&`Runes: ${opgg.matchup.runesPrimary.join(' / ')}`}
                  {opgg.matchup.skillOrder&&` · Skill max: ${opgg.matchup.skillOrder}`}
                </small>}
              </div>}
              {!opgg?.match&&playerItems.length>0&&<div className="verdictCard">
                <div className="verdictHead">
                  <span className="verdictBadge">{names(p.champion)} Final Build</span>
                  {p.gold!=null&&<span className="verdictBadge">{fmtK(p.gold)} Gold</span>}
                </div>
                <div className="sbItems" style={{marginTop:10}}>
                  {playerItems.map((itemId,idx)=><img key={idx} className="sbItem" src={itemUrl(itemId,ddVer)} alt="" loading="lazy"
                    onError={e=>{if(!e.currentTarget.dataset.fb){e.currentTarget.dataset.fb='1';e.currentTarget.src=itemUrl(itemId,DD_FALLBACK)}else{e.currentTarget.style.visibility='hidden'}}}/>)}
                </div>
              </div>}
              {!opgg?.match&&!opgg?.matchup&&<p>{nonRift?'Connect your Riot ID via OP.GG to unlock lobby OP Scores and build summaries.':'Connect your Riot ID via OP.GG to unlock lane counter-play tips, meta core item win rates, and lobby OP Scores.'}</p>}
            </>}
          </div>
        </section>
      </div>
      <aside>
        <section className="panel timeline">
          <div className="panelHead between"><h2>Highlights</h2><Select label="Highlight type" value={filter} change={chooseFilter} options={filters}/></div>
          <div className="eventList">
            {!visibleMoments.length&&<p className="muted" style={{padding:'12px 14px',margin:0}}>No timestamped moments recorded for this filter.</p>}
            {visibleMoments.map(m=>{
              const Icon=(kinds[m.kind]||kinds.opening)[1]
              const v=m.verdict||'mixed'
              return <button key={m.id} className={'event '+m.kind+' v-'+v+(active.id===m.id?' picked':'')} onClick={()=>selectMoment(m)}>
                <Icon size={16}/><b>{m.isAi?m.timeStr:clock(m.time)}</b><span className="eventTitle">{m.title}</span>
                <em className={'eventTag '+v}>{m.isAi?(m.verdictLabel||(m.isRight?'AI · Right':'AI · Wrong')):(nonRift?(v==='good'?'Highlight':v==='bad'?'Spicy':'Even'):(v==='good'?'Right':v==='bad'?'Wrong':'Even'))}</em>
                {videoFor(m)&&<Film size={14}/>}
              </button>
            })}
          </div>
          {!game.hasTimeline&&!demo&&data.hasKey&&<button className="link more" disabled={locked} onClick={addTimeline}>Fetch Riot timeline</button>}
        </section>
        {!demo&&<section className="panel coach">
          <div className="between">
            <h2>My notes</h2>
            <small className={'noteState '+noteStatus}>{noteStatus==='saving'?'Saving…':noteStatus==='saved'?'✓ Saved':'Auto-saves'}</small>
          </div>
          <textarea rows="4" maxLength={5000} value={notes} onChange={e=>onNotesChange(e.target.value)} onBlur={()=>{clearTimeout(noteTimerRef.current);saveNotesQuietly(notes)}} placeholder="What will you practice next game?"/>
          {next&&<div className="between"><span/><button className="link" onClick={()=>open(next)}>Next game<ArrowRight size={15}/></button></div>}
        </section>}
      </aside>
    </div>
    <Scoreboard game={game} player={p} ownPlayerId={row?.player?.id || p.id} demo={demo} onSelectPlayer={pid=>load(pid)}/>
    {add&&<AddVideo game={game} tools={tools} close={()=>showAdd(false)} start={start} checkTools={checkTools} report={report}/>}
  </>
}
