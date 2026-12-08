import type {Database} from '../db';
import {hash,sessionToken,androidChrome,arrivalTag,androidArrivalCookie as name,androidArrivalLifetime as lifetime} from './arena-session';
import {platformIdentity,portalToken,tableAccess} from './platform-access';
import {requestOrigin} from './request-origin';

const empty=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'private, no-store'}});
type Identity=NonNullable<Awaited<ReturnType<typeof platformIdentity>>>;

function arrivalFor(request:Request,user:Identity,now=Date.now()){
 if(!user.memberId.startsWith('tz:') || !androidChrome(request))return null;
 const cookie=request.headers.get('cookie');
 const entries=(cookie??'').split(';').map(c=>c.trim()).filter(c=>c.startsWith(name+'='));
 if(entries.length!==1)return null;
 const receipt=/^(\d{13})\.([a-f0-9]{64})$/.exec(entries[0].slice(name.length+1));
 if(!receipt || Number(receipt[1])>now || now-Number(receipt[1])>=lifetime)return null;
 const session=user.sports?sessionToken(cookie):portalToken(cookie);
 if(!session || receipt[2]!==arrivalTag(session,'issued',receipt[1]))return null;
 return {session,proof:arrivalTag(session,'picker',receipt[1])};
}

export function pickerArrivalProof(request:Request,user:Identity){
 if(request.method!=='GET' || /prefetch|prerender/i.test([request.headers.get('purpose'),request.headers.get('sec-purpose')].join(' ')))return '';
 return arrivalFor(request,user)?.proof??'';
}

export async function confirmPickerArrival(request:Request,db:Database){
 if(request.method!=='POST' || request.headers.get('origin')!==requestOrigin(request))return empty(403);
 const presented=request.headers.get('x-xz-picker-arrival');
 if(!presented || !/^[a-f0-9]{64}$/.test(presented))return empty(400);
 const user=await platformIdentity(db,request.headers.get('cookie'));
 if(!user)return empty(401);
 const arrival=arrivalFor(request,user);
 if(!arrival || presented!==arrival.proof)return empty(403);
 if(!user.sports && (!user.canCheckTable || !(await tableAccess(user.username,undefined,true)).allowed))return empty(403);
 // A single statement consumes one existing session and increments the anonymous daily bucket.
 const table=user.sports?'arena_sessions':'xz_portal_sessions';
 const recorded=await db.prepare(`WITH accepted AS (
  UPDATE ${table} SET android_arrival_counted=true
  WHERE token_hash=? AND member_id=? AND expires_at>? AND NOT android_arrival_counted RETURNING 1
 ) INSERT INTO android_tz_platform_arrivals(day,total)
 SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Taipei')::date,1 FROM accepted
 ON CONFLICT(day) DO UPDATE SET total=android_tz_platform_arrivals.total+1 RETURNING total`)
 .bind(await hash(arrival.session),user.memberId,Date.now()).first();
 if(recorded)console.info('xz_android_chrome_tz_picker_arrival');
 // A delayed response for an old session must not clear a newer login's receipt.
 return empty(204);
}
