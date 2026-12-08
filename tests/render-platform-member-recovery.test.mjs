import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync('app/platforms/route.ts', 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText;
const member = '會員甲';
const header = 'X-XZ-Current-Member-Matches';

function picker({signedIn = true, sports = false, table = false} = {}) {
  const modules = {
    '@/db': {getRawDb: () => ({})},
    '@/lib/platform-access': {
      platformIdentity: () => signedIn ? {username: member, sports, canCheckTable: true} : null,
      tableAccess: () => {
        if (table === 'unavailable') throw new Error('isolated test outage');
        return {allowed: table};
      },
    },
    '@/app/admin-access': {isSiteAdmin: () => false},
    '@/lib/admin-navigation': {adminHome: '/admin'},
    '@/lib/tz-platform-arrival': {pickerArrivalProof: () => ''},
    './template': {pickerHtml: '<select>PLATFORM_OPTIONS</select>'},
  };
  const exports = {};
  new Function('exports', 'require', code)(exports, id => {
    assert.ok(Object.hasOwn(modules, id), 'unexpected dependency ' + id);
    return modules[id];
  });
  return (method, account) => exports.GET(new Request('https://first-party.test/platforms', {
    method, headers: account === undefined ? {} : {'X-XZ-Current-Member': encodeURIComponent(account)},
  }));
}

test('the member match header confirms only the same signed-in account with a current platform grant', async () => {
  for (const [description, identity, account, status] of [
    ['sports member', {sports: true}, member, 200],
    ['table-only member', {table: true}, member, 200],
    ['sports grant despite table outage', {sports: true, table: 'unavailable'}, member, 200],
    ['signed out', {signedIn: false}, member, 303],
    ['other account on same browser', {sports: true}, '會員乙', 403],
    ['all grants revoked', {table: false}, member, 403],
    ['table grant unconfirmed', {table: 'unavailable'}, member, 503],
  ]) {
    const response = await picker(identity)('HEAD', account);
    assert.equal(response.status, status, description);
    assert.equal(response.headers.get(header), status === 200 ? '1' : null, description);
    assert.match(response.headers.get('cache-control'), /no-store/, description);
    if (status === 200) assert.equal(await response.text(), '', description);
  }
});

test('ordinary selector requests retain their login redirect and member page, without the match header', async () => {
  for (const method of ['HEAD', 'GET']) {
    const anonymous = await picker({signedIn: false})(method);
    assert.equal(anonymous.status, 303);
    assert.equal(anonymous.headers.get('location'), '/login?portal=1');
    const response = await picker({sports: true})(method);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get(header), null);
    if (method === 'GET') assert.match(await response.text(), /<option value="SPORTS"[^>]* selected>/);
  }
  const ordinaryGet = await picker({sports: true})('GET', '會員乙');
  assert.equal(ordinaryGet.status, 200);
  assert.equal(ordinaryGet.headers.get(header), null);
});
