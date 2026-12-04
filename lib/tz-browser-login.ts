import {requestOrigin} from './request-origin';
import {verifyTurnstile} from './turnstile';
import {loginSource} from './login-source';
import {hash} from './arena-session';
import {credentialKey,decryptToken,encryptToken,loginExpiry} from './tz-credentials';
import {finishVerifiedLogin} from './tz-login';

const COOKIE='__Host-xz_tzlogin', OWNER='tz-browser-attempt-v1';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HEX=/^[a-f0-9]{48,64}$/;
type Config={baseUrl:string;key:string;enabled:boolean};
type Attempt={id:string;attemptId:string;exchangeSecret:string;username:string;expiresAt:number;portal:boolean};
type Settings={enabled:boolean;secret?:string};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff'}});
const error=(message:string,status=400)=>reply({error:message},status);
const cookie=(value:string,seconds:number)=>`${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict`;
function clear(response:Response){response.headers.append('Set-Cookie',cookie('',0));return response;}
function randomHex(){return [...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');}

export function tzBrowserConfig(env:Record<string,string|undefined>=process.env):Config{
 let baseUrl='';
 try{const u=new URL(env.TZ_BROWSER_BASE_URL||'');if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash&&u.hostname.endsWith('.onrender.com'))baseUrl=u.origin;}catch{}
 const key=env.TZ_BROWSER_KEY||'';
 return {baseUrl,key,enabled:env.TZ_BROWSER_LOGIN_ENABLED==='true'&&!!baseUrl&&/^[\x21-\x7e]{32,256}$/.test(key)};
}

async function boundedJson(source:Request|Response,max:number){
 if(Number(source.headers.get('content-length'))>max)throw Error('oversize');
 const reader=source.body?.getReader();if(!reader)throw Error('empty');
 const decoder=new TextDecoder();let text='',size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('oversize');}text+=decoder.decode(value,{stream:true});}
 return JSON.parse(text+decoder.decode());
}

async function readAttempt(request:Request,secret:string):Promise<Attempt|null>{
 try{
  const entries=(request.headers.get('cookie')||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+'='));
  if(entries.length!==1)return null;
  const value=entries[0].slice(COOKIE.length+1);if(value.length>3072)return null;
  const a=JSON.parse(await decryptToken(value,OWNER,await credentialKey(secret)));
  if(!HEX.test(a.id)||!UUID.test(a.attemptId)||!HEX.test(a.exchangeSecret)||typeof a.username!=='string'||!a.username.trim()||a.username.length>128||loginSource(a.username)!=='tz'||typeof a.portal!=='boolean'||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=Date.now()||a.expiresAt>Date.now()+185000)return null;
  return a;
 }catch{return null;}
}

async function relay(config:Config,path:string,method:string,fetcher:typeof fetch,attempt?:Attempt,body?:unknown){
 return fetcher(config.baseUrl+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(method==='POST'&&path==='/sessions'?30000:10000),headers:{Authorization:'Bearer '+config.key,Accept:'application/json',...(attempt?{'X-Exchange-Secret':attempt.exchangeSecret}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
}

// Only the authenticated relay response may supply identity/credentials. Nothing
// from the pixels/input channel, a callback URL, or the client's JSON is trusted.
export async function handleTzBrowserLogin(request:Request,db:any,secret:string|undefined,settings:Settings,config:Config,fetcher:typeof fetch=fetch,tableOnlySession?:(member:string,user:string,expiry:number)=>Promise<string|null>){
 if(!config.enabled||!secret)return error('TZ 前台登入服務尚未啟用。',503);
 const complete=new URL(request.url).pathname.endsWith('/complete');
 if((complete&&request.method!=='POST')||(!complete&&!['GET','POST','DELETE'].includes(request.method)))return error('不支援此操作。',405);
 const origin=request.headers.get('origin');
 if(request.headers.get('sec-fetch-site')==='cross-site'||(request.method!=='GET'&&origin!==requestOrigin(request))||(origin&&origin!==requestOrigin(request)))return error('請從星準登入頁操作。',403);
 let uncommitted:Attempt|undefined;
 try{
  const previous=await readAttempt(request,secret);
  if(request.method==='POST'&&!complete){
   if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return error('輸入格式有誤。',415);
   let input:any;try{input=await boundedJson(request,4096);}catch{return error('輸入格式有誤或內容過長。');}
   if(typeof input?.username!=='string'||!input.username.trim()||input.username.length>128||loginSource(input.username)!=='tz'||(input.portal!==undefined&&typeof input.portal!=='boolean')||input.source!==undefined||input.password!==undefined||input.token!==undefined)return error('請使用對應的帳號登入方式。');
   if(settings.enabled&&(!settings.secret||!await verifyTurnstile(input.turnstileToken,settings.secret,fetcher)))return error('安全驗證失敗或已過期，請重新驗證。',403);
   const username=input.username.trim(),now=Date.now();
   const throttle='login-rate:'+await hash('tz:'+username.toLowerCase());
   const allowed=await db.prepare('INSERT INTO tz_binding_attempts (member_id,allowed_at,operation_id) VALUES (?,?,?) ON CONFLICT(member_id) DO UPDATE SET allowed_at=excluded.allowed_at WHERE tz_binding_attempts.allowed_at<=? RETURNING member_id').bind(throttle,now+30000,'browser-login',now).first();
   if(!allowed)return error('請等 30 秒後再試。',429);
   if(previous){const cancelled=await relay(config,'/sessions/'+previous.id,'DELETE',fetcher,previous);if(!cancelled.ok&&![404,410].includes(cancelled.status))return error('先前的登入尚未結束，請稍後再試。',503);}
   const attemptId=crypto.randomUUID(),exchangeSecret=randomHex();
   const started=await relay(config,'/sessions','POST',fetcher,undefined,{username,attemptId,exchangeSecret});
   if(!started.ok)return error(started.status===503?'登入畫面目前忙碌，請稍後再試。':'暫時無法開啟 TZ 登入畫面。',503);
   const data=await boundedJson(started,8192);
   if(HEX.test(data.id))uncommitted={id:data.id,attemptId,exchangeSecret,username,expiresAt:Date.now()+180000,portal:input.portal===true};
   const receivedAt=Date.now();
   if(!HEX.test(data.id)||!HEX.test(data.viewToken)||!Number.isSafeInteger(data.expiresAt)||data.expiresAt<=receivedAt+5000||data.expiresAt>receivedAt+185000)throw Error('relay contract');
   const attempt:Attempt={id:data.id,attemptId,exchangeSecret,username,expiresAt:data.expiresAt,portal:input.portal===true};
   const sealed=await encryptToken(JSON.stringify(attempt),OWNER,await credentialKey(secret));
   const result=reply({viewUrl:config.baseUrl+'/s/'+data.id+'#'+data.viewToken,expiresAt:data.expiresAt,attemptId});
   result.headers.append('Set-Cookie',cookie(sealed,Math.max(1,Math.floor((data.expiresAt-Date.now())/1000))));uncommitted=undefined;return result;
  }
  if(!previous)return clear(error('這次登入已過期，請重新開始。',410));
  // Bind each tab's poll/complete/cancel to the exact HttpOnly attempt cookie.
  if(request.headers.get('X-TZ-Login-Attempt')!==previous.attemptId)return error('登入流程已變更，請回登入頁重新開始。',409);
  if(request.method==='DELETE'){
   const cancelled=await relay(config,'/sessions/'+previous.id,'DELETE',fetcher,previous);
   if(!cancelled.ok&&![404,410].includes(cancelled.status))return error('目前無法結束登入畫面，請稍後再試。',503);
   return clear(reply({cancelled:true}));
  }
  if(request.method==='GET'){
   const status=await relay(config,'/sessions/'+previous.id,'GET',fetcher,previous);
   if([404,410].includes(status.status))return clear(error('這次登入已過期，請重新開始。',410));
   if(!status.ok)return error('目前無法取得登入進度，請稍後再試。',503);
   const data=await boundedJson(status,4096);
   if(!['pending','ready','failed'].includes(data.status))throw Error('relay contract');
   return reply({status:data.status,...(data.status==='failed'?{error:'TZ 未完成這次登入，請重新開始或聯繫客服。'}:{})});
  }
  // The POST body is intentionally ignored; identity comes only from this
  // authenticated server-to-server consume. A failed database write fails
  // closed and requires a fresh official login, never replay of credentials.
  const consumed=await relay(config,'/sessions/'+previous.id+'/consume','POST',fetcher,previous);
  if(!consumed.ok)return clear(error('TZ 登入尚未完成或已失效，請重新開始。',409));
  const verified=await boundedJson(consumed,32768),now=Date.now();
  if(typeof verified.username!=='string'||verified.username.trim().toLowerCase()!==previous.username.toLowerCase()||loginSource(verified.username)!=='tz'||!['string','number'].includes(typeof verified.userId)||!String(verified.userId)||String(verified.userId).length>128||typeof verified.token!=='string'||typeof verified.deviceId!=='string'||!verified.deviceId||verified.deviceId.length>256)throw Error('relay identity');
  const expiresAt=loginExpiry(verified.token,now),candidate='browser-login-candidate:'+crypto.randomUUID();
  const encrypted=await encryptToken(verified.token,candidate,await credentialKey(secret));verified.token='';
  const binding={source_user_id:String(verified.userId),username:verified.username,device_id:verified.deviceId,encrypted_token:encrypted,expires_at:expiresAt,verified_at:now};
  const finished=await finishVerifiedLogin(request,db,secret,{binding,candidate,source:'tz',username:previous.username},previous.portal?tableOnlySession:undefined);
  return clear(finished);
 }catch{
  if(uncommitted)try{await relay(config,'/sessions/'+uncommitted.id,'DELETE',fetcher,uncommitted);}catch{}
  return clear(error('這次登入未能完成，請稍後重新開始。',503));
 }
}
