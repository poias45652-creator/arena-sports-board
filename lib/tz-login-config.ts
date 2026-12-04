export type TzLoginConfig = Readonly<{
  required: true;
  provider: 'turnstile';
  siteKey: string;
  action: 'login';
}>;

const CONFIG_URL = 'https://www.tz6868.com/api/v1/config';
const MAX_BODY_BYTES = 128 * 1024;
const SUCCESS_TTL_MS = 30_000;
const FAILURE_TTL_MS = 3_000;

export class TzLoginConfigError extends Error {
  constructor(public readonly code: 'tz_config_unavailable' | 'tz_config_unsupported') {
    super(code === 'tz_config_unsupported'
      ? 'TZ 登入驗證方式已變更，目前暫不支援，請稍後再試。'
      : '暫時無法讀取 TZ 登入驗證設定，請稍後再試。');
    this.name = 'TzLoginConfigError';
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

async function fetchConfig(fetcher: typeof fetch): Promise<TzLoginConfig> {
  try {
    const response = await fetcher(CONFIG_URL, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    });
    const contentType = response.headers.get('content-type') || '';
    const declaredLength = response.headers.get('content-length');
    if (!response.ok || response.redirected || (response.url && response.url !== CONFIG_URL)
      || !/^application\/json(?:\s*;|$)/i.test(contentType)
      || (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_BODY_BYTES))) {
      void response.body?.cancel().catch(() => {});
      throw new TzLoginConfigError('tz_config_unavailable');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new TzLoginConfigError('tz_config_unavailable');
    let raw = '', size = 0;
    const decoder = new TextDecoder('utf-8', {fatal: true});
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY_BYTES) throw new TzLoginConfigError('tz_config_unavailable');
        raw += decoder.decode(value, {stream: true});
      }
      raw += decoder.decode();
    } catch (error) {
      void reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    const payload: unknown = JSON.parse(raw);
    if (!record(payload) || payload.code !== 200 || !record(payload.data)
      || !record(payload.data.captcha)) throw new TzLoginConfigError('tz_config_unavailable');
    const captcha = payload.data.captcha;
    // A missing or changed challenge contract never turns authentication off.
    if (captcha.enforce !== true || captcha.provider !== 'turnstile'
      || !record(captcha.actions) || captcha.actions['/api/v2/login'] !== 'login'
      || typeof captcha.sitekey !== 'string' || !/^0x[A-Za-z0-9_-]{20,126}$/.test(captcha.sitekey)) {
      throw new TzLoginConfigError('tz_config_unsupported');
    }
    return Object.freeze({required: true, provider: 'turnstile', siteKey: captcha.sitekey, action: 'login'});
  } catch (error) {
    // Never expose provider response bodies or raw network errors to callers.
    if (error instanceof TzLoginConfigError) throw error;
    throw new TzLoginConfigError('tz_config_unavailable');
  }
}

export function createTzLoginConfigReader(fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  let cached: TzLoginConfig | undefined;
  let failure: TzLoginConfigError | undefined;
  let expiresAt = 0;
  let pending: Promise<TzLoginConfig> | undefined;
  return async (): Promise<TzLoginConfig> => {
    if (now() < expiresAt) {
      if (cached) return cached;
      if (failure) throw failure;
    }
    if (pending) return pending;
    // Expired successes must not be served after a failed configuration refresh.
    cached = undefined;
    failure = undefined;
    pending = fetchConfig(fetcher).then(config => {
      cached = config;
      expiresAt = now() + SUCCESS_TTL_MS;
      return config;
    }, error => {
      failure = error;
      expiresAt = now() + FAILURE_TTL_MS;
      throw error;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

const readers = new WeakMap<typeof fetch, ReturnType<typeof createTzLoginConfigReader>>();
export function readTzLoginConfig(fetcher: typeof fetch = fetch): Promise<TzLoginConfig> {
  let reader = readers.get(fetcher);
  if (!reader) {
    reader = createTzLoginConfigReader(fetcher);
    readers.set(fetcher, reader);
  }
  return reader();
}
