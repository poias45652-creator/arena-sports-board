export const dynamic='force-dynamic';
export function GET(){
 return new Response(null,{status:303,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer',Location:'https://metrix-dg-shenshou-test-moug.onrender.com/'}});
}
