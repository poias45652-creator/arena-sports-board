'use client';
import {useState,useEffect,useCallback} from 'react';
type Device={id:string;username_key:string;label:string;check_code:string;approved_at:number|null;requested_at:number;last_login:number|null;valid_until:number;active:number};
const api='/api/admin/sports-devices';
const when=(t:number)=>new Date(t).toLocaleString('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Taipei'});
export default function DeviceManager(){
 const [rows,setRows]=useState<Device[]>([]),[message,setMessage]=useState(''),[search,setSearch]=useState(''),[busy,setBusy]=useState(false);
 const refresh=useCallback(async()=>{
  try{const r=await fetch(api,{cache:'no-store'});const d=await r.json();if(!r.ok||!Array.isArray(d.rows))throw Error();setRows(d.rows);}
  catch{setMessage('裝置清單讀取失敗，請重新整理。');}
 },[]);
 useEffect(()=>{void refresh();const t=setInterval(()=>{if(!document.hidden)void refresh()},15000);return()=>clearInterval(t)},[refresh]);
 async function act(row:Device,action:'approve'|'revoke'){
  if(busy)return;
  const confirmText=action==='approve'?'請先向會員確認核對碼 '+row.check_code+'。核准後此瀏覽器可免密登入 90 天。':row.approved_at?'確定撤銷這台裝置並終止其登入？':'確定拒絕這次申請？';
  if(!window.confirm(row.username_key+' · '+row.label+'\n'+confirmText))return;
  setBusy(true);
  try{
   const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,id:row.id,username:row.username_key,code:row.check_code})});
   const d=await res.json();setMessage(d.message||d.error||'請重新整理確認結果。');await refresh();
  }catch{setMessage('無法確認處理結果，請重新整理。');}finally{setBusy(false);}
 }
 const shown=rows.filter(r=>r.username_key.includes(search.trim().toLowerCase())||r.check_code.includes(search.trim().toUpperCase()));
 return <details className="xz-devices" onToggle={e=>{if(e.currentTarget.open)void refresh()}}>
  <summary>會員裝置管理　·　待核准 {rows.filter(r=>!r.approved_at).length}</summary>
  <p>先透過會員原有聯絡方式確認本人與核對碼，再核准裝置。申請保留 15 分鐘，裝置有效 90 天，仍須具備體育權限。</p>
  <div><input aria-label="搜尋帳號或核對碼" placeholder="搜尋帳號或核對碼" value={search} onChange={e=>setSearch(e.target.value)}/><button type="button" onClick={()=>void refresh()}>重新整理</button></div>
  <p role="status">{message}</p>
  <section>{!shown.length&&<p>沒有符合的裝置</p>}{shown.map(row=><article key={row.id}>
   <div><strong>{row.username_key}</strong><span>{row.label}</span><span>{row.approved_at?'已核准':'待核准'} · {when(row.requested_at)} 申請</span></div>
   <div>{!row.approved_at&&<b>核對碼 {row.check_code}</b>}<span>{row.active?'有效至 '+when(row.valid_until):'體育權限失效'}</span>{row.last_login&&<span>上次登入 {when(row.last_login)}</span>}</div>
   <div>{!row.approved_at&&!!row.active&&<button disabled={busy} type="button" onClick={()=>act(row,'approve')}>核准裝置</button>}<button type="button" disabled={busy} onClick={()=>act(row,'revoke')}>{row.approved_at?'撤銷裝置':'拒絕'}</button></div>
  </article>)}</section>
 </details>
}
