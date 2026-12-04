# TZ 官方前台登入視窗

獨立服務，不替換既有 MT 瀏覽器。每次登入使用新的瀏覽器工作階段，由使用者親自操作 TZ 官方頁面；不自動輸入帳密、不代解驗證、不修改官方頁面、UA 或自動化特徵。

驗證資源精確允許 `challenges.cloudflare.com`、`hagen.challenges.cloudflare.com` 與 `brunhild.challenges.cloudflare.com`。後兩者依 [Cloudflare 2026-07-22 公告](https://developers.cloudflare.com/turnstile/changelog/) 納入，避免本服務誤擋官方驗證請求；不允許任意子網域，也不能作為主頁導覽目的地。此設定符合官方載入要求，不代表已通過正式驗證。

## 環境設定

- `TZ_BROWSER_KEY`：至少 32 字元的獨立服務密鑰，只存於伺服器環境設定。
- `APP_ORIGIN`：此服務完整 HTTPS 網域；未提供時使用 `RENDER_EXTERNAL_URL`。
- `TZ_BROWSER_CAPTURE_LOGIN`：預設 `false`。此時僅供官方驗證畫面測試，不監聽登入回應、不允許文字輸入。完成 Render 上真人驗證測試後，才能設為 `true` 並連接星準登入。
- `PORT`：預設 `10000`。

Docker context 使用本資料夾；健康檢查路徑 `/health`。同時最多一個登入視窗，最多保留 180 秒，成功結果僅再保留最多 30 秒且只能交換一次。

## 服務合約

所有 `/sessions` 操作必須帶 `Authorization: Bearer <TZ_BROWSER_KEY>`。讀取、交換與刪除另需對應的 `X-Exchange-Secret`。

1. `POST /sessions`：`{username, attemptId, exchangeSecret}`；回 `{id, viewToken, expiresAt}`，時間為 epoch 毫秒。
2. 使用者開啟 `/s/{id}#<viewToken>`。Fragment 不送至 HTTP 伺服器；頁面會立即清除網址上的 fragment，僅以 WebSocket 子協定傳送授權。
3. `GET /sessions/{id}`：回 `{status: pending|ready|failed, errorCode?}`，不包含來源憑證。僅測試模式另附 `diagnostics`：官方主頁 HTTP 狀態、被本服務阻擋的公共 hostname／資源類型／次數、官方驗證程式明確輸出的六位數錯誤碼。此介面仍須服務認證與對應 exchange secret，診斷不送到 viewer。
4. `POST /sessions/{id}/consume`：原子單次回傳可信官方登入結果 `{username,userId,token,deviceId,expiresAt}`，隨即刪除。星準儲存失敗時必須重新登入，不提供重取或 ACK 流程。
5. `DELETE /sessions/{id}`：撤銷操作與未交換結果。

viewer 只得到影像與輸入能力，不能讀取交換結果。正式登入回應只接受同一瀏覽器頁面由固定官方 HTTPS 登入端點回覆的成功結果；不接受前端自報登入狀態或任意來源 token。

## 官方會員資料核驗診斷

僅 `capture=false` 模式提供 `POST /diagnostics/tz-profile`。此端點須既有服務密鑰、不接受瀏覽器 Origin，每 30 秒最多一次且同時只執行一次；它不發登入 session、不寫會員資料、不替換任何會員 ID。

輸入為本人已在 TZ 正常登入後取得的 `token`、`expectedUsername`、`expectedLoginUserId`。固定向 `https://www.tz6868.com/api/v1/user` 送出 `Authorization: Bearer <token>`，不使用人機驗證 token、Cookie、代理或瀏覽器自動化，不追蹤重新導向、不重試。只有官方回應帳號相符時才做一次不帶認證的對照請求。任何挑戰、逾時或不明回應皆不能視為核驗成功。

回傳僅為狀態碼及身分比對布林值，不回傳帳號、會員 ID、憑證或上游原文。JWT 到期解析僅為預先篩檢，不可取代官方身分核驗。此診斷不構成 Safari／Chrome 至星準的完整登入交接流程。

畫面採單張請求方式傳輸：viewer 連線及每張圖片解碼完成後送 `frame-ready`，伺服器每秒最多擷取一張，沒有 viewer 時不擷取。單一 producer 不累積 ACK 或截圖佇列；圖片最多 2 MiB，截圖／傳輸逾時 10 秒、等待 ACK 逾時 15 秒即關閉該視窗。關窗會釋放圖片 URL、CDP 與瀏覽器 context，清理不受請求取消影響；清理完成前不接下一個登入視窗。這只限制自家畫面傳輸，沒有改變 TZ 頁面或人機驗證。

## 驗證

`python -m unittest -v test_server.py test_profile_probe.py test_profile_route.py`

前端圖片資源測試：`node --test test_player.mjs`（Node.js 內建測試，不需另裝套件）。

Docker 建置也會執行上述測試，任一失敗即停止建置。單元測試使用合成資料及模擬瀏覽器，不使用真實帳號。診斷不保存完整網址、headers、request body、console 原文、Cookie 或 token，也不讀取隱藏頁面內容。正常 Render Chromium 是否能通過官方驗證，以及成功登入的來源回應格式，仍須獨立人工實測。無法完成官方驗證時停止，不更換指紋、複製 clearance 或繞過限制。
