import assert from 'node:assert/strict';
import test from 'node:test';
import {moduleUrl} from './profile-loader.mjs';

const {verifyTzProfileToken}=await import(moduleUrl('lib/tz-profile-auth.ts'));
const NOW=1800000000000;
const URL='https://www.tz6868.com/api/v1/user';
const segment=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const token=(claims={},header={alg:'HS256',typ:'JWT'})=>`${segment(header)}.${segment({username:'member1',raw_user_id:42,exp:NOW/1000+3600,...claims})}.c3ludGhldGljLXNpZ25hdHVyZQ`;
const profile=(data={},options={})=>Response.json({code:200,data:{user_primary_account:'member1',user_id:'different-profile-id',...data}},options);
const expectedFailure=(code)=>({ok:false,code});

function source(response){
 const calls=[];
 return {calls,fetcher:async(url,options)=>{calls.push({url,...options});return typeof response==='function'?response():response;}};
}

test('official profile authenticates the exact token and retains its login ID, not the unrelated profile ID',async()=>{
 const bearer=token();
 const s=source(profile({user_primary_account:'Member1'}));
 const result=await verifyTzProfileToken(bearer,' MEMBER1 ',s.fetcher,NOW);
 assert.deepEqual(result,{ok:true,identity:{username:'Member1',userId:'42',token:bearer,expiresAt:NOW+3600000}});
 assert.equal(s.calls.length,1);
 const request=s.calls[0];
 assert.equal(request.url,URL);
 assert.equal(request.method,'GET');
 assert.deepEqual(request.headers,{Accept:'application/json',Authorization:'Bearer '+bearer});
 assert.equal(request.credentials,'omit');
 assert.equal(request.redirect,'error');
 assert.equal(request.cache,'no-store');
 assert.ok(request.signal instanceof AbortSignal);
 assert.equal(request.body,undefined);
});

test('only canonical safe login IDs are accepted before calling the source',async()=>{
 for(const raw_user_id of [true,-1,1.5,Number.MAX_SAFE_INTEGER+1,'01','-1','9007199254740992','','a'.repeat(129),{},null]){
  const s=source(profile());
  assert.deepEqual(await verifyTzProfileToken(token({raw_user_id}),'member1',s.fetcher,NOW),expectedFailure('invalid_token'));
  assert.equal(s.calls.length,0);
 }
 const s=source(profile());
 const result=await verifyTzProfileToken(token({raw_user_id:'42'}),'member1',s.fetcher,NOW);
 assert.equal(result.ok,true);
 assert.equal(result.identity.userId,'42');
});

test('malformed, oversized, unsigned, or unbound input never makes a network request',async()=>{
 const cases=[
  [null,'member1'],['not-a-token','member1'],['a'.repeat(3001),'member1'],
  [token({}, {alg:'none'}),'member1'],[token({}, {}),'member1'],
  [token({username:''}),'member1'],[token({username:'member\u0000name'}),'member1'],
  [token(),''],[token(),'a'.repeat(129)],[token(),null],
  [`${segment({alg:'HS256'})}.bm90LWpzb24.c2lnbmF0dXJl`,'member1']
 ];
 for(const [bearer,username] of cases){
  const s=source(profile());
  assert.deepEqual(await verifyTzProfileToken(bearer,username,s.fetcher,NOW),expectedFailure('invalid_token'));
  assert.equal(s.calls.length,0);
 }
 const s=source(profile());
 assert.deepEqual(await verifyTzProfileToken(token({username:'another'}),'member1',s.fetcher,NOW),expectedFailure('account_mismatch'));
 assert.equal(s.calls.length,0);
});

test('expired or insufficiently fresh tokens fail locally, including invalid expiry encodings',async()=>{
 for(const exp of [NOW/1000-1,NOW/1000,NOW/1000+30]){
  const s=source(profile());
  assert.deepEqual(await verifyTzProfileToken(token({exp}),'member1',s.fetcher,NOW),expectedFailure('expired_token'));
  assert.equal(s.calls.length,0);
 }
 for(const exp of ['1800003600',1.2,true,null,Number.MAX_SAFE_INTEGER]){
  const s=source(profile());
  assert.deepEqual(await verifyTzProfileToken(token({exp}),'member1',s.fetcher,NOW),expectedFailure('invalid_token'));
  assert.equal(s.calls.length,0);
 }
});

test('decodable claims are never returned when the exact token is rejected upstream',async()=>{
 const bearer=token();
 for(const status of [401,403,302]){
  const s=source(new Response(null,{status}));
  const result=await verifyTzProfileToken(bearer,'member1',s.fetcher,NOW);
  assert.deepEqual(result,expectedFailure('source_rejected'));
  assert.equal(s.calls.length,1);
  assert.equal(JSON.stringify(result).includes(bearer),false);
 }
 const s=source(Response.json({code:401,data:{user_primary_account:'member1'}}));
 assert.deepEqual(await verifyTzProfileToken(bearer,'member1',s.fetcher,NOW),expectedFailure('source_rejected'));
});

test('a challenge cannot pass even when its body resembles a successful profile',async()=>{
 const s=source(profile({}, {headers:{'cf-mitigated':'challenge'}}));
 assert.deepEqual(await verifyTzProfileToken(token(),'member1',s.fetcher,NOW),expectedFailure('source_verification_required'));
 assert.equal(s.calls.length,1);
});

test('the verified official account must agree with the token and expected account',async()=>{
 const s=source(profile({user_primary_account:'other-member'}));
 assert.deepEqual(await verifyTzProfileToken(token(),'member1',s.fetcher,NOW),expectedFailure('account_mismatch'));
 assert.equal(s.calls.length,1);
 for(const value of ['',null,42,'a'.repeat(129),'member\u0001name']){
  const f=source(profile({user_primary_account:value}));
  assert.deepEqual(await verifyTzProfileToken(token(),'member1',f.fetcher,NOW),expectedFailure('source_invalid_response'));
 }
});

test('source failures and rate limits are bounded, sanitized, and never retried',async()=>{
 for(const [status,code] of [[429,'source_rate_limited'],[500,'source_unavailable'],[204,'source_unavailable']]){
  const s=source(new Response(null,{status}));
  assert.deepEqual(await verifyTzProfileToken(token(),'member1',s.fetcher,NOW),expectedFailure(code));
  assert.equal(s.calls.length,1);
 }
 const bearer=token();let calls=0;
 const result=await verifyTzProfileToken(bearer,'member1',async()=>{calls++;throw Error('sensitive '+bearer);},NOW);
 assert.deepEqual(result,expectedFailure('source_unavailable'));
 assert.equal(calls,1);
 assert.equal(JSON.stringify(result).includes(bearer),false);
});

test('redirected responses and responses from an unexpected URL cannot authenticate a user',async()=>{
 for(const properties of [{redirected:true},{url:'https://other.example/api/v1/user'}]){
  const response=profile();
  for(const [name,value] of Object.entries(properties))Object.defineProperty(response,name,{value});
  const s=source(response);
  assert.deepEqual(await verifyTzProfileToken(token(),'member1',s.fetcher,NOW),expectedFailure('source_rejected'));
  assert.equal(s.calls.length,1);
 }
});

test('non-JSON, invalid JSON, missing identity, and oversized declared bodies fail closed',async()=>{
 const responses=[
  new Response('<html>challenge</html>',{headers:{'content-type':'text/html'}}),
  new Response('{',{headers:{'content-type':'application/json'}}),
  Response.json([]),Response.json({code:200,data:{}}),
  profile({}, {headers:{'content-length':String(128*1024+1)}}),
  profile({}, {headers:{'content-length':'unknown'}})
 ];
 for(const response of responses){
  const s=source(response);
  assert.deepEqual(await verifyTzProfileToken(token(),'member1',s.fetcher,NOW),expectedFailure('source_invalid_response'));
 }
});

test('streamed bytes are limited and the body is cancelled without returning its contents',async()=>{
 let cancelled=false;
 const body=new ReadableStream({
  start(controller){controller.enqueue(new Uint8Array(128*1024));controller.enqueue(new Uint8Array(1));},
  cancel(){cancelled=true;}
 });
 const s=source(new Response(body,{headers:{'content-type':'application/json'}}));
 assert.deepEqual(await verifyTzProfileToken(token(),'member1',s.fetcher,NOW),expectedFailure('source_invalid_response'));
 assert.equal(cancelled,true);
});

test('ten-second deadline applies even when the fetch implementation ignores abort',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 try{
  let signal;
  const pending=verifyTzProfileToken(token(),'member1',async(_url,options)=>{signal=options.signal;return new Promise(()=>{});},NOW);
  t.mock.timers.tick(10000);
  assert.deepEqual(await pending,expectedFailure('source_timeout'));
  assert.equal(signal.aborted,true);
 }finally{t.mock.timers.reset();}
});

test('ten-second deadline also cancels an upstream body that stalls after its headers',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 try{
  let cancelled=false;
  const body=new ReadableStream({cancel(){cancelled=true;}});
  const s=source(new Response(body,{headers:{'content-type':'application/json'}}));
  const pending=verifyTzProfileToken(token(),'member1',s.fetcher,NOW);
  await Promise.resolve();await Promise.resolve();
  t.mock.timers.tick(10000);
  assert.deepEqual(await pending,expectedFailure('source_timeout'));
  assert.equal(cancelled,true);
 }finally{t.mock.timers.reset();}
});
