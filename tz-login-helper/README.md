# 星準 TZ 登入助手（手機與電腦測試版）

提供 Chrome 電腦擴充與 iPhone Safari Userscripts 腳本兩種入口。兩者均須本人先啟用這次交接，再親自在 TZ 官方頁完成人機驗證與登入。助手只接收正常登入的成功回應，交給星準核實。

**尚未完成真實 Chrome／iPhone 登入驗收。** 星準伺服器的 `TZ_HANDOFF_LOGIN_ENABLED` 控制是否核發短效配對與接受交接；手機與電腦共用的正式後端目前尚未啟用，測試版不是即裝即用。產生這些檔案與合成測試通過，都不代表正式登入已修復。

## 支援範圍

- Chrome 電腦版 106 以上，可用開發人員模式載入未封裝資料夾。
- iPhone Safari 須先安裝 App Store 的 **Userscripts**，使用本專案產生的 `.user.js`。這不是直接安裝 Chrome ZIP，也不需要我們另外簽署 iOS App。Userscripts 支援 iOS 15.1 以上，但助手另檢查 `AbortSignal.timeout`；缺少此功能時會要求更新 iOS，並停止啟用。
- 只允許 TZ 官方 `https://www.tz6868.com` 與固定星準 `https://arena-sports-board.onrender.com`。不接受自行指定任意接收網站。
- 必須在助手啟用之後再按 TZ 的登入。已登入狀態、既有 localStorage／Cookie 不會被擷取；本版也不代填帳密或操作驗證。

## 手機安裝與操作

1. 安裝 [Userscripts](https://apps.apple.com/tw/app/userscripts/id1463298887)，開啟 App 一次，確認其腳本儲存目錄。
2. 在 iPhone 的 Safari 擴充功能設定啟用 Userscripts，將持續允許的網站限於 `www.tz6868.com`。
3. 部署後，以 Safari 開啟 [手機腳本安裝頁](https://arena-sports-board.onrender.com/tz-login-safari.user.js)，打開 Userscripts 擴充面板，依提示安裝。網址路徑須以 `.user.js` 結尾。也可將同一檔案存入 Userscripts 設定的腳本目錄，不需為安裝頁永久授權。
4. 在星準建立短效配對、複製配對 JSON，保留原星準登入分頁。這不是帳密或登入憑證；不要貼密碼、token 或 HAR。
5. 開啟或重新載入 TZ 官方登入頁，按右下角「星準登入交接」，貼上配對資料，按「確認配對資料」。確認顯示的星準網址與本人帳號，再按「啟用本次交接」。
6. 在同一個 TZ 分頁親自完成人機驗證、輸入帳密並按登入。看到「已送回星準，請回到原星準登入頁完成登入」後，回到原星準分頁繼續。

沒有看到面板時，先確認 Userscripts 已安裝腳本、啟用及取得 TZ 網站權限，再重新載入 TZ。若網站的內容安全政策（CSP）阻擋頁面腳本或連線，這個入口可能無法使用；不會切換代理或放寬網站政策。真實 iPhone 的腳本注入、官方頁面導航與跨來源請求仍待驗收，不能保證本版在所有 iOS／Safari 版本可用。

## 電腦安裝與操作

1. 在 Chrome 開啟 `chrome://extensions`，開啟「開發人員模式」，選「載入未封裝項目」。
2. 選擇本資料夾，將「星準 TZ 登入助手」釘選到工具列。
3. 在星準建立短效登入配對，保留原登入頁。
4. 到 TZ 官方登入頁，開啟助手，貼上星準產生的配對 JSON。按「在 TZ 登入後接回星準」。
5. 助手另開交接分頁。等候顯示可以登入後，按「回到 TZ 完成驗證與登入」，由本人正常操作。
6. 看到「已送回星準，請返回原登入頁完成登入」後，回原星準分頁繼續。

助手最長觀察 3 分鐘，失敗、帳號不符、頁面離開、取消或到期即停止。等待時可取消；**送交星準開始後，取消按鈕停用**。已送出的網路請求無法撤回，離開頁面也不保證撤回；請回原星準頁取消配對。提交請求最多等待 25 秒，伺服器仍會檢查一次性配對與到期狀態。助手不自動重試。

## 憑證與配對邊界

配對資料只接受 `{origin,attemptId,pairSecret,expiresAt,username}`；ID 與秘密皆為 64 位十六進位字串，期限最長 180 秒。配對與登入 token 只短暫保留於記憶體，不寫進網址、本機儲存、剪貼簿或 console。配對 JSON 由使用者從星準複製，助手不操作剪貼簿。

共用觀察器只讀這次固定 `POST /api/v2/login` 的成功回應。不讀登入 request body、密碼、Cookie、Cloudflare token 或儲存中的憑證。成功、失敗、官方頁面 pagehide、取消或到期會還原自行安裝的觀察器，保留後續由其他程式安裝的 wrapper。

- **Chrome：** `MAIN` 世界只收到 attemptId、帳號與期限；登入 token 經 Chrome script 結果通道交給擴充功能，再由 `ISOLATED` content script 提交。pairSecret 不傳入官方頁面的 `MAIN` 世界。等待工作放在獨立擴充分頁，避免 popup 關閉及 service worker 閒置中斷；monitor 身分核對不依賴 extension page 不一定提供的 `sender.tab`。
- **Safari：** Userscripts 明確設定 `@inject-into page`、`@grant none`。觀察與提交都在 TZ 頁面世界的函式閉包；pairSecret 也在該閉包，**沒有 Chrome 的隔離世界保護**。閉合 ShadowRoot 只減少畫面衝突，不是安全隔離。預設只顯示入口，使用者確認配對及明確啟用後才安裝觀察器。

兩者都以一般 fetch、既有 CORS 規則呼叫固定 `/api/tz-handoff/submit`，只送 `{attemptId,pairSecret,token}`。不送 Cookie、不追蹤轉址，不使用 GM 跨網域 API 或代理。

頁面世界傳回的結果仍是不可信輸入。只有星準伺服器以同一 token 呼叫 TZ 官方會員接口，核對身分、期限與原會員資料後，才接受交接。`HTTP 200 {status:ready}` 只表示交接已核實待完成；正式星準 session 由原分頁的 owner complete 操作建立。

官方公開程式的 device_id 由其既有裝置識別函式取得，未找到可靠的 localStorage key。助手不讀含密碼的請求以擷取此值，也不重新計算或修改指紋。裝置 metadata 由後端依既有 binding 合約處理。

## 開發與測試

在本資料夾執行：

```sh
node build-safari.mjs
node --test test-helper.mjs test-safari.mjs
```

從專案根目錄打包可執行：

```sh
python3 tz-login-helper/build-chrome.py
node tz-login-helper/build-safari.mjs
npm run test:tz-helper
```

`build-safari.mjs` 將共用函式與手機入口產生成 `../public/tz-login-safari.user.js`，沒有遠端依賴。修改共用函式後須重新產生公開腳本。

測試使用合成 XHR／fetch、token、DOM 與 Chrome API，涵蓋成功、失敗、錯帳號、取消、到期、還原、固定目的地、明確手動啟用、晚到回應、CSP／網路失敗及桌面分頁交接。沒有連線 TZ；這些測試不等於已通過真實人機驗證。

真實驗收仍須確認 Chrome 擴充生命週期、iPhone Userscripts 安裝及注入、官方實際登入回應與導航、CORS、一次性交接、原會員 ID／授權保留，以及星準成功建立 session。請勿以 `status:ready` 當成完整登入已完成。

參考：

- [Userscripts 官方安裝與 metadata 說明](https://github.com/quoid/userscripts/blob/main/README.md)
- [Userscripts App Store](https://apps.apple.com/tw/app/userscripts/id1463298887)
- [Apple：iPhone Safari 擴充功能與網站權限](https://support.apple.com/guide/iphone/get-extensions-iphab0432bf6/ios)
- [Chrome scripting 與 MAIN 世界](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [Content script 跨來源請求規則](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests)
- [Chrome 載入未封裝擴充功能](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
