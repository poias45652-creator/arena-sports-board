# 星準書籤登入（電腦測試版）

這個入口只供獨立測試站使用，完整登入仍須使用者 Chrome 實際驗收。既有助手 0.2.0 與手機腳本保持原樣；書籤失敗就回到原星準頁使用助手。

首次在測試站 `/bookmark` 將「星準 TZ 登入」拖到 Chrome 書籤列。每次操作先在星準按開啟 TZ，保留原分頁；到了 TZ 官方登入頁後按書籤，再親自完成人機驗證並登入。書籤必須在這次正常登入之前啟用，不會讀取既有登入。

配對秘密只留在星準原頁。書籤與原頁以固定 origin、固定 opener、雙重隨機 nonce 及一次性 attempt 握手，只接收帳號與期限等公開上下文。它僅觀察固定官方登入成功回應，將本次 token 一次傳給原星準頁；原頁使用自己的配對秘密，透過同源請求交給後端核實。書籤不額外 fetch 星準、不載入遠端腳本，也不讀密碼、登入請求 body、Cloudflare 憑證、Cookie 或本機儲存。

owner 的 `result: ready` 只表示核實進度，不表示完整登入。原頁必須完成伺服器登入並讀回 session，才可發 `result: signed_in`；書籤收到符合雙 nonce、attempt 與來源的該訊息，才會前往固定測試站 `/bookmark`。網址沒有任何配對或登入憑證。

書籤在 TZ 頁面世界執行，沒有 Chrome 擴充的隔離世界保護。若瀏覽器切斷 opener、政策阻擋執行或官方頁面提前重整，就停止並改用助手，不放寬 CSP／COOP。正常 token 已送回後若 TZ 導頁，原頁可繼續核實，但書籤已不在新頁面，使用者需手動回原星準分頁。已傳送的訊息無法撤回；取消或到期仍由原頁與後端處理。

程式全部內嵌在書籤網址；儲存的只有固定程式碼，沒有本次配對資料或登入 token。生成的 `tz-handoff-test/bookmarklet-data.js` 提供 `BOOKMARKLET_URL` 給測試頁，不是動態程式載入器。

從專案根目錄執行：

```sh
node tz-login-bookmark/build.mjs
node --test tz-login-bookmark/test-*.mjs
```

合成測試可確認協議、來源限制、清理、一次性傳送及打包一致性；不能替代實際 Chrome 書籤拖曳、執行、官方登入與星準完整登入驗收。

本輪本地驗證：書籤 runtime／實際壓縮產物 17 項、測試站 51 項（含 16 項新書籤前台測試，其中 2 項同跑真實雙端程式）全部通過；TypeScript、服務建置、固定靜態資產與獨立審查通過。既有 Chrome 測試 ZIP、正式 ZIP、Safari 腳本均未變更。

先前 HAR 的首頁回應是 304，未列 CSP／COOP，不能據此證明目前允許書籤。參考：[MDN javascript: URLs](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/javascript)、[window.opener](https://developer.mozilla.org/en-US/docs/Web/API/Window/opener)、[postMessage](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage)。
