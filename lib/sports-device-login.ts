import {randomBytes,randomUUID} from 'node:crypto';
import {hash,sessionCookie,viewerCookie,PLATFORM_ADMIN_USERNAME} from './arena-session';
import {requestOrigin} from './request-origin';
import {grants} from './sports-device-access';
import {OFA_ADMIN_USERNAMES,VIEWER_USERNAME} from './login-source';
import type {Database} from '../db';
const reply=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
export function ordinary(name:string){
 return !!name&&name.length<=128&&!/[\s\x00-\x1f\x7f]/.test(name)&&
 ![VIEWER_USERNAME,'vrvtest01'].includes(name)&&
 (name!==PLATFORM_ADMIN_USERNAME||name==='dvp03002'||OFA_ADMIN_USERNAMES.includes(name));
}
// Account names grant access to shared sports content only.
export async function sportsView(request:Request,db:Database,name:string){
 if(request.headers.get('origin')!==requestOrigin(request)||request.headers.get('sec-fetch-site')==='cross-site')return reply({error:'請從星準登入頁操作。'},403);
 if(!ordinary(name))return reply({error:'請確認帳號與體育權限。'},403);
 const now=Date.now(),token=randomBytes(32).toString('hex');
 await db.prepare('DELETE FROM sports_view_passes WHERE valid_until<=?').bind(now).run();
 const pass=await db.prepare(`INSERT INTO sports_view_passes(token_hash,view_id,username_key,grant_id,valid_until)
 SELECT ?,?,?,min(gid),? FROM (${grants}) g WHERE uname=? AND enabled=1
 AND (expires_at IS NULL OR expires_at>?) HAVING count(*)=1 RETURNING view_id`)
 .bind(await hash(token),randomUUID(),name,now+12*3600000,name,now).first();
 if(!pass)return reply({error:'請確認帳號與體育權限。'},403);
 const response=reply({signedIn:true,username:'體育訪客',source:'sports',accessMode:'view_only',isAdmin:false});
 response.headers.append('Set-Cookie',sessionCookie(token,12*3600));
 response.headers.append('Set-Cookie',viewerCookie('',0));
 return response;
}
