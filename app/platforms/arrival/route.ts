import {getRawDb} from '@/db';
import {confirmPickerArrival} from '@/lib/tz-platform-arrival';

export const dynamic='force-dynamic';
export async function POST(request:Request){
 try{return await confirmPickerArrival(request,getRawDb());}
 catch{return new Response(null,{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
