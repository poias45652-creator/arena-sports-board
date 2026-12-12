import {randomBytes,randomUUID} from 'node:crypto';
import {hash,sessionCookie,viewerCookie,PLATFORM_ADMIN_USERNAME} from './arena-session';
import {requestOrigin} from './request-origin';
import {verifyTurnstile} from './turnstile';
import {currentGrant,grants} from './sports-device-access';
import {OFA_ADMIN_USERNAMES,VIEWER_USERNAME} from './login-source';
import type {Database} from '../db';
const reply=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
export function ordinary(name:string){
 return !!name&&name.length<=128&&!/[\s\x00-\x1f\x7f]/.test(name)&&
 ![VIEWER_USERNAME,'vrvtest01'].includes(name)&&
 // Each dual-role account still needs a sports grant and device approval.
 // sportsSession issues only sports: identities, never a tz: administrator.
 (name!==PLATFORM_ADMIN_USERNAME||name==='dvp03002'||OFA_ADMIN_USERNAMES.includes(name));
}
function label(ua:string){
 const os=/iPhone|iPad/.test(ua)?'iPhone / iPad':/Android/.test(ua)?'Android':/Windows/.test(ua)?'Windows':/Macintosh/.test(ua)?'Mac':'其他裝置';
 return os+' · '+(/Edg/.test(ua)?'Edge':/Firefox|FxiOS/.test(ua)?'Firefox':/Chrome|CriOS/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':'瀏覽器');
}
export async function deviceLogin(request:Request,db:Database,input:any,config:{enabled:boolean;secret?:string}){
 if(request.headers.get('origin')!==requestOrigin(request)||request.headers.get('sec-fetch-site')==='cross-site')return reply({error:'請從星準登入頁操作。'},403);
 const name=String(input.username||'').trim().toLowerCase();
 if(!ordinary(name)||input.source!==undefined)return reply({error:'請使用原有管理或專用帳號登入方式。'},403);
 if(config.enabled&&!await verifyTurnstile(input.turnstileToken,config.secret))return reply({error:'星準安全驗證失敗或已過期，請重新驗證。'},403);
 const now=Date.now();
 const rows=await db.prepare(`SELECT gid FROM (${grants}) g WHERE uname=? AND enabled=1 AND (expires_at IS NULL OR expires_at>?)`).bind(name,now).all();
 if(rows.results.length!==1)return reply({error:'請聯絡管理員確認體育權限與使用期限。'},403);
 const grant=rows.results[0].gid;
 const cookieName='__Host-xz_device_'+(await hash(name)).slice(0,20);
 const values=(request.headers.get('cookie')||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(cookieName+'='));
 const old=values.length===1?values[0].slice(cookieName.length+1):'';
 const key=/^[a-f0-9]{64}$/.test(old)?old:randomBytes(32).toString('hex');
 const digest=await hash(key);
 const token=randomBytes(32).toString('hex');
 const login=await db.prepare(`UPDATE sports_login_devices AS d SET session_hash=?,session_until=?,last_login=?
 WHERE username_key=? AND grant_id=? AND device_hash=? AND approved_at IS NOT NULL AND valid_until>? AND ${currentGrant} RETURNING id`)
 .bind(await hash(token),now+12*3600000,now,name,grant,digest,now,now).first();
 if(login){
  const response=reply({signedIn:true,username:name,source:'sports',isAdmin:false});
  response.headers.append('Set-Cookie',sessionCookie(token,12*3600));
  response.headers.append('Set-Cookie',viewerCookie('',0));
  return response;
 }
 await db.prepare('DELETE FROM sports_login_devices WHERE valid_until<=? OR (username_key=? AND device_hash=? AND grant_id<>?)').bind(now,name,digest,grant).run();
 await db.prepare(`INSERT INTO sports_login_devices(id,username_key,grant_id,device_hash,label,check_code,requested_at,valid_until)
 SELECT ?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM sports_login_devices WHERE username_key=? AND approved_at IS NULL)<10
 ON CONFLICT(username_key,device_hash) DO NOTHING`)
 .bind(randomUUID(),name,grant,digest,label(request.headers.get('user-agent')||''),randomBytes(4).toString('hex').toUpperCase(),now,now+15*60000,name).run();
 const row=await db.prepare('SELECT check_code,valid_until FROM sports_login_devices WHERE username_key=? AND grant_id=? AND device_hash=? AND approved_at IS NULL AND valid_until>?').bind(name,grant,digest,now).first();
 if(!row)return reply({error:'請聯絡管理員確認待審裝置。'},409);
 const response=reply({pending:true,checkCode:row.check_code,until:row.valid_until},202);
 response.headers.append('Set-Cookie',cookieName+'='+key+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=7862400');
 return response;
}
