import {marketCards} from './market-cards.js';
import {analyzeGame,WEIGHT_LABELS} from './model.mjs';
import {e,num,name,teamButton,results,record,recentRun,key,stamp,smallDate,timeTW,readStore,writeStore,empty,panelHeading,tabBtn} from './shared.js';
import {noGames} from './live-ui.js';
import {matchup,quarters,form,gameLabel,gameTime} from './match.js';
const defaults=[20,20,20,20,20];
const valid=a=>Array.isArray(a)&&a.length===5&&a.every(v=>typeof v==='number'&&v>=0&&v<=100)&&a.some(v=>v>0);
export function weights(s,code){const w=readStore('xz:ratio:'+s.league,{});return valid(w[code])?w[code]:valid(w.league)?w.league:defaults;}
export function storeWeights(s,target,values,clear=false){if(!clear&&!valid(values))return false;const k='xz:ratio:'+s.league,all=readStore(k,{});if(clear)delete all[target];else all[target]=values;return writeStore(k,all);}
export function weightsForm(s,target='league'){
 const w=weights(s,target),sum=w.reduce((a,b)=>a+b,0),options=[['league','聯盟預設'],...s.info.teams.map(t=>[t.code,t.name])];
 return '<div class="dialog-inner weight-editor"><button class="close" aria-label="關閉">×</button><span class="dtag">'+s.league+'</span><h2>模型比例</h2><p class="dsub">可設定整個聯盟，或替單一球隊設定比例。套用後會重算賽前分析。</p><label>套用範圍　<select id="weight-target">'+options.map(([v,l])=>'<option value="'+v+'" '+(v===target?'selected':'')+'>'+e(l)+'</option>').join('')+'</select></label><div class="sliders">'+WEIGHT_LABELS.map((l,i)=>'<label>'+l+'<output>'+num(w[i]/sum*100,1)+'%</output><input aria-label="'+l+'" data-weight="'+i+'" type="range" min="0" max="100" value="'+w[i]+'"></label>').join('')+'</div><p class="dsub" id="weight-note">依總和換算為 100%，設定儲存在此瀏覽器。</p><button class="date-btn" data-resetweights>'+(target==='league'?'還原預設':'沿用聯盟設定')+'</button> <button class="official" data-applyweights>套用比例</button></div>';
}
export function injuries(s,g){
 const rows=s.context.injuries.filter(i=>i.league===s.league&&[g.home,g.away].includes(i.team)&&(Array.isArray(i.appliesToDates)?i.appliesToDates.includes(g.date):i.reportedAt&&Math.abs(stamp(g)-Date.parse(i.reportedAt))<7*86400000&&Date.parse(i.reportedAt)<=stamp(g)));
 const seen=new Set();return rows.filter(i=>{const k=i.team+':'+i.player.toLowerCase();if(seen.has(k))return false;seen.add(k);return true;});
}
// A replay uses only earlier match days and league-default weights. Keep it out of the prediction ledger.
function replay(s, g) {
  const cacheKey = 'pregame-replay:' + s.league + ':' + key(g);
  const memo = s.projections.get(cacheKey);
  const tip = stamp(g);
  if (memo?.revision === s.version && memo.tip === tip) return memo.value;
  const game = {league: s.league, date: g.date, time: g.time, startsAt: g.startsAt, timeConfirmed: g.timeConfirmed,
    home: g.home, away: g.away, neutral: g.neutral, status: 'scheduled'};
  const model = analyzeGame({game, games: s.all.filter(row => row.date < g.date),
    boxes: s.boxes.filter(row => row.date < g.date), asOf: tip - 1});
  const value = {...model, replay: true};
  s.projections.set(cacheKey, {revision: s.version, tip, value});
  return value;
}

function ticketKey(s,g){return 'xz:pregame:v2:'+s.league+':'+key(g)}
export function reportFor(s,g){
 const hw=weights(s,g.home),aw=weights(s,g.away),sig=hw.join(',')+'|'+aw.join(','),k=ticketKey(s,g);
 const tip=stamp(g),now=Date.now();
 if(!g.time||g.timeConfirmed===false||!Number.isFinite(tip)||['cancelled','postponed'].includes(g.status))
   return {ready:false,reason:'對戰或開賽時間尚未確認'};
 const scheduled=['scheduled','fixture'].includes(g.status);
 const archive=s.archived?.[key(g)+'/'+tip]||s.frozen?.[key(g)];
 const local=[s.saved[k],readStore(k,null)];
 const validReport=r=>r?.ready&&!r.replay&&Date.parse(r.asOf)<tip&&Date.parse(r.asOf)<=now&&
   (!r.startsAt||Date.parse(r.startsAt)===tip);
 const standard=hw.every(v=>v===hw[0])&&aw.every(v=>v===aw[0]);
 if(standard&&validReport(archive))return {...archive,frozen:true};
 const stored=[...local,archive].find(validReport);
 if(!scheduled||tip<=now){
   if(stored)return {...stored,frozen:true};
   if((scheduled||['final','in_progress'].includes(g.status))&&tip<=now)return replay(s,g);
   return {ready:false,reason:'賽事狀態待確認'};
 }
 const memo=s.projections.get(k);if(memo&&memo.sig===sig&&memo.rev===s.version&&Date.now()-memo.time<30000)return memo.value;
 const model=analyzeGame({game:{...g,league:s.league},games:s.all,gamesAsOf:s.asOf,boxes:s.boxes,homeWeights:hw,awayWeights:aw,injuries:injuries(s,g),rosters:s.rosters,asOf:Date.now()});
 if(model.ready&&Date.now()<tip){const frozen={...model,startsAt:new Date(tip).toISOString(),weightSignature:sig};s.saved[k]=frozen;writeStore(k,frozen);}
 const value=!model.ready&&stored&&(stored.weightSignature??defaults.join(',')+'|'+defaults.join(','))===sig?{...stored,frozen:true}:model;
 s.projections.set(k,{sig,rev:s.version,time:Date.now(),value});
 return value;
}
function integerScore(r){
 if(r.homeProb===r.awayProb)return null;
 let h=Math.round(r.homeScore),a=Math.round(r.awayScore),home=r.homeProb>r.awayProb;
 if(home?h<=a:a<=h){const opts=home?[[a+1,a],[h,Math.max(0,h-1)]]:[[h,h+1],[Math.max(0,a-1),a]];opts.sort((x,y)=>(x[0]-r.homeScore)**2+(x[1]-r.awayScore)**2-(y[0]-r.homeScore)**2-(y[1]-r.awayScore)**2);[h,a]=opts[0];}
 return {home:h,away:a};
}
export function marketFor(s,g){
 const tip=stamp(g),now=Date.now();
 if(g.timeConfirmed===false||!g.time||!Number.isFinite(tip)||['cancelled','postponed'].includes(g.status))return null;
 const archived=now>=tip;
 const eligible=m=>{
   const seen=Date.parse(m.checkedAt),start=Date.parse(m.startsAt);
   return m.source==='tz'&&m.league===s.league&&m.home===g.home&&m.away===g.away&&
     Math.abs(start-tip)<=600000&&seen<Math.min(start,tip)&&seen<=now&&
     (archived?now>=start:m.current&&now<start&&now-seen<150000&&['scheduled','fixture'].includes(g.status));
 };
 // Never replace an upcoming price with a closed one. After tip-off a
 // verified archive can also survive a feed outage or a page reload.
 const saved=archived?(s.priceArchive||[]).filter(m=>m.current===false&&eligible(m)):[];
 const hits=saved.length?saved:(s.tzMarkets||[]).filter(eligible);
 return hits.length===1?hits[0]:null;
}
export function initialAnalysisDay(s,day){
 if(s.view!=='analysis'||s.datePinned||s.selected||s.teamCode||s.playerId)return day;
 const now=Date.now(),upcoming=s.all.filter(g=>g.time&&g.timeConfirmed!==false&&
  ['scheduled','fixture'].includes(g.status)&&stamp(g)>now&&stamp(g)<=now+21*86400000)
  .sort((a,b)=>stamp(a)-stamp(b));
 return (upcoming.find(g=>marketFor(s,g)?.quotes?.length)||upcoming[0])?.date||day;
}
function numbers(r){
 if(!r.ready)return '<div class="nba-analysis-heading"><span>賽前預測</span></div><p class="basketball-empty">'+e(r.reason||'因分析資料不足無法分析')+'</p>';
 const sc=integerScore(r),h=Math.round(r.homeProb*1000)/10,a=100-h;
 const timing=r.replay?'採比賽日前的技術統計，不列入命中紀錄':'分析更新 '+e(timeTW(r.asOf));
 return '<small class="nba-updated">'+timing+'</small><div class="nba-analysis-numbers"><div class="nba-analysis-heading"><span>賽前預測</span><small>'+(r.replay?'歷史回算':r.frozen?'賽前存檔':'效率模擬')+'</small></div><div class="nba-forecast-score"><span>預估比分<small>客：主</small></span><b>'+(sc?sc.away:'—')+'<i>:</i>'+(sc?sc.home:'—')+'</b></div><div class="nba-probabilities"><div><span>客勝</span><strong>'+num(a,1)+'%</strong></div><div><span>主勝</span><strong>'+num(h,1)+'%</strong></div></div><div class="nba-probability-bar"><i style="width:'+a+'%"></i><i style="width:'+h+'%"></i></div><div class="nba-estimates"><div><span>預估總分</span><b>'+(sc?sc.home+sc.away:num(r.total))+'</b></div><div><span>預估分差</span><b>'+(sc?(sc.home>sc.away?'主':'客')+' +'+Math.abs(sc.home-sc.away):'勝負未定')+'</b></div></div></div>';
}
export function modelBreakdown(s,g,r){
 if(!s.admin||!r.ready||!r.homeMetrics||!r.awayMetrics)return '';
 const h=r.homeMetrics,a=r.awayMetrics;
 const value=(m,k,percent=false)=>Number.isFinite(m[k])?num(m[k]*(percent?100:1),1)+(percent?'%':''):'—';
 const rows=[['分析場數','games'],['場均得分','pointsFor'],['場均失分','pointsAgainst'],['進攻效率（每百回合）','ortg'],['防守效率（每百回合）','drtg'],['三分命中率','threePct',true],['節奏（每 40 分鐘回合）','pace']];
 return '<div class="xz-market-body"><h4>近期攻防分析</h4><table aria-label="近期攻防比較"><thead><tr><th>指標</th><th>'+e(name(s,g.away))+'（客）</th><th>'+e(name(s,g.home))+'（主）</th></tr></thead><tbody>'+rows.map(([label,k,pct])=>'<tr><th scope="row">'+label+'</th><td>'+value(a,k,pct)+'</td><td>'+value(h,k,pct)+'</td></tr>').join('')+'</tbody></table><p>依各隊近期正式賽技術統計計算；進攻效率越高越好，防守效率越低越好。</p></div>';
}
function breakdown(s,g,r){
 const m=marketFor(s,g),quotes=m?.quotes||[],id=e(key(g));
 const graded=r.ready&&!r.replay&&g.status==='final'&&r.homeProb!==r.awayProb&&g.homeScore!==g.awayScore;
 const result=graded?'<p>'+((r.homeProb>r.awayProb)===(g.homeScore>g.awayScore)?'勝方命中':'勝方未命中')+'</p>':'';
 const prices=marketCards(s,g,r,m,quotes);
 return '<details class="match-market-details sport-market-details" data-persist="market:'+id+'"><summary><strong>查看分析</strong><span>'+(quotes.length?quotes.length+' 種玩法':s.admin&&r.ready?'攻防分析':'盤口待確認')+'</span></summary>'+modelBreakdown(s,g,r)+prices+(result?'<div class="xz-market-body">'+result+'</div>':'')+'</details>';
}
export function analysis(s){
 if(!s.visible.length)return noGames(s);
 return '<section id="game-cards" class="nba-games" data-view="analysis" aria-label="逐場賽前分析">'+s.visible.map(g=>{
  const r=reportFor(s,g),live=g.status==='in_progress'&&s.isLive;
  return '<article class="nba-card" data-state="'+(live?'live':e(g.status))+'"><header><div class="nba-card-labels"><span class="nba-phase-tag">'+e(({1:'熱身賽',2:'例行賽',3:'季後賽',4:'盃賽'})[g.phase??2]||'聯盟賽事')+'</span><span class="'+(live?'nba-live':'nba-game-status')+'"><i></i>'+gameLabel(s,g)+'</span></div><time>'+gameTime(g)+'</time></header><div class="nba-card-layout" data-analysis="true"><div class="nba-match-overview">'+matchup(s,g)+quarters(s,g)+form(s,g)+'</div><div class="nba-card-analysis">'+numbers(r)+breakdown(s,g,r)+'</div></div></article>';
 }).join('')+'</section>';
}

export function singleGameRecommendations(s){
 const rows=[];
 for(const g of s.games){
  if(g.status!=='scheduled'||stamp(g)<=Date.now()||!marketFor(s,g)?.quotes.some(q=>q.kind==='moneyline'))continue;
  const report=reportFor(s,g);
  if(!report.ready||report.homeProb===report.awayProb)continue;
  const team=report.homeProb>report.awayProb?g.home:g.away;
  rows.push({label:name(s,team)+' 獨贏（'+name(s,g.away)+' vs '+name(s,g.home)+'）'});
 }
 return rows;
}
