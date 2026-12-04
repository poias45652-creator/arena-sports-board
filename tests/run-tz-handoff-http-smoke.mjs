import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
const origin='http://127.0.0.1:3028';
process.env.RENDER_SMOKE_ORIGIN=origin;
const server=spawn(process.execPath,['scripts/render-start.mjs'],{env:{...process.env,YJ_RENDER_HTTP_TEST:'1',YJ_TZ_HANDOFF_HTTP_TEST:'1',TZ_HANDOFF_LOGIN_ENABLED:'true',XZ_PLATFORM_BRIDGE_KEY:'local-smoke-only-'.repeat(4),DATABASE_URL:'postgresql://local-test/fixture',TZ_BINDING_KEY:Buffer.alloc(32).toString('base64'),PLATFORM_ADMIN_USERNAME:'render-test-admin',APP_ORIGIN:origin,PORT:'3028',NODE_OPTIONS:'--import ./tests/tz-handoff-http-preload.mjs'},stdio:['ignore','pipe','pipe']});
let output='';server.stdout.on('data',b=>output+=b);server.stderr.on('data',b=>output+=b);
try{
 let ready=false;
 for(let i=0;i<80;i++){
  if(server.exitCode!==null)throw Error('Fixture server exited');
  try{if((await fetch(origin+'/api/health')).ok){ready=true;break;}}catch{}
  await delay(250);
 }
 if(!ready)throw Error('Fixture server did not become ready');
 await import('./tz-handoff-http-smoke.mjs');
}catch(error){console.error(output);throw error;}
finally{server.kill('SIGTERM');}
