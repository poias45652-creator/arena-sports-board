# TZ 本人瀏覽器登入交接

此方案由本人在 TZ 官方頁面完成驗證與登入，再由星準向 TZ 核實登入身分，接回既有會員。已完成後端與 Chrome／Safari 助手實作。**2026-12-05，使用者已以電腦書籤完成 TZ 正常登入、測試站會員核實與 session，並確認 TZ 自動跳回星準。** 這是獨立測試站驗收；正式登入頁整合與實際會員權限尚須驗收，正式旗標不啟用，PR 維持 Draft。

電腦版已另部署 [獨立測試入口](https://xingzhun-tz-handoff-test.onrender.com/)，使用測試站專用 Chrome ZIP；正式版 ZIP 與 Safari 腳本不能拿來連此入口。真實後端配對、官方核實、同帳號／同登入 ID 的測試 session 與登出已通過，仍待本人 Chrome 的助手實機驗收。部署與結果見 [測試站說明](../tz-handoff-test/README.md)。

測試 ZIP 0.2.0 改為自動配對：安裝後重新整理測試站，按登入即可開啟固定 TZ 官方頁，無須複製配對碼。本人正常登入後，助手會切回原測試頁，再由原頁核實 session。這是操作流程簡化，不代表人機驗證已自動通過；下列正式版與 Safari 的手動配對流程尚未改動。

另提供 `/bookmark` 免安裝書籤測試，讓使用者先測書籤、失敗再回 `/login` 助手。書籤只觀察本人這次正常登入，配對秘密留在原星準頁，由該頁提交並核實身分；不外載腳本或調整網站安全政策。使用者已回報原頁顯示「測試登入完成」；針對未自動返回，原頁改在 session 確認後直接導航已開啟的 TZ 分頁，不依賴換頁後消失的書籤程式。使用者已以最新「連線修正版」確認自動返回成功；正式站使用另一份固定目的地的書籤，詳見 [書籤版說明](../tz-login-bookmark/README.md)。

舊 Render 瀏覽器視窗仍未通過人機驗證，最近回傳 `300031`；其歷史結果保留在 [TZ 官方前台登入流程](./tz-browser-login.md)。本方案沒有修復或跳過該挑戰，而是讓本人使用自己的正常瀏覽器完成官方登入。

## 正式電腦登入頁

啟用既有 `TZ_HANDOFF_LOGIN_ENABLED` 後，TZ 預設使用免安裝書籤，並保留明確的「改用 Chrome／Safari 助手」。先儲存正式域專用書籤，再經星準安全驗證建立配對；由面板按鈕同步開啟 TZ。在官方頁點書籤，再由本人驗證及登入。

正式 controller 完成交接後讀取 `GET /api/tz-handoff/session`，要求帳號一致、`source: tz`、`testOnly: false` 與有效 `tz:<登入 ID>`。此接口唯讀、同源、不可快取，同時認得體育 session 與百家 portal session；百家限定帳號會重查既有橋接授權，查詢後再檢查身分、期限與綁定。沒有新增會員權限或 Cookie。

確認後優先將已開啟的 TZ 分頁導向固定正式 `/platforms`，僅導航拋錯才使用書籤訊息備援。原星準頁保留 `/complete` 回傳的 `platforms`、`isAdmin`、`accessMode` 與原有登入後導向規則。正式域與測試域書籤各自固定目的地，不能混用；其他網域提示正式入口或助手備援。

## 助手備援流程

1. 在星準輸入 TZ 帳號，完成星準自己的安全驗證，取得最多三分鐘有效的配對資料。保留原星準分頁。
2. 前往固定 TZ 官方頁，將配對資料貼入對應助手，明確啟用本次交接後，由本人完成官方驗證與登入。
3. 助手只觀察這次官方登入的成功回應，將登入 token 與一次性配對資料送交固定星準接口。助手不代填帳密、不點驗證、不讀 Cookie 或已儲存的登入憑證。
4. 星準使用**同一份 token**呼叫官方會員接口，確認帳號與期限，再由原星準分頁完成一次性交接。助手顯示「已送回」或接口回 `ready`，均不等於已建立星準登入 session。

## 裝置安裝

- **電腦 Chrome**：下載 `/tz-login-helper.zip`，解壓縮後從 Chrome 擴充功能的開發人員模式載入未封裝資料夾。在官方 TZ 頁開啟助手貼上配對資料，依助手提示完成本次登入。
- **iPhone Safari**：先安裝 [Userscripts](https://apps.apple.com/tw/app/userscripts/id1463298887)，再用 Safari 開啟 `/tz-login-safari.user.js`，從 Userscripts 選單安裝星準助手，只授權 `www.tz6868.com`。在 TZ 頁的星準交接面板貼上配對資料後操作。**此路徑仍需 iPhone 真機驗收；Chrome ZIP 不能直接安裝到 Safari。**

選擇助手備援後，登入頁提供兩種安裝入口，並提示先安裝再開始三分鐘配對。配對 JSON 僅含 `{origin,attemptId,pairSecret,expiresAt,username}`，由使用者按「複製」才寫入剪貼簿；登入 token 不放入剪貼簿、網址、localStorage 或 sessionStorage。

## 固定目的地與功能旗標

- TZ 登入頁：`https://www.tz6868.com/login?id=login`。
- 本次登入成功來源：固定 `POST https://www.tz6868.com/api/v2/login`。
- 後端身分核驗：固定 `GET https://www.tz6868.com/api/v1/user`，僅送 `Authorization: Bearer <登入 token>`。
- 助手的接收網站僅為 `https://arena-sports-board.onrender.com`，不接受任意自訂接收網址。Safari 腳本只匹配 TZ 官方頂層頁面，沒有遠端腳本依賴。

`TZ_HANDOFF_LOGIN_ENABLED` 預設為停用，只有明確設為 `true` 才提供交接。登入頁依 `/api/session` 的 `tzHandoffLoginEnabled` 切換；啟用時 TZ 優先使用交接流程，仍保留星準安全驗證。旗標停用時維持原流程，OFA 與唯讀帳號不改走交接。正式站目前不開啟此旗標，也不因新方案而啟用舊 Render 視窗登入。

## 交接與會員保護

- `POST /api/tz-handoff` 建立配對；`/submit` 僅接受一次性配對秘密與 token。原分頁透過 `GET` 輪詢，並用 `POST /complete` 完成，或 `DELETE` 取消。
- 配對資料與登入憑證在伺服器短效加密保存。配對秘密只有提交權，沒有讀取身分或完成登入的權限；完成操作還需要原分頁的 HttpOnly／Secure／SameSite=Strict owner cookie 與相符 attempt ID。
- 取消、過期、重複提交、重複完成及跨分頁錯配均拒絕；失敗不重播憑證。官方核驗有逾時、回應大小與來源限制，不追蹤轉址、不重試人機挑戰。
- JWT 解碼只作格式與期限篩檢。只有官方接口接受同一 token 且帳號相符後，才取其 `raw_user_id` 對應原有 `tz:<登入 ID>`。profile 回傳的 `user_id` 是不同識別值，**不拿來替換原會員 ID**；這不是本機自行完成 JWT 密碼學驗簽。
- 與既有同帳號／同 ID 綁定互核，衝突即停止，不把舊會員權限轉給另一個 ID。完成仍走既有核准、停用、到期及體育／百家授權判斷。
- 保留既有 `device_id`；新本地連線記錄代碼不是官方裝置指紋。後續遊戲連線相容性尚未據此驗收。

## 已有證據與驗收界線

Render 已對本人正常登入後的同一憑證完成三種實際接口檢查：

| 請求 | 官方結果 |
| --- | --- |
| 有效登入憑證 | HTTP 200／code 200，帳號相符 |
| 不帶登入憑證 | HTTP 401／code 401，無會員身分 |
| 同一憑證的簽章損壞 | HTTP 401／code 401，無會員身分 |

上述結果證明這份正常登入憑證可由 Render 向官方核實，沒有證明所有帳號、裝置或長期情況均可用。損壞簽章的檢查沒有變更會員 ID、使用他人帳號或嘗試取得 TZ 私密金鑰。

程式測試使用合成登入回應與隔離資料庫。書籤另已在原生 Chromium 完成四項網路完全攔截的回歸，並取得上述使用者本人 TZ 登入與自動返回的實測確認；Chrome 擴充與 Safari 仍是不同路徑，不能以書籤結果代替驗收。Safari 還須安裝 Userscripts 並以 iPhone 真機確認執行時機、頁面交接與返回行為。

正式電腦入口啟用前，需確認正式域書籤、原會員 ID／權限一致、正式 session 成立與實際登入後導向。桌面書籤與手機助手分開驗收；桌面測試成功不宣稱手機已可用。

本輪本地驗證：會員與授權 257 項、書籤雙產物 23 項、測試站 57 項、部署與設定 71 項均通過。正式 controller 與真書籤契約的 22 項、正式 session 的 31 項已包含在會員測試內。Next.js 正式建置（含 TypeScript）通過，隔離 PostgreSQL fixture 的正式建置 HTTP 檢查 73 項通過。原生 Chromium 另完成測試版四項與正式版五項回歸，所有 APP/TZ 網路均攔截，包含原生計時器、正常登入回應交接、換頁後返回及真 React 書籤連結。這些合成測試與使用者已驗收的獨立測試站桌面登入分開記錄；正式站會員權限與手機仍待實測。

上線前另修正外層 request gate：僅讓精確的 `GET /api/tz-handoff/session` 進入端點自己的授權檢查。原先只有百家 portal cookie 會在 gate 被視為沒有體育 session；現在 portal-only fixture 先經真 gate 再確認會員，其他方法／相似路徑／體育 API 仍受原限制。建置後執行 `npm run test:tz-handoff:http`，使用獨立 PostgreSQL 與合成百家橋接，驗證 Next proxy 全程。
