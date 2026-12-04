# 星準書籤登入（電腦測試版）

這個入口只供獨立測試站使用。使用者已回報原星準頁顯示「測試登入完成」，但 TZ 未自動回跳；自動返回修復仍須本人瀏覽器複測。既有助手 0.2.0 與手機腳本保持原樣；書籤失敗就回到原星準頁使用助手。

首次在測試站 `/bookmark` 將「星準 TZ 登入」拖到 Chrome 書籤列。每次操作先在星準按開啟 TZ，保留原分頁；到了 TZ 官方登入頁後按書籤，再親自完成人機驗證並登入。書籤必須在這次正常登入之前啟用，不會讀取既有登入。開啟 TZ 後有完整三分鐘配對有效期可點書籤；45 秒只用於點下書籤後的自動握手，不再從開窗時計時。有效期不會因點書籤而延長。

配對秘密只留在星準原頁。書籤與原頁以固定 origin、固定 opener、雙重隨機 nonce 及一次性 attempt 握手，只接收帳號與期限等公開上下文。它僅觀察固定官方登入成功回應，將本次 token 一次傳給原星準頁；原頁使用自己的配對秘密，透過同源請求交給後端核實。書籤不額外 fetch 星準、不載入遠端腳本，也不讀密碼、登入請求 body、Cloudflare 憑證、Cookie 或本機儲存。

owner 的 `result: ready` 只表示核實進度，不表示完整登入。原頁必須完成伺服器登入並讀回 session，才使用本次開啟分頁的 `WindowProxy.location.replace()`，導向固定測試站 `/bookmark`。此步不依賴 TZ 換頁後已消失的書籤程式。只有導航拋錯時，才以原 `result: signed_in` 訊息讓仍存活的書籤自行返回，避免正常路徑雙重導航。網址沒有任何配對或登入憑證。

書籤在 TZ 頁面世界執行，沒有 Chrome 擴充的隔離世界保護。若瀏覽器切斷 opener、政策阻擋執行或官方頁面提前重整，就停止並改用助手，不放寬 CSP／COOP。正常 token 已送回後若 TZ 導頁，原頁可繼續核實並直接帶回該分頁；若連線已切斷或導航被阻擋，仍保留成功的測試 session，提示手動回原星準分頁，不重開視窗或重試登入。已傳送的訊息無法撤回；取消或到期仍由原頁與後端處理。

程式全部內嵌在書籤網址；儲存的只有固定程式碼，沒有本次配對資料或登入 token。生成的 `tz-handoff-test/bookmarklet-data.js` 提供 `BOOKMARKLET_URL` 給測試頁，不是動態程式載入器。

從專案根目錄執行：

```sh
node tz-login-bookmark/build.mjs
node --test tz-login-bookmark/test-*.mjs
```

合成測試可確認協議、來源限制、清理、一次性傳送及打包一致性；不能替代實際 Chrome 書籤拖曳、執行、官方登入與星準完整登入驗收。

本輪本地驗證：書籤 runtime／實際壓縮產物 20 項、測試站 57 項（含 22 項書籤前台測試，其中 5 項同跑真實雙端程式）全部通過；TypeScript、服務建置、固定靜態資產與獨立審查通過。此次更新了書籤連線提示與原頁等待時限，請重新整理星準測試頁並重存書籤。既有 Chrome 測試 ZIP、正式 ZIP、Safari 腳本均未變更。

先前 HAR 的首頁回應是 304，未列 CSP／COOP，不能據此證明目前允許書籤。參考：[MDN javascript: URLs](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/javascript)、[window.opener](https://developer.mozilla.org/en-US/docs/Web/API/Window/opener)、[postMessage](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage)。

跨來源回跳依據：[MDN 同源政策](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy)、[Window.open 的 COOP 限制](https://developer.mozilla.org/en-US/docs/Web/API/Window/open)。

## 連接等待修復

使用者於登入前點書籤仍停在「正在連接原星準分頁」，並確認原星準頁已顯示「45 秒逾時或連線已中斷」。修正 owner 提前從開窗開始計算 45 秒的問題；在第 90 秒點書籤仍可完整核實並返回的合成測試通過。無有效配對、錯誤分頁、逾期或已有連線改為明確拒絕，拒絕回應沒有會員、attempt 或登入憑證，且不能啟動觀察或授予登入。新版書籤分別顯示連接與準備階段；請重新拖曳儲存以更新提示。

## 原生瀏覽器計時器修復

在 Chromium 執行實際壓縮書籤，重現 `TypeError: Illegal invocation`：初始面板已顯示，但第一個 hello 尚未送出。原因是把 Window 計時器直接放進普通 timers 物件，再以該物件呼叫；原生方法接收了錯誤的 this。錯誤清理時再次呼叫同一方法，導致初始文案一直保留。兩個預設計時器現均綁定到本次 Window。新書籤按鈕及浮窗標示「連線修正版」，方便區分舊程式。原先寬鬆的 Node mock 未反映原生接收者限制；已補入此限制，並新增真實 Chromium 雙分頁回歸。

`browser-regression.mjs` 使用目前 HTML、owner client、實際生成書籤與原生 Window API。所有 APP/TZ 請求均由 Playwright 攔截為本地合成回應，沒有連到 TZ、執行人機驗證或使用真實帳號。Chromium 四項回歸全過：fetch 正常送回、XHR 送回後換頁仍返回、owner 取消清理、沒有 opener 時顯示診斷；沒有 pageerror。它驗證瀏覽器連線與交接控制流程，不代表使用者 TZ 實機登入已驗收。需重存新版書籤才能套用計時器修復。

可在已安裝 Playwright Core 與 Chromium 的環境執行：

```sh
CHROMIUM_PATH=/path/to/chromium node tz-login-bookmark/browser-regression.mjs
```

若 Playwright Core 位於環境提供的其他路徑，可另設 `PLAYWRIGHT_MODULE` 為其 `index.mjs` 絕對路徑；缺少瀏覽器時此測試會失敗，不會假裝通過。


## 手機獨立測試的雙向連線

`/bookmark?mobile=1` 使用獨立的 `mobile-runtime.js` 與 `mobile-bookmarklet-data.js`。若 TZ 分頁的 `window.opener` 遺失，但原頁仍持有本次開啟的 WindowProxy，手機原頁會向這個固定分頁發送不含帳號、attempt 或憑證的 probe。書籤最多等待 45 秒，僅接受固定測試來源、完整欄位及有效 nonce，首次接收後固定來源視窗與 owner nonce，再走原本雙 nonce 握手。原頁始終要求訊息來源等於本次 popup。

這個補救不會尋找其他分頁、重開視窗、放寬 CSP／COOP，或傳送配對秘密至 TZ。真正被瀏覽器切斷、關閉或逾時的連線仍停止；沒有可用原頁時，返回按鈕導向固定手機測試入口。收合只是 UI 操作，失敗提示不再宣稱連線仍持續。手機測試不變更原桌機入口或正式會員權限。

`mobile-browser-regression.mjs` 使用全部攔截的本地合成回應，驗證原生 WindowProxy 在子頁主動清除 opener 後的重新握手、核實後返回、取消與錯誤分頁隔離。此測試不包含真實 TZ 登入或 iPhone Safari 實機驗收。
