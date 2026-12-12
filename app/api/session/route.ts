import {staffLogin} from '@/lib/staff-login';
import {sportsView,ordinary} from '@/lib/sports-device-login';
import {sessionToken} from '@/lib/arena-session';
import {env} from '@/server/runtime';
import {getRawDb} from '@/db';
import {issueTableOnlySession,forgetPortal,portalCookie} from '@/lib/platform-access';
import {tzLogin} from '@/lib/tz-login';
import {hash,viewerToken,viewerCookie,VIEWER_USERNAME} from '@/lib/arena-session';
import {viewerLogin} from '@/lib/yj-viewer-account';
import {readTurnstileSettings} from '@/lib/turnstile-settings';
import {loginSource} from '@/lib/login-source';

export const dynamic='force-dynamic';
async function handle(request:Request){
 const db=getRawDb(),key=(env as unknown as Record<string,string>).TZ_BINDING_KEY;
 try{
  if(request.method==='DELETE'){
   const result=await tzLogin(request,db,key);
   if(result.ok){
    const current=sessionToken(request.headers.get('cookie'));
    if(current)await db.prepare('DELETE FROM xz_staff_sessions WHERE token_hash=?').bind(await hash(current)).run();
    if(current)await db.prepare('DELETE FROM sports_view_passes WHERE token_hash=?').bind(await hash(current)).run();
    if(current)await db.prepare('UPDATE sports_login_devices SET session_hash=NULL,session_until=NULL WHERE session_hash=?').bind(await hash(current)).run();
    await forgetPortal(db,request.headers.get('cookie'));result.headers.append('Set-Cookie',portalCookie('',0));const token=viewerToken(request.headers.get('cookie'));if(token)await db.prepare('DELETE FROM yj_viewer_sessions WHERE token_hash=?').bind(await hash(token)).run();result.headers.append('Set-Cookie',viewerCookie('',0));}
   return result;
  }
  const config=await readTurnstileSettings(db,key);
  if(request.method==='POST'&&request.headers.get('content-type')?.toLowerCase().startsWith('application/json')){
   const reader=request.clone().body?.getReader();let raw='',size=0;const decoder=new TextDecoder();
   if(reader)for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){void reader.cancel();return Response.json({error:'輸入過長'},{status:413});}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();
   let input:any;try{input=JSON.parse(raw);}catch{/* Existing login handler returns the validation error. */}raw='';
   if(typeof input?.username==='string'&&input.username.trim()){
    const name=input.username.trim().toLowerCase();
    if(input.adminEntry===true){
     const result=await staffLogin(request,db,input,config);
     if(result.ok)result.headers.append('Set-Cookie',portalCookie('',0));
     return result;
    }
    if(ordinary(name)&&(loginSource(name)==='tz'||input.sportsView===true||input.deviceLogin===true)){
     const result=await sportsView(request,db,name);
     if(result.status===200)result.headers.append('Set-Cookie',portalCookie('',0));
     return result;
    }
    if(loginSource(name)==='tz')return Response.json({error:'請確認帳號與體育權限。'},{status:403});
   }
   if(typeof input?.username==='string'&&input.username.trim().toLowerCase()===VIEWER_USERNAME){const response=await viewerLogin(request,db,input,config);if(response.ok)response.headers.append('Set-Cookie',portalCookie('',0));return response;}
  }
  if(request.method==='POST'&&process.env.XZ_ADMIN_PASSWORD_HASH)return Response.json({error:'請重新整理登入頁。'},{status:403});
  const portal=new URL(request.url).searchParams.get('portal')==='1';
  const result=await tzLogin(request,db,key,fetch,config.secret,config.enabled,portal?(member,user,expiry)=>issueTableOnlySession(db,member,user,expiry):undefined);
  if(request.method==='POST'&&result.ok){result.headers.append('Set-Cookie',viewerCookie('',0));if(!result.headers.get('set-cookie')?.includes('__Host-xz_portal='))result.headers.append('Set-Cookie',portalCookie('',0));}
  if(request.method==='GET')return Response.json({...await result.json(),turnstileRequired:config.enabled,turnstileSiteKey:config.enabled?config.siteKey:'',tzBrowserLoginEnabled:false,tzHandoffLoginEnabled:false},{status:result.status,headers:result.headers});
  return result;
 }catch{return Response.json({error:'登入驗證服務暫時無法使用，請稍後再試'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
export const GET=handle;export const POST=handle;export const DELETE=handle;
