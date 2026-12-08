import {createHash, timingSafeEqual} from 'node:crypto';
import {getRawDb} from '@/db';
import {OFA_MEMBER_USERNAMES, VIEWER_USERNAME} from '@/lib/arena-session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodyLimit = 2048;
const digest = (value: string) => createHash('sha256').update(value).digest();
const headers = {'Cache-Control': 'private, no-store', 'Vary': 'Authorization'};

type AccessRow = {
  binding_match: number;
  enabled: number | null;
  expires_at: number | null;
  preapproved: number | null;
  preapproval_expiry: number | null;
  claimed_by_other: number;
};
type Reason = 'not_granted' | 'disabled' | 'expired' | 'identity_mismatch' | 'activation_required';
const reply = (data: object, status = 200) => Response.json(data, {status, headers});
const deny = (reason: Reason) => reply({allowed: false, reason});

async function readSubject(request: Request) {
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json'
      || Number(request.headers.get('content-length')) > bodyLimit || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let body = '';
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > bodyLimit) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, {stream: true});
    }
    const input = JSON.parse(body + decoder.decode());
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2
        || typeof input.memberId !== 'string' || !/^tz:(0|[1-9][0-9]{0,15})$/.test(input.memberId)
        || !Number.isSafeInteger(Number(input.memberId.slice(3))) || typeof input.username !== 'string'
        || !input.username || input.username.length > 128 || /[\s\p{Cc}]/u.test(input.username)) return null;
    return {memberId: input.memberId as string, username: input.username.toLowerCase() as string};
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const key = process.env.XZ_STAGE_SPORTS_ACCESS_KEY;
  if (!key || key.length < 40) return reply({error: 'unavailable'}, 503);
  const auth = request.headers.get('authorization');
  if (!auth || auth.length > 2048 || !timingSafeEqual(digest(auth), digest('Bearer ' + key))) {
    return reply({error: 'unauthorized'}, 401);
  }
  const subject = await readSubject(request);
  if (!subject) return reply({error: 'invalid_request'}, 400);
  const {memberId, username} = subject;
  if (OFA_MEMBER_USERNAMES.includes(username) || username === VIEWER_USERNAME)
    return deny('identity_mismatch');

  try {
    // Only established TZ bindings can use an actual sports grant. An unclaimed
    // preapproval is informative until the regular membership flow consumes it.
    const row = await getRawDb().prepare(`
      SELECT CASE WHEN b.member_id IS NULL THEN 0
                  WHEN b.source_user_id = ? AND lower(b.username) = ? THEN 1
                  ELSE -1 END AS binding_match,
             a.enabled, a.expires_at,
             p.enabled AS preapproved, p.expires_at AS preapproval_expiry,
             CASE WHEN p.claimed_member_id <> ? THEN 1 ELSE 0 END AS claimed_by_other
        FROM (SELECT 1 AS placeholder) AS singleton
        LEFT JOIN tz_bindings b ON b.member_id = ?
        LEFT JOIN account_access a ON a.member_id = ?
        LEFT JOIN account_preapprovals p ON p.username_key = ?
    `).bind(memberId.slice(3), username, memberId, memberId, memberId, username).first<AccessRow>();
    if (!row) return reply({error: 'unavailable'}, 503);
    if (row.binding_match < 0) return deny('identity_mismatch');
    const now = Date.now();
    if (row.enabled !== null) {
      if (row.binding_match !== 1) return deny('identity_mismatch');
      if (row.enabled !== 1) return deny('disabled');
      if (row.expires_at !== null && row.expires_at <= now) return deny('expired');
      return reply({allowed: true, expiresAt: row.expires_at});
    }
    if (row.claimed_by_other) return deny('identity_mismatch');
    if (row.preapproved === null) return deny('not_granted');
    if (row.preapproved !== 1) return deny('disabled');
    if (row.preapproval_expiry !== null && row.preapproval_expiry <= now) return deny('expired');
    return deny('activation_required');
  } catch {
    return reply({error: 'unavailable'}, 503);
  }
}
