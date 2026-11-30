'use client';
import {useEffect,useState} from 'react';
import type {OfficialPlayer} from '@/lib/nba-official';
import {NBA_TEAMS,nbaTeamHref} from '@/lib/nba';
import {playerPhoto,positionZh} from '@/lib/nba-profile';
import {nbaRequest} from './nba-request';
import './nba.css';
const awards:Record<string,string>={'All-NBA':'年度最佳陣容','All-Rookie Team':'年度新秀陣容','NBA All-Star':'NBA 全明星','NBA Champion':'NBA 總冠軍','Player Of The Month':'單月最佳球員','Player Of The Week':'單週最佳球員','Rookie Of The Month':'單月最佳新秀','NBA Player of the Month':'單月最佳球員','NBA Player of the Week':'單週最佳球員','NBA Rookie of the Month':'單月最佳新秀','Eastern Conference Finals Most Valuable Player':'東區決賽最有價值球員','Western Conference Finals Most Valuable Player':'西區決賽最有價值球員','NBA All-Star Most Valuable Player':'全明星賽最有價值球員','NBA Defensive Player of the Year':'年度最佳防守球員','NBA Sixth Man of the Year':'年度最佳第六人','NBA Most Improved Player':'年度最佳進步球員','NBA Rookie of the Year':'年度最佳新秀','Olympic Gold Medal':'奧運金牌','All-Defensive Team':'年度防守陣容','NBA Most Valuable Player':'NBA 最有價值球員','NBA Finals Most Valuable Player':'總冠軍賽最有價值球員'};
const value=(n:number|null)=>n===null?'—':n;
const pct=(n:number|null)=>n===null?'—':`${(n*100).toFixed(1)}%`;
function matchup(s:string){return s.replace(/\b(GSW|NOP|NYK|SAS|UTA|WAS|[A-Z]{2,3})\b/g,c=>{const aliases:Record<string,string>={GSW:'GS',NOP:'NO',NYK:'NY',SAS:'SA',UTA:'UTAH',WAS:'WSH'};return NBA_TEAMS.find(t=>t.code===(aliases[c]||c))?.name||c;}).replace(' vs. ',' 主場對 ').replace(' @ ',' 客場對 ');}
function dateLabel(s:string){const date=new Date(s+' 12:00:00 GMT');return Number.isNaN(date.getTime())?s:`${date.getUTCFullYear()}/${date.getUTCMonth()+1}/${date.getUTCDate()}`;}
export default function NbaPlayerProfile({id}:{id:number}){
 const [data,setData]=useState<OfficialPlayer|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 useEffect(()=>{const c=new AbortController();setData(null);setError('');nbaRequest(`/api/nba?kind=player&player=${id}`,c.signal).then(p=>{if(!c.signal.aborted)setData(p);}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[id,revision]);
 return <main className="arena-shell nba-profile" data-sport="basketball"><div className="nba-profile-inner"><a className="nba-back" href={data?.team?nbaTeamHref(data.team.id):'/?league=NBA&view=analysis'}>← {data?.team?data.team.name:'返回 NBA 分析'}</a>{error?<p className="nba-alert" role="alert">{error} <button onClick={()=>setRevision(n=>n+1)}>重新載入</button></p>:!data?<p className="nba-empty" role="status">正在取得球員數據…</p>:<>
 <PlayerSummary data={data}/>

 <section className="nba-profile-panel"><div className="nba-panel-title"><h2>NBA 近期逐場數據</h2><span>NBA 官方比賽日期</span></div><div className="nba-table-scroll"><table className="nba-data-table"><thead><tr>{['日期','對戰球隊','賽事','結果','分鐘','得分','籃板','助攻','抄截','阻攻','失誤','投籃','三分','罰球','正負值'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{data.games.map(g=><tr key={g.id}><th>{dateLabel(g.date)}</th><td>{matchup(g.matchup)}</td><td>{g.season.startsWith('4')?'季後賽':g.season.startsWith('2')?'例行賽':'其他賽事'}</td><td><span className="nba-result" data-result={g.result}>{g.result==='W'?'勝':g.result==='L'?'負':'—'}</span></td>{[g.minutes,g.points,g.rebounds,g.assists,g.steals,g.blocks,g.turnovers].map((v,i)=><td key={i}>{value(v)}</td>)}<td>{pct(g.fieldGoals)}</td><td>{pct(g.threes)}</td><td>{pct(g.freeThrows)}</td><td>{value(g.plusMinus)}</td></tr>)}</tbody></table></div>{!data.games.length&&<p className="nba-empty">尚無 NBA 近期出賽紀錄</p>}</section>
 <div className="nba-profile-columns nba-player-details"><section className="nba-profile-panel"><h2>球員資料</h2><dl className="nba-facts"><dt>生日</dt><dd>{data.birthDate||'—'}</dd><dt>身高／體重</dt><dd>{data.height||'—'}／{data.weight?`${data.weight} 磅`:'—'}</dd><dt>國家</dt><dd>{data.country||'—'}</dd><dt>學校</dt><dd>{data.school||'—'}</dd><dt>選秀</dt><dd>{data.draft.year==='Undrafted'?'未經選秀':`${data.draft.year||'—'} 年 · 第 ${data.draft.round||'—'} 輪 · 第 ${data.draft.pick||'—'} 順位`}</dd></dl></section><section className="nba-profile-panel"><h2>生涯榮譽</h2><dl className="nba-facts">{data.awards.map((a:{name:string;count:number|null})=><div className="nba-award" key={a.name}><dt>{awards[a.name]||a.name}</dt><dd>{value(a.count)} 次</dd></div>)}</dl>{!data.awards.length&&<p className="nba-empty">尚無榮譽紀錄</p>}</section></div><a className="nba-source-link" href={data.sourceUrl} target="_blank" rel="noreferrer">NBA 官方球員頁 ↗</a>{data.supplement?.sources.map(source=><a className="nba-source-link" key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label} ↗</a>)}
 </>}</div></main>;
}


export function PlayerSummary({data}:{data:OfficialPlayer}){
 const college=data.supplement?.collegeStats;
 const history=data.history?.seasons||[];
 const prior=history[0];
 const nbaUnavailable=[data.stats.points,data.stats.rebounds,data.stats.assists].every(v=>v===null);
 const usePrior=!!prior&&nbaUnavailable;
 const useCollege=!usePrior&&!!college&&nbaUnavailable;
 const stats=usePrior?prior:useCollege?college!:data.stats;
 return <>
  <header className="nba-player-heading"><img key={data.photo||data.id} src={data.photo||playerPhoto(data.id)} srcSet={data.photo?.endsWith('-cutout.png')?`/_next/image?url=${encodeURIComponent(data.photo)}&w=256&q=75 1x, /_next/image?url=${encodeURIComponent(data.photo)}&w=640&q=75 2x`:undefined} alt={data.name} onError={e=>{const img=e.currentTarget;if(data.photoFallback&&img.dataset.fallback!=='1'){img.dataset.fallback='1';img.removeAttribute('srcset');img.src=data.photoFallback;}else img.style.visibility='hidden';}}/><div><span className="nba-eyebrow">NBA 球員數據</span><h1>{data.name}</h1><p>{data.team&&<a href={nbaTeamHref(data.team.id)}>{data.team.name}</a>} · #{data.number||'—'} · {positionZh(data.position)}</p></div></header>
  <p className="nba-profile-caption">{usePrior?`${prior.league} · ${prior.season} · ${prior.phase} · ${prior.team}`:useCollege?`${college!.league} · ${college!.season} · ${college!.school}`:`NBA · ${data.stats.season||'最新球季'}`} · 場均數據</p>
  <div className="nba-profile-stats"><div><span>得分</span><strong>{value(stats.points)}</strong></div><div><span>籃板</span><strong>{value(stats.rebounds)}</strong></div><div><span>助攻</span><strong>{value(stats.assists)}</strong></div><div><span>NBA 年資</span><strong>{value(data.experience)} <small>年</small></strong></div></div>
  {usePrior&&<p className="nba-profile-caption">NBA 場均數據尚未公布，先顯示已核對的其他賽事成績，共 {prior.games} 場。</p>}
  {useCollege&&<p className="nba-profile-caption">NBA 場均數據尚未公布，先顯示大學球季成績。 <a href={college!.sourceUrl} target="_blank" rel="noreferrer">查看資料來源 ↗</a></p>}
  {!!history.length&&<section className="nba-profile-panel" aria-label="已核對賽事成績"><div className="nba-panel-title"><h2>已核對賽事成績</h2><span>各聯盟與賽季分開統計</span></div>
   <div className="nba-table-scroll"><table className="nba-data-table"><thead><tr>{['賽季','聯盟／賽事','球隊','場次','場均分鐘','得分','籃板','助攻','核對日期'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{history.map(row=><tr key={`${row.league}-${row.season}-${row.phase}-${row.team}`}><th>{row.season}</th><td>{row.league} · {row.phase}</td><td>{row.team}</td>{[row.games,row.minutes,row.points,row.rebounds,row.assists].map((v,i)=><td key={i}>{value(v)}</td>)}<td>{new Date(row.verifiedAt).toLocaleDateString('zh-TW',{timeZone:'Asia/Taipei'})}</td></tr>)}</tbody></table></div>
   <p className="nba-profile-caption">歷史與其他聯盟成績供參考，不代表本季 NBA 表現。</p>
  </section>}
 </>;
}
