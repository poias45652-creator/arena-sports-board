// Isolated fixture only; never preload this module on Render.
import './render-http-preload.mjs';
import pg from 'pg';
import {createHash} from 'node:crypto';
if(process.env.YJ_TZ_HANDOFF_HTTP_TEST!=='1')throw Error('Test-only fixture');
const pool=new pg.Pool(),expires=Date.now()+3600000;
for(const [id,name,token] of [['942','portal-http-user','c'],['943','portal-http-revoked','d']]){
 await pool.query('INSERT INTO tz_bindings(member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',['tz:'+id,id,name,'synthetic-device','synthetic-placeholder',expires,Date.now()]);
 await pool.query('INSERT INTO xz_portal_sessions(token_hash,member_id,expires_at) VALUES ($1,$2,$3)',[createHash('sha256').update(token.repeat(64)).digest('hex'),'tz:'+id,expires]);
}
const nativeFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
 if(url==='https://xingzhun-original-test.onrender.com/internal/member-access'){
  const body=JSON.parse(init?.body||'{}');
  if(init?.method!=='POST'||body.operation!=='check'||body.platform!==undefined)throw Error('Unexpected bridge fixture operation');
  return Response.json({allowed:body.username==='portal-http-user'},{status:body.username==='portal-http-user'?200:403});
 }
 if(['localhost','127.0.0.1'].includes(new URL(url).hostname))return nativeFetch(input,init);
 throw Error('External network is disabled in the handoff HTTP fixture');
};
