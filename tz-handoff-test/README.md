# Chrome 登入交接測試站

這是單一帳號的獨立驗收入口，直接使用 `lib/tz-handoff.ts`、官方會員核驗及既有 session 建立邏輯。正式網站與資料庫不參與本測試；成功頁只代表測試站已確認登入。

測試入口：https://xingzhun-tz-handoff-test.onrender.com/

## 已部署與實測

2026-12-04 台灣時間 23:41:38，Render 部署 `dep-dc9dtjbrjlhs73c2agrg` 上線，服務 `srv-dc9dtirrjlhs73c2ae80`，程式版本 `f4a7d1dc6ee20a02f281c347ee226bccf2c7e4c3`。獨立 Singapore Free 服務，手動部署；正式網站與舊診斷服務未變更。

23:43:14–23:44:04，使用本人先前已正常登入的有效憑證進行一次真實後端交接：配對 200、官方核實 ready 200、owner 完成 200、測試 session 成立且帳號／原登入 ID 相符。無 owner 完成與重播均被拒絕；登出 200，後續確認已登出。回傳 `testOnly=true`、`productionAccess=false`。

公開 HTTPS 健康檢查、登入頁、下載 ZIP 與來源雜湊比對、匿名未登入、TZ 精確來源預檢、其他來源／帳號拒絕及正式管理路徑不公開，八項檢查皆通過。瀏覽器已確認頁面顯示指定帳號、下載步驟及安裝前停用的配對按鈕。

本地 staging 測試 23 項、助手測試 32 項、TypeScript 與服務 bundle 入口檢查皆通過；上述程式版本的 Arena Render 與 International repair CI 均成功。真實憑證測試沒有使用密碼、CAPTCHA 回應或 TZ Cookie；它仍不等於 Chrome 擴充實機驗收。

## 部署

```sh
npm ci --include=dev --ignore-scripts --no-audit --no-fund
node tz-handoff-test/build.mjs
node tz-handoff-test/dist/server.mjs
```

使用 Node.js 24。必填環境設定：

- `APP_ORIGIN`：本測試站的精確 HTTPS origin。
- `TZ_HANDOFF_TEST_USERNAME`：唯一允許的測試帳號。
- `TZ_HANDOFF_TEST_USER_ID`：同一帳號正常官方登入回傳的 ID，不能改用 profile 的另一個 ID。
- `TZ_BINDING_KEY`：獨立產生的 32 bytes Base64 測試加密金鑰。
- `PORT`：由託管服務提供。

不設定正式 `DATABASE_URL`，不複製正式加密金鑰或其他平台的橋接密鑰。SQLite 僅存在程序記憶體；重啟會清除本次測試狀態，須重新配對。Render Free 休眠後首次開啟可能須等待服務啟動。

## 電腦驗收

1. 開啟測試站，下載本測試站專用 **0.2.0 自動配對版** ZIP。正式站助手不接受測試站配對。
2. 解壓縮，於 Chrome 擴充功能的開發人員模式載入 `tz-login-helper-test`。若已安裝 0.1.0，先移除舊測試助手，再載入新版，避免兩份助手同時執行。
3. 重新整理測試站，確認頁面已偵測到新版助手，按「開啟 TZ 並登入」。保留原分頁，無須複製或貼上配對資料。
4. 助手會開啟固定 TZ 官方登入頁，準備好本次交接後切換至該頁；由本人完成正常驗證與登入。
5. 官方登入結果送回後，助手切回原測試頁；該頁仍須完成後端核實與 session 確認，才能出現「測試登入完成」及相符帳號／會員 ID。

配對三分鐘有效。助手不代填密碼、不操作人機驗證、不讀既有 Cookie 或瀏覽器已存憑證。測試後可移除專用擴充功能。

自動配對只存在於測試 ZIP。橋接程式只匹配本測試站頂層頁面，明確點擊登入按鈕後才能啟動一次；配對資料只保留在記憶體，不放入網址、頁面文字、剪貼簿或持久儲存。助手的就緒／送回訊息僅更新進度，不能直接授予登入身分。正式 Chrome ZIP 與 Safari 腳本維持原版。

0.2.0 程式驗證：助手 51 項、測試站 35 項皆通過，包含實際橋接檔與前台同跑的 4 項合成整合測試；TypeScript、服務建置與獨立審查通過。涵蓋本人點擊、非可信點擊拒絕、取消／逾時／晚到訊息、返回快取頁重新偵測，以及助手回報成功仍不能直接授予登入。正式 ZIP 與 Safari 公開腳本雜湊維持原值。

## 驗收界線

合成測試只驗證程式控制流程；以本人既有有效憑證進行的後端測試，只能確認配對、官方核驗與測試 session。Chrome 實際安裝、觀察正常登入回應、跨站提交與返回行為，仍須使用者在自己的瀏覽器完成。此站不提供正式體育或百家內容，也不更動正式會員權限。
