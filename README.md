# Code View for Threads

把 threads.com 變成程式碼編輯器外觀的瀏覽器擴充功能（Chrome / Edge，Manifest V3）。
貼文被渲染成 TypeScript / Python 原始碼，圖片預設不顯示，分頁標題與圖示也一併替換。

## 安裝

1. 開啟 `chrome://extensions`（Edge 為 `edge://extensions`），打開右上角「開發人員模式」。
2. 點「載入未封裝項目」，選擇這個資料夾（`manifest.json` 所在處）。
3. 開啟 <https://www.threads.com/>。

不需要 build。改完程式碼後在擴充功能頁按「重新載入」，再重新整理 Threads 即可。
不連網的版面預覽：直接用瀏覽器開 `dev/mock.html`（可加 `?route=/@ada/post/CxMock0001` 或 `?route=/@ada`）。

## 介面對應

| 編輯器介面 | Threads 功能 |
| --- | --- |
| 檔案總管 `src/feeds/for_you`、`following`、`liked`、`saved` | 為你推薦／追蹤中／按讚／已儲存 |
| 編輯器內容：一篇貼文 = 一個 `feed.push({...})` | 動態牆 |
| `author: "..."`（可點） | 開啟該作者個人頁 → `src/users/<name>` |
| 貼文上方的灰色註記（作者、時間、`N replies`） | 開啟貼文串 → `src/threads/<code>`，回覆為 `thread.reply({...})` |
| `media: ["./media/.../1.jpg"]` | 圖片／影片：滑鼠移上去預覽（影片會靜音自動循環播放），點擊在編輯器分頁開啟（影片可開聲音） |
| `stats: { likes, replies, reposts, shares }` | 互動數 |
| `quote: {...}` / `repost: {...}` | 引用／轉發 |
| 大綱（Outline） | 目前頁面的貼文清單，點擊跳轉 |
| 搜尋（活動列） | Threads 搜尋 → `src/queries/<關鍵字>` |
| 擴充功能（活動列） | 目前頁面出現過的作者，可輸入帳號直接前往 |
| 原始檔控制／執行與偵錯 | 重新抓取目前頁面 |
| 終端機（`Ctrl+J`） | 指令列：`help`、`open @name`、`search <字>`、`img …`、`lang …` |
| 輸出（Output） | 資料擷取紀錄 |
| 狀態列 `{ } TypeScript` | 切換 TypeScript／Python 外觀 |
| 狀態列 `media: hover` | 圖片模式：懸停預覽／內嵌縮圖／完全不顯示 |
| `client.ts`、`package.json`、`README.md` | 真的程式碼／設定檔，純偽裝（`README.md` 同時是快捷鍵說明） |

## 快捷鍵

| 按鍵 | 動作 |
| --- | --- |
| `Esc` `Esc` | 緊急鍵：立刻切到 `client.ts`（一整頁真的程式碼） |
| `Ctrl+P` | 快速開啟：輸入 `@帳號` 前往作者，其他文字為搜尋 |
| `Ctrl+Shift+P` / `F1` | 指令面板 |
| `Alt+I` | 切換圖片模式 |
| `Alt+↓` / `Alt+↑` | 下一篇／上一篇 |
| `Ctrl+B` / `Ctrl+J` | 側邊欄／下方面板 |
| `Alt+Shift+T` | 暫時顯示原本的 Threads（按讚、回覆、發文時用），再按一次回來 |
| `F5` | 重新整理並捨棄該頁快取 |

設定存在該網站的 `localStorage`（`tvsc:` 開頭）：`tvsc:project` 可改專案名稱，`tvsc:appTitle` 可改分頁標題的後綴。值是 JSON 字串，要含引號，例如在 Threads 頁面的 DevTools 主控台執行 `localStorage.setItem('tvsc:project', '"billing-api"')`。

## 運作方式

```
src/hook.js    MAIN world。攔截 Threads 自己載入的資料（HTML 內嵌 JSON + GraphQL XHR/fetch），
               正規化成貼文物件後 postMessage 給 UI。不會主動發出任何請求。
src/app.js     隔離世界。在 shadow DOM 裡畫出整個編輯器外殼，蓋在原頁面上。
src/render.js  貼文 → 帶語法 token 的「程式碼行」（TS / Python 共用一個產生器）。
src/decoy.js   偽裝用的靜態檔案。
src/styles.js  外殼樣式。   src/icons.js  內嵌 SVG 圖示。   src/util.js  DOM／儲存／路由工具。
```

- 原本的 Threads 頁面仍在底下執行；編輯器捲到底時，程式會去捲動原頁面的捲動容器，讓 Threads 自己載入下一批，再由 `hook.js` 接住。
- 換頁是真的換頁（`location.assign`）。每個頁面的貼文與捲動位置快取在 `sessionStorage`，所以從貼文串回到動態牆時會立刻還原並停在原位，新資料接在後面。
- 之所以不用 iframe 或背景 fetch 開貼文：Threads 回 `X-Frame-Options: DENY`，而 `fetch()` 取得的 HTML 不含貼文資料。
- 頁面 CSP 只允許 `data:` 字型，所以圖示全部是內嵌 SVG；DOM 一律用 `createElement` 建立。

## 已驗證／尚未驗證

以未登入狀態在 Chrome 157 實測通過：首頁、貼文頁（主文＋回覆＋相關貼文）、個人頁、換頁後分頁列與快取還原、圖片懸停／內嵌／分頁、指令面板、終端機、緊急鍵、切換原頁面。

尚未驗證（需要登入的帳號）：

- **捲動載入更多**：未登入時 Threads 只給約 20 串就跳登入牆，分頁邏輯無法完整實測。
- 登入後才有的頁面：追蹤中、按讚、已儲存、搜尋結果的資料格式。
- `activity.log`（通知）目前沒有解析，只會顯示提示。

## 開發計畫

1. **登入狀態校正**：實測上面三項；資料格式若不同，只需調整 `hook.js` 的 `walk()`。
2. **通知**：解析 `/activity`，以「問題（Problems）」面板＋狀態列的錯誤／警告數字呈現未讀通知。
3. **互動**：在貼文註記列加上按讚／轉發（代為點擊底層頁面的按鈕）；終端機 `git commit -m "..."` 發文、原始檔控制的訊息框回覆。
4. **偽裝強化**：摺疊貼文、Git 側欄標示新貼文、淺色主題、更多語言外觀（Go、SQL、log）、自訂緊急鍵與偽裝檔案。
5. **體驗**：改用站內路由換頁以免整頁重載、影片內嵌播放、設定頁（popup）。
6. **其他瀏覽器**：Firefox 需 128 以上並補 `browser_specific_settings`。

## 注意

Threads 改版時資料欄位可能變動，屆時畫面會停在 `// nothing captured for this view yet`，按 `Alt+Shift+T` 可回到原頁面。
