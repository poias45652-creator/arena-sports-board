import {MOBILE_BOOKMARK_VERSION,MOBILE_BOOKMARK_OWNER_ORIGIN} from '@/tz-login-bookmark/mobile-version.js';

export const TZ_ORIGIN='https://www.tz6868.com';
export function openMobileTzPopup(win:Pick<Window,'open'>):Window|null{
 try{return win.open(TZ_ORIGIN+'/', '_blank');}catch{return null;}
}

const ACCOUNT_KEY='xingzhun-mobile-login-account';
const ACCOUNT_LIFETIME_MS=10*60*1000;
const BOOKMARK_SETUP_KEY='xingzhun-mobile-bookmark-version';
type StorageWindow=Pick<Window,'sessionStorage'>;
type BookmarkSetupWindow=Pick<Window,'top'|'location'|'navigator'|'matchMedia'|'localStorage'>;
const validAccount=(value:unknown):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=128&&!/[\x00-\x1f\x7f]/.test(value);

export function isAppleMobileDevice(win:Pick<Window,'navigator'>){
 const {userAgent,maxTouchPoints}=win.navigator;
 return /iPhone|iPad|iPod/i.test(userAgent)||(/Macintosh/i.test(userAgent)&&maxTouchPoints>1);
}

export function isMobileLoginDevice(win:Pick<Window,'innerWidth'|'navigator'>){
 const {userAgent,maxTouchPoints}=win.navigator;
 return win.innerWidth<768||/iPhone|iPad|iPod/i.test(userAgent)||(/Macintosh/i.test(userAgent)&&maxTouchPoints>1);
}

export function isStandaloneMobileLogin(win:Pick<Window,'navigator'|'matchMedia'>){
 if((win.navigator as Navigator&{standalone?:boolean}).standalone===true)return true;
 try{return win.matchMedia('(display-mode: standalone)').matches;}catch{return false;}
}

/** Recognizes the installed bookmark version only, never a login or a browser identity. */
export function acceptsMobileBookmarkCheck(win:Pick<Window,'top'|'location'|'navigator'|'matchMedia'>,detail:unknown){
 if(win!==win.top||win.location.origin!==MOBILE_BOOKMARK_OWNER_ORIGIN||isStandaloneMobileLogin(win))return false;
 const {pathname}=win.location;
 if(pathname!=='/login/mobile'&&pathname!=='/login')return false;
 if(!detail||typeof detail!=='object'||Array.isArray(detail))return false;
 const keys=Reflect.ownKeys(detail);
 return keys.length===1&&keys[0]==='version'&&(detail as {version:unknown}).version===MOBILE_BOOKMARK_VERSION;
}

/** A remembered UI preference only. It never establishes or restores a login. */
export function readMobileBookmarkSetup(win:BookmarkSetupWindow):boolean{
 try{
  if(!acceptsMobileBookmarkCheck(win,{version:MOBILE_BOOKMARK_VERSION}))return false;
  const version=win.localStorage.getItem(BOOKMARK_SETUP_KEY);
  if(version===MOBILE_BOOKMARK_VERSION)return true;
  if(version!==null)win.localStorage.removeItem(BOOKMARK_SETUP_KEY);
  return false;
 }catch{return false;}
}

/** Persist only a valid setup check's version, never its event or credentials. */
export function rememberMobileBookmarkSetup(win:BookmarkSetupWindow,detail:unknown):boolean{
 try{
  if(!acceptsMobileBookmarkCheck(win,detail))return false;
  win.localStorage.setItem(BOOKMARK_SETUP_KEY,MOBILE_BOOKMARK_VERSION);
  return true;
 }catch{return false;}
}

export function forgetMobileBookmarkSetup(win:BookmarkSetupWindow):boolean{
 try{
  if(!acceptsMobileBookmarkCheck(win,{version:MOBILE_BOOKMARK_VERSION}))return false;
  win.localStorage.removeItem(BOOKMARK_SETUP_KEY);
  return true;
 }catch{return false;}
}

/** Keep only existing destination options; never carry an account or credential in the URL. */
export function mobileLoginHref(query:URLSearchParams){
 const retained=new URLSearchParams({mobile:'1'});
 for(const key of ['portal','basketball','football','admin']){
  const value=query.get(key);
  if(value!==null)retained.set(key,value);
 }
 const search=retained.toString();
 return '/login?'+search;
}

/** Direct user-initiated Safari app link; the host app can still reject external navigation. */
export function mobileSafariLoginHref(query:URLSearchParams){
 return 'x-safari-'+MOBILE_BOOKMARK_OWNER_ORIGIN+mobileLoginHref(query);
}

/** The account field is a short-lived convenience in this tab, never authentication. */
export function rememberMobileLoginUsername(win:StorageWindow,username:string,now=Date.now()){
 try{
  win.sessionStorage.removeItem(ACCOUNT_KEY);
  if(validAccount(username))win.sessionStorage.setItem(ACCOUNT_KEY,JSON.stringify({username:username.trim(),savedAt:now}));
 }catch{/* Private browsing can deny storage; the mobile page still accepts an account. */}
}

export function takeMobileLoginUsername(win:StorageWindow,now=Date.now()):string{
 try{
  const raw=win.sessionStorage.getItem(ACCOUNT_KEY);
  win.sessionStorage.removeItem(ACCOUNT_KEY);
  if(!raw)return '';
  const value=JSON.parse(raw);
  if(!value||!validAccount(value.username)||!Number.isSafeInteger(value.savedAt)||value.savedAt>now||now-value.savedAt>ACCOUNT_LIFETIME_MS)return '';
  return value.username.trim();
 }catch{return '';}
}
