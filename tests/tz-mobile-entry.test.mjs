import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {build} from 'esbuild';
import {MOBILE_BOOKMARK_VERSION,MOBILE_BOOKMARK_OWNER_ORIGIN} from '../tz-login-bookmark/mobile-version.js';

const moduleUrl=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const compile=path=>ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;
const bundled=await build({entryPoints:['app/login/tz-mobile-entry.ts'],bundle:true,write:false,platform:'node',format:'esm',target:'node24',logLevel:'silent'});
const {mobileLoginHref,mobileSafariLoginHref,isAppleMobileDevice,isMobileLoginDevice,rememberMobileLoginUsername,takeMobileLoginUsername,isStandaloneMobileLogin,acceptsMobileBookmarkCheck,readMobileBookmarkSetup,rememberMobileBookmarkSetup,forgetMobileBookmarkSetup}=await import(moduleUrl(bundled.outputFiles[0].text));
const NOW=1_700_000_000_000;
function storageWindow(){
  const data=new Map();
  return {data,sessionStorage:{getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)}};
}

test('both route wrappers mount the shared login screen and only the mobile route forces mobile entry',async()=>{
  for(const [path,screenImport,mobile] of [['app/login/page.tsx','./login-screen',false],['app/login/mobile/page.tsx','../login-screen',true]]){
    let code=compile(path);
    for(const [name,url] of Object.entries({
      [screenImport]:moduleUrl('export default "LoginScreen";'),
      'react/jsx-runtime':moduleUrl('export const jsx=(type,props)=>({type,props});'),
    }))code=code.replaceAll("from '"+name+"'",'from '+JSON.stringify(url)).replaceAll('from '+JSON.stringify(name),'from '+JSON.stringify(url));
    const element=(await import(moduleUrl(code))).default();
    assert.equal(element.type,'LoginScreen');assert.equal(element.props.mobileEntry===true,mobile);
  }
});

test('mobile destination retains existing routing only, excluding account and credentials from URLs',()=>{
  const params=new URLSearchParams({portal:'1',basketball:'league=KBL&view=analysis',football:'/?league=FOOTBALL&competition=hkg.1',admin:'/admin/accounts',mobile:'1',reason:'tz-expired',username:'fixture-account',password:'private',pairSecret:'secret',token:'secret'});
  const destination=new URL(mobileLoginHref(params),'https://arena-sports-board.onrender.com');
  assert.equal(destination.pathname,'/login');
  assert.equal(destination.searchParams.get('mobile'),'1');
  assert.deepEqual([...destination.searchParams.keys()].sort(),['admin','basketball','football','mobile','portal']);
  for(const key of ['portal','basketball','football','admin'])assert.equal(destination.searchParams.get(key),params.get(key));
  assert.equal(mobileLoginHref(new URLSearchParams()),'/login?mobile=1');
});

test('Safari app links always target the official mobile login and include only allowed destination options',()=>{
  const query=new URLSearchParams({portal:'1',basketball:'league=KBL&view=analysis',football:'/?league=FOOTBALL&competition=hkg.1',admin:'/admin/accounts',username:'private-account',password:'private-password',token:'secret',pairSecret:'secret',url:'https://evil.test',redirect_uri:'https://evil.test',returnTo:'https://evil.test'});
  const link=mobileSafariLoginHref(query),destination=new URL(link);
  assert.equal(destination.protocol,'x-safari-https:');
  assert.equal(destination.hostname,'arena-sports-board.onrender.com');
  assert.equal(destination.username,'');assert.equal(destination.password,'');assert.equal(destination.port,'');
  assert.equal(destination.pathname,'/login');assert.equal(destination.hash,'');
  assert.deepEqual([...destination.searchParams.keys()].sort(),['admin','basketball','football','mobile','portal']);
  for(const key of ['portal','basketball','football','admin'])assert.equal(destination.searchParams.get(key),query.get(key));
  assert.equal(mobileSafariLoginHref(new URLSearchParams()),'x-safari-https://arena-sports-board.onrender.com/login?mobile=1');
  assert.equal(link.includes('private-'),false);assert.equal(link.includes('secret'),false);assert.equal(link.includes('evil.test'),false);
});

test('Safari app links are offered for Apple mobile devices including desktop-mode iPad, not Android or Mac',()=>{
  for(const [userAgent,maxTouchPoints,apple] of [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)',5,true],
    ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)',5,true],
    ['Mozilla/5.0 (iPod touch; CPU iPhone OS 17_0 like Mac OS X)',1,true],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',5,true],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)',0,false],
    ['Mozilla/5.0 (Linux; Android 15)',5,false],
    ['Mozilla/5.0 (Windows NT 10.0)',5,false],
  ])assert.equal(isAppleMobileDevice({navigator:{userAgent,maxTouchPoints}}),apple,userAgent);
});

test('account transfer is one-use and expires without retaining authentication data',()=>{
  const win=storageWindow();
  rememberMobileLoginUsername(win,' fixture-account ',NOW);
  assert.equal(win.data.size,1);
  assert.deepEqual(JSON.parse([...win.data.values()][0]),{username:'fixture-account',savedAt:NOW});
  assert.equal(takeMobileLoginUsername(win,NOW+1000),'fixture-account');
  assert.equal(win.data.size,0);
  assert.equal(takeMobileLoginUsername(win,NOW+1000),'');
  rememberMobileLoginUsername(win,'fixture-account',NOW);
  assert.equal(takeMobileLoginUsername(win,NOW+600001),'');assert.equal(win.data.size,0);
});

test('invalid, malformed and future-dated account transfers are discarded',()=>{
  const win=storageWindow();
  rememberMobileLoginUsername(win,'fixture-account',NOW);
  const key=[...win.data.keys()][0];
  for(const raw of ['bad-json','null','{}',JSON.stringify({username:'\u0000bad',savedAt:NOW}),JSON.stringify({username:'x'.repeat(129),savedAt:NOW}),JSON.stringify({username:'fixture-account',savedAt:NOW+1}),JSON.stringify({username:'fixture-account',savedAt:String(NOW)})]){
    win.data.set(key,raw);assert.equal(takeMobileLoginUsername(win,NOW),'');assert.equal(win.data.size,0);
  }
  for(const account of ['','   ','\nfixture-account','x'.repeat(129)]){
    rememberMobileLoginUsername(win,'fixture-account',NOW);
    rememberMobileLoginUsername(win,account,NOW);
    assert.equal(win.data.size,0);
  }
});

test('privacy-mode storage denial leaves the mobile entry usable',()=>{
  const win={get sessionStorage(){throw Error('denied');}};
  assert.doesNotThrow(()=>rememberMobileLoginUsername(win,'fixture-account',NOW));
  assert.equal(takeMobileLoginUsername(win,NOW),'');
});

test('Android phones, tablets and Apple devices use the mobile entry even with a wide viewport',()=>{
  for(const [innerWidth,userAgent,maxTouchPoints,mobile] of [
    [393,'Android Chrome',1,true],
    [915,'Mozilla/5.0 (Linux; Android 15; Pixel 7) Mobile Chrome/131.0',5,true],
    [1024,'Mozilla/5.0 (Linux; Android 14; Tablet) Chrome/125.0',5,true],
    [1024,'iPhone Safari',1,true],
    [1024,'iPad Safari',5,true],[1024,'Macintosh Safari',5,true],
    [1280,'Macintosh Safari',0,false],[1280,'Windows Chrome',0,false],
  ])assert.equal(isMobileLoginDevice({innerWidth,navigator:{userAgent,maxTouchPoints}}),mobile);
});

function bookmarkWindow(path='/login/mobile'){
  const win={location:new URL(path,MOBILE_BOOKMARK_OWNER_ORIGIN),navigator:{standalone:false},matchMedia:query=>({matches:false,media:query})};
  win.top=win;
  return win;
}

test('current formal bookmark checks are accepted only on the two supported login routes',()=>{
  for(const path of ['/login','/login?portal=1','/login?mobile=0','/login?mobile=1','/login?mobile=1&portal=1','/login/mobile','/login/mobile?portal=1']){
    const win=bookmarkWindow(path);
    // The check only confirms setup. It must not inspect authentication or storage.
    for(const key of ['sessionStorage','localStorage','fetch'])Object.defineProperty(win,key,{get(){throw Error('not a login operation');}});
    assert.equal(acceptsMobileBookmarkCheck(win,{version:MOBILE_BOOKMARK_VERSION}),true,path);
  }
});

test('old versions, malformed detail and additional detail fields cannot confirm the bookmark',()=>{
  const win=bookmarkWindow();
  for(const detail of [undefined,null,'2026-12-05.1',[],{},Object.create({version:MOBILE_BOOKMARK_VERSION}),
    {version:'test'},{version:'2026-12-04.1'},{version:1},{version:MOBILE_BOOKMARK_VERSION+' '},
    {version:MOBILE_BOOKMARK_VERSION,token:'unexpected'},{version:MOBILE_BOOKMARK_VERSION,ready:true},
  ])assert.equal(acceptsMobileBookmarkCheck(win,detail),false);
});

test('foreign origins, subframes and unrelated routes cannot confirm the bookmark',()=>{
  for(const path of [
    'https://xingzhun-tz-handoff-test.onrender.com/login/mobile',
    'https://www.tz6868.com/login?mobile=1',
    'https://arena-sports-board.onrender.com.evil.test/login/mobile',
    'http://arena-sports-board.onrender.com/login/mobile',
    '/login-other','/login/mobile-other','/platforms',
  ])assert.equal(acceptsMobileBookmarkCheck(bookmarkWindow(path),{version:MOBILE_BOOKMARK_VERSION}),false,path);
  const frame=bookmarkWindow();frame.top={};
  assert.equal(acceptsMobileBookmarkCheck(frame,{version:MOBILE_BOOKMARK_VERSION}),false);
});

test('Safari home-screen mode cannot confirm a bookmark through either standalone signal',()=>{
  const normal=bookmarkWindow();
  assert.equal(isStandaloneMobileLogin(normal),false);
  for(const signal of ['navigator','display-mode']){
    const win=bookmarkWindow();
    if(signal==='navigator')win.navigator.standalone=true;
    else win.matchMedia=query=>({matches:query==='(display-mode: standalone)'});
    assert.equal(isStandaloneMobileLogin(win),true,signal);
    assert.equal(acceptsMobileBookmarkCheck(win,{version:MOBILE_BOOKMARK_VERSION}),false,signal);
  }
});

function setupStorageWindow(path='/login/mobile'){
  const win=bookmarkWindow(path),data=new Map();
  win.localStorage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};
  for(const key of ['sessionStorage','fetch','open'])Object.defineProperty(win,key,{get(){throw Error('Setup memory must not use account, network or popup operations');}});
  return {win,data};
}

test('the setup preference remembers only the current bookmark version across visits and can be forgotten',()=>{
  for(const path of ['/login','/login?mobile=1','/login/mobile']){
    const {win,data}=setupStorageWindow(path);
    data.set('unrelated-preference','preserve');
    assert.equal(readMobileBookmarkSetup(win),false);
    assert.equal(rememberMobileBookmarkSetup(win,{version:MOBILE_BOOKMARK_VERSION}),true);
    assert.equal(data.size,2);
    assert.deepEqual([...data.values()],['preserve',MOBILE_BOOKMARK_VERSION]);
    assert.equal(readMobileBookmarkSetup(win),true);
    assert.equal(readMobileBookmarkSetup(win),true,'Reading must not consume the preference');
    const nextVisit=bookmarkWindow(path);nextVisit.localStorage=win.localStorage;
    assert.equal(readMobileBookmarkSetup(nextVisit),true);
    assert.equal(forgetMobileBookmarkSetup(nextVisit),true);
    assert.equal(readMobileBookmarkSetup(win),false);
    assert.deepEqual([...data],[['unrelated-preference','preserve']]);
  }
});

test('stale, malformed and future-version setup preferences are discarded rather than accepted',()=>{
  const {win,data}=setupStorageWindow();
  assert.equal(rememberMobileBookmarkSetup(win,{version:MOBILE_BOOKMARK_VERSION}),true);
  const key=[...data.keys()][0];
  for(const value of ['', 'true', '2026-12-04.1', '2999-01-01.1', MOBILE_BOOKMARK_VERSION+' ', JSON.stringify({version:MOBILE_BOOKMARK_VERSION}), JSON.stringify({version:MOBILE_BOOKMARK_VERSION,token:'unexpected'})]){
    data.set(key,value);
    assert.equal(readMobileBookmarkSetup(win),false,value);
    assert.equal(data.size,0,'Invalid preference must not linger');
  }
});

test('malformed or old check events cannot write or erase a remembered current version',()=>{
  const {win,data}=setupStorageWindow();
  assert.equal(rememberMobileBookmarkSetup(win,{version:MOBILE_BOOKMARK_VERSION}),true);
  const before=[...data];
  for(const detail of [null,undefined,[],{},'true',{version:'old'},{version:MOBILE_BOOKMARK_VERSION,token:'unexpected'},{version:MOBILE_BOOKMARK_VERSION,ready:true},Object.create({version:MOBILE_BOOKMARK_VERSION})]){
    assert.equal(rememberMobileBookmarkSetup(win,detail),false);
    assert.deepEqual([...data],before);
  }
});

test('setup memory does not even touch storage outside the supported top-level browser login',()=>{
  const windows=[
    ...['https://xingzhun-tz-handoff-test.onrender.com/login/mobile','https://www.tz6868.com/login','https://arena-sports-board.onrender.com.evil.test/login','http://arena-sports-board.onrender.com/login','/platforms','/login/mobile-other'].map(bookmarkWindow),
    Object.assign(bookmarkWindow(),{top:{}}),
    Object.assign(bookmarkWindow(),{navigator:{standalone:true}}),
    Object.assign(bookmarkWindow(),{matchMedia:query=>({matches:query==='(display-mode: standalone)'})}),
  ];
  for(const win of windows){
    let touches=0;
    Object.defineProperty(win,'localStorage',{get(){touches++;throw Error('Blocked surface');}});
    assert.equal(readMobileBookmarkSetup(win),false);
    assert.equal(rememberMobileBookmarkSetup(win,{version:MOBILE_BOOKMARK_VERSION}),false);
    assert.equal(forgetMobileBookmarkSetup(win),false);
    assert.equal(touches,0);
  }
});

test('storage denial or failures never prevent using the current page setup check',()=>{
  const getterDenied=bookmarkWindow();
  Object.defineProperty(getterDenied,'localStorage',{get(){throw Error('denied');}});
  const methodDenied=bookmarkWindow();
  methodDenied.localStorage={getItem(){throw Error('denied');},setItem(){throw Error('quota');},removeItem(){throw Error('denied');}};
  const staleCannotClear=bookmarkWindow();
  staleCannotClear.localStorage={getItem(){return 'old';},setItem(){throw Error('quota');},removeItem(){throw Error('denied');}};
  for(const win of [getterDenied,methodDenied,staleCannotClear]){
    assert.equal(readMobileBookmarkSetup(win),false);
    assert.equal(rememberMobileBookmarkSetup(win,{version:MOBILE_BOOKMARK_VERSION}),false);
    assert.equal(forgetMobileBookmarkSetup(win),false);
    assert.equal(acceptsMobileBookmarkCheck(win,{version:MOBILE_BOOKMARK_VERSION}),true);
  }
});
