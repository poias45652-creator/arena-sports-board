import {readTzLoginConfig, TzLoginConfigError} from '@/lib/tz-login-config';

export const dynamic = 'force-dynamic';
const headers = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'};

export async function GET() {
  try {
    return Response.json(await readTzLoginConfig(), {headers});
  } catch (error) {
    const failure = error instanceof TzLoginConfigError
      ? error : new TzLoginConfigError('tz_config_unavailable');
    return Response.json({code: failure.code, error: failure.message}, {status: 503, headers});
  }
}
