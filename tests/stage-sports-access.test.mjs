import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';

const route = new URL('../app/internal/stage-sports-access/route.ts', import.meta.url).href;
const db = new DatabaseSync(':memory:');
let queryCount = 0;
let dbOffline = false;
globalThis.__stageSportsAccessTestDb = {
  prepare(sql) {
    assert.match(sql.trim(), /^SELECT\s/i);
    return {bind: (...values) => ({first: async () => {
      queryCount++;
      if (dbOffline) throw Error('Test database offline');
      return db.prepare(sql).get(...values);
    }})};
  }
};

// Keep the real route and its SQL. Use only a local database and mock the names
// reserved to other identity providers so this test never depends on real users.
const modules = new Map([
  ['@/db', 'export const getRawDb=()=>globalThis.__stageSportsAccessTestDb;'],
  ['@/lib/arena-session', "export const OFA_MEMBER_USERNAMES=['fixture-ofa'];export const VIEWER_USERNAME='fixture-viewer';"]
]);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === route && modules.has(specifier))
      return {url: 'data:text/javascript,' + encodeURIComponent(modules.get(specifier)), shortCircuit: true};
    return next(specifier, context);
  }
});
const {POST} = await import(route);
hooks.deregister();

const key = randomBytes(32).toString('hex');
const expiry = Date.now() + 600_000;
db.exec(`
  CREATE TABLE tz_bindings(member_id TEXT PRIMARY KEY,source_user_id TEXT,username TEXT);
  CREATE TABLE account_access(member_id TEXT PRIMARY KEY,enabled INTEGER,expires_at INTEGER);
  CREATE TABLE account_preapprovals(username_key TEXT PRIMARY KEY,enabled INTEGER,expires_at INTEGER,claimed_member_id TEXT);
`);
for (const id of [1, 2, 3, 4, 6, 8]) {
  db.prepare('INSERT INTO tz_bindings VALUES(?,?,?)').run('tz:'+id, String(id), 'Member'+id);
}
for (const row of [['tz:1',1,null],['tz:2',1,expiry],['tz:3',0,null],['tz:4',1,10],['tz:5',1,null]])
  db.prepare('INSERT INTO account_access VALUES(?,?,?)').run(...row);
for (const row of [['member3',1,null,null],['member6',1,expiry,null],['member7',0,null,null],
                   ['member8',1,10,null],['member9',1,null,'tz:300']])
  db.prepare('INSERT INTO account_preapprovals VALUES(?,?,?,?)').run(...row);
db.exec('PRAGMA query_only=ON');

function post(body, overrides = {}) {
  return POST(new Request('https://sports.invalid/internal/stage-sports-access', {
    method:'POST',
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...overrides},
    body:typeof body === 'string' ? body : JSON.stringify(body)
  }));
}
test('limited sports membership lookup', async () => {
  const previous = process.env.XZ_STAGE_SPORTS_ACCESS_KEY;
  process.env.XZ_STAGE_SPORTS_ACCESS_KEY = key;
  const subject = (id, username = 'member'+id) => ({memberId:'tz:'+id,username});
  const check = async (response, status, data) => {
    assert.equal(response.status,status);
    assert.match(response.headers.get('Cache-Control'),/no-store/);
    assert.equal(response.headers.get('Set-Cookie'),null);
    assert.deepEqual(await response.json(),data);
  };
  try {
    for (const auth of ['', 'Bearer '+key.slice(0,-2), 'Bearer '+randomBytes(32).toString('hex')])
      await check(await post(subject(1),{Authorization:auth}),401,{error:'unauthorized'});
    for (const body of [{},'bad','x'.repeat(2100),{...subject(1),role:'admin'},subject('01'),
                        {memberId:'ofa:3',username:'member3'}, subject('9007199254740992'),subject(1,' ')])
      await check(await post(body),400,{error:'invalid_request'});
    await check(await post(subject(1),{'Content-Type':'text/plain'}),400,{error:'invalid_request'});
    for (const name of ['FIXTURE-OFA','Fixture-Viewer'])
      await check(await post(subject(1,name)),200,{allowed:false,reason:'identity_mismatch'});
    assert.equal(queryCount,0);
    await check(await post(subject(1,'MEMBER1')),200,{allowed:true,expiresAt:null});
    await check(await post(subject(2)),200,{allowed:true,expiresAt:expiry});
    for (const [who,reason] of [
      [subject(1,'alternate'),'identity_mismatch'],[subject(3),'disabled'],[subject(4),'expired'],
      [subject(5),'identity_mismatch'],[subject(6),'activation_required'],[subject(7),'disabled'],
      [subject(8),'expired'],[subject(9),'identity_mismatch'],[subject(10),'not_granted']
    ]) await check(await post(who),200,{allowed:false,reason});
    const queries = queryCount;
    process.env.XZ_STAGE_SPORTS_ACCESS_KEY = 'short';
    await check(await post(subject(1)),503,{error:'unavailable'});
    assert.equal(queryCount,queries);
    process.env.XZ_STAGE_SPORTS_ACCESS_KEY = key;
    dbOffline = true;
    await check(await post(subject(1)),503,{error:'unavailable'});
  } finally {
    if(previous === undefined) delete process.env.XZ_STAGE_SPORTS_ACCESS_KEY;
    else process.env.XZ_STAGE_SPORTS_ACCESS_KEY = previous;
    delete globalThis.__stageSportsAccessTestDb;
    db.close();
  }
});
