import {observeOfficialLogin, cancelOfficialLogin} from '../tz-login-helper/observer.js';
import {createMobileBookmarkRuntime} from './mobile-runtime.js';
import {MOBILE_BOOKMARK_VERSION,MOBILE_BOOKMARK_CHECK_EVENT,MOBILE_BOOKMARK_OWNER_ORIGIN} from './mobile-version.js';

// Running the saved bookmark on the owner page confirms only its version.
// It does not create a pairing, inspect credentials, or establish a session.
const ownerEntry=window===window.top&&window.location.origin===MOBILE_BOOKMARK_OWNER_ORIGIN
  &&(window.location.pathname==='/login/mobile'||(window.location.pathname==='/login'&&new URLSearchParams(window.location.search).get('mobile')==='1'));
if(ownerEntry){
  window.dispatchEvent(new window.CustomEvent(MOBILE_BOOKMARK_CHECK_EVENT,{detail:{version:MOBILE_BOOKMARK_VERSION}}));
}else{
  createMobileBookmarkRuntime({win: window, doc: document, observe: observeOfficialLogin, cancelObserve: cancelOfficialLogin});
}
