# 星準書籤登入（電腦版）

2026-12-05，使用者已在獨立測試站完成 TZ 正常登入、星準會員核實與測試登入，並明確確認由 TZ 自動跳回星準。正式登入頁已接上相同書籤流程，仍由預設停用的功能旗標控制；尚未部署或啟用正式站。既有 Chrome 助手與手機腳本保留作備援。

首次在測試站 `/bookmark` 將「星準 TZ 登入」拖到 Chrome 書籤列。每次操作先在星準按開啟 TZ，保留原分頁；到了 TZ 官方登入頁後按書籤，再親自完成人機驗證並登入。書籤必須在這次正常登入之前啟用，不會讀取既有登入。開啟 TZ 後有完整三分鐘配對有效期可點書籤；45 秒只用於點下書籤後的自動握手，不再從開窗時計時。有效期不會因點書籤而延長。

配對秘密只留在星準原頁。書籤與原頁以固定 origin、固定 opener、雙重隨機 nonce 及一次性 attempt 握手，只接收帳號與期限等公開上下文。它僅觀察固定官方登入成功回應，將本次 token 一次傳給原星準頁；原頁使用自己的配對秘密，透過同源請求交給後端核實。書籤不額外 fetch 星準、不載入遠端腳本，也不讀密碼、登入請求 body、Cloudflare 憑證、Cookie 或本機儲存。

owner 的 `result: ready` 只表示核實進度，不表示完整登入。原頁必須完成伺服器登入並讀回 session，才使用本次開啟分頁的 `WindowProxy.location.replace()`，導向固定測試站 `/bookmark`。此步不依賴 TZ 換頁後已消失的書籤程式。只有導航拋錯時，才以原 `result: signed_in` 訊息讓仍存活的書籤自行返回，避免正常路徑雙重導航。網址沒有任何配對或登入憑證。

書籤在 TZ 頁面世界執行，沒有 Chrome 擴充的隔離世界保護。若瀏覽器切斷 opener、政策阻擋執行或官方頁面提前重整，就停止並改用助手，不放寬 CSP／COOP。正常 token 已送回後若 TZ 導頁，原頁可繼續核實並直接帶回該分頁；若連線已切斷或導航被阻擋，仍保留成功的測試 session，提示手動回原星準分頁，不重開視窗或重試登入。已傳送的訊息無法撤回；取消或到期仍由原頁與後端處理。

程式全部內嵌在書籤網址；儲存的只有固定程式碼，沒有本次配對資料或登入 token。產生器同時建立兩個固定目的地的版本，不能互用，也不接受任意目的地：

| 版本 | 產物 | 接收與返回 |
| --- | --- | --- |
| 測試 | `tz-handoff-test/bookmarklet-data.js`／`BOOKMARKLET_URL` | `https://xingzhun-tz-handoff-test.onrender.com/bookmark` |
| 正式 | `app/login/tz-bookmark-data.ts`／`PRODUCTION_BOOKMARKLET_URL` | `https://arena-sports-board.onrender.com/platforms` |

正式登入頁以 React ref 設定書籤連結，避免 JSX 對 javascript URL 的清洗。先存書籤，再由星準安全驗證建立配對；面板上的第二次使用者點擊同步開啟 TZ，避免非同步開窗被封鎖。與測試頁相同，45 秒只從合法 hello 起算，三分鐘配對總期限不延長。正式版在 `/complete` 後讀取 `/api/tz-handoff/session`，辨識體育或百家限定 session，再返回原有平台入口；不改授權、不依賴測試站 session。

從專案根目錄執行：

```sh
node tz-login-bookmark/build.mjs
node --test tz-login-bookmark/test-*.mjs
```

合成測試可確認協議、來源限制、清理、一次性傳送及打包一致性；不能替代實際 Chrome 書籤拖曳、執行、官方登入與星準完整登入驗收。

本輪本地驗證：書籤 runtime／兩份實際壓縮產物 23 項、正式 controller 與真書籤契約 22 項、測試站 57 項全部通過。正式 session 讀取另有 31 項測試，涵蓋百家獨立權限、停用、到期、身分衝突及查詢期間改綁。既有 Chrome 測試 ZIP、正式 ZIP、Safari 腳本均未變更。

先前 HAR 的首頁回應是 304，未列 CSP／COOP，不能據此證明目前允許書籤。參考：[MDN javascript: URLs](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/javascript)、[window.opener](https://developer.mozilla.org/en-US/docs/Web/API/Window/opener)、[postMessage](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage)。

跨來源回跳依據：[MDN 同源政策](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy)、[Window.open 的 COOP 限制](https://developer.mozilla.org/en-US/docs/Web/API/Window/open)。

## 連接等待修復

使用者於登入前點書籤仍停在「正在連接原星準分頁」，並確認原星準頁已顯示「45 秒逾時或連線已中斷」。修正 owner 提前從開窗開始計算 45 秒的問題；在第 90 秒點書籤仍可完整核實並返回的合成測試通過。無有效配對、錯誤分頁、逾期或已有連線改為明確拒絕，拒絕回應沒有會員、attempt 或登入憑證，且不能啟動觀察或授予登入。新版書籤分別顯示連接與準備階段；請重新拖曳儲存以更新提示。

## 原生瀏覽器計時器修復

在 Chromium 執行實際壓縮書籤，重現 `TypeError: Illegal invocation`：初始面板已顯示，但第一個 hello 尚未送出。原因是把 Window 計時器直接放進普通 timers 物件，再以該物件呼叫；原生方法接收了錯誤的 this。錯誤清理時再次呼叫同一方法，導致初始文案一直保留。兩個預設計時器現均綁定到本次 Window。新書籤按鈕及浮窗標示「連線修正版」，方便區分舊程式。原先寬鬆的 Node mock 未反映原生接收者限制；已補入此限制，並新增真實 Chromium 雙分頁回歸。

`browser-regression.mjs` 使用目前 HTML、owner client、實際生成書籤與原生 Window API。所有 APP/TZ 請求均由 Playwright 攔截為本地合成回應，沒有連到 TZ、執行人機驗證或使用真實帳號。Chromium 四項回歸全過：fetch 正常送回、XHR 送回後換頁仍返回、owner 取消清理、沒有 opener 時顯示診斷；沒有 pageerror。它驗證瀏覽器連線與交接控制流程；使用者本人實測成功與自動返回另已確認。未涵蓋正式會員權限或手機驗收。

可在已安裝 Playwright Core 與 Chromium 的環境執行：

```sh
CHROMIUM_PATH=/path/to/chromium node tz-login-bookmark/browser-regression.mjs
```

若 Playwright Core 位於環境提供的其他路徑，可另設 `PLAYWRIGHT_MODULE` 為其 `index.mjs` 絕對路徑；缺少瀏覽器時此測試會失敗，不會假裝通過。

## 正式版原生瀏覽器回歸

`production-browser-regression.mjs` 在離線 fixture 中直接編譯正式 controller 與真 React `BookmarkSetup`，執行正式壓縮書籤。五項通過：等待 session 確認才返回、TZ 換頁後仍返回、導航失敗保留成功 session、取消清理、React 書籤連結完整且點擊不執行。

```sh
CHROMIUM_PATH=/path/to/chromium node tz-login-bookmark/production-browser-regression.mjs
```

與測試版回歸相同，可用 `PLAYWRIGHT_MODULE` 指定既有 Playwright Core。腳本僅用合成資料、攔截全部 APP/TZ 請求，不聯絡正式服務或操作驗證。
