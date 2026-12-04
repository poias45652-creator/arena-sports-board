import assert from 'node:assert/strict';
const origin=process.env.RENDER_SMOKE_ORIGIN;
if(!origin||!['localhost','127.0.0.1'].includes(new URL(origin).hostname))throw Error('Smoke must target the local fixture');
const portal='__Host-xz_portal='+'c'.repeat(64),revoked='__Host-xz_portal='+'d'.repeat(64);
let checks=0;
async function request(path,status,options={}){
 const response=await fetch(origin+path,{redirect:'manual',...options});
 assert.equal(response.status,status,`${path}: unexpected HTTP status`);checks++;return response;
}
const headers={origin,'sec-fetch-site':'same-origin',cookie:portal};
const session=await request('/api/tz-handoff/session',200,{headers});
assert.deepEqual(await session.json(),{signedIn:true,username:'portal-http-user',memberId:'tz:942',source:'tz',testOnly:false});
assert.equal(session.headers.get('set-cookie'),null);
assert.equal(session.headers.get('access-control-allow-origin'),null);
assert.equal(session.headers.get('cache-control'),'private, no-store');
const normal=await request('/api/session',200,{headers});assert.equal((await normal.json()).signedIn,false);
await request('/api/baseball',401,{headers});
await request('/api/tz-handoff/session',401,{headers:{origin,'sec-fetch-site':'same-origin'}});
await request('/api/tz-handoff/session',401,{headers:{...headers,cookie:revoked}});
await request('/api/tz-handoff/session',403,{headers:{...headers,origin:'https://attacker.test','sec-fetch-site':'cross-site'}});
await request('/api/tz-handoff/session',401,{method:'POST',headers});
await request('/api/tz-handoff/session/other',401,{headers});
console.log(`${checks} handoff HTTP checks passed: portal-only identity reaches its own authorization handler without sports access.`);
