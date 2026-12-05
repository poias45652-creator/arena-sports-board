import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
import {build} from 'esbuild';
import {MOBILE_BOOKMARK_VERSION,MOBILE_BOOKMARK_CHECK_EVENT} from '../tz-login-bookmark/mobile-version.js';

// Exercise the real component handlers and effects without a browser, live
// provider, or CAPTCHA. This small hook renderer exposes JSX event handlers;
// it is not a substitute for the separately required real-browser smoke test.
const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const compile = path => ts.transpileModule(readFileSync(new URL('../' + path,import.meta.url),'utf8'), {
  compilerOptions: {module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;
const hookModule = moduleUrl(`
export const useState = value => globalThis.__tzHandoffUiHarness.state(value);
export const useRef = value => globalThis.__tzHandoffUiHarness.ref(value);
export const useEffect = (fn,deps) => globalThis.__tzHandoffUiHarness.effect(fn,deps);
export const useCallback = (fn,deps) => globalThis.__tzHandoffUiHarness.callback(fn,deps);
`);
const jsxModule = moduleUrl('export const jsx=(type,props,key)=>({type,props,key}); export const jsxs=jsx;');
const uiModule = moduleUrl('export const Button="Button",Input="Input",Dialog="Dialog",DialogContent="DialogContent",DialogDescription="DialogDescription",DialogTitle="DialogTitle";');
const commonImports = {
  react:hookModule,'react/jsx-runtime':jsxModule,
  '@/components/ui/button':uiModule,'@/components/ui/dialog':uiModule,'@/components/ui/input':uiModule,
};
function replaceImports(source,imports) {
  for (const [name,value] of Object.entries(imports)) {
    source = source.replaceAll('from ' + JSON.stringify(name),'from ' + JSON.stringify(value))
      .replaceAll("from '" + name + "'",'from ' + JSON.stringify(value));
  }
  return source;
}
const HandoffLogin = (await import(moduleUrl(replaceImports(compile('app/login/tz-handoff.tsx'),commonImports)))).default;
const navigation = moduleUrl(replaceImports(compile('lib/admin-navigation.ts'), {
  './sport-navigation':moduleUrl('export const leaguePageHref=league=>"/?league="+league;'),
}));
const entryBundle=await build({entryPoints:['app/login/tz-mobile-entry.ts'],bundle:true,write:false,platform:'node',format:'esm',target:'node24',logLevel:'silent'});
const versionModule=moduleUrl(readFileSync(new URL('../tz-login-bookmark/mobile-version.js',import.meta.url),'utf8'));
const LoginPage = (await import(moduleUrl(replaceImports(
  compile('app/login/login-screen.tsx').replace(/import ['"]\.\/[^'"]+\.css['"];?/g,''), {
    ...commonImports,
    '@/lib/admin-navigation':navigation,
    '@/lib/login-source':moduleUrl(compile('lib/login-source.ts')),
    '@/lib/tz-mobile-handoff-clock':moduleUrl(compile('lib/tz-mobile-handoff-clock.ts')),
    '@/hooks/use-mobile':moduleUrl('export const useIsMobile=()=>globalThis.__tzHandoffUiMobile===true;'),
    'lucide-react':moduleUrl('export const Eye="Eye",EyeOff="EyeOff",Gamepad2="Gamepad2";'),
    './turnstile-widget':moduleUrl('export default "TurnstileWidget";'),
    './tz-browser-login':moduleUrl('export default "TzBrowserLogin";'),
    './tz-handoff':moduleUrl('export default "TzHandoff";'),
    './tz-bookmark':moduleUrl('export default "TzBookmark"; export const BookmarkSetup="BookmarkSetup";'),
    './tz-mobile-bookmark':moduleUrl('export default "TzMobileBookmark"; export const MobileBookmarkSetup="MobileBookmarkSetup";'),
    './tz-mobile-entry':moduleUrl(entryBundle.outputFiles[0].text),
    '../../tz-login-bookmark/mobile-version.js':versionModule,
    '@/tz-login-bookmark/mobile-version.js':versionModule,
    './tz-bookmark-controller':moduleUrl('export const PRODUCTION_TZ_BOOKMARK_ORIGIN="https://arena-sports-board.onrender.com";'),
    './use-login-viewport':moduleUrl('export const useLoginViewport=()=>null;'),
  },
)))).default;

function renderer(Component,props={}) {
  let cursor=0;
  const slots=[],queued=[];
  const changed=(previous,next)=>!previous||!next||next.some((value,index)=>value!==previous[index]);
  const harness={
    state(initial) {
      const index=cursor++;
      slots[index]??={value:typeof initial==='function'?initial():initial};
      return [slots[index].value,value=>{slots[index].value=typeof value==='function'?value(slots[index].value):value;}];
    },
    ref(initial) { const index=cursor++; return slots[index]??={current:initial}; },
    effect(fn,deps) {
      const index=cursor++;
      if (changed(slots[index]?.deps,deps)) {
        const previous=slots[index];
        slots[index]={kind:'effect',fn,deps};
        queued.push(()=>{previous?.cleanup?.();slots[index].cleanup=fn();});
      }
    },
    callback(fn,deps) {
      const index=cursor++;
      if (changed(slots[index]?.deps,deps)) slots[index]={fn,deps};
      return slots[index].fn;
    },
    render() {
      cursor=0;
      globalThis.__tzHandoffUiHarness=harness;
      const tree=Component(props);
      queued.splice(0).forEach(run=>run());
      return tree;
    },
    restartEffects() {
      slots.filter(slot=>slot?.kind==='effect').forEach(slot=>slot.cleanup?.());
      slots.filter(slot=>slot?.kind==='effect').forEach(slot=>{slot.cleanup=slot.fn();});
    },
    unmount() { slots.forEach(slot=>slot?.cleanup?.()); },
  };
  return harness;
}
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree||typeof tree!=='object') return [];
  return [tree,...nodes(tree.props?.children)];
}
const artifact=readFileSync(new URL('../app/login/tz-mobile-bookmark-data.ts',import.meta.url),'utf8');
const bookmarklet=JSON.parse(artifact.match(/export const PRODUCTION_MOBILE_BOOKMARKLET_URL = (.*);\n$/)[1]);
const program=decodeURIComponent(bookmarklet.slice('javascript:'.length));
const runStoredBookmark=()=>vm.runInNewContext(program,{window,document:new Proxy({},{get(){throw Error('Preparation must not access document data');}}),URLSearchParams});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const ATTEMPT='a'.repeat(64),PAIR_SECRET='b'.repeat(64);
const session=()=>({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,username:'fixture-tz',expiresAt:Date.now()+10_000});
const callbacks=(overrides={})=>({onComplete:assert.fail,onCancel:assert.fail,onError:assert.fail,...overrides});
function setup(t,{timers=false,search='',mobile=false,standalone=false,displayStandalone=false}={}) {
  const original={fetch:globalThis.fetch,window:globalThis.window,navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator'),harness:globalThis.__tzHandoffUiHarness,mobile:globalThis.__tzHandoffUiMobile};
  globalThis.__tzHandoffUiMobile=mobile;
  const listeners=new Map(),redirects=[],copied=[],storage=new Map();
  globalThis.window={
    location:{search,pathname:'/login',href:'https://site.test/login'+search,protocol:'https:',origin:'https://site.test',assign:path=>redirects.push(path),replace:path=>redirects.push(path)},setTimeout,clearTimeout,
    innerWidth:mobile?393:1280,
    CustomEvent:class {constructor(type,options){this.type=type;this.detail=options.detail;}},
    dispatchEvent:event=>{listeners.get(event.type)?.forEach(fn=>fn(event));return true;},
    matchMedia:query=>({matches:displayStandalone&&query==='(display-mode: standalone)'}),
    sessionStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)},
    navigator:{userAgent:'fixture',maxTouchPoints:0,standalone,clipboard:{writeText:async value=>{copied.push(value);}}},
    addEventListener(type,fn) { if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn); },
    removeEventListener(type,fn) { listeners.get(type)?.delete(fn); },
  };
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:window.navigator});
  if(timers)t.mock.timers.enable({apis:['setTimeout','Date'],now:1_700_000_000_000});
  t.after(()=>{
    globalThis.fetch=original.fetch;globalThis.window=original.window;
    if(original.navigator)Object.defineProperty(globalThis,'navigator',original.navigator);else delete globalThis.navigator;
    if(original.mobile===undefined)delete globalThis.__tzHandoffUiMobile;else globalThis.__tzHandoffUiMobile=original.mobile;
    if(original.harness===undefined)delete globalThis.__tzHandoffUiHarness;
    else globalThis.__tzHandoffUiHarness=original.harness;
  });
  return {redirects,copied,storage,emit:(type,event={})=>listeners.get(type)?.forEach(fn=>fn(event))};
}

test('server-ready status completes exactly once and scopes every request to its owner attempt',async t=>{
  setup(t,{timers:true});
  const calls=[];let polls=0,completed=0;
  globalThis.fetch=async(path,options={})=>{
    calls.push({path,...options});
    if(options.method==='POST')return Response.json({signedIn:true,platforms:true});
    if(options.method==='DELETE')return Response.json({ok:true});
    return Response.json({status:++polls===1?'pending':'ready'});
  };
  const ui=renderer(HandoffLogin,{session:session(),...callbacks({onComplete:async result=>{assert.equal(result.signedIn,true);completed++;}})});
  ui.render();t.mock.timers.tick(2_000);await flush();t.mock.timers.tick(2_000);await flush();
  t.mock.timers.tick(20_000);await flush();
  assert.equal(completed,1);
  assert.equal(calls.filter(call=>call.method==='POST').length,1);
  assert.equal(calls.at(-1).path,'/api/tz-handoff/complete');
  assert.ok(calls.every(call=>call.headers['X-TZ-Login-Attempt']===ATTEMPT));
  assert.ok(calls.every(call=>call.body===undefined));
  ui.unmount();t.mock.timers.tick(0);await flush();
  assert.equal(calls.filter(call=>call.method==='DELETE').length,0);
});

test('pairing secret is copied only by a click, never placed in links or visible markup',async t=>{
  const browser=setup(t,{timers:true});
  globalThis.fetch=async()=>Response.json({ok:true});
  const current=session();
  const ui=renderer(HandoffLogin,{session:current,...callbacks()});
  let tree=ui.render();
  assert.deepEqual(browser.copied,[]);
  assert.equal(JSON.stringify(tree).includes(PAIR_SECRET),false);
  assert.match(JSON.stringify(tree),/手機流程尚待真機驗收/);
  const links=nodes(tree).filter(node=>node.type==='a');
  assert.deepEqual(links.map(node=>node.props.href),['/tz-login-helper.zip','/tz-login-safari.user.js','https://apps.apple.com/tw/app/userscripts/id1463298887','https://www.tz6868.com/login?id=login']);
  assert.ok(links.filter(node=>node.props.target==='_blank').every(node=>node.props.rel==='noopener noreferrer'));
  const official=links.find(node=>node.props.href==='https://www.tz6868.com/login?id=login');
  assert.equal(official.props.rel,'noopener noreferrer');
  await nodes(tree).find(node=>node.type==='Button'&&node.props.children==='複製配對資料').props.onClick();
  assert.deepEqual(JSON.parse(browser.copied[0]),{origin:'https://site.test',attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:current.expiresAt,username:'fixture-tz'});
  tree=ui.render();assert.ok(nodes(tree).some(node=>node.props?.children==='已複製配對資料'));
  ui.unmount();t.mock.timers.tick(0);await flush();
});

test('clipboard failure is recoverable and cannot submit provider credentials',async t=>{
  setup(t,{timers:true});globalThis.fetch=async()=>Response.json({ok:true});
  window.navigator.clipboard.writeText=async()=>{throw Error('permission denied');};
  const ui=renderer(HandoffLogin,{session:session(),...callbacks()});
  await nodes(ui.render()).find(node=>node.props?.children==='複製配對資料').props.onClick();
  assert.match(nodes(ui.render()).find(node=>node.props?.role==='alert').props.children,/未允許複製/);
  ui.unmount();t.mock.timers.tick(0);await flush();
});

test('cancel waits for its DELETE and a deadline never completes a stale attempt',async t=>{
  setup(t,{timers:true});
  const calls=[];let release,cancelled=0;
  globalThis.fetch=(path,options={})=>{calls.push({path,...options});return new Promise(resolve=>{release=resolve;});};
  const ui=renderer(HandoffLogin,{session:session(),...callbacks({onCancel:()=>{cancelled++;}})});
  ui.render().props.onOpenChange(false);await flush();
  assert.equal(cancelled,0);assert.deepEqual(calls.map(call=>call.method),['DELETE']);
  release(Response.json({ok:true}));await flush();assert.equal(cancelled,1);
  t.mock.timers.tick(20_000);await flush();assert.equal(calls.length,1);ui.unmount();
});

test('expiry cancels the exact attempt and reports that pairing must restart',async t=>{
  setup(t,{timers:true});const calls=[];let message='';
  globalThis.fetch=async(path,options={})=>{calls.push({path,...options});return Response.json(options.method==='DELETE'?{ok:true}:{status:'pending'});};
  const ui=renderer(HandoffLogin,{session:{...session(),expiresAt:Date.now()+3_000},...callbacks({onError:value=>{message=value;}})});
  ui.render();t.mock.timers.tick(3_000);await flush();
  assert.ok(calls.some(call=>call.method==='DELETE'&&call.headers['X-TZ-Login-Attempt']===ATTEMPT));
  assert.equal(calls.some(call=>call.method==='POST'),false);assert.match(message,/配對已逾時/);ui.unmount();
});

test('late ready results after unmount cannot invoke complete',async t=>{
  setup(t,{timers:true});const calls=[];let release;
  globalThis.fetch=(path,options={})=>{
    calls.push(options.method||'GET');
    return options.method==='DELETE'?Promise.resolve(Response.json({ok:true})):new Promise(resolve=>{release=resolve;});
  };
  const ui=renderer(HandoffLogin,{session:session(),...callbacks()});
  ui.render();t.mock.timers.tick(2_000);await flush();ui.unmount();t.mock.timers.tick(0);await flush();
  release(Response.json({status:'ready'}));await flush();assert.deepEqual(calls,['GET','DELETE']);
});

test('a different-tab conflict stops polling and never completes or claims cancellation succeeded',async t=>{
  setup(t,{timers:true});let message='';const calls=[];
  globalThis.fetch=async(path,options={})=>{calls.push(options.method||'GET');return Response.json({error:'登入識別碼不符'},{status:409});};
  const ui=renderer(HandoffLogin,{session:session(),...callbacks({onError:value=>{message=value;}})});
  ui.render();t.mock.timers.tick(2_000);await flush();t.mock.timers.tick(20_000);await flush();
  assert.deepEqual(calls,['GET','DELETE']);assert.match(message,/未能確認取消結果/);ui.unmount();
});

test('strict-mode effect restart preserves pairing; actual unmount cancels once',async t=>{
  setup(t,{timers:true});const calls=[];
  globalThis.fetch=async(path,options={})=>{calls.push(options.method||'GET');return Response.json({ok:true});};
  const ui=renderer(HandoffLogin,{session:session(),...callbacks()});
  ui.render();ui.restartEffects();t.mock.timers.tick(0);await flush();assert.deepEqual(calls,[]);
  ui.unmount();t.mock.timers.tick(0);await flush();assert.deepEqual(calls,['DELETE']);
});

test('pagehide cancels and back-forward restoration clears the old pairing',async t=>{
  const browser=setup(t,{timers:true});let message='';const calls=[];
  globalThis.fetch=async(path,options={})=>{calls.push(options.method||'GET');return Response.json({ok:true});};
  const ui=renderer(HandoffLogin,{session:session(),...callbacks({onError:value=>{message=value;}})});
  ui.render();browser.emit('pagehide');await flush();browser.emit('pageshow',{persisted:true});
  assert.deepEqual(calls,['DELETE']);assert.equal(message,'登入配對已中斷，請重新開始。');ui.unmount();
});

async function preparedPage(t,{username='fixture-tz',enabled=true,browserEnabled=false,startResult,postHandler,origin='https://arena-sports-board.onrender.com',mobile=false,mobileEntry=false,search='',timers=false,completeCaptcha=true,confirmReady=true,prefill,storageUnavailable=false,subframe=false,standalone=false,displayStandalone=false}={}) {
  const browser=setup(t,{mobile,timers,search,standalone,displayStandalone}),calls=[];
  window.location.origin=origin;window.location.pathname=mobileEntry?'/login/mobile':'/login';window.location.href=origin+window.location.pathname+search;window.top=subframe?{}:window;
  if(prefill)for(const [key,value] of Object.entries(prefill))browser.storage.set(key,value);
  if(storageUnavailable)Object.defineProperty(window,'sessionStorage',{get(){throw Error('blocked storage');}});
  globalThis.fetch=async(path,options={})=>{
    calls.push({path,...options});
    if(options.method==='POST') {
      if(postHandler)return postHandler(path,options);
      if(path==='/api/tz-handoff'||path==='/api/tz-handoff?mobile=1')return Response.json(startResult||{attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+180_000,...(path.endsWith('?mobile=1')?{serverNow:Date.now()}:{})});
      if(path==='/api/tz-browser-login')return Response.json({attemptId:'12345678-1234-4123-8123-123456789abc',viewUrl:'https://relay.example/s/fixture',expiresAt:Date.now()+180_000});
      return Response.json({signedIn:true,source:username==='dvp060'?'ofa':'tz'});
    }
    if(options.method==='DELETE')return Response.json({ok:true});
    if(path==='/api/session')return Response.json({signedIn:false,turnstileRequired:true,turnstileSiteKey:'site-fixture-key',tzHandoffLoginEnabled:enabled,tzBrowserLoginEnabled:browserEnabled});
    if(path==='/api/tz-login-config')return Response.json({required:true,provider:'turnstile',siteKey:'official-fixture-key',action:'login'});
    throw new Error('Unexpected test request: '+path);
  };
  const ui=renderer(LoginPage,{mobileEntry});ui.render();await flush();
  if(username!==null)nodes(ui.render()).find(node=>node.type==='Input'&&node.props.autoComplete==='username').props.onChange({target:{value:username}});
  ui.render();await flush();let tree=nodes(ui.render());
  if(confirmReady&&(mobileEntry||mobile||new URLSearchParams(search).get('mobile')==='1')){runStoredBookmark();tree=nodes(ui.render());}
  if(completeCaptcha)for(const node of tree.filter(node=>node.type==='TurnstileWidget'))node.props.onToken(node.props.source==='tz'?'official-captcha-fixture':'site-captcha-fixture');
  const password=tree.find(node=>node.type==='Input'&&node.props.id==='login-password');
  if(password)password.props.onChange({target:{value:'password-fixture'}});
  tree=nodes(ui.render());
  return {ui,calls,browser,tree,submit:()=>tree.find(node=>node.type==='form').props.onSubmit({preventDefault(){}})};
}

test('bookmark handoff takes priority over the browser relay but retains the site CAPTCHA',async t=>{
  const page=await preparedPage(t,{browserEnabled:true});
  assert.equal(page.tree.some(node=>node.type==='Input'&&node.props.id==='login-password'),false);
  assert.equal(page.tree.some(node=>node.type==='TurnstileWidget'&&node.props.source==='tz'),false);
  assert.equal(page.calls.some(call=>call.path==='/api/tz-login-config'),false);
  assert.equal(page.tree.filter(node=>node.type==='TurnstileWidget').length,1);
  assert.ok(page.tree.some(node=>node.type==='BookmarkSetup'&&node.props.supported===true));
  assert.equal(page.tree.some(node=>node.type==='a'&&node.props.href==='/tz-login-helper.zip'),false);
  await page.submit();
  const post=page.calls.find(call=>call.method==='POST');
  assert.equal(post.path,'/api/tz-handoff');
  assert.deepEqual(JSON.parse(post.body),{username:'fixture-tz',turnstileToken:'site-captcha-fixture',portal:true});
  const handoff=nodes(page.ui.render()).find(node=>node.type==='TzBookmark');
  assert.equal(handoff.props.session.pairSecret,PAIR_SECRET);
  assert.equal(nodes(page.ui.render()).some(node=>node.type==='TzBrowserLogin'),false);
  await handoff.props.onComplete({signedIn:true,source:'tz',platforms:true});
  assert.deepEqual(page.browser.redirects,['/platforms']);page.ui.unmount();
});

test('the original mobile login prepares the bookmark on the same page before any CAPTCHA, pairing or TZ launch',async t=>{
  const page=await preparedPage(t,{mobile:true,completeCaptcha:false,confirmReady:false});
  window.open=()=>assert.fail('An unprepared mobile form must not launch TZ');
  assert.ok(page.tree.some(node=>node.type==='MobileBookmarkSetup'&&node.props.supported===true));
  assert.equal(page.tree.find(node=>node.type==='main').props['data-mobile-handoff'],'true');
  assert.equal(page.tree.some(node=>node.type==='BookmarkSetup'||node.type==='TurnstileWidget'),false);
  const button=page.tree.find(node=>node.type==='Button'&&node.props.type==='submit');
  assert.equal(button.props.disabled,true);
  await page.submit();
  assert.equal(page.calls.some(call=>call.method==='POST'),false);
  assert.deepEqual(page.browser.redirects,[]);assert.equal(page.browser.storage.size,0);
  assert.equal(nodes(page.ui.render()).some(node=>['TzBookmark','TzMobileBookmark','TzBrowserLogin'].includes(node.type)),false);
  page.ui.unmount();
});

test('the original mobile login uses its saved production bookmark and creates one inline pairing without a detour',async t=>{
  const page=await preparedPage(t,{mobile:true,browserEnabled:true});
  assert.ok(page.tree.some(node=>node.type==='MobileBookmarkSetup'));
  assert.ok(page.tree.some(node=>node.props?.children==='正式書籤已確認'));
  assert.equal(page.tree.filter(node=>node.type==='TurnstileWidget').length,1);
  assert.deepEqual(page.browser.redirects,[]);
  await page.submit();
  const posts=page.calls.filter(call=>call.method==='POST');assert.equal(posts.length,1);
  assert.equal(posts[0].path,'/api/tz-handoff?mobile=1');
  assert.deepEqual(JSON.parse(posts[0].body),{username:'fixture-tz',turnstileToken:'site-captcha-fixture',portal:true});
  const tree=nodes(page.ui.render()),handoff=tree.find(node=>node.type==='TzMobileBookmark');
  assert.ok(handoff);assert.equal(handoff.props.inline,true);
  assert.equal(tree.find(node=>node.type==='form').props.hidden,true);
  assert.equal(tree.some(node=>node.type==='TzBookmark'||node.type==='TzBrowserLogin'),false);
  assert.ok(tree.some(node=>node.type==='main'&&node.props.className.includes('yj-login')&&node.props['data-mobile-handoff']==='true'));
  assert.deepEqual(page.browser.redirects,[]);assert.equal(page.browser.storage.size,0);
  assert.ok(page.calls.every(call=>call.path.startsWith('/api/')));
  assert.equal(JSON.stringify(page.calls).includes('xingzhun-tz-handoff-test'),false);
  await handoff.props.onComplete({signedIn:true,source:'tz',platforms:true});
  assert.deepEqual(page.browser.redirects,['/platforms']);page.ui.unmount();
});

test('the existing mobile=1 link starts inline on the original login even with a wide viewport',async t=>{
  const page=await preparedPage(t,{mobile:false,search:'?mobile=1&portal=1'});
  assert.ok(page.tree.some(node=>node.type==='MobileBookmarkSetup'));
  assert.deepEqual(page.browser.redirects,[]);
  await page.submit();
  assert.equal(page.calls.find(call=>call.method==='POST').path,'/api/tz-handoff?mobile=1');
  const handoff=nodes(page.ui.render()).find(node=>node.type==='TzMobileBookmark');
  assert.equal(handoff.props.inline,true);assert.deepEqual(page.browser.redirects,[]);page.ui.unmount();
});

for(const [key,value] of [
  ['portal','1'],['basketball','league=KBL&view=analysis'],
  ['football','/?league=FOOTBALL&competition=hkg.1'],
])test(`the Safari link preserves the requested ${key} destination without credentials or another mobile page`,async t=>{
  const search='?'+new URLSearchParams({[key]:value,username:'do-not-copy',password:'do-not-copy',token:'do-not-copy'});
  const page=await preparedPage(t,{mobile:true,search,completeCaptcha:false,confirmReady:false});
  await page.tree.find(node=>node.type==='Button'&&node.props.children==='複製正式登入連結').props.onClick();
  assert.equal(page.browser.copied.length,1);
  const destination=new URL(page.browser.copied[0]);
  assert.equal(destination.origin,'https://arena-sports-board.onrender.com');
  assert.equal(destination.pathname,'/login');assert.equal(destination.searchParams.get('mobile'),'1');
  assert.equal(destination.searchParams.get(key),value);
  for(const secret of ['username','password','token'])assert.equal(destination.searchParams.has(secret),false);
  assert.deepEqual(page.browser.redirects,[]);
  assert.equal(page.calls.some(call=>call.method==='POST'),false);page.ui.unmount();
});

test('blocked sessionStorage does not prevent preparing and pairing on the original mobile login',async t=>{
  const page=await preparedPage(t,{mobile:true,storageUnavailable:true});
  await page.submit();
  assert.equal(page.calls.find(call=>call.method==='POST').path,'/api/tz-handoff?mobile=1');
  assert.ok(nodes(page.ui.render()).some(node=>node.type==='TzMobileBookmark'&&node.props.inline));
  assert.deepEqual(page.browser.redirects,[]);page.ui.unmount();
});

test('the legacy mobile route restores an old one-use account transfer and still pairs inline',async t=>{
  const prefill={'xingzhun-mobile-login-account':JSON.stringify({username:'fixture-tz',savedAt:Date.now()})};
  const page=await preparedPage(t,{mobile:false,mobileEntry:true,username:null,prefill});
  assert.equal(page.tree.find(node=>node.type==='Input'&&node.props.autoComplete==='username').props.value,'fixture-tz');
  assert.equal(page.browser.storage.size,0);
  assert.ok(page.tree.some(node=>node.type==='MobileBookmarkSetup'));
  await page.submit();
  assert.equal(page.calls.find(call=>call.method==='POST').path,'/api/tz-handoff?mobile=1');
  const handoff=nodes(page.ui.render()).find(node=>node.type==='TzMobileBookmark');
  assert.equal(handoff.props.inline,true);
  assert.equal(nodes(page.ui.render()).some(node=>node.type==='TzBookmark'),false);page.ui.unmount();
});

for(const options of [{mobile:true},{search:'?mobile=1'},{mobileEntry:true}])test(`an empty mobile account shows bookmark preparation without a misleading password form: ${JSON.stringify(options)}`,async t=>{
  const page=await preparedPage(t,{...options,username:null,confirmReady:false,completeCaptcha:false});
  assert.ok(page.tree.some(node=>node.type==='MobileBookmarkSetup'));
  assert.equal(page.tree.some(node=>node.type==='Input'&&node.props.id==='login-password'),false);
  assert.equal(page.tree.some(node=>node.type==='TurnstileWidget'),false);
  await page.submit();assert.equal(page.calls.some(call=>call.method==='POST'),false);
  runStoredBookmark();let tree=nodes(page.ui.render());
  for(const widget of tree.filter(node=>node.type==='TurnstileWidget'))widget.props.onToken('site-captcha-fixture');
  tree=nodes(page.ui.render());await tree.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  assert.equal(page.calls.some(call=>call.method==='POST'),false);
  assert.deepEqual(page.browser.redirects,[]);page.ui.unmount();
});

test('mobile setup cannot expose CAPTCHA or create a pairing before the actual saved bookmark check',async t=>{
  const page=await preparedPage(t,{mobileEntry:true,confirmReady:false});
  assert.equal(page.tree.find(node=>node.type==='Button'&&node.props.type==='submit').props.disabled,true);
  assert.equal(page.tree.some(node=>node.type==='TurnstileWidget'),false);
  assert.equal(page.tree.some(node=>node.type==='input'&&node.props.type==='checkbox'),false);
  await page.submit();assert.equal(page.calls.some(call=>call.method==='POST'),false);page.ui.unmount();
});

test('old or malformed bookmark confirmations cannot unlock preparation; the actual current bookmark only unlocks CAPTCHA',async t=>{
  const page=await preparedPage(t,{mobileEntry:true,confirmReady:false,completeCaptcha:false});
  for(const detail of [null,{},[],{version:'test-version'},{version:'2026-12-04.1'},{version:MOBILE_BOOKMARK_VERSION,token:'untrusted'}]){
    page.browser.emit(MOBILE_BOOKMARK_CHECK_EVENT,{detail});
    const tree=nodes(page.ui.render());
    assert.equal(tree.some(node=>node.type==='TurnstileWidget'),false);
    await tree.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  }
  assert.equal(page.calls.some(call=>call.method==='POST'),false);
  runStoredBookmark();
  const tree=nodes(page.ui.render());
  assert.equal(tree.filter(node=>node.type==='TurnstileWidget').length,1);
  assert.ok(tree.some(node=>node.props.children==='正式書籤已確認'));
  assert.equal(tree.some(node=>node.type==='TzMobileBookmark'),false);
  assert.equal(page.calls.some(call=>call.method==='POST'),false);
  assert.deepEqual(page.browser.redirects,[]);page.ui.unmount();
});

for(const context of [{origin:'https://xingzhun-tz-handoff-test.onrender.com'},{origin:'https://evil.test'},{subframe:true}])test(`valid version events cannot unlock a foreign or framed mobile entry: ${JSON.stringify(context)}`,async t=>{
  const page=await preparedPage(t,{mobileEntry:true,confirmReady:false,...context});
  page.browser.emit(MOBILE_BOOKMARK_CHECK_EVENT,{detail:{version:MOBILE_BOOKMARK_VERSION}});
  const tree=nodes(page.ui.render());
  assert.equal(tree.some(node=>node.type==='TurnstileWidget'),false);
  assert.equal(tree.find(node=>node.type==='Button'&&node.props.type==='submit').props.disabled,true);
  await tree.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  assert.equal(page.calls.some(call=>call.method==='POST'),false);page.ui.unmount();
});

for(const context of [{mobile:true},{mobileEntry:true},{search:'?mobile=1'}])for(const mode of [{standalone:true},{displayStandalone:true}])test(`the saved bookmark cannot unlock login in a home-screen app: ${JSON.stringify({...context,...mode})}`,async t=>{
  const page=await preparedPage(t,{...context,...mode});
  const tree=nodes(page.ui.render());
  assert.equal(tree.some(node=>node.type==='TurnstileWidget'),false);
  assert.ok(JSON.stringify(tree).includes('請先改用 Safari 開啟星準'));
  assert.equal(tree.find(node=>node.type==='Button'&&node.props.type==='submit').props.disabled,true);
  await tree.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  assert.equal(page.calls.some(call=>call.method==='POST'),false);page.ui.unmount();
});

test('entering standalone mode after a valid check is rejected at submit without waiting for a focus event',async t=>{
  const page=await preparedPage(t,{mobile:true});
  window.navigator.standalone=true;
  await page.submit();
  assert.equal(page.calls.some(call=>call.method==='POST'),false);
  let tree=nodes(page.ui.render());assert.equal(tree.some(node=>node.type==='TurnstileWidget'),false);
  window.navigator.standalone=false;page.browser.emit('focus');
  tree=nodes(page.ui.render());assert.equal(tree.some(node=>node.type==='TurnstileWidget'),false);
  runStoredBookmark();tree=nodes(page.ui.render());
  assert.equal(tree.filter(node=>node.type==='TurnstileWidget').length,1);page.ui.unmount();
});

test('a bookmark check is not persisted into a newly opened mobile page',async t=>{
  const first=await preparedPage(t,{mobileEntry:true});
  assert.equal(first.tree.filter(node=>node.type==='TurnstileWidget').length,1);
  const prefill=Object.fromEntries(first.browser.storage);first.ui.unmount();
  const next=await preparedPage(t,{mobileEntry:true,confirmReady:false,prefill});
  assert.equal(next.tree.some(node=>node.type==='TurnstileWidget'),false);
  assert.equal(next.tree.find(node=>node.type==='Button'&&node.props.type==='submit').props.disabled,true);
  next.ui.unmount();
});

test('the mobile entry still requires a fresh site CAPTCHA after the bookmark version is confirmed',async t=>{
  const page=await preparedPage(t,{mobileEntry:true,completeCaptcha:false});
  assert.equal(page.tree.find(node=>node.type==='Button'&&node.props.type==='submit').props.disabled,true);
  await page.submit();
  assert.equal(page.calls.some(call=>call.method==='POST'),false);
  assert.deepEqual(page.browser.redirects,[]);page.ui.unmount();
});

test('mobile cancellation retains the bookmark check and a new attempt requires only a fresh CAPTCHA',async t=>{
  const page=await preparedPage(t,{mobile:true});
  await page.submit();
  const handoff=nodes(page.ui.render()).find(node=>node.type==='TzMobileBookmark');
  assert.ok(handoff);handoff.props.onCancel();
  let tree=nodes(page.ui.render());
  assert.equal(tree.some(node=>node.type==='TzMobileBookmark'),false);
  assert.equal(tree.find(node=>node.type==='Button'&&node.props.type==='submit').props.disabled,true);
  await tree.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  assert.equal(page.calls.filter(call=>call.method==='POST').length,1);
  tree.find(node=>node.type==='TurnstileWidget').props.onToken('refreshed-captcha');
  tree=nodes(page.ui.render());await tree.find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  const posts=page.calls.filter(call=>call.method==='POST');
  assert.equal(posts.length,2);assert.equal(JSON.parse(posts[1].body).turnstileToken,'refreshed-captcha');
  assert.deepEqual(page.browser.redirects,[]);page.ui.unmount();
});

test('mobile handoff selects the mobile setup and inline handoff while preserving site CAPTCHA and platform routing',async t=>{
  const page=await preparedPage(t,{mobile:true,mobileEntry:true,browserEnabled:true});
  assert.ok(page.tree.some(node=>node.type==='MobileBookmarkSetup'&&node.props.supported===true));
  assert.equal(page.tree.some(node=>node.type==='BookmarkSetup'),false);
  assert.equal(page.tree.filter(node=>node.type==='TurnstileWidget').length,1);
  assert.equal(page.tree.some(node=>node.type==='Input'&&node.props.id==='login-password'),false);
  assert.equal(page.calls.some(call=>call.path==='/api/tz-login-config'),false);
  await page.submit();
  const post=page.calls.find(call=>call.method==='POST');
  assert.equal(post.path,'/api/tz-handoff?mobile=1');
  assert.deepEqual(JSON.parse(post.body),{username:'fixture-tz',turnstileToken:'site-captcha-fixture',portal:true});
  const tree=nodes(page.ui.render()),handoff=tree.find(node=>node.type==='TzMobileBookmark');
  assert.ok(handoff);assert.equal(handoff.props.session.pairSecret,PAIR_SECRET);
  assert.equal(tree.some(node=>node.type==='TzBookmark'||node.type==='TzBrowserLogin'),false);
  await handoff.props.onComplete({signedIn:true,source:'tz',platforms:true});
  assert.deepEqual(page.browser.redirects,['/platforms']);page.ui.unmount();
});

test('mobile handoff applies the real server-clock normalization and debits the monotonic request duration',async t=>{
  let monotonic=100;
  t.mock.method(performance,'now',()=>monotonic);
  const page=await preparedPage(t,{mobile:true,mobileEntry:true,timers:true,postHandler(path){
    assert.equal(path,'/api/tz-handoff?mobile=1');
    monotonic+=250;
    const serverNow=Date.now()+60000;
    return Response.json({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,serverNow,expiresAt:serverNow+180000});
  }});
  await page.submit();
  const handoff=nodes(page.ui.render()).find(node=>node.type==='TzMobileBookmark');
  assert.ok(handoff);assert.equal(handoff.props.session.expiresAt,Date.now()+179750);
  assert.equal(page.calls.some(call=>call.method==='DELETE'),false);page.ui.unmount();
});

test('a viewport change during mobile pairing cannot switch the active login back to the desktop controller',async t=>{
  let release;
  const page=await preparedPage(t,{mobile:true,mobileEntry:true,postHandler:()=>new Promise(resolve=>{release=resolve;})});
  const pending=page.submit();
  globalThis.__tzHandoffUiMobile=false;page.ui.render();
  release(Response.json({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,serverNow:Date.now(),expiresAt:Date.now()+180000}));
  await pending;
  let tree=nodes(page.ui.render());
  assert.ok(tree.some(node=>node.type==='TzMobileBookmark'));assert.equal(tree.some(node=>node.type==='TzBookmark'),false);
  globalThis.__tzHandoffUiMobile=true;tree=nodes(page.ui.render());
  assert.ok(tree.some(node=>node.type==='TzMobileBookmark'));assert.equal(tree.some(node=>node.type==='TzBookmark'),false);
  assert.equal(page.calls.filter(call=>call.method==='POST').length,1);page.ui.unmount();
});

test('mobile pairing without server clock is revoked before opening the mobile login dialog',async t=>{
  const page=await preparedPage(t,{mobile:true,mobileEntry:true,startResult:{attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+180000}});
  await page.submit();
  const tree=nodes(page.ui.render());
  assert.equal(tree.some(node=>node.type==='TzMobileBookmark'||node.type==='TzBookmark'),false);
  assert.ok(page.calls.some(call=>call.method==='DELETE'&&call.headers['X-TZ-Login-Attempt']===ATTEMPT));
  assert.match(tree.find(node=>node.props?.role==='alert').props.children,/配對資料無效/);page.ui.unmount();
});

for(const [username,enabled,browserEnabled,endpoint,dialog] of [
  ['fixture-tz',false,false,'/api/session?portal=1',null],
  ['fixture-tz',false,true,'/api/tz-browser-login','TzBrowserLogin'],
  ['dvp060',true,true,'/api/session?portal=1',null],
  ['aa3344',true,true,'/api/session?portal=1',null],
])test(`mobile inactive/non-TZ routing remains unchanged: ${username}/${enabled}/${browserEnabled}`,async t=>{
  const page=await preparedPage(t,{mobile:true,username,enabled,browserEnabled});
  assert.equal(page.tree.some(node=>node.type==='MobileBookmarkSetup'),false);
  assert.equal(page.tree.find(node=>node.type==='main').props['data-mobile-handoff'],undefined);
  await page.submit();
  assert.equal(page.calls.find(call=>call.method==='POST').path,endpoint);
  const tree=nodes(page.ui.render());
  assert.equal(tree.some(node=>node.type==='TzHandoff'||node.type==='TzBookmark'||node.type==='TzMobileBookmark'),false);
  if(dialog)assert.ok(tree.some(node=>node.type===dialog));page.ui.unmount();
});

for(const [username,enabled,browserEnabled,endpoint,dialog] of [
  ['fixture-tz',false,false,'/api/session?portal=1',null],
  ['fixture-tz',false,true,'/api/tz-browser-login','TzBrowserLogin'],
  ['dvp060',true,true,'/api/session?portal=1',null],
  ['aa3344',true,true,'/api/session?portal=1',null],
]) {
  test(`inactive/non-TZ handoff leaves existing routing intact: ${username}/${enabled}/${browserEnabled}`,async t=>{
    const page=await preparedPage(t,{username,enabled,browserEnabled});await page.submit();
    assert.equal(page.calls.find(call=>call.method==='POST').path,endpoint);
    assert.equal(nodes(page.ui.render()).some(node=>node.type==='TzHandoff'||node.type==='TzBookmark'),false);
    if(dialog)assert.ok(nodes(page.ui.render()).some(node=>node.type===dialog));
    page.ui.unmount();
  });
}

test('two submits before rendering create only one pairing',async t=>{
  let release;
  const page=await preparedPage(t,{postHandler:()=>new Promise(resolve=>{release=resolve;})});
  const first=page.submit(),second=page.submit();
  assert.equal(page.calls.filter(call=>call.method==='POST').length,1);
  release(Response.json({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+180_000}));
  await Promise.all([first,second]);assert.ok(nodes(page.ui.render()).some(node=>node.type==='TzBookmark'));page.ui.unmount();
});

test('invalid pairing secret or overlong lifetime is cancelled and never shown',async t=>{
  for(const bad of [{pairSecret:'invalid'},{expiresAt:Date.now()+240_000},{expiresAt:String(Date.now()+120_000)}]){
    const page=await preparedPage(t,{startResult:{attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+180_000,...bad}});
    await page.submit();const tree=nodes(page.ui.render());
    assert.equal(tree.some(node=>node.type==='TzHandoff'||node.type==='TzBookmark'),false);
    assert.ok(page.calls.some(call=>call.method==='DELETE'&&call.headers['X-TZ-Login-Attempt']===ATTEMPT));
    assert.match(tree.find(node=>node.props?.role==='alert').props.children,/配對未能建立/);page.ui.unmount();
  }
});

test('late pairing creation after page unmount is revoked without exposing pairing data',async t=>{
  let release;
  const page=await preparedPage(t,{postHandler:()=>new Promise(resolve=>{release=resolve;})});
  const pending=page.submit();page.ui.unmount();
  release(Response.json({attemptId:ATTEMPT,pairSecret:PAIR_SECRET,expiresAt:Date.now()+180_000}));
  await pending;
  assert.ok(page.calls.some(call=>call.method==='DELETE'&&call.headers['X-TZ-Login-Attempt']===ATTEMPT));
  assert.deepEqual(page.browser.redirects,[]);
});

test('bookmark-only login retains original completion routing',async t=>{
  const page=await preparedPage(t);
  await page.submit();
  const tree=nodes(page.ui.render());
  const bookmark=tree.find(node=>node.type==='TzBookmark');
  assert.ok(bookmark);
  assert.equal(bookmark.props.onUseHelper,undefined);
  assert.equal(tree.some(node=>node.type==='TzHandoff'),false);
  assert.equal(tree.some(node=>node.type==='a'&&['/tz-login-helper.zip','/tz-login-safari.user.js'].includes(node.props.href)),false);
  await bookmark.props.onComplete({signedIn:true,source:'tz',platforms:true});
  assert.deepEqual(page.browser.redirects,['/platforms']);page.ui.unmount();
});

test('bookmark pairing is disabled on an unsupported origin without the removed setup fallback',async t=>{
  const page=await preparedPage(t,{origin:'https://site.test'});
  const setup=page.tree.find(node=>node.type==='BookmarkSetup');
  assert.equal(setup.props.supported,false);
  assert.equal(page.tree.find(node=>node.type==='Button'&&node.props.type==='submit').props.disabled,true);
  await page.submit();
  assert.equal(page.calls.some(call=>call.method==='POST'),false);
  assert.equal(setup.props.onUseHelper,undefined);page.ui.unmount();
});
