import {sportsAdministrator} from '@/app/admin-access';
import {getRawDb} from '@/db';
import {requestOrigin} from '@/lib/request-origin';
import {currentGrant} from '@/lib/sports-device-access';
import {ordinary} from '@/lib/sports-device-login';
export const dynamic='force-dynamic';
const reply=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(){
 if(!await sportsAdministrator())return reply({error:'僅限管理員'},403);
 const now=Date.now();
 const rows=await getRawDb().prepare(`SELECT d.id,d.username_key,d.label,d.check_code,d.requested_at,d.approved_at,d.last_login,d.valid_until,
 CASE WHEN ${currentGrant} THEN 1 ELSE 0 END AS active
 FROM sports_login_devices d WHERE valid_until>? ORDER BY (approved_at IS NULL) DESC,requested_at DESC`).bind(now,now).all();
 return reply({rows:rows.results});
}
export async function POST(req:Request){
 if(req.headers.get('origin')!==requestOrigin(req)||req.headers.get('sec-fetch-site')==='cross-site'||!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'請從後台操作'},403);
 const actor=await sportsAdministrator();
 if(!actor)return reply({error:'僅限管理員'},403);
 const data=await req.json().catch(()=>null);
 if(typeof data?.id!=='string'||data.id.length!==36||typeof data.username!=='string')return reply({error:'請選擇裝置'},400);
 const db=getRawDb(),now=Date.now();
 if(data.action==='revoke'){
  const r=await db.prepare('DELETE FROM sports_login_devices WHERE id=? AND username_key=?').bind(data.id,data.username).run();
  return reply({message:r.meta.changes?'已移除此裝置。':'裝置已不存在。'});
 }
 if(data.action!=='approve'||!ordinary(data.username)||typeof data.code!=='string')return reply({error:'操作無效'},400);
 const r=await db.prepare(`UPDATE sports_login_devices AS d SET approved_by=?,approved_at=?,valid_until=?
 WHERE id=? AND username_key=? AND check_code=? AND approved_at IS NULL AND valid_until>? AND ${currentGrant} RETURNING id`)
 .bind(actor,now,now+90*86400000,data.id,data.username,data.code,now,now).first();
 return r?reply({message:'已核准 '+data.username+' 的裝置，請會員再按一次登入。'}):reply({error:'申請已處理、已逾期或體育權限已失效。'},409);
}
