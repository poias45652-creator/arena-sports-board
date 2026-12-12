import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import type {Database} from '../db';
import {hash,PLATFORM_ADMIN_USERNAME,sessionCookie,viewerCookie} from './arena-session';
import {OFA_ADMIN_USERNAMES} from './login-source';
import {requestOrigin} from './request-origin';
import {grants} from './sports-device-access';
import {verifyTurnstile} from './turnstile';

export async function staffLogin(req:Request,db:Database,input:any,config:{enabled:boolean;secret?:string}){
 const deny=()=>Response.json({error:'請確認管理員帳號、密碼及權限。'},{status:403});
 const credentials=process.env.XZ_ADMIN_PASSWORD_HASH||'';
 const name=input.username.trim().toLowerCase();
 if(!/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(credentials)||!name||
    req.headers.get('origin')!==requestOrigin(req)||req.headers.get('sec-fetch-site')==='cross-site'||
    typeof input.password!=='string'||!input.password||input.password.length>256)return deny();
 if(!config.enabled||!await verifyTurnstile(input.turnstileToken,config.secret))
   return Response.json({error:'請完成管理員安全驗證。'},{status:403});
 const ofa=OFA_ADMIN_USERNAMES.includes(name);
 if(!ofa&&name!==PLATFORM_ADMIN_USERNAME&&name!=='vrvtest01')return deny();
 const now=Date.now(),bucket=Math.floor(now/900000);
 await db.prepare('DELETE FROM xz_staff_attempts WHERE bucket<?').bind(bucket).run();
 const allowed=await db.prepare(`INSERT INTO xz_staff_attempts(bucket,attempts) VALUES(?,1)
 ON CONFLICT(bucket) DO UPDATE SET attempts=xz_staff_attempts.attempts+1
 WHERE xz_staff_attempts.attempts<10 RETURNING attempts`).bind(bucket).first();
 if(!allowed)return Response.json({error:'嘗試過多，請稍後再試。'},{status:429});
 const [salt,expected]=credentials.split(':');
 const actual=await new Promise<Buffer>((resolve,reject)=>scrypt(input.password,Buffer.from(salt,'hex'),32,
 {N:65536,r:8,p:1,maxmem:128*1024*1024},(err,result)=>err?reject(err):resolve(result)));
 if(!timingSafeEqual(actual,Buffer.from(expected,'hex')))return deny();
 const token='ad01'+randomBytes(30).toString('hex');
 await db.prepare('DELETE FROM xz_staff_sessions WHERE valid_until<=?').bind(now).run();
 const created=await db.prepare(`INSERT INTO xz_staff_sessions(token_hash,username_key,grant_id,valid_until,password_version)
 SELECT ?,?,min(gid),?,? FROM (${grants}) g WHERE uname=? AND gid LIKE ? AND enabled=1
 AND (expires_at IS NULL OR expires_at>?) HAVING count(*)=1 RETURNING grant_id`)
 .bind(await hash(token),name,now+4*3600000,await hash(credentials),name,ofa?'ofa:%':'tz:%',now).first();
 if(!created)return deny();
 await db.prepare('UPDATE xz_staff_attempts SET attempts=attempts-1 WHERE bucket=? AND attempts>0').bind(bucket).run();
 const response=Response.json({signedIn:true,isAdmin:true,source:'staff',username:name},{headers:{'Cache-Control':'no-store'}});
 response.headers.append('Set-Cookie',sessionCookie(token,4*3600));
 response.headers.append('Set-Cookie',viewerCookie('',0));
 return response;
}
