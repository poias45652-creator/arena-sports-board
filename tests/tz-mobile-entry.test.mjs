import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const moduleUrl=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const compile=path=>ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;
const {mobileLoginHref,isMobileLoginDevice,rememberMobileLoginUsername,takeMobileLoginUsername}=await import(moduleUrl(compile('app/login/tz-mobile-entry.ts')));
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
  assert.equal(destination.pathname,'/login/mobile');
  assert.deepEqual([...destination.searchParams.keys()],['portal','basketball','football','admin']);
  for(const key of ['portal','basketball','football','admin'])assert.equal(destination.searchParams.get(key),params.get(key));
  assert.equal(mobileLoginHref(new URLSearchParams()),'/login/mobile');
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

test('iPhone and iPad use the mobile entry even with a wide viewport',()=>{
  for(const [innerWidth,userAgent,maxTouchPoints,mobile] of [
    [393,'Android Chrome',1,true],[1024,'iPhone Safari',1,true],
    [1024,'iPad Safari',5,true],[1024,'Macintosh Safari',5,true],
    [1280,'Macintosh Safari',0,false],[1280,'Windows Chrome',0,false],
  ])assert.equal(isMobileLoginDevice({innerWidth,navigator:{userAgent,maxTouchPoints}}),mobile);
});
