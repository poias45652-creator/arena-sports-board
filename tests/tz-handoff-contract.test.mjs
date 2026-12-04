import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {moduleUrl} from './profile-loader.mjs';

process.env.APP_ORIGIN='https://site.test';
const {gateRequest}=await import(moduleUrl('server/request-gate.ts'));
const {VIEWER_COOKIE}=await import(moduleUrl('lib/arena-session.ts'));
const db={prepare(){return {bind(){return this},async first(){return null}}}};

test('handoff gate exposes only the exact public login methods and paths',async()=>{
 for(const [path,methods] of [
  ['/api/tz-handoff',['GET','POST','DELETE']],
  ['/api/tz-handoff/submit',['POST','OPTIONS']],
  ['/api/tz-handoff/complete',['POST']],
  ['/api/tz-handoff/session',['GET']]
 ]){
  for(const method of methods){
   for(const cookie of ['',VIEWER_COOKIE+'=expired-fixture']){
    assert.equal(await gateRequest(new Request('https://site.test'+path,{method,headers:{cookie}}),db),null);
   }
  }
 }
 for(const [path,method] of [
  ['/api/tz-handoff','PATCH'],['/api/tz-handoff','OPTIONS'],
  ['/api/tz-handoff/submit','GET'],['/api/tz-handoff/complete','GET'],
  ...['POST','PUT','PATCH','DELETE','OPTIONS','HEAD'].map(method=>['/api/tz-handoff/session',method]),
  ['/api/tz-handoff/session/extra','GET'],['/api/tz-handoff/session-other','GET'],
  ['/api/tz-handoff/submit/extra','POST'],['/api/tz-handoff-other','POST'],
  ['/api/admin/accounts','POST']
 ])assert.equal((await gateRequest(new Request('https://site.test'+path,{method}),db)).status,401);
});

const encoded=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
let code=ts.transpileModule(readFileSync('app/api/tz-handoff/route.ts','utf8'),{compilerOptions:{module:99,target:9}}).outputText;
const mock={
 '@/server/runtime':'export const env={TZ_BINDING_KEY:"private-test-key"};',
 '@/db':'export const getRawDb=()=>({fixture:true});',
 '@/lib/tz-handoff':`export const tzHandoffConfig=()=>({enabled:true}); export const handleTzHandoff=(...args)=>globalThis.handoffRouteHandler(...args);`,
 '@/lib/turnstile-settings':'export const readTurnstileSettings=async()=>({enabled:false});',
 '@/lib/platform-access':'export const issueTableOnlySession=async()=>"table"; export const portalCookie=()=>"__Host-xz_portal=; Path=/; Max-Age=0; Secure";',
 '@/lib/arena-session':'export const viewerCookie=()=>"__Host-yj_viewer=; Path=/; Max-Age=0; Secure";'
};
for(const [name,source] of Object.entries(mock))code=code.replace(new RegExp(`(["'])${name}\\1`,'g'),JSON.stringify(encoded(source)));
const route=await import(encoded(code));

test('only successful completion clears obsolete viewer and portal cookies',async()=>{
 globalThis.handoffRouteHandler=async()=>Response.json({status:'ready'});
 const submitted=await route.POST(new Request('https://site.test/api/tz-handoff/submit',{method:'POST'}));
 assert.equal(submitted.headers.get('set-cookie'),null);
 const complete=await route.POST(new Request('https://site.test/api/tz-handoff/complete',{method:'POST'}));
 assert.match(complete.headers.get('set-cookie'),/__Host-yj_viewer=;/);
 assert.match(complete.headers.get('set-cookie'),/__Host-xz_portal=;/);
 globalThis.handoffRouteHandler=async()=>Response.json({error:'rejected'},{status:403});
 const failed=await route.POST(new Request('https://site.test/api/tz-handoff/complete',{method:'POST'}));
 assert.equal(failed.headers.get('set-cookie'),null);
});

test('a newly issued baccarat portal cookie is preserved on completion',async()=>{
 globalThis.handoffRouteHandler=async()=>Response.json({signedIn:true},{headers:{'Set-Cookie':'__Host-xz_portal=issued-fixture; Secure; HttpOnly'}});
 const response=await route.POST(new Request('https://site.test/api/tz-handoff/complete',{method:'POST'}));
 assert.match(response.headers.get('set-cookie'),/__Host-xz_portal=issued-fixture/);
 assert.doesNotMatch(response.headers.get('set-cookie'),/__Host-xz_portal=;/);
});

test('route wrapper masks unexpected internal failures',async()=>{
 globalThis.handoffRouteHandler=async()=>{throw Error('private-test-key')};
 const response=await route.GET(new Request('https://site.test/api/tz-handoff'));
 assert.equal(response.status,503);
 assert.doesNotMatch(await response.text(),/private-test-key/);
});
