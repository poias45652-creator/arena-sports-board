import {observeOfficialLogin, cancelOfficialLogin} from '../tz-login-helper/observer.js';
import {createMobileBookmarkRuntime} from './mobile-runtime.js';
createMobileBookmarkRuntime({win: window, doc: document, observe: observeOfficialLogin, cancelObserve: cancelOfficialLogin});
