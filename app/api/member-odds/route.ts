import {memberIdentity} from '@/lib/member-identity';
import {dedicatedSnapshot} from '@/lib/dedicated-super';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store',Vary:'Cookie'};
function unavailable(){
 return Response.json({error:'載入失敗',code:'source_unavailable',games:[],fetchedAt:null},{status:503,headers});
}
export async function GET(request:Request){
 try{
  if(!await memberIdentity())return Response.json({error:'請先登入',code:'signin_required'},{status:401,headers});
  const league=new URL(request.url).searchParams.get('league');
  if(league&&!['CPBL','NPB','KBO'].includes(league))return Response.json({error:'不支援的聯盟'},{status:400,headers});
  const data=await dedicatedSnapshot();
  if(!data)return unavailable();
  if(!league)return Response.json(data,{headers});
  const games=(data.internationalGames||[]).filter(g=>g.league===league);
  return Response.json({...data,games,internationalGames:undefined,league},{headers});
 }catch{return unavailable();}
}
