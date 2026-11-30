# NBA 球員歷史正式賽資料補齊

台灣時間 2026 年 12 月 1 日，原本缺少近期 NBA 合格樣本的 18 人，皆已找到可核對的歷史正式賽資料。資料寫入 `data/nba-player-history.json`，並接入球員詳情與球隊球員卡。

## 本次結果

| 優先顯示的資料 | 人數 |
| --- | ---: |
| NBA G League 發展聯盟 | 11 |
| NCAA 大學籃球 | 5 |
| EuroLeague 歐洲籃球聯賽 | 1 |
| 過往 NBA 賽季 | 1 |
| 合計 | 18 |

另保留可核對的較早賽季，共 48 筆分聯盟、分賽季、分賽事階段紀錄，合計 1,123 次球員出賽。此數字為出賽人次，不是 1,123 場不同的比賽，也不是新增的 NBA 模型樣本。

逐人結果：`docs/nba-history-coverage-20261201.json`。這是本次資料截點的結果，後續自動更新以資料檔內時間為準。

## NBA 模型仍有的限制

**歷史資料空白已補齊；近期 NBA 合格樣本缺口仍為 18 人。**

- 其他聯盟的正式賽不能直接當成 NBA 正式賽；本次資料全部為 `display_only`。
- Ben Simmons 的 NBA 成績來自 2024–25 與 2023–24，不能標為 2026–27 近況。
- Jayden Quaintance 的 2025–26 大學賽季只有 4 場，與前一季 24 場分開呈現。
- Khalifa Diop 目前補到 4 場發展聯盟紀錄，照實保留場次，不宣稱樣本已充足。
- Tarik Biberović 使用獨行俠官方公告的 2025–26 EuroLeague 36 場樣本；未與其他網站的全賽季 41 場統計混用，也未把公告未明示的階段猜成例行賽。
- 未調整模型係數、400 天觀察窗、8 場球員樣本門檻、75% 上場時間覆蓋率或傷停條件。預測準確率沒有因此被宣稱提升。

球員之後若實際累積 NBA 正式賽，既有逐場驗證流程會依原條件納入。

## 核對與更新方式

- 發展聯盟官方頁：NBA 球員 ID、全名、生日及聯盟 `20` 必須一致；只讀賽季場均，不讀生涯合計、全明星或排名欄位。開季盃、例行賽、季後賽分開。
- NCAA／過往 NBA：ESPN 球員 ID、聯盟 UID、全名及生日必須一致。大學檔還需明確連回相同 ESPN NBA 球員 ID；NBA 檔只採例行賽。
- 轉隊球員採來源提供的同季合計，不能再把兩隊分項相加一次。
- 每筆紀錄保留來源網址、回應內容 SHA-256 與核對時間；來源失敗不修改舊紀錄的核對時間。
- 接入既有每三小時更新流程：先更新 NBA 正式樣本，再補歷史資料。歷史資料與 NBA 戰力快照為不同檔案。
- 球員頁顯示實際聯盟、賽季、場次與台灣時間核對日期；已公布的 NBA 成績（包含零）優先，不被歷史數字覆蓋。

## 主要來源

- [NBA G League 官方球員資料（Rafael Castro 範例）](https://gleague.nba.com/player/1643572)
- [ESPN NCAA 球員資料（Jayden Quaintance 範例）](https://www.espn.com/mens-college-basketball/player/stats/_/id/5101845/jayden-quaintance)
- [ESPN NBA 球員資料（Ben Simmons）](https://www.espn.com/nba/player/stats/_/id/3907387/ben-simmons)
- [獨行俠官方交易公告（Tarik Biberović）](https://www.nba.com/mavs/news/mavericks-acquire-santi-aldama-tarik-biberovic-and-marcus-sasser)

## 驗證

固定來源測試涵蓋真實轉隊合計、球員與生日錯配、跨聯盟 UID、四場與二十四場賽季分離、舊 NBA 年份、未來賽季、異常數字及失敗時保留原核對時間。介面測試核對 18 人的顯示資料，並確認不製造 NBA 場均與逐場紀錄，真實 NBA 零分仍維持零。
