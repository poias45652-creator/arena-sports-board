// Chrome serializes this into an ISOLATED content-script world. Safari's
// explicitly enabled userscript calls it in a page-world closure instead.
// Both use ordinary page-origin CORS and server-side one-time capability checks.
export async function submitOfficialLogin(pair, token) {
  const allowedOrigin = 'https://arena-sports-board.onrender.com';
  if (window !== window.top || location.origin !== 'https://www.tz6868.com'
      || pair?.origin !== allowedOrigin || !/^[a-f0-9]{64}$/.test(pair?.attemptId || '')
      || !/^[a-f0-9]{64}$/.test(pair?.pairSecret || '')
      || !Number.isSafeInteger(pair?.expiresAt) || pair.expiresAt <= Date.now()
      || typeof token !== 'string' || token.length > 3000
      || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return {error: 'expired'};
  let reader;
  try {
    const response = await fetch(allowedOrigin + '/api/tz-handoff/submit', {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(25000), headers: {'Content-Type': 'application/json', 'Accept': 'application/json'},
      body: JSON.stringify({attemptId: pair.attemptId, pairSecret: pair.pairSecret, token})
    });
    if (response.status !== 200 || Number(response.headers.get('Content-Length')) > 4096 || !response.body) return {error: 'submission_rejected'};
    reader = response.body.getReader();
    let size = 0, text = '';
    const decoder = new TextDecoder();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) return {error: 'submission_rejected'};
      text += decoder.decode(value, {stream: true});
    }
    const result = JSON.parse(text + decoder.decode());
    return result?.status === 'ready' ? {status: 'ready'} : {error: 'submission_rejected'};
  } catch { return {error: 'submission_unavailable'}; }
  finally {
    token = undefined;
    if (reader) try { await reader.cancel(); } catch {}
  }
}
