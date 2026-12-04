// Server-only: delegate authentication of the exact bearer token to TZ.
// Decoding a JWT below is only input screening, never local signature verification.
const PROFILE_URL='https://www.tz6868.com/api/v1/user';
const BODY_LIMIT=128*1024, TIMEOUT_MS=10000, TOKEN_LIMIT=3000;
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export type TzProfileIdentity={username:string;userId:string;token:string;expiresAt:number};
export type TzProfileFailureCode='invalid_token'|'expired_token'|'account_mismatch'|
 'source_verification_required'|'source_rejected'|'source_rate_limited'|
 'source_unavailable'|'source_invalid_response'|'source_timeout';
export type TzProfileResult={ok:true;identity:TzProfileIdentity}|{ok:false;code:TzProfileFailureCode};
const fail=(code:TzProfileFailureCode):TzProfileResult=>({ok:false,code});
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const account=(value:unknown):value is string=>typeof value==='string'&&value.length<=128&&!!value.trim()&&!/[\x00-\x1f\x7f]/.test(value);

function decoded(segment:string):unknown{
 const encoded=segment.replace(/-/g,'+').replace(/_/g,'/');
 const bytes=Uint8Array.from(atob(encoded.padEnd(Math.ceil(encoded.length/4)*4,'=')),char=>char.charCodeAt(0));
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}

function numericId(value:unknown):string|null{
 if(typeof value==='number')return Number.isSafeInteger(value)&&value>=0?String(value):null;
 if(typeof value==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(value)&&BigInt(value)<=BigInt(Number.MAX_SAFE_INTEGER))return value;
 return null;
}

function screen(token:unknown,expectedUsername:unknown,now:number):TzProfileResult{
 if(typeof token!=='string'||token.length<16||token.length>TOKEN_LIMIT||!JWT.test(token)||!account(expectedUsername)||!Number.isSafeInteger(now))return fail('invalid_token');
 try{
  const [headerPart,payloadPart]=token.split('.');
  const header=decoded(headerPart),claims=decoded(payloadPart);
  if(!record(header)||typeof header.alg!=='string'||!header.alg||header.alg.length>32||header.alg.toLowerCase()==='none'||!record(claims))return fail('invalid_token');
  const userId=numericId(claims.raw_user_id);
  if(userId===null||!account(claims.username)||typeof claims.exp!=='number'||!Number.isSafeInteger(claims.exp)||!Number.isSafeInteger(claims.exp*1000))return fail('invalid_token');
  const expiresAt=claims.exp*1000;
  if(expiresAt<=now+30000)return fail('expired_token');
  if(claims.username.trim().toLowerCase()!==expectedUsername.trim().toLowerCase())return fail('account_mismatch');
  // This is still untrusted candidate data. It never leaves verifyTzProfileToken
  // unless the same token is accepted by the fixed official profile endpoint.
  return {ok:true,identity:{username:claims.username.trim(),userId,token,expiresAt}};
 }catch{return fail('invalid_token');}
}

export async function verifyTzProfileToken(token:unknown,expectedUsername:unknown,fetcher:typeof fetch=fetch,now=Date.now()):Promise<TzProfileResult>{
 const candidate=screen(token,expectedUsername,now);
 if(!candidate.ok)return candidate;
 const identity=candidate.identity;
 const controller=new AbortController();
 let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
 let response:Response|undefined;
 let timer:ReturnType<typeof setTimeout>|undefined;
 const timeout=new Promise<TzProfileResult>(resolve=>{
  timer=setTimeout(()=>{
   controller.abort();
   if(reader)void reader.cancel().catch(()=>{});
   resolve(fail('source_timeout'));
  },TIMEOUT_MS);
 });
 const verify=async():Promise<TzProfileResult>=>{
  try{
   response=await fetcher(PROFILE_URL,{method:'GET',headers:{Accept:'application/json',Authorization:'Bearer '+identity.token},
    credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal});
   if(controller.signal.aborted)return fail('source_timeout');
   if(response.headers.get('cf-mitigated')?.toLowerCase()==='challenge')return fail('source_verification_required');
   if(response.redirected||(response.url&&response.url!==PROFILE_URL)||(response.status>=300&&response.status<400))return fail('source_rejected');
   if(response.status===401||response.status===403)return fail('source_rejected');
   if(response.status===429)return fail('source_rate_limited');
   if(response.status!==200)return fail('source_unavailable');
   if(response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()!=='application/json')return fail('source_invalid_response');
   const length=response.headers.get('content-length');
   if(length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>BODY_LIMIT))return fail('source_invalid_response');
   if(!response.body)return fail('source_invalid_response');
   reader=response.body.getReader();
   const decoder=new TextDecoder('utf-8',{fatal:true});
   let text='',size=0;
   for(;;){
    const {done,value}=await reader.read();
    if(controller.signal.aborted)return fail('source_timeout');
    if(done)break;
    size+=value.byteLength;
    if(size>BODY_LIMIT)return fail('source_invalid_response');
    text+=decoder.decode(value,{stream:true});
   }
   text+=decoder.decode();
   let raw:unknown;try{raw=JSON.parse(text);}catch{return fail('source_invalid_response');}finally{text='';}
   if(!record(raw))return fail('source_invalid_response');
   if(raw.code!==200&&raw.code!=='200')return fail('source_rejected');
   const profile=raw.data;
   if(!record(profile)||!account(profile.user_primary_account))return fail('source_invalid_response');
   if(profile.user_primary_account.trim().toLowerCase()!==identity.username.toLowerCase())return fail('account_mismatch');
   // profile.user_id is a different identifier. Only return the login ID claim
   // bound to the exact bearer that the official API has just authenticated.
   return {ok:true,identity:{...identity,username:profile.user_primary_account.trim()}};
  }catch{return fail(controller.signal.aborted?'source_timeout':'source_unavailable');}
  finally{
   if(reader){try{await reader.cancel();}catch{}try{reader.releaseLock();}catch{}}
   else if(response?.body){try{await response.body.cancel();}catch{}}
  }
 };
 try{return await Promise.race([verify(),timeout]);}
 finally{if(timer!==undefined)clearTimeout(timer);}
}
