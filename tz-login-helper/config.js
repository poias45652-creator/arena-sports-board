// The helper can submit only exact-origin, short-lived pairing capabilities.
// The server's TZ_HANDOFF_LOGIN_ENABLED gate controls issuance and acceptance.
export const SUBMISSION_ENABLED = true;
export const ALLOWED_ORIGINS = Object.freeze(['https://arena-sports-board.onrender.com']);
export const OFFICIAL_ORIGIN = 'https://www.tz6868.com';

export function validatePairing(value, now = Date.now()) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).sort().join(',') !== 'attemptId,expiresAt,origin,pairSecret,username') throw Error('invalid_pairing');
  if (!ALLOWED_ORIGINS.includes(value.origin)
      || typeof value.attemptId !== 'string' || !/^[a-f0-9]{64}$/.test(value.attemptId)
      || typeof value.pairSecret !== 'string' || !/^[a-f0-9]{64}$/.test(value.pairSecret)
      || typeof value.username !== 'string' || !value.username.trim() || value.username.length > 128 || /[\x00-\x1f\x7f]/.test(value.username)
      || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now || value.expiresAt > now + 180000) throw Error('invalid_pairing');
  return {...value, username: value.username.trim()};
}
