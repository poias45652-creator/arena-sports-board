import {SUBMISSION_ENABLED, validatePairing} from './config.js';
const input = document.querySelector('#pairing');
const button = document.querySelector('#start');
const status = document.querySelector('#status');
if (!SUBMISSION_ENABLED) {
  button.disabled = true;
  status.textContent = '此版尚未開放傳送登入憑證，請等待測試流程就緒。';
}
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const pair = validatePairing(JSON.parse(input.value));
    const result = await chrome.runtime.sendMessage({type: 'start', pair});
    if (result?.started) { input.value = ''; window.close(); return; }
    status.textContent = result?.error === 'wrong_page' ? '請先切換到 TZ 官方登入頁，再開啟助手。' : '未能啟動。請回星準重新取得配對資料。';
  } catch { status.textContent = '配對資料無效或已過期，請回星準重新開始。'; }
  finally { button.disabled = !SUBMISSION_ENABLED; }
});
