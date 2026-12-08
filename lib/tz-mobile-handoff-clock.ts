const MAX_LIFETIME_MS=180000;

type LoginWindow = {state:'active'; remainingMs:number} | {state:'invalid'|'expired'|'over-limit'};

/** Validate the original server deadline on receipt. Device calendar time plays no role. */
export function serverLoginWindow(value:unknown,requestElapsedMs:number):LoginWindow{
 if(!value||typeof value!=='object'||Array.isArray(value))return {state:'invalid'};
 const {serverNow,expiresAt}=value as {serverNow?:unknown;expiresAt?:unknown};
 if(typeof serverNow!=='number'||!Number.isSafeInteger(serverNow)||serverNow<=0
  ||typeof expiresAt!=='number'||!Number.isSafeInteger(expiresAt)
  ||!Number.isFinite(requestElapsedMs)||requestElapsedMs<0)return {state:'invalid'};
 const remaining=expiresAt-serverNow;
 if(remaining>MAX_LIFETIME_MS)return {state:'over-limit'};
 // Debit the full monotonic round trip, including time before serverNow was
 // sampled. This is deliberately conservative; never reset a three-minute TTL.
 const remainingMs=Math.floor(remaining-requestElapsedMs);
 return remainingMs>0?{state:'active',remainingMs}:{state:'expired'};
}

/** Preserve the existing mobile display timestamp after the server window is checked. */
export function normalizeMobileHandoffExpiry(value:unknown,requestElapsedMs:number,receivedAt:number=Date.now()):number{
 const invalid=()=>new Error('TZ 登入配對資料無效，請重新嘗試。');
 if(!Number.isSafeInteger(receivedAt)||receivedAt<=0)throw invalid();
 const window=serverLoginWindow(value,requestElapsedMs);
 if(window.state==='expired')throw new Error('TZ 登入配對已逾時，請重新嘗試。');
 if(window.state!=='active')throw invalid();
 const localExpiry=receivedAt+window.remainingMs;
 if(!Number.isSafeInteger(localExpiry))throw invalid();
 return localExpiry;
}
