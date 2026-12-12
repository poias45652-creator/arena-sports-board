import {getRawDb} from '@/db';
import {platformIdentity,tableAccess} from '@/lib/platform-access';
import {isSiteAdmin} from '@/app/admin-access';
import {adminHome} from '@/lib/admin-navigation';
import {pickerArrivalProof} from '@/lib/tz-platform-arrival';
import {pickerHtml} from './template';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store',Vary:'Cookie','Content-Type':'text/html; charset=utf-8'};
export async function GET(request:Request) {
  try {
    const user=await platformIdentity(getRawDb(),request.headers.get('cookie'));
    if(!user)return new Response(null,{status:303,headers:{...headers,Location:'/login?portal=1'}});
    const checkCurrentMember=request.method==='HEAD'&&request.headers.has('X-XZ-Current-Member');
    if(checkCurrentMember&&request.headers.get('X-XZ-Current-Member')!==encodeURIComponent(user.username.trim())){
      return new Response(null,{status:403,headers});
    }
    if(checkCurrentMember){
      if(!user.sports&&(!user.canCheckTable||!(await tableAccess(user.username,undefined,true)).allowed))return new Response(null,{status:403,headers});
      return new Response(null,{status:200,headers:{...headers,'X-XZ-Current-Member-Matches':'1'}});
    }
    if(!user.sports)return new Response(null,{status:303,headers:{...headers,'Referrer-Policy':'no-referrer',Location:'https://metrix-dg-shenshou-test-moug.onrender.com/'}});
    const options='<option value="SPORTS" selected>體育網站</option>';
    const adminLink=user.sports&&await isSiteAdmin()?`<a class="portal-admin-home" href="${adminHome}">管理後台</a>`:'';
    return new Response(pickerHtml.replace('ARRIVAL_PROOF',pickerArrivalProof(request,user)).replace('ADMIN_HOME_LINK',adminLink).replace('PLATFORM_OPTIONS',options).replace('SUBMIT_STATE','').replace('ACCESS_STATUS',''),{headers});
  }catch{return new Response('登入狀態暫時無法驗證，請稍後再試。',{status:503,headers});}
}
