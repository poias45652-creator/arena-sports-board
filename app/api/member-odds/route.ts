import {memberIdentity} from '@/lib/member-identity';
import {dedicatedSnapshot} from '@/lib/dedicated-super';
import {after} from 'next/server';
import {getRawDb} from '@/db';
import {archivedPrices,saveRegionalPrices} from '@/server/regional-basketball/market-archive.mjs';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store',Vary:'Cookie'};
function unavailable(){
 return Response.json({error:'載入失敗',code:'source_unavailable',games:[],fetchedAt:null},{status:503,headers});
}
export async function GET(request:Request){
 try{
  if(!await memberIdentity())return Response.json({error:'請先登入',code:'signin_required'},{status:401,headers});
  const params=new URL(request.url).searchParams,league=params.get('league');
  // Archive reads do not depend on the live feed and may never initiate a read of it.
  if(params.has('archive')){
   const archive=params.get('archive'),day=params.get('date');
   if(!day||!/^\d{4}-\d{2}-\d{2}$/.test(day)||(archive!=='KBL'&&archive!=='NBL'))
    return Response.json({error:'聯盟或日期錯誤'},{status:400,headers});
   return Response.json(await archivedPrices(getRawDb(),archive,day),{headers});
  }
  if(league&&!['CPBL','NPB','KBO'].includes(league))return Response.json({error:'不支援的聯盟'},{status:400,headers});
  const data=await dedicatedSnapshot();
  if(!data)return unavailable();
  if(data.regionalTzMarkets?.length)after(async()=>{
   try{await saveRegionalPrices(getRawDb(),data.regionalTzMarkets);}
   catch{console.warn('S007_ARCHIVE_UNAVAILABLE');}
  });
  if(!league)return Response.json(data,{headers});
  const games=(data.internationalGames||[]).filter(g=>g.league===league);
  return Response.json({...data,games,internationalGames:undefined,league},{headers});
 }catch{return unavailable();}
}
