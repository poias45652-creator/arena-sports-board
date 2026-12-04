import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {moduleUrl} from './profile-loader.mjs';

process.env.APP_ORIGIN='https://site.test';
const {handleTzHandoff,tzHandoffConfig}=await import(moduleUrl('lib/tz-handoff.ts'));
const {hash}=await import(moduleUrl('lib/arena-session.ts'));
const config=tzHandoffConfig({TZ_HANDOFF_LOGIN_ENABLED:'true',APP_ORIGIN:'https://site.test'});
const secret=Buffer.alloc(32,21).toString('base64');
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt=()=>encode({alg:'HS256',typ:'JWT'})+'.'+encode({raw_user_id:123,username:'member1',exp:Math.floor(Date.now()/1000)+7200})+'.c3ludGhldGljLXNpZ25hdHVyZQ';

function fixture({tableOnlySession}={}){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON');
 for(const name of ['0002_empty_spot','0003_steady_professor_monster','0004_magical_dagger','0005_smiling_wolverine','0006_wide_nightcrawler','0013_account_login_activity','0014_account_notes_preapprovals']){
  sql.exec(readFileSync('drizzle/'+name+'.sql','utf8'));
 }
 sql.exec('CREATE TABLE xz_portal_sessions(token_hash TEXT PRIMARY KEY,member_id TEXT NOT NULL,expires_at INTEGER NOT NULL)');
 sql.prepare('INSERT INTO account_access VALUES (?,?,?,?)').run('tz:123',1,null,Date.now());
 sql.prepare('INSERT INTO tz_bindings(member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at) VALUES(?,?,?,?,?,?,?)')
  .run('tz:123','123','member1','original-device','old-encrypted-fixture',Date.now()+7200000,1);
 const db={
  prepare(query){
   const statement=sql.prepare(query);let values=[];
   return {bind(...args){values=args;return this},async first(){return statement.get(...values)||null},async run(){return statement.run(...values)}};
  },
  async batch(statements){
   sql.exec('BEGIN');
   try{const results=[];for(const statement of statements)results.push(await statement.run());sql.exec('COMMIT');return results;}
   catch(error){sql.exec('ROLLBACK');throw error;}
  }
 };
 const request=(method,action='',data={})=>new Request('https://site.test/api/tz-handoff'+action,{
  method,headers:{Origin:action==='/submit'?'https://www.tz6868.com':'https://site.test','Content-Type':'application/json',
   ...(data.cookie?{Cookie:data.cookie}:{}),...(data.attemptId?{'X-TZ-Login-Attempt':data.attemptId}:{})},
  ...(data.body===undefined?{}:{body:JSON.stringify(data.body)})
 });
 const run=request=>handleTzHandoff(request,db,secret,{enabled:false},config,
  async()=>Response.json({code:200,data:{user_primary_account:'member1'}}),tableOnlySession);
 const ready=async()=>{
  const started=await run(request('POST','',{body:{username:'member1',portal:!!tableOnlySession}}));
  assert.equal(started.status,200);
  const attempt={...await started.json(),cookie:started.headers.get('set-cookie').split(';')[0]};
  const submitted=await run(request('POST','/submit',{body:{attemptId:attempt.attemptId,pairSecret:attempt.pairSecret,token:jwt()}}));
  assert.equal(submitted.status,200);
  return attempt;
 };
 const rows=()=>sql.prepare('SELECT * FROM tz_bindings ORDER BY member_id').all();
 const grants=()=>sql.prepare('SELECT * FROM account_access ORDER BY member_id').all();
 const sessionCount=()=>sql.prepare('SELECT count(*) AS n FROM arena_sessions').get().n;
 const complete=attempt=>run(request('POST','/complete',{...attempt,body:{}}));
 return {sql,db,ready,rows,grants,sessionCount,complete};
}

// Simulate another already-authorized request committing a binding change at an
// actual statement boundary. The handoff cannot rely on its earlier SELECT.
function interruptBefore(f,pattern,mutation){
 const original=f.db.prepare.bind(f.db);let happened=false,after;
 f.db.prepare=query=>{
  if(!happened&&pattern.test(query)){
   happened=true;mutation();after=f.rows();
  }
  return original(query);
 };
 return {get happened(){return happened},get rows(){return after}};
}

for(const change of [
 {label:'source ID and account',id:'456',name:'other-member'},
 {label:'account name on the same source ID',id:'123',name:'other-member'}
]){
 test('handoff atomically rejects a concurrently changed '+change.label,async()=>{
  const f=fixture();
  try{
   const attempt=await f.ready(),grants=f.grants();
   const race=interruptBefore(f,/INSERT\s+INTO\s+tz_bindings/i,()=>{
    f.sql.prepare('UPDATE tz_bindings SET source_user_id=?,username=?,encrypted_token=?,verified_at=? WHERE member_id=?')
     .run(change.id,change.name,'rebound-encrypted-fixture',Date.now(),'tz:123');
   });
   const response=await f.complete(attempt);
   assert.equal(race.happened,true);
   assert.equal(response.status,409);
   assert.equal((await response.json()).code,'identity_conflict');
   assert.equal(f.sessionCount(),0);
   assert.deepEqual(f.rows(),race.rows,'a failed handoff must not overwrite the concurrent binding');
   assert.deepEqual(f.grants(),grants);
  }finally{f.sql.close();}
 });
}

test('handoff rejects a second member assigned the same name after its early conflict check',async()=>{
 const f=fixture();
 try{
  const attempt=await f.ready(),grants=f.grants();
  const race=interruptBefore(f,/INSERT\s+INTO\s+tz_bindings/i,()=>{
   f.sql.prepare('INSERT INTO tz_bindings(member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at) VALUES(?,?,?,?,?,?,?)')
    .run('tz:456','456','member1','another-device','another-encrypted-fixture',Date.now()+7200000,Date.now());
  });
  const response=await f.complete(attempt);
  assert.equal(race.happened,true);
  assert.equal(response.status,409);
  assert.equal((await response.json()).code,'identity_conflict');
  assert.equal(f.sessionCount(),0);
  assert.deepEqual(f.rows(),race.rows);
  assert.deepEqual(f.grants(),grants);
 }finally{f.sql.close();}
});

test('handoff cannot issue a session if its verified binding is replaced before session creation',async()=>{
 const f=fixture();
 try{
  const attempt=await f.ready(),grants=f.grants();
  const race=interruptBefore(f,/INSERT\s+INTO\s+arena_sessions/i,()=>{
   f.sql.prepare('UPDATE tz_bindings SET source_user_id=?,username=?,encrypted_token=?,verified_at=? WHERE member_id=?')
    .run('456','other-member','newer-encrypted-fixture',Date.now()+1,'tz:123');
  });
  const response=await f.complete(attempt);
  assert.equal(race.happened,true);
  assert.ok(response.status===403||response.status===409);
  assert.equal(f.sessionCount(),0);
  assert.deepEqual(f.rows(),race.rows);
  assert.deepEqual(f.grants(),grants);
 }finally{f.sql.close();}
});

test('handoff revokes only its new portal session when a callback races with rebinding',async()=>{
 const issued='c'.repeat(64),old='d'.repeat(64);
 const issuedHash=await hash(issued),oldHash=await hash(old);
 const f=fixture({tableOnlySession:async(member,_username,expiry)=>{
  f.sql.prepare('UPDATE tz_bindings SET source_user_id=?,username=?,encrypted_token=?,verified_at=? WHERE member_id=?')
   .run('456','other-member','callback-rebound-fixture',Date.now()+1,member);
  f.sql.prepare('INSERT INTO xz_portal_sessions VALUES(?,?,?)').run(issuedHash,member,expiry);
  return '__Host-xz_portal='+issued+'; Path=/; HttpOnly; Secure; SameSite=Lax';
 }});
 try{
  f.sql.prepare('DELETE FROM account_access').run();
  f.sql.prepare('INSERT INTO xz_portal_sessions VALUES(?,?,?)').run(oldHash,'tz:123',Date.now()+7200000);
  const attempt=await f.ready();
  const response=await f.complete(attempt);
  assert.equal(response.status,409);
  assert.equal((await response.json()).code,'identity_conflict');
  assert.equal(f.sessionCount(),0);
  assert.equal(f.sql.prepare('SELECT * FROM xz_portal_sessions WHERE token_hash=?').get(issuedHash),undefined);
  assert.ok(f.sql.prepare('SELECT * FROM xz_portal_sessions WHERE token_hash=?').get(oldHash),'an unrelated existing portal must be preserved');
  assert.equal((response.headers.get('set-cookie')||'').includes(issued),false);
 }finally{f.sql.close();}
});
