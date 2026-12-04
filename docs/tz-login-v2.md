# TZ 新版登入驗證接入

2026-12-04 核對官方公開登入程式與設定後，確認 TZ 現行登入為 `/api/v2/login`，需將官方人機驗證憑證放入 `X-Captcha-Token`。原有星準程式使用 `/api/v1/login`，只傳帳密與裝置代碼。

## 已確認的官方合約

- `GET https://www.tz6868.com/api/v1/config`：`data.captcha.enforce === true`、`provider === "turnstile"`，`actions["/api/v2/login"] === "login"`。
- 公開驗證金鑰從同一官方設定取得，不需索取或保存 TZ 的 Cloudflare 私鑰。
- `POST https://www.tz6868.com/api/v2/login`：JSON 為 `username`、`password`、`device_id`；HTTP 標頭另帶 `X-Captcha-Token`。
- 官方公開前端程式：`https://www.tz6868.com/assets/index-DPGQU5pg.js`。

## 本次實作

- 星準驗證與 TZ 驗證使用獨立元件、獨立憑證。星準只驗證自己的憑證，TZ 憑證僅轉交 TZ 官方登入接口驗證。
- TZ 驗證缺少、失敗或過期時，不發登入 session，不退回舊版接口嘗試登入。
- 官方設定讀取失敗或驗證合約變更時阻擋登入，不自動關閉驗證。
- OFA 與本地唯讀帳號維持既有來源；體育及百家授權仍依既有規則判斷。
- 不新增資料庫 migration，不重新建立會員，不調整既有帳號授權。

## 上線前需要 TZ 確認

請將下段轉給 TZ 技術人員：

> 星準需要接入 TZ 新版登入人機驗證。目前登入網域是 `arena-sports-board.onrender.com`。
> 請確認允許此網域使用 TZ 的 Turnstile widget，且 TZ 後端接受該 hostname、action=login 所產生的驗證憑證。
> 登入由星準伺服器以 `X-Captcha-Token` 呼叫 `/api/v2/login`，請確認此伺服器代送方式受支援，以及是否另有來源 IP／網域要求。
> 請提供新版登入的成功／失敗回應格式，並確認成功回應可取得經驗證的會員 ID、帳號名稱及授權期限。
> 若不支援外部網站接入，請提供官方支援的登入授權或一次性授權交換接口文件。不需要提供 Cloudflare secret key 或後台密碼。

公開金鑰不代表任意網域均可使用。單純在 TZ 另開分頁勾選驗證，再回星準，也不會自動把官方登入身分交給星準。

## 驗收範圍

程式及模擬回應測試可驗證憑證分離、失敗時拒絕登入、帳號權限及資料保存；不能證明 TZ 接受實際星準網域。

正式上線前，需在 TZ 核准的網址完成真人驗證與登入實測，並核對登入後仍為同一會員及原有權限。未完成此步前只能視為串接草稿，不能宣稱已修復正式站。

參考：[Cloudflare 網域管理](https://developers.cloudflare.com/turnstile/additional-configuration/hostname-management/)、[驗證憑證規則](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)。
