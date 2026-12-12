import {currentGrant,sportsSession} from './sports-device-access';
import {createHmac} from 'node:crypto';
// These ordinary accounts use OFA credentials and require separate product grants.
export const OFA_MEMBER_USERNAMES: readonly string[] = ['dvp060', 'dvp552'];
export const SESSION_COOKIE='__Host-arena_tz';
export const PLATFORM_ADMIN_USERNAME=(process.env.PLATFORM_ADMIN_USERNAME||'').trim().toLowerCase();
export async function hash(value:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join('');}
export function sessionToken(cookie:string|null){const values=(cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(SESSION_COOKIE+'='));if(values.length!==1)return null;const token=values[0].slice(SESSION_COOKIE.length+1);return /^[a-f0-9]{64}$/.test(token)?token:null;}
export const VIEWER_USERNAME='aa3344';
export const VIEWER_MEMBER_ID='yj-viewer:aa3344';
export const VIEWER_COOKIE='__Host-yj_viewer';
export function isYjViewerSite(){
 // A copied deployment cannot activate this account by changing its Host header.
 if(process.env.RENDER_SERVICE_ID)return process.env.RENDER_SERVICE_ID==='srv-dahruorm8hqs73d57edg';
 return (process.env.APP_ORIGIN||process.env.RENDER_EXTERNAL_URL)==='https://arena-sports-board.onrender.com';
}
export function viewerToken(cookie:string|null){
 const values=(cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(VIEWER_COOKIE+'='));
 if(values.length!==1)return null;const token=values[0].slice(VIEWER_COOKIE.length+1);
 return /^[a-f0-9]{64}$/.test(token)?token:null;
}
export function viewerCookie(token:string,maxAge:number){return `${VIEWER_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;}
export async function readSession(db:any,cookie:string|null){
 if((cookie||'').split(';').some(s=>s.trim().startsWith(VIEWER_COOKIE+'='))){
  const token=viewerToken(cookie);if(!token||!isYjViewerSite())return null;
  return db.prepare("SELECT s.member_id AS memberId,a.username,s.expires_at AS expiresAt,'view_only' AS accessMode FROM yj_viewer_sessions s JOIN yj_viewer_accounts a ON a.member_id=s.member_id AND a.version=s.version WHERE s.token_hash=? AND s.expires_at>? AND a.enabled=1 AND a.member_id=?").bind(await hash(token),Date.now(),VIEWER_MEMBER_ID).first();
 }
 const token=sessionToken(cookie);if(!token)return null;const digest=await hash(token);if(token.startsWith('ad01')&&process.env.XZ_ADMIN_PASSWORD_HASH){
  const staff=await db.prepare(`SELECT 'staff:'||d.grant_id AS memberId,d.username_key AS username,d.valid_until AS expiresAt
    FROM xz_staff_sessions d WHERE token_hash=? AND password_version=? AND valid_until>? AND ${currentGrant}`)
   .bind(digest,await hash(process.env.XZ_ADMIN_PASSWORD_HASH),Date.now(),Date.now()).first();
  if(staff)return staff;
 }
 const original=await db.prepare('SELECT s.member_id AS memberId, b.username, s.expires_at AS expiresAt FROM arena_sessions s JOIN tz_bindings b ON b.member_id=s.member_id JOIN account_access a ON a.member_id=s.member_id WHERE s.token_hash=? AND s.expires_at>? AND b.expires_at>? AND a.enabled=1 AND (a.expires_at IS NULL OR a.expires_at>?)').bind(digest,Date.now(),Date.now(),Date.now()).first();return original||sportsSession(db,digest,Date.now());}
export function sessionCookie(token:string,maxAge:number){return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;}

export const androidArrivalCookie='__Host-xz_android_arrival';
export const androidArrivalLifetime=10*60*1000;
export function androidChrome(request:Request){
 const ua=request.headers.get('user-agent')??'';
 if(!/\bAndroid\b/i.test(ua) || !/\bChrome\/\d/i.test(ua) ||
    /\b(?:wv|EdgA|OPR|SamsungBrowser|YaBrowser|UCBrowser|DuckDuckGo|FBAN|FBAV|Instagram|Line\/)/i.test(ua))return false;
 const brands=request.headers.get('sec-ch-ua');
 if(brands && !/"Google Chrome"\s*;/i.test(brands))return false;
 return !brands || !/"(?:Microsoft Edge|Opera|Brave|Samsung Internet)"\s*;/i.test(brands);
}

export function arrivalTag(session:string,purpose:'issued'|'picker',issuedAt:string){
 return createHmac('sha256',session).update('xz:android-tz-arrival:'+purpose+':'+issuedAt).digest('hex');
}
export function markAndroidTzLogin(response:Response,request:Request,source:string,session:string|null,now=Date.now()){
 if(source==='tz' && session && androidChrome(request)){
  const time=String(now);
  response.headers.append('Set-Cookie',`${androidArrivalCookie}=${time}.${arrivalTag(session,'issued',time)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${androidArrivalLifetime/1000}`);
 }
 return response;
}
