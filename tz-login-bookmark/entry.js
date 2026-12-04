import {observeOfficialLogin, cancelOfficialLogin} from '../tz-login-helper/observer.js';
import {createBookmarkRuntime} from './runtime.js';
createBookmarkRuntime({win: window, doc: document, observe: observeOfficialLogin, cancelObserve: cancelOfficialLogin});
