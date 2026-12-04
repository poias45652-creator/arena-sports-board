import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['app/login/tz-mobile-bookmark-copy.ts'],bundle:true,write:false,platform:'node',format:'esm',target:'node24',logLevel:'silent'});
const {mobileBookmarkCopyUrl,copyMobileBookmark}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const original='javascript:'+encodeURIComponent('void (()=>{let _test="*";return _test;})()');

test('mobile copy preserves the executable bookmark through rich text without literal underscore or asterisk',()=>{
  const value=mobileBookmarkCopyUrl(original);
  assert.ok(value.startsWith('javascript:'));assert.doesNotMatch(value,/[_*]/);
  assert.equal(decodeURIComponent(value),decodeURIComponent(original));
  assert.doesNotThrow(()=>new vm.Script(decodeURIComponent(value.slice(11))));
  assert.equal(mobileBookmarkCopyUrl(value),value);
  assert.equal(mobileBookmarkCopyUrl('https://example.com'),'');
});

test('copy completion is reported only after the full clipboard write resolves',async()=>{
  const value=mobileBookmarkCopyUrl(original);let resolve,completed=false,received;
  const pending=copyMobileBookmark(value,{writeText(text){received=text;return new Promise(done=>{resolve=done;});}}).then(result=>{completed=true;return result;});
  await Promise.resolve();assert.equal(completed,false);assert.equal(received,value);
  resolve();assert.equal(await pending,'copied');
});

test('clipboard unavailable or rejected returns manual fallback without claiming success',async()=>{
  const value=mobileBookmarkCopyUrl(original);
  assert.equal(await copyMobileBookmark(value),'manual');
  assert.equal(await copyMobileBookmark(value,{writeText:async()=>{throw Error('permission denied');}}),'manual');
  let called=false;
  assert.equal(await copyMobileBookmark('https://example.com',{writeText:async()=>{called=true;}}),'manual');
  assert.equal(called,false);
});

test('the production mobile copy value uses the complete fixed production bookmark',async()=>{
  const artifact=await readFile(new URL('../app/login/tz-mobile-bookmark-data.ts',import.meta.url),'utf8');
  const value=JSON.parse(artifact.match(/export const PRODUCTION_MOBILE_BOOKMARKLET_URL = (.*);\n$/)[1]);
  const copied=mobileBookmarkCopyUrl(value);
  assert.equal(copied,value);assert.doesNotMatch(copied,/[_*]/);
  const code=decodeURIComponent(copied.slice(11));
  assert.doesNotThrow(()=>new vm.Script(code));
  assert.ok(code.includes('https://arena-sports-board.onrender.com'));
  assert.ok(code.includes('/login?mobile=1'));
  assert.ok(!code.includes('xingzhun-tz-handoff-test.onrender.com'));
});
