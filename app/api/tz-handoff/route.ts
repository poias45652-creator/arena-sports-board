import {env} from '@/server/runtime';
import {getRawDb} from '@/db';
import {handleTzHandoff,tzHandoffConfig} from '@/lib/tz-handoff';
import {readTurnstileSettings} from '@/lib/turnstile-settings';
import {issueTableOnlySession,portalCookie} from '@/lib/platform-access';
import {viewerCookie} from '@/lib/arena-session';
export const dynamic='force-dynamic';

async function handle(request:Request){
 try{
  const db=getRawDb(),key=(env as unknown as Record<string,string>).TZ_BINDING_KEY;
  const settings=await readTurnstileSettings(db,key);
  const result=await handleTzHandoff(request,db,key,settings,tzHandoffConfig(),fetch,
   (member,user,expiry,guard)=>issueTableOnlySession(db,member,user,expiry,guard));
  if(request.method==='POST'&&new URL(request.url).pathname.endsWith('/complete')&&result.ok){
   result.headers.append('Set-Cookie',viewerCookie('',0));
   if(!result.headers.get('set-cookie')?.includes('__Host-xz_portal='))result.headers.append('Set-Cookie',portalCookie('',0));
  }
  const url=new URL(request.url);
  if(request.method==='POST'&&url.pathname==='/api/tz-handoff'&&url.search==='?mobile=1'&&result.ok){
   // The server's stored expiry and ownership cookies remain authoritative.
   // Only the mobile client needs a relative lifetime for its own wall clock.
   const payload=await result.json();
   return Response.json({...payload,serverNow:Date.now()},{status:result.status,statusText:result.statusText,headers:result.headers});
  }
  return result;
 }catch{return Response.json({error:'登入交接服務暫時無法使用，請稍後再試。'},
  {status:503,headers:{'Cache-Control':'private, no-store'}});}
}
export const GET=handle;
export const POST=handle;
export const DELETE=handle;
export const OPTIONS=handle;
