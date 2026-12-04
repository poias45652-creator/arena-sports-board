const MAX_LIFETIME_MS=180000;

/** Map the original server lifetime to the phone without extending it. */
export function normalizeMobileHandoffExpiry(value:unknown,requestElapsedMs:number,receivedAt:number=Date.now()):number{
 const invalid=()=>new Error('TZ 登入配對資料無效，請重新嘗試。');
 const expired=()=>new Error('TZ 登入配對已逾時，請重新嘗試。');
 if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
 const {serverNow,expiresAt}=value as {serverNow?:unknown;expiresAt?:unknown};
 if(typeof serverNow!=='number'||!Number.isSafeInteger(serverNow)||serverNow<=0
  ||typeof expiresAt!=='number'||!Number.isSafeInteger(expiresAt)
  ||!Number.isFinite(requestElapsedMs)||requestElapsedMs<0
  ||!Number.isSafeInteger(receivedAt)||receivedAt<=0)throw invalid();
 const remaining=expiresAt-serverNow;
 if(remaining<=0)throw expired();
 if(remaining>MAX_LIFETIME_MS)throw invalid();
 // Debit the full monotonic round trip, including time before serverNow was
 // sampled. This is deliberately conservative; never reset a three-minute TTL.
 const lifetime=Math.floor(remaining-requestElapsedMs);
 if(lifetime<=0)throw expired();
 const localExpiry=receivedAt+lifetime;
 if(!Number.isSafeInteger(localExpiry)||localExpiry<=receivedAt||localExpiry>receivedAt+MAX_LIFETIME_MS)throw invalid();
 return localExpiry;
}
