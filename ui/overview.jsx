import React, {useState} from 'react'
import {Activity, ArrowRight, ArrowUpRight, Check, ChevronRight, CirclePlay, Clapperboard, Crosshair, Funnel, Gamepad2, History, Plus, Radio, RefreshCw, Target, TrendingUp, Trophy, ChartNoAxesColumnIncreasing, FileVideo, Timer, Swords} from 'lucide-react'
import {Select,Spinner,Avatar,Score,desktop,roleName,fmt,names,avatarStyle,date,clock,ratio} from './common'

function Summary({stats,games,open,opgg,modal}) {
  const main=stats.champions[0]
  return <section className="summary panel">
    <div className="art" style={avatarStyle(main?.champion)}></div>
    <div className="summaryText">
      <div className="between" style={{flexWrap:'wrap',gap:10}}>
        <div className="eyebrow"><Activity size={15}/>Performance</div>
        {opgg ? <div className="opggBanner">
          <Trophy size={14}/>
          <b>{opgg.rankLabel}</b>
          {opgg.winRate!=null&&<span>{opgg.wins}W {opgg.losses}L ({opgg.winRate}%)</span>}
          {opgg.ladderTopPct!=null&&<small>Top {opgg.ladderTopPct}% {opgg.region}</small>}
          {opgg.opggUrl&&<a href={opgg.opggUrl} target="_blank" rel="noreferrer">OP.GG ↗</a>}
          {opgg.lolalyticsUrl&&<a href={opgg.lolalyticsUrl} target="_blank" rel="noreferrer">Lolalytics ↗</a>}
        </div> : <button className="link" onClick={()=>modal('sync')}><Trophy size={14}/>Connect OP.GG rank &amp; stats</button>}
      </div>
      <div className="metrics">
        {[[fmt(stats.winRate,'%'),'Local win rate'],[ratio(stats),'KDA'],[fmt(stats.csPerMin),'CS / min'],[fmt(stats.kp,'%'),'Kill participation']].map(([value,name])=>
          <div key={name}><strong>{value}</strong><small>{name}</small></div>)}
      </div>
      <div className="run">
        <b><span className="green">{stats.wins}W</span> <span className="red">{stats.losses}L</span></b>
        <div className="streak">{games.slice(0,10).reverse().map(g=>
          <button key={g.id} title={names(g.player.champion)+' · '+date(g.playedAt)+' · '+clock(g.duration)}
            onClick={()=>open(g)} className={g.player.win?'won':'lost'}>{g.player.win==null?'–':g.player.win?'W':'L'}</button>)}</div>
        {games.length>10 && <small>Latest 10</small>}
      </div>
    </div>
    {main&&<div className="most"><span></span>Most played <b>{names(main.champion)}</b></div>}
  </section>
}

function HistoryList({games,open,all,page,go}) {
  const [filter,setFilter]=useState('all')
  const [limit,setLimit]=useState(10)
  const rows=games.filter(g=>filter==='all'||filter==='win'&&g.player.win||filter==='loss'&&g.player.win===false||
    filter==='todo'&&!g.reviewed||filter==='done'&&g.reviewed||filter==='video'&&g.mediaCount)
  return <section className="panel history">
    <div className="panelHead between">
      <h2>{all?'Review library':'Match history'} <span className="count">{rows.length}</span></h2>
      <Select label="Filter games" icon={Funnel} options={[['all','All games'],['win','Wins'],['loss','Losses'],['video','With video'],['todo','To review'],['done','Reviewed']]} value={filter} change={setFilter}/>
    </div>
    <div className="gameList">
      <div className="gameRow tableHead"><span>Matchup</span><span>Result</span><span>K / D / A</span><span>CS/min</span><span>Review time</span><span/></div>
      {rows.slice(0,limit).map(g=>{
        const p=g.player
        const outcome=p.win===true?' won':p.win===false?' lost':''
        return <button key={g.id} className={'gameRow item'+outcome} onClick={()=>open(g)}>
          <span className="matchup">
            <Avatar id={p.champion} size={40}/>
            <span><b>{names(p.champion)}</b> {g.opponent && <span className="opponent"><i>vs</i> {names(g.opponent)}</span>}
              <small>{g.confirmed?roleName[p.role] || 'League':'Choose player'} <em>·</em> {date(g.playedAt)} {g.mediaCount>0&&<FileVideo size={12} aria-label="Video available"/>}</small>
            </span>
          </span>
          <span><b className={p.win?'green':'red'}>{p.win==null?'Unknown':p.win?'Victory':'Defeat'}</b><small>{clock(g.duration)}</small></span>
          <span><Score p={p}/><small>{ratio(g.stats)} KDA</small></span>
          <span className="farm">{fmt(g.stats.csPerMin)}</span>
          <span className="length">{g.reviewed?<Check size={16} className="green"/>:<CirclePlay size={16}/>}{g.reviewed?'Reviewed':clock(g.seconds)}</span>
          <ChevronRight className="next" size={17}/>
        </button>
      })}
    </div>
    {!rows.length && <p className="empty">No matches for this filter.</p>}
    {limit<rows.length?<button className="link more" onClick={()=>setLimit(limit+15)}>Show more games <ArrowRight size={16}/></button>:
      page==='home'&&<button className="link more" onClick={()=>go('reviews')}>All match reviews <ArrowRight size={16}/></button>}
  </section>
}

function Focus({games,open}) {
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
    <div className="focusHead"><span className="target"><Crosshair size={19}/></span><h2>Coaching focus</h2></div>
    <div className="verdictHead" style={{marginTop:14}}>
      <span className={'verdictBadge '+(isMistake?'bad':'good')}>{isMistake?'Top mistake':'Strength'}</span>
      <h3 style={{margin:0}}>{title}</h3>
    </div>
    <p style={{marginTop:8}}>{early.length?<React.Fragment>You died before 10 minutes in <strong>{early.length} of {timed.length} games</strong>, giving away early XP and wave control. Backing off 5–10 seconds earlier when river is unwarded is your biggest win-rate fix.</React.Fragment>:
      (avgCs!=null && avgCs<5.8)?`You avoided early deaths, but averaged ${avgCs.toFixed(1)} CS/min across ${csRows.length} games — catch crashing side-lane waves before grouping mid.`:
      'Zero pre-10-minute deaths across your tracked games — you consistently protect your early laning curve and hit mid-game on schedule.'}</p>
    {first && <button className="link" onClick={()=>open(first,target)}>{early.length?'Watch earliest death':'Watch opening'}<ArrowUpRight size={16}/></button>}
  </section>
}

function Chart({games,open,initial='csPerMin'}) {
  const [key,setKey]=useState(initial)
  const options=[['csPerMin','CS / min'],['kp','Kill participation'],['damagePerMin','Damage / min'],['visionPerMin','Vision / min'],['earlyDeaths','Early deaths']]
  const rows=games.slice(0,20).reverse().filter(g=>g.stats[key]!=null)
  const ys = rows.map(g=>g.stats[key])
  const min=Math.max(0,Math.min(...ys)-.5),max=Math.max(...ys)+.5
  const w=312, h=94
  const points=ys.map((v,i)=>({x:8+(w-16)*i/Math.max(1,ys.length-1),y:h-(h-5)*(v-min)/(max-min)}))
  const line=points.map(({x,y},i)=>(i?'L':'M')+x+' '+y).join(' ')
  const avg=ys.reduce((s,y)=>s+y,0)/ys.length
  return <section className="panel chart">
    <div className="between"><h2>Trends</h2><Select label="Metric" value={key} change={setKey} options={options}/></div>
    {rows.length?<><div className="mean">{Number(avg.toFixed(2))}{key==='kp'?'%':''} <small>avg. over {ys.length} games</small></div>
      <svg className="plot" viewBox="0 0 312 104" role="img" aria-label="Recent match trend">
        <defs><linearGradient id={'fill'+initial} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#0ac8b9" stopOpacity=".28"/><stop offset="1" stopColor="#0ac8b9" stopOpacity=".01"/></linearGradient></defs>
        {[10,51,92].map(y=><path key={y} d={'M0 '+y+'h312'} stroke="#1e2d3d" strokeDasharray="3 4"/>)}
        <path d={line+' L'+points.at(-1).x+' 102 L8 102Z'} fill={'url(#fill'+initial+')'}/>
        <path d={line} stroke="var(--teal)" strokeWidth="2.2" fill="none" strokeLinejoin="round"/>
        {points.map(({x,y},i)=><circle key={i} cx={x} cy={y} r="4" fill="#091428" stroke="var(--gold)" strokeWidth="1.8"
          onClick={()=>open(rows[i])}><title>{names(rows[i].player.champion)} · {date(rows[i].playedAt)} · {ys[i]}</title></circle>)}
      </svg>
      <div className="between"><small>{date(rows[0].playedAt)}</small><small>{date(rows.at(-1).playedAt)}</small></div>
    </>:<p>Waiting for match data.</p>}
  </section>
}

function Champions({stats,title='Champion performance',subtitle=''}) {
  return <section className="panel champions">
    <div className="between"><h2>{title}</h2>{subtitle&&<small>{subtitle}</small>}</div>
    {stats.champions.map(c=><div key={c.champion} className="champRow">
      <Avatar id={c.champion.replace(/[\s'.]/g,'')} size={35}/><div><b>{names(c.champion)}</b><small>{c.games} {c.games===1?'game':'games'}</small></div>
      <div className="bar"><div style={{width:(c.winRate||0)+'%'}}/></div><b>{fmt(c.winRate,'%')}</b><b>{c.kda!=null?c.kda+' KDA':ratio(c)+' KDA'}</b>
    </div>)}
  </section>
}

export function Overview({data,page,go,open,modal,refresh,checking}) {
  const [range,setRange]=useState('all')
  const [keyword,setKeyword]=useState('')
  const reviewing=page==='reviews'
  const trends=page==='trends'
  const own=data.games.filter(g=>g.confirmed)
  const year=new Date().getFullYear()
  const windows={all:own,recent:own.slice(0,data.settings.keep),year:own.filter(g=>new Date(g.playedAt).getFullYear()===year)}
  const games=windows[range]
  const stats=data[range]
  const pending=games.filter(g=>!g.reviewed)
  const reviewed=games.length-pending.length
  const library=data.games.filter(g=>[g.id,g.player.champion,names(g.player.champion),g.opponent,roleName[g.player.role]].join(' ').toLowerCase().includes(keyword.trim().toLowerCase()))
  return <>
    <div className="pageTitle between">
      <div className="row"><h1>{reviewing?'Match reviews':trends?'Performance trends':'Overview'}</h1>
      {!reviewing&&<Select className="period" label="Game range" options={[['all','All games ('+own.length+')'],['recent','Last '+data.settings.keep+' games'],['year',year+' season']]} value={range} change={setRange}/>}</div>
      <div className="row actions"><button className="primary" onClick={refresh} disabled={checking}><RefreshCw size={16} className={checking?'spin':''}/>{checking?'Scanning…':'Scan League'}</button>
      <button className="secondary" onClick={()=>modal('import')}><Plus size={18}/>Import file</button></div>
    </div>
    {!reviewing&&!!games.length&&<Summary stats={stats} games={games} open={open} opgg={data.opgg} modal={modal}/>}
    {reviewing&&<div className="row libraryControls"><input value={keyword} onChange={e=>setKeyword(e.target.value)} placeholder="Search champion, opponent, role or match ID"/><button className="secondary" onClick={()=>modal('sync')}>Sync Riot history</button></div>}
    {!reviewing&&!games.length&&(!data.watch?.checked || checking ? <section className="panel empty"><Spinner/><h2>Scanning League of Legends files…</h2>
      <p>Reading replays from Documents\League of Legends\Replays and checking the League client.</p></section> :
      <section className="panel empty"><h2>{data.games.length?'No confirmed games in this range':'No League games found yet'}</h2>
      <p>{data.games.length?'Open a match and confirm your player, or choose a different date range.':'League of Legends Coach automatically checks Documents\\League of Legends\\Replays and your open League client. If your replays live in another folder, choose that folder below.'}</p>
      <div className="row actions">
        {data.games.length?<button className="primary" onClick={()=>go('reviews')}>Match reviews<ArrowRight size={16}/></button>:
          <><button className="primary" onClick={refresh}><RefreshCw size={16}/>Scan League again</button>
            <button className="secondary" onClick={()=>desktop.pickReplayFolder().then(r=>{if(!r.canceled)refresh()})}>Choose Replays folder</button>
            <button className="link" onClick={()=>open({id:'DEMO_2026'})}>Sample match<ArrowRight size={16}/></button></>}
      </div></section>)}
    {trends&&!!games.length?<div className="dashboard trends">
      <Champions stats={stats} title="Local replay pool" subtitle={games.length+' saved'}/>
      {data.opgg?.champions?.length>0&&<Champions stats={{champions:data.opgg.champions}} title="OP.GG season pool" subtitle={data.opgg.rankLabel}/>}
      <Chart games={games} open={open}/><Chart games={games} open={open} initial="kp"/><Chart games={games} open={open} initial="damagePerMin"/>
      <button className="secondary" onClick={()=>modal('sync')}>Refresh OP.GG &amp; Riot history</button>
    </div>:<div className={'dashboard '+(reviewing?'full':'')}>
      <HistoryList games={reviewing?library:games.length?games:data.games} open={open} all={reviewing} page={page} go={go}/>
      {!reviewing && <aside>
        <section className="panel progress">
          <div className="between"><h2>Review progress</h2><span className="fraction">{reviewed} / {games.length}</span></div>
          <div className="segments">{games.map(g=><span key={g.id} className={g.reviewed?'complete':''}/>)}</div>
          <button className="primary wide" onClick={()=>pending.length?open(pending[0]):go('reviews')}><CirclePlay size={18}/>{pending.length?(reviewed?'Continue review':'Start review'):'See match reviews'}<ArrowRight size={17}/></button>
        </section>
        {!!games.length&&<><Focus games={games} open={open}/><Chart games={games} open={open}/></>}
        {data.opgg?.champions?.length>0&&<Champions stats={{champions:data.opgg.champions.slice(0,5)}} title="OP.GG season pool" subtitle={data.opgg.rankLabel}/>}
      </aside>}
    </div>}
    <p className="caption">Based on saved and synced matches. Replay dates use the file date when game history is unavailable.</p>
  </>
}
