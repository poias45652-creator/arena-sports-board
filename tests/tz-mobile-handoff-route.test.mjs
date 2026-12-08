import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const encoded=value=>'data:text/javascript;base64,'+Buffer.from(value).toString('base64');
let code=ts.transpileModule(readFileSync('app/api/tz-handoff/route.ts','utf8'),{compilerOptions:{module:99,target:9}}).outputText;
const mock={
 '@/server/runtime':'export const env={TZ_BINDING_KEY:"synthetic-key"};',
 '@/db':'export const getRawDb=()=>({fixture:true});',
 '@/lib/tz-handoff':'export const tzHandoffConfig=()=>({enabled:true});export const handleTzHandoff=(...args)=>globalThis.mobileRouteHandler(...args);',
 '@/lib/turnstile-settings':'export const readTurnstileSettings=async()=>({enabled:true,fixture:true});',
 '@/lib/platform-access':'export const issueTableOnlySession=async()=>"synthetic-session";export const portalCookie=()=>"__Host-xz_portal=; Path=/; Max-Age=0; Secure";',
 '@/lib/arena-session':'export const viewerCookie=()=>"__Host-yj_viewer=; Path=/; Max-Age=0; Secure";',
};
for(const [name,source] of Object.entries(mock))code=code.replace(new RegExp(`(["'])${name}\\1`,'g'),JSON.stringify(encoded(source)));
const route=await import(encoded(code));

for(const [device,query] of [['desktop',''],['mobile','?mobile=1']])test(`successful ${device} start adds server time while retaining expiry, status and separate cookies`,async t=>{
 t.mock.timers.enable({apis:['Date'],now:1800000000000});
 const headers=new Headers({'Cache-Control':'private, no-store','X-Fixture':'unchanged'});
 headers.append('Set-Cookie','__Host-owner=one; Secure; HttpOnly; SameSite=Strict');
 headers.append('Set-Cookie','__Host-second=two; Secure; HttpOnly; SameSite=Strict');
 const payload={attemptId:'a'.repeat(64),pairSecret:'b'.repeat(64),expiresAt:Date.now()+180000};
 let delegated;
 globalThis.mobileRouteHandler=async(...args)=>{delegated=args;return Response.json(payload,{status:201,statusText:'Created',headers});};
 const request=new Request('https://site.test/api/tz-handoff'+query,{method:'POST',headers:{'Content-Type':'application/json'},body:'{"username":"fixture","turnstileToken":"fixture-captcha"}'});
 const response=await route.POST(request);
 assert.equal(delegated[0],request);assert.deepEqual(delegated[1],{fixture:true});
 assert.equal(delegated[2],'synthetic-key');assert.deepEqual(delegated[3],{enabled:true,fixture:true});
 assert.equal(typeof delegated[6],'function');
 assert.equal(response.status,201);assert.equal(response.statusText,'Created');
 assert.deepEqual(response.headers.getSetCookie(),headers.getSetCookie());
 assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('x-fixture'),'unchanged');
 assert.deepEqual(await response.json(),{...payload,serverNow:Date.now()});
 assert.deepEqual(payload,{attemptId:'a'.repeat(64),pairSecret:'b'.repeat(64),expiresAt:Date.now()+180000});
});

for(const [method,path,status] of [
 ['GET','/api/tz-handoff',200],['GET','/api/tz-handoff?mobile=1',200],['DELETE','/api/tz-handoff?mobile=1',200],
 ['POST','/api/tz-handoff?mobile=0',200],['POST','/api/tz-handoff?mobile=1&extra=1',200],
 ['POST','/api/tz-handoff/submit?mobile=1',200],['POST','/api/tz-handoff?mobile=1',403],
 ['POST','/api/tz-handoff?mobile=1',429],['POST','/api/tz-handoff?mobile=1',503],
 ['POST','/api/tz-handoff',403],['POST','/api/tz-handoff',429],['POST','/api/tz-handoff',503],
])test(`${method} ${path} status ${status} retains the original response without server time`,async()=>{
 const original=new Response('{"status":"fixture"}',{status,headers:{'Cache-Control':'private, no-store','Set-Cookie':'__Host-owner=unchanged; Secure'}});
 globalThis.mobileRouteHandler=async()=>original;
 const response=await route[method](new Request('https://site.test'+path,{method}));
 assert.equal(response,original);assert.equal(response.bodyUsed,false);
 assert.deepEqual(await response.json(),{status:'fixture'});
});

test('completion with mobile query retains the existing session cookie cleanup and never adds server time',async()=>{
 const original=Response.json({signedIn:true},{headers:{'Set-Cookie':'__Host-xz_portal=existing; Secure; HttpOnly'}});
 globalThis.mobileRouteHandler=async()=>original;
 const response=await route.POST(new Request('https://site.test/api/tz-handoff/complete?mobile=1',{method:'POST'}));
 assert.equal(response,original);assert.deepEqual(await response.json(),{signedIn:true});
 assert.ok(response.headers.getSetCookie().some(value=>value.includes('__Host-yj_viewer=;')));
 assert.ok(response.headers.getSetCookie().some(value=>value.includes('__Host-xz_portal=existing;')));
 assert.ok(response.headers.getSetCookie().every(value=>!value.includes('__Host-xz_portal=;')));
});
