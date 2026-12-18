import React, {useEffect, useState} from 'react'
import {Activity, ArrowDownRight, ArrowRight, ArrowUpRight, Check, ChevronRight, CirclePlay, Compass, Crosshair, ExternalLink, FileVideo, Flame, Funnel, Minus, Plus, RefreshCw, ShieldAlert, Swords, Target, TrendingDown, TrendingUp, Trophy} from 'lucide-react'
import {Select,Spinner,Avatar,Score,desktop,roleName,formatQueue,fmt,names,avatarStyle,date,clock,ratio} from './common'

function Summary({stats,games,open,opgg,climb,modal}) {
  const opggTop=opgg?.champions?.[0]
  const localTop=stats.champions?.[0]
  const mostPlayed=(opggTop && (opggTop.games||0)>=(localTop?.games||0)) ? opggTop : (localTop || opggTop)
  const main=mostPlayed || localTop || opggTop
  const rj=climb?.rankJourney
  return <section className="summary panel">
    <div className="art" style={avatarStyle(main?.champion)}></div>
    <div className="summaryText">
      <div className="between" style={{flexWrap:'wrap',gap:10}}>
        <div className="eyebrow"><Activity size={15}/>Ranked Climb &amp; Performance</div>
        {opgg ? <div className="opggBanner">
          <Trophy size={14}/>
          <b>{opgg.rankLabel}</b>
          {rj?.peakRank&&rj.peakRank!==opgg.rankLabel&&<span className="peakTag">Peak: {rj.peakRank}</span>}
          {opgg.winRate!=null&&<span>{opgg.wins}W {opgg.losses}L ({opgg.winRate}%)</span>}
          {opgg.ladderTopPct!=null&&<small>Top {opgg.ladderTopPct}% {opgg.region}</small>}
          {opgg.opggUrl&&<a href={opgg.opggUrl} target="_blank" rel="noreferrer">OP.GG ↗</a>}
          {opgg.lolalyticsUrl&&<a href={opgg.lolalyticsUrl} target="_blank" rel="noreferrer">Lolalytics {rj?.targetTier?.label||''} ↗</a>}
        </div> : <button className="link" onClick={()=>modal('sync')}><Trophy size={14}/>Connect OP.GG rank &amp; climb stats</button>}
      </div>
      <div className="metrics">
        {[
          [fmt(opgg?.winRate ?? stats.winRate,'%'), opgg?.winRate!=null?'Season win rate':'Local win rate'],
          [stats.games?ratio(stats):(main?.kda??'–'), stats.games?'VOD KDA':'Main KDA'],
          [fmt(stats.csPerMin ?? main?.csPerMin),'CS / min'],
          [fmt(stats.kp ?? main?.kp,'%'),'Kill participation']
        ].map(([value,name])=>
          <div key={name}><strong>{value}</strong><small>{name}</small></div>)}
      </div>
      <div className="run summaryFooter">
        {!!games.length&&<div className="runGroup">
          <b><span className="green">{stats.wins}W</span> <span className="red">{stats.losses}L</span></b>
          <div className="streak">{games.slice(0,10).reverse().map(g=>
            <button key={g.id} title={names(g.player.champion)+' · '+date(g.playedAt)+' · '+clock(g.duration)}
              onClick={()=>open(g)} className={g.player.win?'won':'lost'}>{g.player.win==null?'–':g.player.win?'W':'L'}</button>)}</div>
          {games.length>10 && <small>Latest 10</small>}
        </div>}
        {rj?.seasonSteps?.length>1&&<div className="seasonTrail" aria-label="Multi-season rank progression">
          {rj.seasonSteps.map((s,i)=><React.Fragment key={s.key}>
            {i>0&&<span className="trailArrow">→</span>}
            <span className={'trailStep'+(s.current?' current':'')}><small>{s.label}</small> <b>{s.rankLabel}</b></span>
          </React.Fragment>)}
        </div>}
        {mostPlayed&&<div className="most"><span></span>Most played <b>{names(mostPlayed.champion)}</b>{mostPlayed.games>1?` (${mostPlayed.games.toLocaleString()}g)`:''}</div>}
      </div>
    </div>
  </section>
}

function ClimbRoadmap({climb,opgg,open,modal,compact=false}) {
  if(!climb?.hasData) return null
  const {archetype,deltas,climbPlan,rankJourney:rj}=climb
  const bench=rj?.benchmark
  return <section className="panel climbPanel">
    <div className="climbHeader between">
      <div>
        <div className="eyebrow"><Compass size={15}/>Overarching Rank Climb Roadmap {rj?.targetTier?.targetRank?`· Next Goal: ${rj.targetTier.targetRank}`:''}</div>
        <h2>{archetype?.title || 'Performance Over Time'}</h2>
        {archetype?.summary&&<p>{archetype.summary}</p>}
      </div>
      <div className="row" style={{flexWrap:'wrap'}}>
        {bench?.lolalyticsUrl&&<a className="secondary linkBtn" href={bench.lolalyticsUrl} target="_blank" rel="noreferrer">Lolalytics {bench.targetLabel} <ExternalLink size={13}/></a>}
        <button className="secondary" onClick={()=>modal('sync')}><RefreshCw size={14}/>{opgg?'Sync OP.GG':'Connect OP.GG'}</button>
      </div>
    </div>

    {deltas?.length>0&&<div className="deltaSection">
      <div className="between deltaTitleRow">
        <h3>Performance Over Time — What Improved vs. What Got Worse</h3>
        <small>{climb.improved.length} improved · {climb.regressed.length} regressed · {climb.steady.length} steady</small>
      </div>
      <div className="deltaGrid">
        {deltas.map(d=>{
          const Icon=d.direction==='improved'?TrendingUp:d.direction==='worse'?TrendingDown:Minus
          const tag=d.direction==='improved'?'Improved':d.direction==='worse'?'Gone worse':'Steady'
          return <div key={d.key} className={'deltaCard '+d.direction}>
            <div className="between">
              <span className="deltaLabel">{d.label}</span>
              <span className={'verdictBadge '+(d.direction==='improved'?'good':d.direction==='worse'?'bad':'')}>
                <Icon size={11}/>&nbsp;{tag} ({d.deltaLabel})
              </span>
            </div>
            <div className="deltaValues">
              <span className="baseVal">{d.baselineLabel}</span>
              <ArrowRight size={13}/>
              <strong className={d.direction==='improved'?'green':d.direction==='worse'?'red':''}>{d.recentLabel}</strong>
            </div>
            <small>{d.summary}</small>
          </div>
        })}
      </div>
    </div>}

    {climbPlan?.length>0&&<div className="planSection">
      <div className="between deltaTitleRow">
        <h3>Top {climbPlan.length} Priorities to Climb to {rj?.targetTier?.targetRank || 'Next Tier'}</h3>
        <small>Used in every match review</small>
      </div>
      <div className={'planGrid'+(compact?' compact':'')}>
        {climbPlan.map(item=><div key={item.priority} className={'planCard '+(item.status||'bad')}>
          <div className="verdictHead">
            <span className="stepNum">#{item.priority}</span>
            <span className={'verdictBadge '+(item.status==='good'?'good':item.status==='bad'?'bad':'')}>{item.tag}</span>
          </div>
          <h3>{item.title}</h3>
          <div className="planMetric">{item.metric}</div>
          <p>{item.body}</p>
          {item.vodLink&&<button className="link" onClick={()=>open({id:item.vodLink.id},item.vodLink.kind)}>
            {item.vodLink.label} <ArrowUpRight size={14}/>
          </button>}
        </div>)}
      </div>
    </div>}

    {!compact&&bench&&<div className="benchBar">
      <div className="verdictHead">
        <Flame size={15} className="goldIcon"/>
        <b>{names(bench.champion)} {bench.targetLabel} Benchmark (OP.GG &amp; Lolalytics):</b>
        {bench.winRate!=null&&<span className="verdictBadge">{bench.winRate}% Meta WR</span>}
        {bench.kda!=null&&<span className="verdictBadge">{bench.kda} Avg KDA</span>}
        {bench.coreItems?.length>0&&<small>Core: <strong>{bench.coreItems.join(' → ')}</strong>{bench.coreWinRate?` (${bench.coreWinRate}% WR)`:''}</small>}
      </div>
      <div className="benchCounters">
        {bench.bestMatchups?.length>0&&<small><strong className="green">Best matchups:</strong> {bench.bestMatchups.map(c=>`${names(c.champion)} (${c.winRate}%)`).join(' · ')}</small>}
        {bench.toughCounters?.length>0&&<small><strong className="red">Hardest counters (ban / respect):</strong> {bench.toughCounters.map(c=>`${names(c.champion)} (${c.winRate}%)`).join(' · ')}</small>}
      </div>
    </div>}
  </section>
}

function mergeHistoryWithOpgg(localGames, opgg, includeCasual = false) {
  const opggMatches = opgg?.allMatches?.length ? opgg.allMatches : (opgg?.recentMatches || [])
  if (!opggMatches.length) return localGames
  const out = [...localGames]
  const roleMap = { TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', MIDDLE: 'MIDDLE', ADC: 'BOTTOM', BOTTOM: 'BOTTOM', SUPPORT: 'UTILITY', UTILITY: 'UTILITY' }
  const queueMap = { SOLORANKED: 'Ranked Solo/Duo', FLEXRANKED: 'Ranked Flex', NORMAL: 'Normal', ARAM: 'ARAM', SWIFTPLAY: 'Swiftplay', QUICKPLAY: 'Quickplay' }
  for (const m of opggMatches) {
    if (!m?.champion) continue
    if (!includeCasual && !['SOLORANKED', 'FLEXRANKED'].includes(String(m.queue || '').toUpperCase())) continue
    const dup = localGames.some(g => {
      const sameDur = Math.abs((g.duration || 0) - (m.duration || 0)) <= 45
      const sameChamp = String(g.player?.champion || '').toLowerCase() === String(m.champion || '').toLowerCase()
      const sameKda = g.player?.kills === m.kills && g.player?.deaths === m.deaths && g.player?.assists === m.assists
      const nearTime = Math.abs((g.playedAt || 0) - (m.createdAtMs || 0)) < 1_800_000
      const sameDayExact = Math.abs((g.playedAt || 0) - (m.createdAtMs || 0)) < 21_600_000 &&
        Math.abs((g.duration || 0) - (m.duration || 0)) <= 10 && sameChamp && sameKda
      return (nearTime && sameDur) || sameDayExact
    })
    if (dup) continue
    out.push({
      id: 'OPGG_' + (m.id || `${m.createdAtMs}_${m.champion}`),
      playedAt: m.createdAtMs || 0,
      duration: m.duration || 0,
      queue: formatQueue(m.queue) || queueMap[m.queue] || m.queue || 'Normal',
      confirmed: true,
      reviewed: false,
      mediaCount: 0,
      available: false,
      opggOnly: true,
      opggRecord: m,
      opggUrl: opgg?.opggUrl || '',
      player: {
        champion: m.champion,
        role: roleMap[String(m.position || '').toUpperCase()] || '',
        win: m.win,
        kills: m.kills ?? 0,
        deaths: m.deaths ?? 0,
        assists: m.assists ?? 0
      },
      stats: {
        kills: m.kills ?? 0,
        deaths: m.deaths ?? 0,
        assists: m.assists ?? 0,
        csPerMin: m.csPerMin ?? null,
        kp: m.kp ?? null,
        kda: m.kda ?? null
      },
      seconds: 0
    })
  }
  return out.sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0))
}

function isCasualMatchRow(g) {
  const q = formatQueue(g?.queue)
  if (!q) return false
  return q !== 'Ranked Solo/Duo' && q !== 'Ranked Flex'
}

function HistoryList({games,open,all,page,go,modal,keep=10,includeCasual=false,onToggleCasual}) {
  const [filter,setFilter]=useState('all')
  const [showCount,setShowCount]=useState(all?'50':'20')
  const [expandedOpgg,setExpandedOpgg]=useState(null)
  useEffect(()=>{
    if(!includeCasual && (filter==='casual' || filter==='ranked')) setFilter('all')
  },[includeCasual,filter])
  const casualCount=games.filter(isCasualMatchRow).length
  const rows=games.filter(g=>filter==='all'||
    filter==='casual'&&isCasualMatchRow(g)||
    filter==='ranked'&&!isCasualMatchRow(g)||
    filter==='win'&&g.player.win||
    filter==='loss'&&g.player.win===false||
    filter==='todo'&&!g.reviewed&&!g.opggOnly||
    filter==='done'&&g.reviewed||
    filter==='video'&&(g.mediaCount||g.available))
  const limit=showCount==='all'?rows.length:Number(showCount)
  const visible=rows.slice(0,limit)
  const showOptions=[
    ['10','Show 10'],
    ['20','Show 20'],
    ['50','Show 50'],
    ['100','Show 100'],
    ['250','Show 250'],
    ['all',`Show all (${rows.length})`]
  ]
  const filterOptions=[
    ['all','All games'],
    ...(includeCasual ? [['casual',`ARAM & Normals (${casualCount})`],['ranked','Ranked only']] : []),
    ['video','VOD / Replay ready'],
    ['win','Wins'],
    ['loss','Losses'],
    ['todo','To review'],
    ['done','Reviewed']
  ]
  const nextCount=()=>{
    if(limit<20) setShowCount('20')
    else if(limit<50) setShowCount('50')
    else if(limit<100) setShowCount('100')
    else if(limit<250) setShowCount('250')
    else setShowCount('all')
  }
  return <section className="panel history">
    <div className="panelHead between">
      <h2>{all?'Review library':'Match history'} <span className="count">{rows.length}</span></h2>
      <div className="row historyControls">
        {onToggleCasual&&<button type="button" className={'chip'+(includeCasual?' active':'')} role="switch" aria-checked={!!includeCasual} onClick={onToggleCasual} title="Include ARAM & Normal games for review">
          {includeCasual?`ARAM & Normals: On${casualCount?` (${casualCount})`:''}`:'ARAM & Normals: Off'}
        </button>}
        <Select label="Games to show" options={showOptions} value={showCount} change={setShowCount}/>
        <Select label="Filter games" icon={Funnel} options={filterOptions} value={filter} change={setFilter}/>
      </div>
    </div>
    <div className="gameList">
      <div className="gameRow tableHead"><span>Matchup</span><span>Result</span><span>K / D / A</span><span>CS/min</span><span>Review / OP</span><span/></div>
      {visible.map((g,idx)=>{
        const p=g.player
        const outcome=p.win===true?' won':p.win===false?' lost':''
        const hasVod=g.mediaCount>0
        const hasReplay=g.available
        const rec=g.opggRecord
        const isExpanded=g.opggOnly && expandedOpgg===g.id
        const queueLabel=formatQueue(g.queue)
        return <React.Fragment key={g.id}>
          <button className={'gameRow item'+outcome+(g.opggOnly?' opggRow':'')} onClick={()=>g.opggOnly?setExpandedOpgg(isExpanded?null:g.id):open(g)}>
            <span className="matchup">
              <span className={'matchupAvatars'+(g.opponent?' duo':'')}>
                <Avatar id={p.champion} size={40}/>
                {g.opponent&&<span className="oppAvatar" title={'vs '+names(g.opponent)}><Avatar id={g.opponent} size={24}/></span>}
              </span>
              <span><b>{names(p.champion)}</b> {g.opponent && <span className="opponent"><i>vs</i> {names(g.opponent)}</span>}
                <small>
                  {g.confirmed?([roleName[p.role],queueLabel].filter(Boolean).join(' · ') || 'League'):'Choose player'} <em>·</em> {date(g.playedAt)}
                  {g.opggOnly ? <span className="vodTag opgg">OP.GG{rec?.averageTier?` · ${rec.averageTier}`:''}</span>
                    : hasVod ? <span className="vodTag ready"><FileVideo size={11}/>VOD ready</span>
                    : hasReplay ? <span className="vodTag replay">Replay ready</span>
                    : idx < keep ? <span className="vodTag pending">Last {keep}</span> : null}
                </small>
              </span>
            </span>
            <span><b className={p.win?'green':'red'}>{p.win==null?'Unknown':p.win?'Victory':'Defeat'}</b><small>{clock(g.duration)}</small></span>
            <span><Score p={p}/><small>{ratio(g.stats)} KDA</small></span>
            <span className="farm">{fmt(g.stats.csPerMin)}</span>
            <span className="length">{g.opggOnly
              ? (rec?.opScore!=null?<><b>OP {rec.opScore}</b>{rec.opRank?<small>#{rec.opRank}</small>:null}</>:<small>OP.GG record</small>)
              : <>{g.reviewed?<Check size={16} className="green"/>:<CirclePlay size={16}/>}{g.reviewed?'Reviewed':clock(g.seconds)}</>}</span>
            <ChevronRight className="next" size={17}/>
          </button>
          {isExpanded&&rec&&<div className="opggExpand">
            <div className="row" style={{flexWrap:'wrap',gap:12}}>
              {rec.items?.length>0&&<small><strong>Build:</strong> {rec.items.join(' · ')}</small>}
              {rec.kp!=null&&<small><strong>KP:</strong> {rec.kp}%</small>}
              {rec.damagePerMin!=null&&<small><strong>DMG/m:</strong> {rec.damagePerMin}</small>}
              {rec.goldPerMin!=null&&<small><strong>Gold/m:</strong> {rec.goldPerMin}</small>}
              {rec.controlWards!=null&&<small><strong>Control Wards:</strong> {rec.controlWards}</small>}
              {rec.peakMinute!=null&&<small><strong>OP Peak:</strong> {rec.peakMinute}:00 ({rec.peakScore})</small>}
            </div>
            <div className="row" style={{gap:12}}>
              {g.opggUrl&&<a className="link" href={g.opggUrl} target="_blank" rel="noreferrer">Open on OP.GG <ExternalLink size={13}/></a>}
              {modal&&<button className="link muted" onClick={()=>modal('sync')}>Need full timeline / older history? Sync Riot API →</button>}
            </div>
          </div>}
        </React.Fragment>
      })}
    </div>
    {!rows.length && <p className="empty">No matches for this filter.</p>}
    {limit<rows.length?<button className="link more" onClick={nextCount}>Show more games ({rows.length-limit} remaining) <ArrowRight size={16}/></button>:
      page==='home'&&<button className="link more" onClick={()=>go('reviews')}>All match reviews <ArrowRight size={16}/></button>}
    {modal&&<div className="between historySyncBar">
      <small>{includeCasual?'Showing your saved games and OP.GG history (Ranked, Normal & ARAM).':'Showing your saved games and OP.GG ranked history.'}</small>
      <button className="link" onClick={()=>modal('sync')}>Sync more games <ArrowRight size={14}/></button>
    </div>}
  </section>
}

function Focus({games,climb,open,go}) {
  const topPlan=climb?.climbPlan?.[0]
  if(topPlan){
    return <section className="panel focus">
      <div className="focusHead"><span className="target"><Crosshair size={19}/></span><h2>#1 Climb focus</h2></div>
      <div className="verdictHead" style={{marginTop:14}}>
        <span className={'verdictBadge '+(topPlan.status==='good'?'good':'bad')}>{topPlan.tag}</span>
        <h3 style={{margin:0}}>{topPlan.title}</h3>
      </div>
      <p style={{marginTop:8}}>{topPlan.body}</p>
      <div className="between" style={{flexWrap:'wrap',gap:10}}>
        {topPlan.vodLink && <button className="link" onClick={()=>open({id:topPlan.vodLink.id},topPlan.vodLink.kind)}>{topPlan.vodLink.label}<ArrowUpRight size={16}/></button>}
        {go && <button className="link muted" onClick={()=>go('trends')}>Full climb roadmap <ArrowRight size={14}/></button>}
      </div>
    </section>
  }
  const timed=games.filter(g=>g.hasTimeline)
  const early=timed.filter(g=>g.stats.earlyDeaths>0)
  const csRows=games.filter(g=>g.stats.csPerMin!=null && g.player.role!=='UTILITY' && g.player.role!=='SUPPORT')
  const avgCs=csRows.length ? csRows.reduce((s,g)=>s+g.stats.csPerMin,0)/csRows.length : null
  const first=early[0] || timed[0] || games[0]
  const target=early.length?'death':'opening'
  const isMistake=early.length>0 || (avgCs!=null && avgCs<5.8)
  const title=early.length
    ? 'Stop giving up pre-10m deaths'
    : (avgCs!=null && avgCs<5.8)
      ? `Bring CS pace up (${avgCs.toFixed(1)}/min)`
      : 'Clean early laning discipline'
  return <section className="panel focus">
    <div className="focusHead"><span className="target"><Crosshair size={19}/></span><h2>#1 Climb focus</h2></div>
    <div className="verdictHead" style={{marginTop:14}}>
      <span className={'verdictBadge '+(isMistake?'bad':'good')}>{isMistake?'Top mistake':'Strength'}</span>
      <h3 style={{margin:0}}>{title}</h3>
    </div>
    <p style={{marginTop:8}}>{early.length?<React.Fragment>You died before 10 minutes in <strong>{early.length} of {timed.length} games</strong>, giving away early XP and wave control. Backing off 5–10 seconds earlier when river is unwarded is your biggest win-rate fix.</React.Fragment>:
      (avgCs!=null && avgCs<5.8)?`You avoided early deaths, but averaged ${avgCs.toFixed(1)} CS/min across ${csRows.length} games — catch crashing side-lane waves before grouping mid.`:
      'Zero pre-10-minute deaths across your tracked games — you consistently protect your early laning curve and hit mid-game on schedule.'}</p>
    <div className="between" style={{flexWrap:'wrap',gap:10}}>
      {first && <button className="link" onClick={()=>open(first,target)}>{early.length?'Watch earliest death':'Watch opening'}<ArrowUpRight size={16}/></button>}
      {go && <button className="link muted" onClick={()=>go('trends')}>Full climb roadmap <ArrowRight size={14}/></button>}
    </div>
  </section>
}

function Chart({games,timelineGames,climb,open,initial='csPerMin'}) {
  const [key,setKey]=useState(initial)
  const options=[
    ['csPerMin','CS / min'],
    ['deaths','Deaths / game'],
    ['opScore','OP.GG Score'],
    ['kp','Kill participation'],
    ['damagePerMin','Damage / min'],
    ['visionPerMin','Vision / min'],
    ['earlyDeaths','Pre-10m deaths']
  ]
  const sourceRows = (timelineGames?.length ? timelineGames : games.map(g=>({
    key:g.id, localId:g.id, playedAt:g.playedAt, champion:g.player.champion, win:g.player.win,
    deaths:g.player.deaths, ...g.stats
  })))
  const rows=sourceRows.slice(0,24).reverse().filter(g=>g[key]!=null)
  const ys = rows.map(g=>g[key])
  const targetMap={
    csPerMin:climb?.baseline?.targets?.csPerMin,
    deaths:climb?.baseline?.targets?.deaths,
    kp:climb?.baseline?.targets?.kp,
    opScore:6.0
  }
  const goalVal=targetMap[key]
  const allVals=goalVal!=null?[...ys,goalVal]:ys
  const min=ys.length?Math.max(0,Math.min(...allVals)-.5):0
  const max=ys.length?Math.max(...allVals)+.5:1
  const w=312, h=94
  const span=Math.max(0.1, max-min)
  const yFor=v=>h-(h-8)*(v-min)/span
  const points=ys.map((v,i)=>({x:8+(w-16)*i/Math.max(1,ys.length-1),y:yFor(v)}))
  const line=points.map(({x,y},i)=>(i?'L':'M')+x+' '+y).join(' ')
  const avg=ys.length?ys.reduce((s,y)=>s+y,0)/ys.length:0
  const goalY=goalVal!=null?yFor(goalVal):null
  const unit=key==='kp'?'%':key==='opScore'?'/10':''
  return <section className="panel chart">
    <div className="between"><h2>Trends</h2><Select label="Metric" value={key} change={setKey} options={options}/></div>
    {rows.length?<><div className="between" style={{alignItems:'baseline'}}>
        <div className="mean">{Number(avg.toFixed(2))}{unit} <small>avg. over {ys.length} games</small></div>
        {goalVal!=null&&<small className="goalHint">Target: {key==='deaths'?'≤':''}{goalVal}{unit}</small>}
      </div>
      <svg className="plot" viewBox="0 0 312 104" role="img" aria-label="Recent match trend">
        <defs><linearGradient id={'fill'+initial+key} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#0ac8b9" stopOpacity=".28"/><stop offset="1" stopColor="#0ac8b9" stopOpacity=".01"/></linearGradient></defs>
        {[10,51,92].map(y=><path key={y} d={'M0 '+y+'h312'} stroke="#1e2d3d" strokeDasharray="3 4"/>)}
        {goalY!=null&&<path d={`M0 ${goalY}h312`} stroke="#c89b3c" strokeWidth="1.1" strokeDasharray="4 3" opacity="0.75"/>}
        <path d={line+' L'+points.at(-1).x+' 102 L8 102Z'} fill={'url(#fill'+initial+key+')'}/>
        <path d={line} stroke="var(--teal)" strokeWidth="2.2" fill="none" strokeLinejoin="round"/>
        {points.map(({x,y},i)=>{
          const r=rows[i]
          const clickable=!!r.localId
          return <circle key={r.key||i} cx={x} cy={y} r={clickable?4.2:3.3}
            fill={r.win===false?'#2d121a':'#091428'}
            stroke={clickable?'var(--gold)':'var(--teal)'} strokeWidth={clickable?1.9:1.4}
            style={{cursor:clickable?'pointer':'default'}}
            onClick={()=>{if(clickable)open({id:r.localId})}}>
            <title>{`${names(r.champion)} · ${r.win===true?'Win':r.win===false?'Loss':'Match'} · ${date(r.playedAt)} · ${ys[i]}${unit}${r.averageTier?' · '+r.averageTier:''}${clickable?' (Click to open VOD)':' (OP.GG synced)'}`}</title>
          </circle>
        })}
      </svg>
      <div className="between"><small>{date(rows[0].playedAt)}</small><small>{rows.some(r=>!r.localId)?'Gold dots = local VOD · Teal = OP.GG':date(rows.at(-1).playedAt)}</small></div>
    </>:<p>Waiting for match data.</p>}
  </section>
}

function Champions({stats,title='Champion performance',subtitle=''}) {
  return <section className="panel champions">
    <div className="between"><h2>{title}</h2>{subtitle&&<small>{subtitle}</small>}</div>
    {stats.champions.map(c=>{
      const recDiff=c.recent&&c.games>=10?Number((c.recent.winRate-c.winRate).toFixed(1)):null
      const subParts=[`${c.games} ${c.games===1?'game':'games'}`]
      if(c.csPerMin!=null) subParts.push(`${c.csPerMin} CS/m`)
      if(c.csAt10!=null) subParts.push(`${c.csAt10} @10m`)
      if(c.soloKillsPerGame!=null&&c.soloKillsPerGame>=1) subParts.push(`${c.soloKillsPerGame} soloK/g`)
      return <div key={c.champion} className="champRow">
        <Avatar id={c.champion} size={35}/>
        <div>
          <b>{names(c.champion)}</b>
          <small>{subParts.join(' · ')}{recDiff!=null&&Math.abs(recDiff)>=4&&<span className={recDiff>0?' green':' red'}> ({recDiff>0?'+':''}{recDiff}% recent)</span>}</small>
        </div>
        <div className="bar"><div style={{width:(c.winRate||0)+'%'}}/></div>
        <b>{fmt(c.winRate,'%')}</b>
        <b>{c.kda!=null?c.kda+' KDA':ratio(c)+' KDA'}</b>
      </div>
    })}
  </section>
}

export function Overview({data,page,go,open,modal,refresh,checking,toggleCasual}) {
  const [range,setRange]=useState('all')
  const [keyword,setKeyword]=useState('')
  const reviewing=page==='reviews'
  const trends=page==='trends'
  const includeCasual=!!data.settings?.includeCasualModes
  const own=data.games.filter(g=>g.confirmed)
  const year=new Date().getFullYear()
  const windows={all:own,recent:own.slice(0,data.settings.keep),year:own.filter(g=>new Date(g.playedAt).getFullYear()===year)}
  const games=windows[range]
  const stats=data[range]
  const climb=data.climb
  const hasAnyData=games.length>0 || !!climb?.timelineGames?.length
  const pending=games.filter(g=>!g.reviewed)
  const reviewed=games.length-pending.length
  const mergedGames=mergeHistoryWithOpgg(games.length?games:data.games, data.opgg, includeCasual)
  const mergedLibrary=mergeHistoryWithOpgg(data.games, data.opgg, includeCasual)
  const library=mergedLibrary.filter(g=>[g.id,g.player.champion,names(g.player.champion),g.opponent,roleName[g.player.role],g.queue].join(' ').toLowerCase().includes(keyword.trim().toLowerCase()))
  return <>
    <div className="pageTitle between">
      <div className="row"><h1>{reviewing?'Match reviews':trends?'Rank climb & trends':'Overview'}</h1>
      {!reviewing&&!!own.length&&<Select className="period" label="Game range" options={[['all','Saved games ('+own.length+')'],['recent','Last '+data.settings.keep+' VODs'],['year',year+' saved']]} value={range} change={setRange}/>}</div>
      <div className="row actions"><button className="primary" onClick={refresh} disabled={checking}><RefreshCw size={16} className={checking?'spin':''}/>{checking?'Scanning…':'Scan League'}</button>
      <button className="secondary" onClick={()=>modal('import')}><Plus size={18}/>Import file</button></div>
    </div>
    {!reviewing&&hasAnyData&&<Summary stats={stats} games={games} open={open} opgg={data.opgg} climb={climb} modal={modal}/>}
    {trends&&climb?.hasData&&(climb.deltas?.length>0||climb.climbPlan?.length>0)&&<ClimbRoadmap climb={climb} opgg={data.opgg} open={open} modal={modal}/>}
    {reviewing&&<div className="row libraryControls"><input value={keyword} onChange={e=>setKeyword(e.target.value)} placeholder="Search champion, opponent, role or match ID"/><button className="secondary" onClick={()=>modal('sync')}>Sync OP.GG &amp; Riot history</button></div>}
    {!reviewing&&!hasAnyData&&(!data.watch?.checked || checking ? <section className="panel empty"><Spinner/><h2>Scanning League of Legends files…</h2>
      <p>Reading replays from Documents\League of Legends\Replays and checking the League client.</p></section> :
      <section className="panel empty"><h2>{data.games.length?'No confirmed games in this range':'No League games found yet'}</h2>
      <p>{data.games.length?'Open a match and confirm your player, or choose a different date range.':'Coach Donger checks your League replays, live client, and OP.GG ranked history.'}</p>
      <div className="row actions">
        {data.games.length?<button className="primary" onClick={()=>go('reviews')}>Match reviews<ArrowRight size={16}/></button>:
          <><button className="primary" onClick={refresh}><RefreshCw size={16}/>Scan League again</button>
            <button className="secondary" onClick={()=>modal('sync')}><Trophy size={16}/>Connect OP.GG Riot ID</button>
            <button className="secondary" onClick={()=>desktop.pickReplayFolder().then(r=>{if(!r.canceled)refresh()})}>Choose Replays folder</button>
            <button className="link" onClick={()=>open({id:'DEMO_2026'})}>Sample match<ArrowRight size={16}/></button></>}
      </div></section>)}
    {trends&&hasAnyData?<div className="dashboard trends">
      {!!games.length&&<Champions stats={stats} title="Local VOD pool" subtitle={games.length+' saved'}/>}
      {data.opgg?.champions?.length>0&&<Champions stats={{champions:data.opgg.champions}} title="OP.GG ranked season pool" subtitle={data.opgg.rankLabel}/>}
      <Chart games={games} timelineGames={climb?.timelineGames} climb={climb} open={open} initial="opScore"/>
      <Chart games={games} timelineGames={climb?.timelineGames} climb={climb} open={open} initial="deaths"/>
      <Chart games={games} timelineGames={climb?.timelineGames} climb={climb} open={open} initial="csPerMin"/>
      <Chart games={games} timelineGames={climb?.timelineGames} climb={climb} open={open} initial="kp"/>
      <button className="secondary" onClick={()=>modal('sync')}>Refresh OP.GG &amp; Riot history</button>
    </div>:<div className={'dashboard '+(reviewing?'full':'')}>
      <HistoryList games={reviewing?library:mergedGames} open={open} all={reviewing} page={page} go={go} modal={modal} keep={data.settings.keep} includeCasual={includeCasual} onToggleCasual={toggleCasual}/>
      {!reviewing && <aside>
        <section className="panel progress">
          <div className="between"><h2>Latest {Math.min(data.settings.keep, games.length || data.settings.keep)} VOD progress</h2><span className="fraction">{games.slice(0,data.settings.keep).filter(g=>g.reviewed).length} / {Math.min(data.settings.keep, games.length)}</span></div>
          <div className="segments">{games.slice(0,data.settings.keep).map(g=><span key={g.id} className={g.reviewed?'complete':''}/>)}</div>
          <button className="primary wide" onClick={()=>pending.length?open(pending[0]):go('reviews')}><CirclePlay size={18}/>{pending.length?(reviewed?'Continue review':'Start review'):'See match reviews'}<ArrowRight size={17}/></button>
        </section>
        {hasAnyData&&<><Focus games={games} climb={climb} open={open} go={go}/><Chart games={games} timelineGames={climb?.timelineGames} climb={climb} open={open}/></>}
        {data.opgg?.champions?.length>0&&<Champions stats={{champions:data.opgg.champions.slice(0,5)}} title="OP.GG season pool" subtitle={data.opgg.rankLabel}/>}
      </aside>}
    </div>}
  </>
}
