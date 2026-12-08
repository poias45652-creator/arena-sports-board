import {requestOrigin} from './request-origin';
import {verifyTurnstile} from './turnstile';
import {markAndroidTzLogin,hash,sessionToken,sessionCookie,readSession,PLATFORM_ADMIN_USERNAME,OFA_MEMBER_USERNAMES} from './arena-session';
import {handleTzBinding} from './tz-binding-service';
import {credentialKey,decryptToken,encryptToken} from './tz-credentials';
const OFA_ADMINS=['dvp0322','dvp038','dvp03068','tzt05','vrv01'];
export type VerifiedBindingGuard={sourceUserId:string;username:string;verifiedAt:number;encryptedToken:string};
export type TableOnlySessionIssuer=(member:string,user:string,expiry:number,guard?:VerifiedBindingGuard)=>Promise<string|null>;
const response=(d:any,status=200,cookie?:string)=>Response.json(d,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie',...(cookie?{'Set-Cookie':cookie}:{})}});
export async function tzLogin(request:Request,db:any,secret:string|undefined,fetcher:typeof fetch=fetch,turnstileSecret?:string,requireTurnstile=false,tableOnlySession?:(member:string,user:string,expiry:number)=>Promise<string|null>){
 try{
 if(request.method==='GET'){const s=await readSession(db,request.headers.get('cookie'));return response(s?{signedIn:true,username:s.username,expiresAt:s.expiresAt,...(s.accessMode?{accessMode:s.accessMode}:{} )}:{signedIn:false});}
 if(request.headers.get('origin')!==requestOrigin(request)||request.headers.get('sec-fetch-site')==='cross-site')return response({error:'請從網站登入頁操作'},403);
 if(request.method==='DELETE'){const token=sessionToken(request.headers.get('cookie'));if(token)await db.prepare('DELETE FROM arena_sessions WHERE token_hash=?').bind(await hash(token)).run();return response({signedIn:false},200,sessionCookie('',0));}
 if(request.method!=='POST')return response({error:'不支援此操作'},405);
 if(!secret)return response({error:'登入服務尚未設定'},503);
 if(!request.headers.get('content-type')?.startsWith('application/json'))return response({error:'輸入格式有誤'},415);
 const reader=request.body?.getReader();if(!reader)return response({error:'請輸入帳密'},400);let text='',size=0;const decoder=new TextDecoder();for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();return response({error:'輸入過長'},413);}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();
 let input:any;try{input=JSON.parse(text);}catch{return response({error:'輸入格式有誤'},400);}text='';
 if(input.source!==undefined)return response({error:'登入來源由系統判定'},400);
 if(typeof input.username!=='string'||typeof input.password!=='string'||!input.username.trim()||!input.password||input.username.length>128||input.password.length>256)return response({error:'請輸入有效帳號密碼'},400);
 if(requireTurnstile){
  if(!turnstileSecret)return response({error:'登入驗證服務尚未設定，請聯絡管理員'},503);
  if(!await verifyTurnstile(input.turnstileToken,turnstileSecret,fetcher))return response({error:'安全驗證失敗或已過期，請重新驗證'},403);
 }
 const username=input.username.trim();
 const usernameKey=username.toLowerCase();
 const ofaAdmin=OFA_ADMINS.includes(usernameKey);
 const ofaMember=OFA_MEMBER_USERNAMES.includes(usernameKey);
 const source=ofaAdmin||ofaMember?'ofa':'tz';
 const now=Date.now();const throttle='login-rate:'+await hash(source+':'+username.toLowerCase());
 const allowed=await db.prepare('INSERT INTO tz_binding_attempts (member_id,allowed_at,operation_id) VALUES (?,?,?) ON CONFLICT(member_id) DO UPDATE SET allowed_at=excluded.allowed_at WHERE tz_binding_attempts.allowed_at<=? RETURNING member_id').bind(throttle,now+30000,'login',now).first();
 if(!allowed)return response({error:'請等 30 秒後再試'},429);
 const candidate=(source==='ofa'?'ofa-login-candidate:':'login-candidate:')+crypto.randomUUID();
 try{
 const body=JSON.stringify({username,password:input.password,...(source==='tz'?{sourceCaptchaToken:input.sourceCaptchaToken}:{})});input.password='';input.sourceCaptchaToken='';
 const verified=await handleTzBinding(new Request(request.url,{method:'POST',headers:{'Origin':requestOrigin(request),'Content-Type':'application/json'},body}),candidate,()=>db,secret,fetcher);
 if(!verified.ok){const d=await verified.json();return response({error:d.message||'登入失敗',code:d.error},verified.status);}
 const binding=await db.prepare('SELECT * FROM tz_bindings WHERE member_id=?').bind(candidate).first();if(!binding)throw new Error();
 return await finishVerifiedLogin(request,db,secret,{binding,candidate,source,username},tableOnlySession);
 }finally{await db.batch([db.prepare('DELETE FROM tz_bindings WHERE member_id=?').bind(candidate),db.prepare('DELETE FROM tz_binding_attempts WHERE member_id=?').bind(candidate)]);}
 }catch{return response({error:'登入服務暫時無法完成，請稍後再試'},503);}
}

// Server-only completion for a binding authenticated by the source login API or
// the isolated official-browser relay. Never call this with client-provided identity.
export async function finishVerifiedLogin(request:Request,db:any,secret:string,verified:{binding:any;candidate:string;source:'tz'|'ofa';username:string;preserveIdentity?:boolean},tableOnlySession?:TableOnlySessionIssuer){
 const {binding,candidate,source,username}=verified;
 const usernameKey=username.trim().toLowerCase(),now=Date.now();
 const ofaAdmin=source==='ofa'&&OFA_ADMINS.includes(usernameKey);
 const ofaMember=source==='ofa'&&OFA_MEMBER_USERNAMES.includes(usernameKey);
 // The local viewing account must never inherit an upstream membership.
 if(binding.username.trim().toLowerCase()==='aa3344')return response({error:'請使用 YJ 測試帳號密碼登入'},403);
 // Bind grants only to the exact upstream-verified name and provider.
 if(binding.username.toLowerCase()!==usernameKey)return response({error:'登入帳號與驗證結果不符'},403);
 const member=source+':'+String(binding.source_user_id),key=await credentialKey(secret);
 const token=await decryptToken(binding.encrypted_token,candidate,key),encrypted=await encryptToken(token,member,key);
 // Keep a verified account visible to administrators even before it is approved.
 // Upstream verification alone never grants a normal account access to the site.
 const bindingValues=[member,binding.source_user_id,binding.username,binding.device_id,encrypted,binding.expires_at,binding.verified_at,source==='ofa'?'https://sp1788.net/#/Games':'https://hr9988.net/#/Games'];
 if(verified.preserveIdentity){
  // Serialize handoffs for a canonical account before the atomic write.
  const lock='tz-identity-lock:'+await hash(source+':'+usernameKey),operation=crypto.randomUUID(),lockNow=Date.now();
  const acquired=await db.prepare('INSERT INTO tz_binding_attempts (member_id,allowed_at,operation_id) VALUES (?,?,?) ON CONFLICT(member_id) DO UPDATE SET allowed_at=excluded.allowed_at,operation_id=excluded.operation_id WHERE tz_binding_attempts.allowed_at<=? RETURNING operation_id').bind(lock,lockNow+30000,operation,lockNow).first();
  if(!acquired)return response({code:'identity_busy',error:'會員資料正在更新，請重新開始登入。'},409);
  try{
   const saved=await db.prepare("INSERT INTO tz_bindings (member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at,game_url) SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM tz_bindings WHERE member_id LIKE 'tz:%' AND member_id<>? AND (source_user_id=? OR lower(username)=?)) ON CONFLICT(member_id) DO UPDATE SET username=excluded.username,device_id=excluded.device_id,encrypted_token=excluded.encrypted_token,expires_at=excluded.expires_at,verified_at=excluded.verified_at,game_url=excluded.game_url WHERE tz_bindings.source_user_id=excluded.source_user_id AND lower(tz_bindings.username)=lower(excluded.username) RETURNING member_id").bind(...bindingValues,member,binding.source_user_id,usernameKey).first();
   if(!saved)return response({code:'identity_conflict',error:'TZ 帳號與既有會員資料不一致，請聯絡管理員核對。'},409);
  }finally{await db.prepare('DELETE FROM tz_binding_attempts WHERE member_id=? AND operation_id=?').bind(lock,operation).run();}
 }else{
  await db.prepare("INSERT INTO tz_bindings (member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at,game_url) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(member_id) DO UPDATE SET username=excluded.username,device_id=excluded.device_id,encrypted_token=excluded.encrypted_token,expires_at=excluded.expires_at,verified_at=excluded.verified_at,game_url=excluded.game_url").bind(...bindingValues).run();
 }
 const identitySql='SELECT 1 FROM tz_bindings WHERE member_id=? AND source_user_id=? AND lower(username)=? AND verified_at=? AND encrypted_token=? AND expires_at>?';
 const identityValues=(at=Date.now())=>[member,binding.source_user_id,usernameKey,binding.verified_at,encrypted,at];
 const guard:VerifiedBindingGuard={sourceUserId:String(binding.source_user_id),username:usernameKey,verifiedAt:binding.verified_at,encryptedToken:encrypted};
 // Preserve the existing primary administrator, using only the verified identity.
 // Never overwrite an explicit grant, restriction or expiry.
 const isAdmin=ofaAdmin||(source==='tz'&&[PLATFORM_ADMIN_USERNAME,'vrvtest01'].filter(Boolean).includes(binding.username.toLowerCase()));
 if(isAdmin){
  if(verified.preserveIdentity)await db.prepare('INSERT INTO account_access (member_id,enabled,expires_at,updated_at) SELECT ?,1,NULL,? WHERE EXISTS ('+identitySql+') ON CONFLICT(member_id) DO NOTHING').bind(member,Date.now(),...identityValues()).run();
  else await db.prepare('INSERT INTO account_access (member_id,enabled,expires_at,updated_at) VALUES (?,1,NULL,?) ON CONFLICT(member_id) DO NOTHING').bind(member,Date.now()).run();
 }
 let access=await db.prepare('SELECT enabled,expires_at FROM account_access WHERE member_id=?').bind(member).first();
 if(!access&&(source==='tz'||ofaMember)){
  // Consume an administrator's username grant only after upstream verification.
  // Claim and grant are atomic; a claimed name cannot authorize a different ID,
  // and an existing restriction is never replaced by a preapproval.
  const claimedAt=Date.now(),claimToken=crypto.randomUUID();
  if(verified.preserveIdentity)await db.batch([
   db.prepare('UPDATE account_preapprovals SET claimed_member_id=?,updated_at=?,claim_token=? WHERE username_key=? AND claimed_member_id IS NULL AND NOT EXISTS (SELECT 1 FROM account_access WHERE member_id=?) AND EXISTS ('+identitySql+')').bind(member,claimedAt,claimToken,usernameKey,member,...identityValues(claimedAt)),
   db.prepare('INSERT INTO account_access (member_id,enabled,expires_at,updated_at) SELECT claimed_member_id,enabled,expires_at,updated_at FROM account_preapprovals WHERE username_key=? AND claimed_member_id=? AND claim_token=? AND EXISTS ('+identitySql+') ON CONFLICT(member_id) DO NOTHING').bind(usernameKey,member,claimToken,...identityValues(claimedAt)),
   db.prepare('INSERT INTO account_notes (member_id,note,updated_at) SELECT claimed_member_id,note,updated_at FROM account_preapprovals WHERE username_key=? AND claimed_member_id=? AND claim_token=? AND EXISTS ('+identitySql+') ON CONFLICT(member_id) DO NOTHING').bind(usernameKey,member,claimToken,...identityValues(claimedAt))
  ]);
  else await db.batch([
   db.prepare('UPDATE account_preapprovals SET claimed_member_id=?,updated_at=?,claim_token=? WHERE username_key=? AND claimed_member_id IS NULL AND NOT EXISTS (SELECT 1 FROM account_access WHERE member_id=?)').bind(member,claimedAt,claimToken,usernameKey,member),
   db.prepare('INSERT INTO account_access (member_id,enabled,expires_at,updated_at) SELECT claimed_member_id,enabled,expires_at,updated_at FROM account_preapprovals WHERE username_key=? AND claimed_member_id=? AND claim_token=? ON CONFLICT(member_id) DO NOTHING').bind(usernameKey,member,claimToken),
   db.prepare('INSERT INTO account_notes (member_id,note,updated_at) SELECT claimed_member_id,note,updated_at FROM account_preapprovals WHERE username_key=? AND claimed_member_id=? AND claim_token=? ON CONFLICT(member_id) DO NOTHING').bind(usernameKey,member,claimToken)
  ]);
  access=await db.prepare('SELECT enabled,expires_at FROM account_access WHERE member_id=?').bind(member).first();
 }
 if(tableOnlySession && (!access || access.enabled!==1 || (access.expires_at!==null && access.expires_at<=Date.now()))){
   if(verified.preserveIdentity&&!await db.prepare(identitySql).bind(...identityValues()).first())return response({code:'identity_conflict',error:'登入期間會員資料已變更，請重新開始登入。'},409);
   const portal=verified.preserveIdentity
    ?await tableOnlySession(member,binding.username,binding.expires_at,guard)
    :await tableOnlySession(member,binding.username,binding.expires_at);
   const issued=portal?.match(/^__Host-xz_portal=([a-f0-9]{64})(?:;|$)/)?.[1];
   if(verified.preserveIdentity&&!await db.prepare(identitySql).bind(...identityValues()).first()){
    // A custom issuer must not leave its newly issued portal usable if a
    // concurrent rebind occurred while it checked external table permissions.
    if(issued)await db.prepare('DELETE FROM xz_portal_sessions WHERE token_hash=?').bind(await hash(issued)).run();
    return response({code:'identity_conflict',error:'登入期間會員資料已變更，請重新開始登入。'},409);
   }
   if(portal){const ok=response({signedIn:true,platforms:true,source},200,sessionCookie('',0));ok.headers.append('Set-Cookie',portal);return markAndroidTzLogin(ok,request,source,issued??null);}
 }
 if(!access)return response({code:'approval_required',error:'帳號驗證成功，尚未取得網站授權。請聯繫作者，由管理員開通後再登入。'},403,sessionCookie('',0));
 if(access.enabled!==1)return response({code:'access_disabled',error:'網站授權已停用，請聯繫作者。'},403,sessionCookie('',0));
 if(access.expires_at!==null&&access.expires_at<=Date.now())return response({code:'access_expired',error:'網站授權已到期，請聯繫作者續期。'},403,sessionCookie('',0));
 const session=[...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');
 const expires=Math.min(binding.expires_at,now+12*3600000),oldToken=sessionToken(request.headers.get('cookie'));
 const sessionHash=await hash(session),signedInAt=Date.now();
 const sessionIdentity=identityValues(signedInAt);
 if(verified.preserveIdentity){
  // A concurrent rebind must not receive a session from this consumed handoff.
  // Match the exact encrypted binding written above, including its source ID.
  await db.batch([
   db.prepare('DELETE FROM arena_sessions WHERE (member_id=? OR token_hash=? OR expires_at<=?) AND EXISTS ('+identitySql+')').bind(member,oldToken?await hash(oldToken):'',now,...sessionIdentity),
   db.prepare('INSERT INTO arena_sessions (token_hash,member_id,expires_at) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM account_access WHERE member_id=? AND enabled=1 AND (expires_at IS NULL OR expires_at>?)) AND EXISTS ('+identitySql+')').bind(sessionHash,member,expires,member,signedInAt,...sessionIdentity),
   db.prepare('INSERT INTO account_login_activity (member_id,last_login_at) SELECT s.member_id,? FROM arena_sessions s JOIN tz_bindings b ON b.member_id=s.member_id JOIN account_access a ON a.member_id=s.member_id WHERE s.token_hash=? AND s.expires_at>? AND b.expires_at>? AND a.enabled=1 AND (a.expires_at IS NULL OR a.expires_at>?) AND EXISTS ('+identitySql+') ON CONFLICT(member_id) DO UPDATE SET last_login_at=excluded.last_login_at').bind(signedInAt,sessionHash,signedInAt,signedInAt,signedInAt,...sessionIdentity)
  ]);
 }else{
  await db.batch([
   db.prepare('DELETE FROM arena_sessions WHERE member_id=? OR token_hash=? OR expires_at<=?').bind(member,oldToken?await hash(oldToken):'',now),
   db.prepare('INSERT INTO arena_sessions (token_hash,member_id,expires_at) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM account_access WHERE member_id=? AND enabled=1 AND (expires_at IS NULL OR expires_at>?))').bind(sessionHash,member,expires,member,signedInAt),
   db.prepare('INSERT INTO account_login_activity (member_id,last_login_at) SELECT s.member_id,? FROM arena_sessions s JOIN tz_bindings b ON b.member_id=s.member_id JOIN account_access a ON a.member_id=s.member_id WHERE s.token_hash=? AND s.expires_at>? AND b.expires_at>? AND a.enabled=1 AND (a.expires_at IS NULL OR a.expires_at>?) ON CONFLICT(member_id) DO UPDATE SET last_login_at=excluded.last_login_at').bind(signedInAt,sessionHash,signedInAt,signedInAt,signedInAt)
  ]);
 }
 const established=await readSession(db,sessionCookie(session,1));
 if(verified.preserveIdentity&&(!await db.prepare(identitySql).bind(...identityValues()).first()||established&&established.username.toLowerCase()!==usernameKey)){
  await db.prepare('DELETE FROM arena_sessions WHERE token_hash=?').bind(sessionHash).run();
  return response({code:'identity_conflict',error:'登入期間會員資料已變更，請重新開始登入。'},409,sessionCookie('',0));
 }
 if(!established)return response({error:'帳號使用權已變更，請聯絡管理員'},403,sessionCookie('',0));
 return markAndroidTzLogin(response({signedIn:true,username:binding.username,source,isAdmin},200,sessionCookie(session,Math.floor((expires-now)/1000))),request,source,session);
}
