import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {handleTzHandoff,tzHandoffConfig} from '../lib/tz-handoff';
import {hash,readSession,sessionToken} from '../lib/arena-session';
import {loginSource} from '../lib/login-source';
import bindingSchema from '../drizzle/0002_empty_spot.sql';
import connectionSchema from '../drizzle/0003_steady_professor_monster.sql';
import sessionSchema from '../drizzle/0005_smiling_wolverine.sql';
import accessSchema from '../drizzle/0006_wide_nightcrawler.sql';
import activitySchema from '../drizzle/0013_account_login_activity.sql';
import preapprovalSchema from '../drizzle/0014_account_notes_preapprovals.sql';

const BODY_LIMIT=16*1024,MAX_ACTIVE_ATTEMPTS=1,MAX_HTTP_INFLIGHT=24;
export const TEST_SESSION_COOKIE='__Host-xz_test_session';
export const TEST_OWNER_COOKIE='__Host-xz_test_handoff';
const cookieNames=new Map([[TEST_SESSION_COOKIE,'__Host-arena_tz'],[TEST_OWNER_COOKIE,'__Host-xz_tz_handoff']]);
const reverseCookies=new Map([...cookieNames].map(([a,b])=>[b,a]));
const CSP="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";
const baseHeaders={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':CSP};
export type TestConfig={origin:string;host:string;username:string;userId:string;memberId:string;bindingKey:string;port:number};
type Options={fetcher?:typeof fetch;assetRoot?:URL};

export function readTestConfig(env:Record<string,string|undefined>=process.env):TestConfig{
 if(env.DATABASE_URL||env.PLATFORM_ADMIN_USERNAME)throw Error('Production database or administrator configuration is not allowed');
 const u=new URL(env.APP_ORIGIN||env.RENDER_EXTERNAL_URL||'');
 if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||['arena-sports-board.onrender.com','arener168168.com','www.arener168168.com'].includes(u.hostname))throw Error('A dedicated HTTPS test origin is required');
 const username=(env.TZ_HANDOFF_TEST_USERNAME||'').trim();
 if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(username)||loginSource(username)!=='tz'||username.toLowerCase()==='vrvtest01')throw Error('A single ordinary TZ test account is required');
 const userId=env.TZ_HANDOFF_TEST_USER_ID||'';
 if(!/^(0|[1-9][0-9]{0,15})$/.test(userId)||BigInt(userId)>BigInt(Number.MAX_SAFE_INTEGER))throw Error('The original numeric login user ID is required');
 const bindingKey=env.TZ_BINDING_KEY||'';
 if(!/^[A-Za-z0-9+/]{43}=$/.test(bindingKey)||Buffer.from(bindingKey,'base64').length!==32||Buffer.from(bindingKey,'base64').toString('base64')!==bindingKey)throw Error('An independent test encryption key is required');
 const port=Number(env.PORT||10000);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid listening port');
 return {origin:u.origin,host:u.host,username,userId,memberId:'tz:'+userId,bindingKey,port};
}

export function createTestDatabase(config:TestConfig){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');
 for(const schema of [bindingSchema,connectionSchema,sessionSchema,accessSchema,activitySchema,preapprovalSchema])sql.exec(schema);
 // This grant exists only inside this process. It cannot grant production access.
 sql.prepare('INSERT INTO tz_bindings(member_id,source_user_id,username,device_id,encrypted_token,expires_at,verified_at) VALUES(?,?,?,?,?,?,?)').run(config.memberId,config.userId,config.username,'test-fixture-connection','',0,0);
 sql.prepare('INSERT INTO account_access(member_id,enabled,expires_at,updated_at) VALUES(?,?,?,?)').run(config.memberId,1,null,Date.now());
 return {
  sql,
  prepare(query:string){
   const statement=sql.prepare(query);let values:any[]=[];
   return {bind(...args:any[]){values=args;return this;},async first(){return statement.get(...values)??null;},async all(){return {success:true,results:statement.all(...values),meta:{changes:0}};},async run(){const result=statement.run(...values);return {success:true,results:[],meta:{changes:Number(result.changes)}};}};
  },
  async batch(statements:any[]){
   sql.exec('BEGIN');
   try{const results=[];for(const statement of statements)results.push(await statement.run());sql.exec('COMMIT');return results;}
   catch(error){sql.exec('ROLLBACK');throw error;}
  }
 };
}

function json(data:unknown,status=200){return Response.json(data,{status,headers:baseHeaders});}
function error(message:string,status=400){return json({error:message,testOnly:true},status);}
function clearCookie(name:string){return `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;}

function mappedCookies(value:string|undefined){
 const found=new Map<string,string>();
 for(const part of (value||'').split(';')){
  const segment=part.trim(),at=segment.indexOf('=');if(at<1)continue;
  const name=segment.slice(0,at),mapped=cookieNames.get(name);if(!mapped)continue;
  const content=segment.slice(at+1);
  if(found.has(mapped)||content.length>2048||/[\x00-\x20\x7f]/.test(content))throw Error('invalid_cookie');
  found.set(mapped,content);
 }
 return [...found].map(([name,value])=>name+'='+value).join('; ');
}

async function requestBody(request:IncomingMessage){
 const declared=request.headers['content-length'];
 if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>BODY_LIMIT))throw Error('body_limit');
 return new Promise<Buffer>((resolve,reject)=>{
  const chunks:Buffer[]=[];let size=0;
  const clean=()=>{request.off('data',data);request.off('end',end);request.off('error',fail);request.off('aborted',aborted);};
  const erase=()=>{for(const chunk of chunks)chunk.fill(0);};
  const fail=(cause:Error)=>{clean();erase();reject(cause);};
  const aborted=()=>fail(Error('body_aborted'));
  const data=(chunk:Buffer|string)=>{
   const buffer=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=buffer.length;
   if(size>BODY_LIMIT){fail(Error('body_limit'));request.resume();return;}
   chunks.push(buffer);
  };
  const end=()=>{clean();const body=Buffer.concat(chunks,size);erase();resolve(body);};
  request.on('data',data);request.once('end',end);request.once('error',fail);request.once('aborted',aborted);
 });
}

function trustedEdge(request:IncomingMessage,config:TestConfig){
 return request.headers.host===config.host&&request.headers['x-forwarded-proto']==='https'
  &&(request.headers['x-forwarded-host']===undefined||request.headers['x-forwarded-host']===config.host);
}

function toRequest(request:IncomingMessage,config:TestConfig,raw:Buffer){
 const headers=new Headers();
 for(const name of ['origin','content-type','content-length','sec-fetch-site','x-tz-login-attempt','access-control-request-method','access-control-request-headers']){
  const value=request.headers[name];if(Array.isArray(value))throw Error('invalid_header');if(value!==undefined)headers.set(name,value);
 }
 const cookie=mappedCookies(request.headers.cookie);if(cookie)headers.set('cookie',cookie);
 const method=request.method||'GET';
 return new Request(config.origin+request.url,{method,headers,...(!['GET','HEAD'].includes(method)&&raw.length?{body:new Uint8Array(raw)}:{})});
}

async function send(response:ServerResponse,result:Response){
 response.statusCode=result.status;
 for(const [name,value] of Object.entries(baseHeaders))response.setHeader(name,value);
 for(const [name,value] of result.headers){if(name.toLowerCase()!=='set-cookie')response.setHeader(name,value);}
 const cookies=[];
 for(const value of result.headers.getSetCookie()){
  const at=value.indexOf('='),name=value.slice(0,at),external=reverseCookies.get(name);
  if(external)cookies.push(external+value.slice(at));
  else if(name===TEST_SESSION_COOKIE||name===TEST_OWNER_COOKIE)cookies.push(value);
 }
 if(cookies.length)response.setHeader('Set-Cookie',cookies);
 response.end(Buffer.from(await result.arrayBuffer()));
}

export function createTestApp(config:TestConfig,{fetcher=fetch,assetRoot=new URL('./assets/',import.meta.url)}:Options={}){
 // requestOrigin() must use this fixed deployment configuration, not HTTP headers.
 process.env.APP_ORIGIN=config.origin;
 const db=createTestDatabase(config),handoffConfig=tzHandoffConfig({APP_ORIGIN:config.origin,TZ_HANDOFF_LOGIN_ENABLED:'true'});
 let closed=false,inflight=0,submitting=false,starting=false;
 const recent:number[]=[];
 const assets=new Map<string,Promise<Buffer>>();
 const cleanup=()=>{
  if(closed)return;const now=Date.now();
  db.sql.prepare('DELETE FROM tz_binding_attempts WHERE allowed_at<=?').run(now);
  db.sql.prepare('DELETE FROM arena_sessions WHERE expires_at<=?').run(now);
  // Source credentials are never kept after their official lifetime.
  db.sql.prepare("UPDATE tz_bindings SET encrypted_token='' WHERE expires_at<=?").run(now);
 };
 const timer=setInterval(cleanup,15000);timer.unref();
 const closeDatabase=()=>{if(!closed){closed=true;clearInterval(timer);db.sql.close();}};
 const sameOrigin=(request:Request)=>request.headers.get('origin')===config.origin&&request.headers.get('sec-fetch-site')!=='cross-site';
 const session=async(request:Request)=>{
  const found=await readSession(db,request.headers.get('cookie'));
  if(!found||found.memberId!==config.memberId||String(found.username).trim().toLowerCase()!==config.username.toLowerCase())return null;
  const binding=db.sql.prepare('SELECT source_user_id,username FROM tz_bindings WHERE member_id=?').get(config.memberId);
  return binding?.source_user_id===config.userId&&String(binding.username).trim().toLowerCase()===config.username.toLowerCase()?found:null;
 };
 const dispatch=async(request:Request,raw:Buffer)=>{
  const url=new URL(request.url),path=url.pathname,method=request.method,mobile=url.search==='?mobile=1';
  // The approved mobile flow now lives in the original production login.
  // A test session is not a production login; forward no identity or secrets.
  if(path==='/bookmark'&&mobile&&method==='GET')return new Response('手機登入已整合至正式星準，正在前往正式手機登入頁。',{
   status:303,headers:{...baseHeaders,'Content-Type':'text/plain; charset=utf-8',Location:'https://arena-sports-board.onrender.com/login?mobile=1'}
  });
  // Test the launch independently of any account, pairing, or database state.
  if(path==='/mobile-launch-test'&&method==='GET')return new Response("<!doctype html><html lang=\"zh-Hant\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>星準｜手機分頁測試</title><script src=\"/mobile-launch-test.js\" defer></script></head><body><main><h1>TZ 手機分頁測試</h1><p>請在 Safari 點下方按鈕。如果新分頁看到 TZ 登入畫面，就完成這次測試，不用輸入帳號密碼。</p><button id=\"launch\" type=\"button\">開啟 TZ 測試分頁</button><p id=\"status\" role=\"status\"></p></main></body></html>",{headers:{...baseHeaders,'Content-Type':'text/html; charset=utf-8'}});
  if(path==='/mobile-launch-test.js'&&method==='GET')return new Response("document.getElementById('launch').addEventListener('click',()=>{\n let popup=null;\n try{popup=window.open('https://www.tz6868.com/','_blank');}catch{}\n document.getElementById('status').textContent=popup?'已要求 Safari 開啟 TZ。請查看新分頁。':'Safari 未開啟分頁。請確認是從 Safari 開啟此測試頁。';\n});",{headers:{...baseHeaders,'Content-Type':'text/javascript; charset=utf-8'}});
  if(path==='/health'&&method==='GET')return json({ok:true,testOnly:true});
  if(path==='/api/test-config'&&method==='GET')return json({username:config.username,officialUrl:'https://www.tz6868.com/login?id=login',expiresIn:180,testOnly:true});
  if(path==='/api/test-session'){
   if(method==='GET'){
    const found=await session(request);
    return json({signedIn:!!found,...(found?{username:found.username,memberId:found.memberId}:{}),testOnly:true,productionAccess:false});
   }
   if(method==='DELETE'){
    if(!sameOrigin(request))return error('請從測試頁登出。',403);
    const value=sessionToken(request.headers.get('cookie'));
    if(value)await db.prepare('DELETE FROM arena_sessions WHERE token_hash=?').bind(await hash(value)).run();
    const result=json({signedIn:false,testOnly:true,productionAccess:false});
    result.headers.append('Set-Cookie',clearCookie(TEST_SESSION_COOKIE));result.headers.append('Set-Cookie',clearCookie(TEST_OWNER_COOKIE));return result;
   }
   return error('不支援此測試操作。',405);
  }
  if(path==='/api/tz-handoff'&&method==='POST'){
   if(!sameOrigin(request))return error('請從測試登入頁操作。',403);
   let input:unknown;try{input=JSON.parse(raw.toString('utf8'));}catch{return error('輸入格式有誤。');}
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).join(',')!=='username'||typeof (input as any).username!=='string'||(input as any).username.trim().toLowerCase()!==config.username.toLowerCase())return error('此入口僅開放指定測試帳號。',403);
   cleanup();
   const active=db.sql.prepare("SELECT count(*) AS count FROM tz_binding_attempts WHERE member_id LIKE 'tz-handoff:%' AND allowed_at>?").get(Date.now());
   if(starting||Number(active?.count)>=MAX_ACTIVE_ATTEMPTS)return error('已有測試登入進行中，請先取消或等待到期。',429);
   starting=true;
   try{
    const result=await handleTzHandoff(request,db,config.bindingKey,{enabled:false},handoffConfig,fetcher);
    if(!mobile||!result.ok)return result;
    // Mobile browsers need a relative lifetime; their wall clock need not match ours.
    // The stored expiry and all ownership/session cookies remain unchanged.
    const payload=await result.json();
    return Response.json({...payload,serverNow:Date.now()},{status:result.status,headers:result.headers});
   }finally{starting=false;}
  }
  if(path==='/api/tz-handoff/submit'&&method==='POST'){
   if(submitting)return error('登入核驗正在進行，請稍候。',429);
   submitting=true;try{return await handleTzHandoff(request,db,config.bindingKey,{enabled:false},handoffConfig,fetcher);}finally{submitting=false;}
  }
  if(path==='/api/tz-handoff'||path==='/api/tz-handoff/submit'||path==='/api/tz-handoff/complete'){
   const result=await handleTzHandoff(request,db,config.bindingKey,{enabled:false},handoffConfig,fetcher);
   if(path==='/api/tz-handoff/complete'&&method==='POST'&&result.ok){
    const joined=result.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
    const check=new Request(config.origin+'/api/test-session',{headers:{Cookie:joined}});
    if(!await session(check)){
     const value=sessionToken(joined);if(value)await db.prepare('DELETE FROM arena_sessions WHERE token_hash=?').bind(await hash(value)).run();
     return error('測試身分核對失敗，未完成登入。',409);
    }
   }
   return result;
  }
  const staticFiles:Record<string,[string,string]>={
   '/':['index.html','text/html; charset=utf-8'],'/login':['index.html','text/html; charset=utf-8'],'/success':['index.html','text/html; charset=utf-8'],
   '/bookmark':[mobile?'mobile-bookmark.html':'bookmark.html','text/html; charset=utf-8'],
   '/mobile-bookmark-client.js':['mobile-bookmark-client.js','text/javascript; charset=utf-8'],
   '/mobile-bookmarklet-data.js':['mobile-bookmarklet-data.js','text/javascript; charset=utf-8'],
   '/mobile-bookmark-setup.js':['mobile-bookmark-setup.js','text/javascript; charset=utf-8'],
   '/mobile-bookmark.css':['mobile-bookmark.css','text/css; charset=utf-8'],
   '/bookmark-client.js':['bookmark-client.js','text/javascript; charset=utf-8'],
   '/bookmarklet-data.js':['bookmarklet-data.js','text/javascript; charset=utf-8'],
   '/bookmark.css':['bookmark.css','text/css; charset=utf-8'],
   '/client.js':['client.js','text/javascript; charset=utf-8'],'/styles.css':['styles.css','text/css; charset=utf-8'],
   '/tz-login-helper-test.zip':['tz-login-helper-test.zip','application/zip']
  };
  if(method==='GET'&&staticFiles[path]){
   const [file,type]=staticFiles[path];if(!assets.has(file))assets.set(file,readFile(new URL(file,assetRoot)));
   const bytes=await assets.get(file)!;
   return new Response(new Uint8Array(bytes),{headers:{...baseHeaders,'Content-Type':type,...(file.endsWith('.zip')?{'Content-Disposition':'attachment; filename="tz-login-helper-test.zip"'}:{})}});
  }
  return error('找不到此測試頁面。',404);
 };
 const server=createServer(async(req,res)=>{
  if(!trustedEdge(req,config)){await send(res,error('不接受此測試來源。',421));return;}
  const mobileRoute=req.url==='/bookmark?mobile=1'||req.url==='/api/tz-handoff?mobile=1';
  if(!req.url?.startsWith('/')||req.url.startsWith('//')||(req.url.includes('?')&&!mobileRoute)||req.url.includes('#')){await send(res,error('不接受此測試網址。'));return;}
  if(inflight>=MAX_HTTP_INFLIGHT){await send(res,error('測試服務目前忙碌。',429));return;}
  inflight++;
  let raw:Buffer|undefined;
  try{
   const now=Date.now();while(recent.length&&recent[0]<=now-60000)recent.shift();
   if(req.url.startsWith('/api/')){if(recent.length>=120){await send(res,error('操作太頻繁，請稍後再試。',429));return;}recent.push(now);}
   raw=await requestBody(req);
   if(['GET','HEAD'].includes(req.method||'GET')&&raw.length){await send(res,error('此操作不接受輸入內容。'));return;}
   const request=toRequest(req,config,raw);
   const result=await dispatch(request,raw);await send(res,result);
  }catch(cause){
   const oversized=cause instanceof Error&&cause.message==='body_limit';
   if(oversized){res.setHeader('Connection','close');req.resume();}
   if(!res.headersSent)await send(res,error(oversized?'輸入內容過長。':'測試服務暫時無法完成操作。',oversized?413:503));else res.end();
  }finally{raw?.fill(0);inflight--;}
 });
 server.requestTimeout=10000;server.headersTimeout=10000;server.keepAliveTimeout=5000;server.maxRequestsPerSocket=100;server.maxConnections=100;
 server.on('close',closeDatabase);
 return {server,db,cleanup,close:async()=>{if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));else closeDatabase();}};
}

export function createTestServer(config:TestConfig,options?:Options){return createTestApp(config,options).server;}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const config=readTestConfig(),app=createTestApp(config);
  app.server.listen(config.port,'0.0.0.0',()=>console.info('TZ isolated handoff test service ready'));
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{void app.close().then(()=>process.exit(0));});
 }catch{console.error('TZ test service configuration or initialization failed');process.exit(1);}
}
