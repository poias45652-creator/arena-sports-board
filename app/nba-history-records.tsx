import type {NbaHistorySeason} from '@/lib/nba-player-history';

export default function NbaHistoryRecords({rows}:{rows:NbaHistorySeason[]}){
 if(!rows.length)return null;
 return <section className="sp-panel"><h2>已核對賽事成績</h2>
  <p className="sp-caption">歷史與其他聯盟成績供參考，不代表所選球季的 NBA 表現。</p>
  <div className="sp-scroll" role="region" aria-label="已核對賽事成績表格" tabIndex={0}><table><thead><tr>{['賽季','聯盟／賽事','球隊','場次','場均分鐘','得分','籃板','助攻','核對日期'].map(h=><th key={h}>{h}</th>)}</tr></thead>
   <tbody>{rows.map(row=><tr key={`${row.league}-${row.season}-${row.phase}-${row.team}`}><th>{row.season}</th><td>{row.league} · {row.phase}</td><td>{row.team}</td>{[row.games,row.minutes,row.points,row.rebounds,row.assists].map((v,i)=><td key={i}>{v??'—'}</td>)}<td>{new Date(row.verifiedAt).toLocaleDateString('zh-TW',{timeZone:'Asia/Taipei'})}</td></tr>)}</tbody>
  </table></div>
 </section>;
}
