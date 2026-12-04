import {requestOrigin} from './request-origin';
import {verifyTurnstile} from './turnstile';
import {loginSource} from './login-source';
import {hash} from './arena-session';
import {credentialKey,decryptToken,encryptToken,loginExpiry} from './tz-credentials';
import {finishVerifiedLogin} from './tz-login';
import type {TableOnlySessionIssuer} from './tz-login';
import {verifyTzProfileToken} from './tz-profile-auth';

const PATH='/api/tz-handoff',COOKIE='__Host-xz_tz_handoff',OWNER='tz-handoff-owner-v1';
const PREFIX='tz-handoff:',TTL=180000,HEX=/^[a-f0-9]{64}$/;
type Config={enabled:boolean;allowedOrigins:readonly string[]};
type Settings={enabled:boolean;secret?:string};
type Owner={attemptId:string;ownerSecret:string;expiresAt:number};
type Identity={username:string;userId:string;token:string;expiresAt:number};
type State={version:1;attemptId:string;username:string;portal:boolean;expiresAt:number;ownerHash:string;pairHash:string;status:'pending'|'verifying'|'ready'|'failed';identity?:Identity};
type Loaded={state:State;sealed:string};
const cookie=(value:string,seconds:number)=>`${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict`;
const clear=(response:Response)=>{response.headers.append('Set-Cookie',cookie('',0));return response;};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie, Origin','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const fail=(error:string,status=400,code?:string)=>reply({error,...(code?{code}:{})},status);
const random=()=>[...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');
const validName=(value:unknown):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=128&&!/[\x00-\x1f\x7f]/.test(value)&&loginSource(value)==='tz';
const normalize=(value:string)=>value.trim().toLowerCase();
const stateOwner=(id:string)=>PREFIX+id;

export function tzHandoffConfig(env:Record<string,string|undefined>=process.env):Config{
 const allowedOrigins=['https://www.tz6868.com'];
 try{const u=new URL(env.APP_ORIGIN||env.RENDER_EXTERNAL_URL||'');if(u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash)allowedOrigins.push(u.origin);}catch{}
 return {enabled:env.TZ_HANDOFF_LOGIN_ENABLED==='true',allowedOrigins};
}

async function body(request:Request,limit:number){
 if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw Error('format');
 if(Number(request.headers.get('content-length'))>limit)throw Error('size');
 const reader=request.body?.getReader();if(!reader)throw Error('empty');
 let raw='',size=0;const decoder=new TextDecoder();
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw Error('size');}raw+=decoder.decode(value,{stream:true});}
 const value=JSON.parse(raw+decoder.decode());
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('format');
 return value as Record<string,unknown>;
}

async function readOwner(request:Request,key:CryptoKey):Promise<Owner|null>{
 try{
  const parts=(request.headers.get('cookie')||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+'='));
  if(parts.length!==1)return null;
  const value=parts[0].slice(COOKIE.length+1);if(value.length>2048)return null;
  const a=JSON.parse(await decryptToken(value,OWNER,key));
  if(!HEX.test(a.attemptId)||!HEX.test(a.ownerSecret)||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=Date.now()||a.expiresAt>Date.now()+TTL+5000)return null;
  return a;
 }catch{return null;}
}

async function load(db:any,id:string,key:CryptoKey):Promise<Loaded|null>{
 const row=await db.prepare('SELECT allowed_at,operation_id FROM tz_binding_attempts WHERE member_id=?').bind(stateOwner(id)).first();
 if(!row||!Number.isSafeInteger(row.allowed_at)||row.allowed_at<=Date.now()||row.allowed_at>Date.now()+TTL+5000||typeof row.operation_id!=='string'||row.operation_id.length>40000)return null;
 try{
  const s=JSON.parse(await decryptToken(row.operation_id,stateOwner(id),key));
  if(s.version!==1||s.attemptId!==id||s.expiresAt!==row.allowed_at||!validName(s.username)||typeof s.portal!=='boolean'||!HEX.test(s.ownerHash)||!HEX.test(s.pairHash)||!['pending','verifying','ready','failed'].includes(s.status))return null;
  return {state:s,sealed:row.operation_id};
 }catch{return null;}
}

async function change(db:any,loaded:Loaded,next:State,key:CryptoKey):Promise<Loaded|null>{
 const sealed=await encryptToken(JSON.stringify(next),stateOwner(next.attemptId),key);
 const row=await db.prepare('UPDATE tz_binding_attempts SET operation_id=? WHERE member_id=? AND operation_id=? AND allowed_at>? RETURNING operation_id').bind(sealed,stateOwner(next.attemptId),loaded.sealed,Date.now()).first();
 return row?{state:next,sealed}:null;
}

function submitOrigin(request:Request,config:Config){
 const origin=request.headers.get('origin');
 return origin===null||origin===requestOrigin(request)||config.allowedOrigins.includes(origin);
}

function cors(request:Request,response:Response,config:Config){
 const origin=request.headers.get('origin');
 if(origin&&submitOrigin(request,config))response.headers.set('Access-Control-Allow-Origin',origin);
 return response;
}

// A helper's one-use pair secret can submit a credential, but cannot read or
// consume identity. Only the original browser's sealed owner cookie can finish.
export async function handleTzHandoff(request:Request,db:any,secret:string|undefined,settings:Settings,config:Config,fetcher:typeof fetch=fetch,tableOnlySession?:TableOnlySessionIssuer){
 const path=new URL(request.url).pathname,submit=path===PATH+'/submit',complete=path===PATH+'/complete';
 if(!config.enabled||!secret)return fail('TZ 瀏覽器登入尚未啟用。',503);
 if(path!==PATH&&!submit&&!complete)return fail('找不到此登入操作。',404);
 if(submit){
  if(!submitOrigin(request,config))return fail('不允許此來源提交登入。',403);
  if(request.method==='OPTIONS'){
   const requested=(request.headers.get('access-control-request-headers')||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
   if(!request.headers.get('origin')||request.headers.get('access-control-request-method')!=='POST'||requested.some(s=>s!=='content-type'))return fail('不允許此登入操作。',403);
   const result=new Response(null,{status:204,headers:{'Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'60'}});
   return cors(request,result,config);
  }
  if(request.method!=='POST')return cors(request,fail('不支援此操作。',405),config);
  const result=await submitHandoff(request,db,secret,fetcher);
  return cors(request,result,config);
 }
 if((complete&&request.method!=='POST')||(!complete&&!['GET','POST','DELETE'].includes(request.method)))return fail('不支援此操作。',405);
 const origin=request.headers.get('origin');
 if(request.headers.get('sec-fetch-site')==='cross-site'||(request.method!=='GET'&&origin!==requestOrigin(request))||(origin&&origin!==requestOrigin(request)))return fail('請從星準登入頁操作。',403);
 try{
  const key=await credentialKey(secret),owner=await readOwner(request,key);
  if(request.method==='POST'&&!complete){
   let input:Record<string,unknown>;try{input=await body(request,4096);}catch{return fail('輸入格式有誤或內容過長。');}
   if(Object.keys(input).some(k=>!['username','turnstileToken','portal'].includes(k))||!validName(input.username)||(input.portal!==undefined&&typeof input.portal!=='boolean'))return fail('請使用對應的帳號登入方式。');
   if(settings.enabled&&(!settings.secret||!await verifyTurnstile(input.turnstileToken,settings.secret,fetcher)))return fail('安全驗證失敗或已過期，請重新驗證。',403);
   const username=input.username.trim(),now=Date.now();
   const throttle='login-rate:'+await hash('tz:'+username.toLowerCase());
   const allowed=await db.prepare('INSERT INTO tz_binding_attempts (member_id,allowed_at,operation_id) VALUES (?,?,?) ON CONFLICT(member_id) DO UPDATE SET allowed_at=excluded.allowed_at WHERE tz_binding_attempts.allowed_at<=? RETURNING member_id').bind(throttle,now+30000,'tz-handoff',now).first();
   if(!allowed)return fail('請等 30 秒後再試。',429);
   if(owner){const old=await load(db,owner.attemptId,key);if(old&&old.state.ownerHash===await hash(owner.ownerSecret))await db.prepare('DELETE FROM tz_binding_attempts WHERE member_id=?').bind(stateOwner(owner.attemptId)).run();}
   await db.prepare('DELETE FROM tz_binding_attempts WHERE member_id LIKE ? AND allowed_at<=?').bind(PREFIX+'%',now).run();
   const attemptId=random(),pairSecret=random(),ownerSecret=random(),expiresAt=now+TTL;
   const state:State={version:1,attemptId,username,portal:input.portal===true,expiresAt,ownerHash:await hash(ownerSecret),pairHash:await hash(pairSecret),status:'pending'};
   const sealed=await encryptToken(JSON.stringify(state),stateOwner(attemptId),key);
   await db.prepare('INSERT INTO tz_binding_attempts (member_id,allowed_at,operation_id) VALUES (?,?,?)').bind(stateOwner(attemptId),expiresAt,sealed).run();
   const value=await encryptToken(JSON.stringify({attemptId,ownerSecret,expiresAt}),OWNER,key);
   const result=reply({attemptId,pairSecret,expiresAt});result.headers.append('Set-Cookie',cookie(value,TTL/1000));return result;
  }
  if(!owner)return clear(fail('這次登入已過期，請重新開始。',410));
  if(request.headers.get('X-TZ-Login-Attempt')!==owner.attemptId)return fail('登入流程已變更，請回登入頁重新開始。',409);
  const loaded=await load(db,owner.attemptId,key);
  if(!loaded||loaded.state.ownerHash!==await hash(owner.ownerSecret))return clear(fail('這次登入已過期，請重新開始。',410));
  const state=loaded.state;
  if(request.method==='DELETE'){
   await db.prepare('DELETE FROM tz_binding_attempts WHERE member_id=?').bind(stateOwner(owner.attemptId)).run();
   return clear(reply({cancelled:true}));
  }
  if(request.method==='GET')return reply({status:state.status==='verifying'?'pending':state.status,...(state.status==='failed'?{error:'TZ 未確認這次登入，請重新開始。'}:{})});
  if(state.status!=='ready'||!state.identity)return fail('TZ 登入尚未完成，請完成驗證後再試。',409);
  const identity=state.identity,member='tz:'+identity.userId;
  if(!validName(identity.username)||normalize(identity.username)!==normalize(state.username)||typeof identity.userId!=='string'||!/^\d{1,16}$/.test(identity.userId)||!Number.isSafeInteger(identity.expiresAt)||identity.expiresAt<=Date.now()+30000||loginExpiry(identity.token,Date.now())!==identity.expiresAt)return clear(fail('這次登入身分已失效，請重新開始。',403));
  // A renamed/reassigned account must never silently acquire or move an older
  // member's grants. Preserve both the source ID and its existing account name.
  const conflict=await db.prepare("SELECT member_id FROM tz_bindings WHERE member_id LIKE 'tz:%' AND (member_id=? OR source_user_id=? OR lower(username)=?) AND (member_id<>? OR source_user_id<>? OR lower(username)<>?) LIMIT 1").bind(member,identity.userId,normalize(identity.username),member,identity.userId,normalize(identity.username)).first();
  if(conflict){await db.prepare('DELETE FROM tz_binding_attempts WHERE member_id=? AND operation_id=?').bind(stateOwner(owner.attemptId),loaded.sealed).run();return clear(fail('TZ 帳號與既有會員資料不一致，請聯絡管理員核對。',409,'identity_conflict'));}
  const existing=await db.prepare('SELECT device_id FROM tz_bindings WHERE member_id=?').bind(member).first();
  // Profile verification and the existing game connector do not send device_id.
  // Preserve an existing value; a new value is only our local connection record
  // identifier, never an official device fingerprint or an upstream parameter.
  const deviceId=existing?.device_id??'handoff_'+crypto.randomUUID().replaceAll('-','');
  if(typeof deviceId!=='string'||!deviceId||deviceId.length>256||/[\x00-\x1f\x7f]/.test(deviceId))return clear(fail('既有會員連線資料無效，請聯絡管理員核對。',409));
  const consumed=await db.prepare('DELETE FROM tz_binding_attempts WHERE member_id=? AND operation_id=? AND allowed_at>? RETURNING operation_id').bind(stateOwner(owner.attemptId),loaded.sealed,Date.now()).first();
  if(!consumed)return clear(fail('這次登入已完成或失效，請重新開始。',409));
  const candidate='tz-handoff-candidate:'+owner.attemptId;
  const encrypted=await encryptToken(identity.token,candidate,key);identity.token='';
  const binding={source_user_id:identity.userId,username:identity.username,device_id:deviceId,encrypted_token:encrypted,expires_at:identity.expiresAt,verified_at:Date.now()};
  return clear(await finishVerifiedLogin(request,db,secret,{binding,candidate,source:'tz',username:state.username,preserveIdentity:true},state.portal?tableOnlySession:undefined));
 }catch{return clear(fail('這次登入未能完成，請稍後重新開始。',503));}
}

async function submitHandoff(request:Request,db:any,secret:string,fetcher:typeof fetch){
 let claimed:Loaded|undefined,key:CryptoKey|undefined;
 try{
  let input:Record<string,unknown>;try{input=await body(request,20000);}catch{return fail('輸入格式有誤或內容過長。');}
  if(Object.keys(input).sort().join(',')!=='attemptId,pairSecret,token'||typeof input.attemptId!=='string'||!HEX.test(input.attemptId)||typeof input.pairSecret!=='string'||!HEX.test(input.pairSecret)||typeof input.token!=='string'||input.token.length>16384||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(input.token))return fail('登入交接資料不完整，請重新開始。');
  key=await credentialKey(secret);
  const loaded=await load(db,input.attemptId,key);
  if(!loaded||loaded.state.pairHash!==await hash(input.pairSecret))return fail('這次登入已過期或未獲授權。',410);
  if(loaded.state.status!=='pending')return fail('這次登入交接已使用，請回星準查看進度。',409);
  const next=await change(db,loaded,{...loaded.state,status:'verifying'},key);
  if(!next)return fail('這次登入交接已使用或取消。',409);
  claimed=next;
  const verified=await verifyTzProfileToken(input.token,claimed.state.username,fetcher);
  input.token='';input.pairSecret='';
  if(!verified.ok){await change(db,claimed,{...claimed.state,status:'failed'},key);return fail('TZ 未接受這次登入憑證，請重新登入後再試。',422,verified.code);}
  const ready=await change(db,claimed,{...claimed.state,status:'ready',identity:verified.identity},key);
  verified.identity.token='';
  if(!ready)return fail('這次登入交接已取消或過期。',410);
  return reply({status:'ready'});
 }catch{
  if(claimed&&key)try{await change(db,claimed,{...claimed.state,status:'failed'},key);}catch{}
  return fail('這次登入交接未能完成，請重新開始。',503);
 }
}
