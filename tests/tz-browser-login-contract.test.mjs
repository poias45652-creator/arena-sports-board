import assert from 'node:assert/strict';
import test from 'node:test';
import {moduleUrl} from './profile-loader.mjs';

process.env.APP_ORIGIN='https://site.test';
const {handleTzBrowserLogin}=await import(moduleUrl('lib/tz-browser-login.ts'));
const {credentialKey,decryptToken}=await import(moduleUrl('lib/tz-credentials.ts'));
const secret=Buffer.alloc(32,7).toString('base64');
const config={baseUrl:'https://relay.onrender.com',key:'k'.repeat(64),enabled:true};
const id='a'.repeat(48),viewToken='b'.repeat(64);

function request(){return new Request('https://site.test/api/tz-browser-login',{
 method:'POST',headers:{origin:'https://site.test','Content-Type':'application/json'},
 body:JSON.stringify({username:'test-user'})
});}

function fixture({onStart=()=>({}),bindingSecret=secret,deleteFails=false}={}){
 const calls=[];let startBody;
 const db={prepare(){return {bind(){return this},async first(){return {member_id:'allowed'}}}}};
 const fetcher=async(url,options={})=>{
  calls.push({url,...options});
  if(url===config.baseUrl+'/sessions'&&options.method==='POST'){
   startBody=JSON.parse(options.body);
   const overrides=onStart();
   return Response.json({id,viewToken,expiresAt:Date.now()+180000,...overrides});
  }
  if(url===config.baseUrl+'/sessions/'+id&&options.method==='DELETE'){
   if(deleteFails)throw Error('relay unavailable '+config.key);
   return Response.json({cancelled:true});
  }
  throw Error('unexpected relay request');
 };
 return {calls,get startBody(){return startBody},run:()=>handleTzBrowserLogin(request(),db,bindingSecret,{enabled:false},config,fetcher)};
}

function assertCleanup(f){
 assert.equal(f.calls.length,2);
 const cancelled=f.calls[1];
 assert.equal(cancelled.method,'DELETE');
 assert.equal(cancelled.url,config.baseUrl+'/sessions/'+id);
 assert.equal(cancelled.headers.Authorization,'Bearer '+config.key);
 assert.equal(cancelled.headers['X-Exchange-Secret'],f.startBody.exchangeSecret);
 assert.match(f.startBody.exchangeSecret,/^[a-f0-9]{64}$/);
 assert.equal(cancelled.redirect,'error');
}

async function assertClosed(response,f){
 assert.equal(response.status,503);
 assert.match(response.headers.get('set-cookie'),/^__Host-xz_tzlogin=; Path=\/; Max-Age=0;/);
 const body=await response.text();
 assert.doesNotMatch(body,/viewUrl|attemptId|exchangeSecret/);
 assert.equal(body.includes(f.startBody.exchangeSecret),false);
 assert.equal(body.includes(config.key),false);
}

test('a relay cold start may take more than five seconds without rejecting its fresh session',async()=>{
 const actualNow=Date.now;let now=1800000000000;
 Date.now=()=>now;
 try{
  const f=fixture({onStart(){now+=12000;return {}}});
  const response=await f.run();
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.expiresAt,now+180000);
  assert.equal(body.viewUrl,config.baseUrl+'/s/'+id+'#'+viewToken);
  assert.equal(f.calls.length,1);
  const setCookie=response.headers.get('set-cookie');
  assert.match(setCookie,/Max-Age=180; HttpOnly; Secure; SameSite=Strict/);
  const sealed=setCookie.split(';')[0].slice('__Host-xz_tzlogin='.length);
  const attempt=JSON.parse(await decryptToken(sealed,'tz-browser-attempt-v1',await credentialKey(secret)));
  assert.equal(attempt.expiresAt,body.expiresAt);
  assert.equal(attempt.exchangeSecret,f.startBody.exchangeSecret);
 }finally{Date.now=actualNow;}
});

test('a known relay session is cancelled when the returned view token or expiry violates the contract',async()=>{
 for(const onStart of [()=>({viewToken:'invalid'}),()=>({expiresAt:Date.now()+190000}),()=>({expiresAt:Date.now()+1000})]){
  const f=fixture({onStart});
  const response=await f.run();
  assertCleanup(f);
  await assertClosed(response,f);
 }
});

test('a relay session is cancelled if sealing the HttpOnly attempt cookie fails',async()=>{
 const f=fixture({bindingSecret:Buffer.alloc(16,7).toString('base64')});
 const response=await f.run();
 assertCleanup(f);
 await assertClosed(response,f);
});

test('best-effort cancellation failure still closes the attempt without exposing relay secrets',async()=>{
 const f=fixture({onStart:()=>({viewToken:'invalid'}),deleteFails:true});
 const response=await f.run();
 assertCleanup(f);
 await assertClosed(response,f);
});
