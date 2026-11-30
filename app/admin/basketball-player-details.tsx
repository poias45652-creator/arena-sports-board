'use client';
import type {NbaGame} from '@/lib/nba';
import type {NbaAnalysis} from '@/lib/nba-analysis';

export default function BasketballPlayerDetails({game,analysis}:{game:NbaGame;analysis:NbaAnalysis}){
 const context='playerContext' in analysis?analysis.playerContext:undefined;
 if(context?.status!=='applied')return <p className="mt-3 text-sm text-slate-400">尚無可用的球員與輪替資料。</p>;
 return <div className="mt-4 nba-analysis-numbers">
  {context.injuryFeed?.status==='unavailable'&&<p className="text-sm text-amber-300">最新傷兵名單尚未核對，暫不提供勝負推薦。</p>}
  {!!context.injuryImpacts?.length&&<details className="nba-player-rotation" open><summary>主力與輪替傷停影響</summary>
   <p className="text-sm text-slate-400">逐一比較該球員解除傷停或分鐘限制，其餘陣容不變。已計入預測；個別影響不可直接相加。上場分鐘與勝率變化為模型推估。</p>
   <div className="nba-table-scroll"><table className="nba-quarter-table"><thead><tr><th>球員</th><th>角色</th><th>少上場</th><th>球隊分差變化</th><th>球隊勝率變化</th><th>狀態</th></tr></thead><tbody>
    {[...context.injuryImpacts].sort((a,b)=>(a.marginChange??0)-(b.marginChange??0)).map(p=><tr key={`${p.side}-${p.id}`}><th>{p.name}<small className="block text-slate-400">{game[p.side].name}</small></th><td>{p.role}</td><td>{p.missingMinutes.toFixed(1)} 分鐘</td><td>{p.marginChange===null?'樣本不足':`${p.marginChange>0?'+':''}${p.marginChange.toFixed(2)} 分`}</td><td>{p.winProbabilityChange===null?'樣本不足':`${p.winProbabilityChange>0?'+':''}${(p.winProbabilityChange*100).toFixed(2)} 個百分點`}</td><td>{({out:'缺席',doubtful:'可能缺席',questionable:'出賽存疑',probable:'可能出賽',expected:'預計出賽',unknown:'未確認'} as const)[p.status]}{!p.verified&&'・待核對'}</td></tr>)}
   </tbody></table></div>
  </details>}
  {!context.recommendationEligible&&<div className="nba-estimates"><div><span>輪替情境・客勝</span><b>{context.probabilityRange?`${((1-context.probabilityRange[1])*100).toFixed(1)}–${((1-context.probabilityRange[0])*100).toFixed(1)}%`:'—'}</b></div><div><span>輪替情境・主勝</span><b>{context.probabilityRange?`${(context.probabilityRange[0]*100).toFixed(1)}–${(context.probabilityRange[1]*100).toFixed(1)}%`:'—'}</b></div></div>}
{context?.status==='applied'&&<details className="nba-player-rotation"><summary>球員數據與預估上場</summary>{(['away','home'] as const).map(side=><div className="nba-table-scroll" key={side}><table className="nba-quarter-table"><caption>{game[side].name}・近期個人成績</caption><thead><tr><th>球員</th><th>得分</th><th>籃板</th><th>助攻</th><th>預估分鐘</th><th>出賽狀態</th></tr></thead><tbody>{[...context[side]].sort((a,b)=>b.minutes-a.minutes).map(player=><tr key={player.id}><th><a href={game[side].league==='WNBA'?player.sourceUrl:`/players/nba/${player.id}`}>{player.name}</a></th><td>{player.rating?.points.toFixed(1)??'—'}</td><td>{player.rating?.rebounds.toFixed(1)??'—'}</td><td>{player.rating?.assists.toFixed(1)??'—'}</td><td>{Math.round(player.minutesLow)}–{Math.round(player.minutesHigh)}</td><td>{({out:'缺席',doubtful:'可能缺席',questionable:'出賽存疑',probable:'可能出賽',expected:'預計出賽',unknown:'未確認'} as const)[player.status]}</td></tr>)}</tbody></table></div>)}</details>}
 </div>;
}
