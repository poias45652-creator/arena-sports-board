import {requestOrigin} from '@/lib/request-origin';
import {GET as readSharedOdds} from '../member-odds/route';

export const dynamic='force-dynamic';
// Previously opened pages can still POST here. Both methods are read-only.
export function GET(request:Request){return readSharedOdds(request);}
export function POST(request:Request){
 if(request.headers.get('origin')!==requestOrigin(request)||request.headers.get('sec-fetch-site')==='cross-site')return Response.json({error:'請從網站重新操作。'},{status:403});
 return readSharedOdds(request);
}
