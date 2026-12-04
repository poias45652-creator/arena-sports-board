import type {Database} from '../db';
import {platformIdentity,tableAccess} from './platform-access';
import {loginSource} from './login-source';
import {requestOrigin} from './request-origin';

const headers={
  'Cache-Control':'private, no-store',
  Vary:'Cookie, Origin, Sec-Fetch-Site',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
const unavailable=()=>reply({signedIn:false,error:'登入狀態暫時無法確認，請稍後再試。'},503);
const conflict=()=>reply({signedIn:false,code:'identity_conflict',error:'TZ 帳號與既有會員資料不一致，請重新登入。'},409);
type Identity=NonNullable<Awaited<ReturnType<typeof platformIdentity>>>;

function sameOrigin(request:Request){
  const origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
  if(origin!==null&&origin!==requestOrigin(request))return false;
  if(site!==null&&site!=='same-origin')return false;
  // Same-origin browser GETs normally omit Origin. Require positive evidence
  // from Fetch Metadata or an exact Origin; absence of both is not sufficient.
  return site==='same-origin'||origin===requestOrigin(request);
}

async function consistentIdentity(db:Database,user:Identity){
  if(!/^tz:\d{1,16}$/.test(user.memberId)||loginSource(user.username)!=='tz')return false;
  const row=await db.prepare('SELECT source_user_id,username,expires_at FROM tz_bindings WHERE member_id=?').bind(user.memberId).first();
  if(!row||user.memberId!=='tz:'+String(row.source_user_id)||row.username!==user.username||row.expires_at<=Date.now())return false;
  const duplicate=await db.prepare("SELECT member_id FROM tz_bindings WHERE member_id LIKE 'tz:%' AND member_id<>? AND (source_user_id=? OR lower(username)=?) LIMIT 1")
    .bind(user.memberId,String(row.source_user_id),user.username.toLowerCase()).first();
  return !duplicate;
}

// Read-only confirmation of the real application session. Portal access is
// independent of sports account_access; never mint a session or grant here.
export async function readTzHandoffSession(request:Request,getDb:()=>Database,enabled:boolean){
  if(!enabled)return reply({signedIn:false,error:'TZ 瀏覽器登入尚未啟用。'},503);
  if(request.method!=='GET')return reply({signedIn:false,error:'不支援此操作。'},405);
  if(!sameOrigin(request))return reply({signedIn:false,error:'請從星準登入頁操作。'},403);
  try{
    const db=getDb(),cookie=request.headers.get('cookie'),user=await platformIdentity(db,cookie);
    if(!user)return reply({signedIn:false},401);
    if(!await consistentIdentity(db,user))return conflict();
    if(!user.sports){
      if(!user.canCheckTable||!(await tableAccess(user.username,undefined,true)).allowed)return reply({signedIn:false},401);
      // The bridge check can outlive a logout, expiry or binding change.
      const current=await platformIdentity(db,cookie);
      if(!current)return reply({signedIn:false},401);
      if(current.memberId!==user.memberId||current.username!==user.username||!await consistentIdentity(db,current))return conflict();
    }
    return reply({signedIn:true,username:user.username,memberId:user.memberId,source:'tz',testOnly:false});
  }catch{return unavailable();}
}
