import {MOBILE_BOOKMARK_VERSION,MOBILE_BOOKMARK_OWNER_ORIGIN} from '@/tz-login-bookmark/mobile-version.js';

const ACCOUNT_KEY='xingzhun-mobile-login-account';
const ACCOUNT_LIFETIME_MS=10*60*1000;
type StorageWindow=Pick<Window,'sessionStorage'>;
const validAccount=(value:unknown):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=128&&!/[\x00-\x1f\x7f]/.test(value);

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
 const {pathname,search}=win.location;
 if(pathname!=='/login/mobile'&&!(pathname==='/login'&&new URLSearchParams(search).get('mobile')==='1'))return false;
 if(!detail||typeof detail!=='object'||Array.isArray(detail))return false;
 const keys=Reflect.ownKeys(detail);
 return keys.length===1&&keys[0]==='version'&&(detail as {version:unknown}).version===MOBILE_BOOKMARK_VERSION;
}

/** Keep only existing destination options; never carry an account or credential in the URL. */
export function mobileLoginHref(query:URLSearchParams){
 const retained=new URLSearchParams();
 for(const key of ['portal','basketball','football','admin']){
  const value=query.get(key);
  if(value!==null)retained.set(key,value);
 }
 const search=retained.toString();
 return '/login/mobile'+(search?'?'+search:'');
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
