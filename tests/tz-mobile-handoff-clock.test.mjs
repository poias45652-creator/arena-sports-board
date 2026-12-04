import test from 'node:test';
import assert from 'node:assert/strict';
import {moduleUrl} from './profile-loader.mjs';

const {normalizeMobileHandoffExpiry}=await import(moduleUrl('lib/tz-mobile-handoff-clock.ts'));
const SERVER_NOW=1800000000000;
const payload={serverNow:SERVER_NOW,expiresAt:SERVER_NOW+180000};

for(const skew of [-86400000,-5000,0,5000,86400000]){
 test(`mobile expiry handles ${skew}ms phone skew without extending server lifetime`,()=>{
  const receivedAt=SERVER_NOW+skew;
  assert.equal(normalizeMobileHandoffExpiry(payload,250.75,receivedAt),receivedAt+179749);
  assert.deepEqual(payload,{serverNow:SERVER_NOW,expiresAt:SERVER_NOW+180000});
 });
}

test('mobile expiry retains a shorter remaining lifetime and debits the whole request',()=>{
 assert.equal(normalizeMobileHandoffExpiry({...payload,expiresAt:SERVER_NOW+10000},3000,SERVER_NOW),SERVER_NOW+7000);
 assert.equal(normalizeMobileHandoffExpiry(payload,0,SERVER_NOW),SERVER_NOW+180000);
 assert.equal(normalizeMobileHandoffExpiry({...payload,expiresAt:SERVER_NOW+1},0,SERVER_NOW),SERVER_NOW+1);
});

test('mobile expiry defaults only the received wall clock, not the server timestamp',t=>{
 t.mock.timers.enable({apis:['Date'],now:SERVER_NOW+86400000});
 assert.equal(normalizeMobileHandoffExpiry(payload,100),Date.now()+179900);
 assert.throws(()=>normalizeMobileHandoffExpiry({expiresAt:SERVER_NOW+180000},0),/資料無效/);
});

for(const [name,value,elapsed,receivedAt] of [
 ['missing response',null,0,SERVER_NOW],['array response',[],0,SERVER_NOW],
 ['missing server time',{expiresAt:SERVER_NOW+180000},0,SERVER_NOW],
 ['string server time',{...payload,serverNow:String(SERVER_NOW)},0,SERVER_NOW],
 ['fractional server time',{...payload,serverNow:SERVER_NOW+.5},0,SERVER_NOW],
 ['zero server time',{...payload,serverNow:0},0,SERVER_NOW],
 ['unsafe server time',{...payload,serverNow:Number.MAX_SAFE_INTEGER+1},0,SERVER_NOW],
 ['string expiry',{...payload,expiresAt:String(payload.expiresAt)},0,SERVER_NOW],
 ['fractional expiry',{...payload,expiresAt:payload.expiresAt+.5},0,SERVER_NOW],
 ['overlong expiry',{...payload,expiresAt:SERVER_NOW+180001},0,SERVER_NOW],
 ['negative request time',payload,-1,SERVER_NOW],['NaN request time',payload,NaN,SERVER_NOW],
 ['infinite request time',payload,Infinity,SERVER_NOW],['fractional phone clock',payload,0,SERVER_NOW+.5],
 ['unsafe phone clock',payload,0,Number.MAX_SAFE_INTEGER+1],['overflowing local expiry',payload,0,Number.MAX_SAFE_INTEGER],
 ['zero phone clock',payload,0,0],
])test(`mobile expiry rejects ${name}`,()=>assert.throws(()=>normalizeMobileHandoffExpiry(value,elapsed,receivedAt),/資料無效/));

for(const [name,value,elapsed] of [
 ['already expired',{...payload,expiresAt:SERVER_NOW},0],
 ['past expiry',{...payload,expiresAt:SERVER_NOW-1},0],
 ['request exhausted lifetime',payload,180000],
 ['late response',payload,180001],
 ['sub-millisecond remainder',{...payload,expiresAt:SERVER_NOW+1},.5],
])test(`mobile expiry rejects ${name}`,()=>assert.throws(()=>normalizeMobileHandoffExpiry(value,elapsed,SERVER_NOW),/已逾時/));
