import {getRawDb} from '@/db';
import {tzHandoffConfig} from '@/lib/tz-handoff';
import {readTzHandoffSession} from '@/lib/tz-handoff-session';

export const dynamic='force-dynamic';

export async function GET(request:Request){
  return readTzHandoffSession(request,getRawDb,tzHandoffConfig().enabled);
}
