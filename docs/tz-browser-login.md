# TZ 官方前台登入流程

星準先驗證自己的安全檢查，再建立短效的獨立瀏覽器工作階段。會員在真正的 TZ 官方頁面完成驗證與登入，星準後端從同一會話的官方登入回應確認身分，沿用既有體育／百家授權與 session 建立流程。

## 啟用條件

此功能預設停用。只有隔離服務在 Render 能完成官方驗證、真實登入成功回應符合嚴格合約、星準 iframe 內完整登入測試皆通過後才啟用。

星準服務使用 `TZ_BROWSER_BASE_URL`、`TZ_BROWSER_KEY`、`TZ_BROWSER_LOGIN_ENABLED=true`；獨立服務使用相同的 `TZ_BROWSER_KEY` 及 `TZ_BROWSER_CAPTURE_LOGIN=true`。密鑰只能在服務環境設定，不寫入原始碼或回傳給前端。

`TZ_BROWSER_CAPTURE_LOGIN=false` 為獨立服務的預設：只測官方驗證畫面，不接受文字輸入、不監聽登入回應。部署此模式不代表會員已能登入。

## 身分與權限

- 官方成功回應必須來自固定 HTTPS `POST /api/v2/login`、同一頁面及會話、同一帳號，並有有效來源授權。
- viewer 只持有短效畫面操作權。身分交換另需服務密鑰與每次嘗試的交換密鑰，結果只傳給星準後端。
- HttpOnly、Secure、SameSite=Strict cookie 將交換密鑰與帳號、期限、平台目的綁在一起。分頁輪詢、完成、取消必須帶相符 attemptId。
- 一次性交換結果不得重播。交換後資料庫寫入失敗，會員須重新登入。
- OFA 與唯讀帳號保留原登入路徑；TZ 前台流程不得用於這些帳號。
- 仍須檢查既有會員核准、停用與到期狀態；不重建會員、不覆蓋既有授權。

## 實測紀錄（2026-12-04）

獨立服務 `xingzhun-tz-login-browser` 的測試版本已可顯示並操作 TZ 官方前台。第一次 Render 測試在人機驗證仍顯示「正在驗證」時，達到本地 180 秒期限而關閉；沒有觀察到成功、可點選的勾選框或明確拒絕代碼。這不構成已成功登入的證據，也不能單憑此判定為機器人封鎖。

第二次使用 `1ac5ee7b2cc701c30165f64908304fddec595518` 診斷版，未改變瀏覽器指紋、代理或允許的來源。視窗關閉後保留的最後畫面仍是「正在驗證」，並顯示「卡住了？疑難排解」；未觀察到成功、可操作的勾選框或明確拒絕代碼。台灣時間 19:47:35 查詢時工作階段回傳 404，未取得即時診斷快照。未輸入會員帳密、未擷取實際登入憑證。

後續查核 Render 事件，確認第二次測試的 instance 在台灣時間 **19:46:52** 被 OOM 強制終止，比原定工作階段期限 19:47:27 更早。事件 `evt-dc9agb4s728c73948m90` 回報 `server_failed`、`oomKilled.memoryLimit=512Mi`；因此先前「第二次只是 180 秒逾時」的判斷不正確。該 instance 的 CPU 上限為 0.15，19:46:00 與 19:46:30 兩筆取樣均達上限；19:46:00 記憶體為 522,567,680 bytes（約 498.4 MiB），上限約 512 MiB。這可解釋工作階段消失，但不足以證明人機驗證等待的唯一原因。

使用者明確要求只查 TZ 驗證後，未調整 Render 方案、Chrome 設定、串流或網路路由。台灣時間 20:10:53 啟動一次診斷，立即持續採樣；官方主頁 HTTP 200，20:12:16（開始後約 83 秒）的受保護診斷取得官方 Turnstile 程式錯誤碼 **300031**。依 Cloudflare 官方錯誤表，300* 是通用挑戰失敗，驗證未通過；未送出帳密登入。取得明確失敗後停止自動嘗試，未改指紋、代理或複製驗證憑證。

同一診斷記錄到本服務攔截 `fonts.googleapis.com` 的 stylesheet、`static.cloudflareinsights.com` 的 script、兩個公共 R2 hostname 的 fetch，以及 `brunhild.challenges.cloudflare.com` 的 fetch。未取得兩個 R2 請求的用途證據；Cloudflare 官方亦說明部分 challenge 子網域請求失敗可能是正常且不致阻擋驗證。因此沒有把這些攔截直接判為根因，也沒有擴大來源白名單。既有正式會員與授權沒有變更。

後續核對 [Cloudflare Turnstile changelog](https://developers.cloudflare.com/turnstile/changelog/) 的 **2026-07-22** 公告，官方明確要求網路白名單同時加入 `hagen.challenges.cloudflare.com` 與 `brunhild.challenges.cloudflare.com`。因此確認本服務只允許 apex 的設定不完整，已補上這兩個精確資源 hostname；主頁仍只能停留 TZ 原站，不放行任意子網域或未核實的 R2 來源。這是修正官方資源載入相容性，並未修改指紋、UA、代理或驗證結果；修正是否足以通過人機驗證仍待實測。

正式星準尚未啟用此流程；需完成真人驗證與登入驗收。一般瀏覽器中的官方頁驗證成功，不等於 Render 環境亦可成功。

目前阻擋項是第三方驗證未完成，並非等待正式部署批准。後續需 TZ 提供支援的第三方登入／身分交換方式（官方 API 或帶簽章的登入回傳），或由 TZ 協助確認此部署環境的人機驗證問題。僅在另一分頁登入官方網站，無法作為星準可驗證的登入證明。

## 測試

`npm run test:accounts` 涵蓋既有會員流程、新登入交換合約及前端競態；`npm run test:render` 驗證部署與安全驗證設定。獨立服務執行 `python -m unittest -v test_server.py`。所有自動測試使用合成來源回應，不代表第三方實際接受登入。

此版本會員相關測試 142 項、獨立服務測試 19 項、Next 正式建置及 TypeScript 檢查均通過；修正新增功能旗標預期值後，Render Turnstile 測試 7 項通過。PR #273 的程式版本 `1ac5ee7b`，Arena Render 與 International repair CI 已通過，其餘兩項依條件略過。完整的第三方真實登入驗收仍未通過。
