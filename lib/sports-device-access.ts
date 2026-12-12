import {OFA_ADMIN_USERNAMES,OFA_MEMBER_USERNAMES} from './login-source';
// Only match the configured OFA identity for these names, never a same-name TZ binding.
const ofa=[...OFA_MEMBER_USERNAMES,...OFA_ADMIN_USERNAMES].map(n=>"'"+n.replaceAll("'","''")+"'").join(',');
const provider=`((b.member_id LIKE 'tz:%' AND lower(b.username) NOT IN (${ofa})) OR (b.member_id LIKE 'ofa:%' AND lower(b.username) IN (${ofa})))`;
export const grants=`
SELECT lower(b.username) AS uname,b.member_id AS gid,a.enabled,a.expires_at
FROM tz_bindings b JOIN account_access a ON a.member_id=b.member_id WHERE ${provider}
UNION ALL
SELECT p.username_key AS uname,'pending:'||p.username_key AS gid,p.enabled,p.expires_at
FROM account_preapprovals p WHERE p.claimed_member_id IS NULL AND NOT EXISTS
(SELECT 1 FROM tz_bindings b WHERE ${provider} AND lower(b.username)=p.username_key)`;
export const currentGrant=`EXISTS (SELECT 1 FROM (${grants}) g WHERE g.uname=d.username_key
 AND g.gid=d.grant_id AND g.enabled=1 AND (g.expires_at IS NULL OR g.expires_at>?))`;
// A separate namespace keeps device logins out of administrator, TZ and baccarat sessions.
export async function sportsSession(db:any,digest:string,now:number){
 const pass=await db.prepare(`SELECT 'sports-view:'||d.view_id AS memberId,
 '體育訪客' AS username,d.valid_until AS expiresAt,'view_only' AS accessMode
 FROM sports_view_passes d WHERE d.token_hash=? AND d.valid_until>? AND ${currentGrant}`)
 .bind(digest,now,now).first();
 if(pass)return pass;
 return db.prepare(`SELECT 'sports:'||d.grant_id AS memberId,d.username_key AS username,
 d.session_until AS expiresAt FROM sports_login_devices d
 WHERE d.session_hash=? AND d.approved_at IS NOT NULL AND d.session_until>? AND d.valid_until>? AND ${currentGrant}`)
 .bind(digest,now,now,now).first();
}
