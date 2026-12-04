import {env} from '@/server/runtime';
import {getRawDb} from '@/db';
import {handleTzBrowserLogin,tzBrowserConfig} from '@/lib/tz-browser-login';
import {readTurnstileSettings} from '@/lib/turnstile-settings';
import {issueTableOnlySession,portalCookie} from '@/lib/platform-access';
import {viewerCookie} from '@/lib/arena-session';
export const dynamic='force-dynamic';

async function handle(request:Request){
 try{
  const db=getRawDb(),key=(env as unknown as Record<string,string>).TZ_BINDING_KEY;
  const settings=await readTurnstileSettings(db,key);
  const result=await handleTzBrowserLogin(request,db,key,settings,tzBrowserConfig(),fetch,(member,user,expiry)=>issueTableOnlySession(db,member,user,expiry));
  if(request.method==='POST'&&new URL(request.url).pathname.endsWith('/complete')&&result.ok){
   result.headers.append('Set-Cookie',viewerCookie('',0));
   if(!result.headers.get('set-cookie')?.includes('__Host-xz_portal='))result.headers.append('Set-Cookie',portalCookie('',0));
  }
  return result;
 }catch{return Response.json({error:'登入服務暫時無法使用，請稍後再試。'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
export const GET=handle;
export const POST=handle;
export const DELETE=handle;
