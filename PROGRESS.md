# DingDongGhost 開發進度

## 年度回顧與 2026 生活 Demo

- 已實作五張回顧卡、帳號時區年度統計、心情分布與日期序列、可選擇顯示的私人片段與文字匯出、年度目標與期許入口。使用既有 Supabase 表格與 RLS，無需資料庫 migration。
- 獨立 `year_review_v1` Prompt 由 AI 選擇符合資料的結構化旁白。未指定 AI、格式或事實不符、服務錯誤及資料不足時，可用內建旁白完整閱讀。
- 同一份唯讀 Fixture 支援回顧和生活 Demo。可免登入預覽及重置展示。包含 67 待辦、35 行程、20 工作時段、8 週期、50 日記、10 示範照片、5 目標和 278 操作紀錄。
- 已通過 Python 52 項、三套 PostgreSQL 劇本、TypeScript／Vite 正式建置、WebKit 375px Demo 與 PWA 驗證，以及既有 Chromium 日曆、助理、待辦和日記回歸。測試使用模擬的 Groq 回應。
- 變更將由既有 Render 免費服務重新部署。重新部署後再驗證固定網址、兩個免登入入口與個人回顧保護。

## iPhone 固定網址與免費提醒排程

- 已從私有 GitHub 儲存庫將 `29ff53d` 部署至 Render 免費主機的新加坡區域。固定網址為 `https://dingdongghost.onrender.com/`。Supabase 已更新正式站的預設登入轉址及重設密碼轉址。
- Supabase Edge Function 與每分鐘排程共用既有提醒佇列、租約和多裝置發送紀錄。雲端 Cron 確認有觸發函式並收到 HTTP 200，一輪處理四筆工作且無工作層級錯誤。
- Deno 型別檢查通過。以本機模擬推播供應商驗證權杖拒絕、Web Push 加密、避免重送、限流重試與無裝置狀態。Python 47 項測試與 PostgreSQL 三套 SQL 測試皆通過，包含行程開始前 30 分鐘的領取時間。
- 正式首頁、健康檢查、PWA 安裝清單及 Service Worker 回傳 200。未登入的待辦及推播設定 API 回傳 401。部署驗證未呼叫 Groq。使用者已確認 iPhone 收到測試推播，實際行程的到點推播待驗收。

## 固定行程與基本作息

- 助理將指定時間的單次吃飯、看診及會議視為固定行程。睡眠及偏好工作時段只限制自動找工作空檔。未指定日期且當日時間已過時，先詢問要補登或改天。
- 用真實 Groq 和隔離測試資料驗證「我9:30要吃早餐」正確產生 09:30 固定行程預覽，即使測試帳號的起床時間設為 10:00。Python 47 項測試通過。

## 行程表單重開與助理用量

- 點「新增行程」會捲到標題欄，包括關閉再打開，以及表單還開著時重新點入口。已填但尚未儲存的內容會保留在仍開著的表單。
- 真實 Groq 的短測試及以測試資料跑的原版工具流程均成功。原版單次「今天有什麼活動」流程實際呼叫兩次 Groq，第二次完成時每分鐘 token 剩餘約 2,400。使用者先前的失敗沒有可對應的上游回傳紀錄。
- 常見今日行程問題改為直接讀取授權日曆、待辦與工作時段，節省 Groq 呼叫。資料變動的預覽產生後直接回傳卡片，保留確認交易。Groq 逾時另外提示。
- 已移除一般地圖搜尋。即時空房、可預約時段與語音列為未來展望。

## 心情月曆與手機介面調整

- 生活日記改成以日期為主的心情月曆。每日顯示一個有配色和表情的小鬼，可只記心情，文字、照片及既有原文功能仍可展開使用。
- 首頁迷你月曆點日期會在下方展開當日待辦和行程。新增行程時捲至表單並將焦點放到標題。調整日記日期、作息與摘要時間欄位的寬度與對齊。
- 地點搜尋採 Google Maps 連結。助理頁有直接入口，助理回覆也可附上事先組好的搜尋連結。限流時保留原訊息，Groq 有提供重試秒數時顯示倒數及可查看額度的連結。
- 登入頁加入寄送重設連結及設定新密碼流程。正式網址需在 Supabase 設定允許轉址，真實郵件送達和真人重設尚待驗收。
- Chromium 與 WebKit 手機尺寸檢查通過日記日期欄、作息及摘要時間對齊。首頁日期展開、新增行程取得焦點、Google Maps 參數及重設請求均已測試，並確認臨時 HTTPS 預覽已載入新版。

## 助理回覆排版

- 助理回覆改用 Markdown 渲染，包含粗體、斜體、清單和程式碼。既有對話重開後也套用排版。模型回覆中的原始 HTML 與外部圖片不會載入。
- Chromium 助理流程回歸驗證粗體元素、清單、外部圖片略過，以及既有的重試、確認與取消流程。

## 2026-12-20 手機儲存逾時修正

- 實測舊試用網域回傳 HTTP 502，而本機 FastAPI 健康檢查正常。轉發紀錄顯示免費隧道限速並已輪替網址。
- 新增待辦或行程時，若回應中斷，保留表單與本次請求識別碼。安全重送會讀回同一筆內容。減少背景刷新對儲存的競爭，已確認寫入時先更新畫面。調整 iPhone 日期欄的寬度。
- Python 47 項、Chromium 的逾時重試／日記、月曆及助理回歸通過。新 HTTPS 預覽在 WebKit 通過登入頁、私人 API 防護、PWA 安裝資料和離線恢復檢查。

## 2026-12-20 v1.0 日常版

- 既有待辦、日曆、好友分享、AI 確認與智慧排程保留。已整合手機首頁五入口、AI 快速輸入、限量的今日待辦／行程、後端確認後勾選、月份指示點與日期跳轉。逾期從實際截止時間計算，保留任務原狀態。
- 新增週期規則、多期獨立完成、自訂和預設提醒、每日／每週摘要與睡前日記、安靜時段、延後提醒、站內狀態、背景租約、多裝置 Web Push、過期端點清理及各裝置發送紀錄。Google Places 搜尋有明確的未設定狀態，可把所選地點帶入行程。
- 日記支援心情、日期補寫、略過、多張私人照片，以及保留原文的 AI 整理確認。年度目標有進度稽核。年度回顧畫面、故事及提示詞留待之後設計。
- 本機驗證：TypeScript 與 Vite 正式建置通過。Python pytest 45 項通過，仍有既有 Starlette TestClient 棄用警告。PGlite PostgreSQL 19 套用五份 migration，三套 SQL 劇本通過。Chromium 行動尺寸通過日曆、助理與首頁／日記三套互動測試。Chromium 與 WebKit 通過安裝資料與離線回歸。VAPID 金鑰與已安裝的 Web Push 函式庫相容性通過。
- 實際外部驗證：Groq 真實回傳 `draft_reminder` 工具呼叫。經使用者核准，已用既有 Supabase 專案的 SQL Editor 在單一交易套用三份 v1.0 migration。正式查詢確認八張新表開啟 RLS、日記照片 bucket 為私有、登入用戶不能領取排程工作。雲端兩個臨時帳號的日記與照片隔離測試通過後已回滾。Supabase Data API 確認五張抽查的新表對匿名請求回傳 401。
- 新版已啟動連線到正式 Supabase 的 HTTPS 手機試用。試用透過臨時轉發連線。固定 HTTPS Web 主機仍需部署授權，背景推播仍需設定執行來源、該服務專用的 Supabase 金鑰與 VAPID。Google Places 啟用前需使用者核准可能費用。尚待真人手機安裝、登入後操作與鎖屏推播驗收。
- 操作範例收錄在 README 最前面的「手機實際操作範例」。公開 ZIP 僅收錄來源、測試和範例設定。

## 2026-12-19 iPhone 先行版

- 依本輪確認，先提供 iPhone 可從 Safari 加入主畫面的 PWA。已加上 Manifest、三個尺寸／用途的圖示、安裝說明、手機底部導覽、安全區與離線狀態。僅快取公開離線頁和圖示，沿用既有登入與資料。
- 已提供 Dockerfile 與 Render Blueprint，前端與後端可共用同一個 HTTPS 網址。短期 HTTPS 試用已啟動，驗證首頁、健康檢查、Manifest、Service Worker 回傳 200，受保護的待辦 API 對未登入請求回傳 401。公開試用版的登入與安裝引導也已在 WebKit 載入。免費試用網址可能限速、輪替或隨程序停止而失效。固定網址需要部署帳號與私有儲存庫授權。
- TypeScript 檢查、Vite 正式建置、Python 34 項測試、兩套本機 PostgreSQL/RLS 情境、Chromium 行動尺寸的月曆及助理回歸測試通過。PWA 的版面、圖示、Service Worker、快取範圍及離線恢復在本機 Chromium、WebKit 通過。
- 既有 Supabase 的 `tasks`、`events`、`assistant_turns`、`work_blocks` 拒絕匿名查詢（HTTP 401／42501），不存在的對照表回傳 404／PGRST205。沒有套用 migration 或修改雲端資料。真人 iPhone 安裝、登入後存取和主畫面重開仍待驗收。
- 原始封存檔中的範例檔含有 Groq 金鑰。交付版本已清空範例值，試用服務未載入該金鑰。啟用 AI 前需撤銷舊金鑰並在部署環境設定新值。
- 手機 Web Push、背景提醒、日記與年度回顧留待後續版本。

最後更新：2026-12-14

## 第一批已實作

- [x] React、TypeScript、Vite 手機優先介面，以及 FastAPI、`/health`、Pydantic 驗證與統一錯誤格式。
- [x] Supabase Auth 電子郵件註冊、登入、登出與工作階段恢復。後端向 Auth 驗證使用者 JWT，再以同一 JWT 透過 Data API 存取 PostgreSQL。
- [x] PostgreSQL migration、九個核心資料表、RLS、欄位權限、索引和交易函式。
- [x] 首次個人化及後續設定，包含預設 DingDong、自訂名稱、奶油色／淡紫色／薄荷綠、語氣、時區及選填作息。
- [x] 個人待辦 CRUD、完成／取消／延期、截止日和優先程度，以及月／週日曆與個人行程 CRUD。
- [x] 公開好友 ID 搜尋、好友申請、接受和拒絕。
- [x] 共享行程邀請、接受、拒絕、逾期、撤回及退出。共用同一筆原始事件；接受前提示行程衝突，接受後保留原有安排。
- [x] 站內通知、已讀狀態、重要操作紀錄、環境設定範例及啟動說明。

## 已執行的驗證

| 命令／項目 | 結果 |
| --- | --- |
| `npm --prefix frontend run typecheck` | 通過 |
| `npm --prefix frontend run build` | 通過，Vite 產生 production bundle |
| `python -m pytest -q backend` | 19 項通過。測試環境的 Starlette 對搭配 httpx 的 TestClient 發出一則棄用警告 |
| `node supabase/tests/run-local.mjs` | PostgreSQL 19.0（PGlite）成功套用 migration，並通過 SQL 斷言，涵蓋跨帳號讀寫、偽造擁有者、好友拒絕、待接受行程隔離、逾期、衝突確認、重複接受、改期、撤回、退出與刪除 |
| Chromium 手機視窗，Playwright 煙霧測試 | 375 px 視窗通過登入畫面、首次設定、待辦表單、刷新、週曆、無水平溢出及登出。以 HTTP 測試替身模擬 Auth 與 API |

FastAPI 測試使用 HTTP 測試替身。PGlite 使用 PostgreSQL 引擎驗證 SQL，Auth 身分來自測試 schema。測試資料與正式執行環境分離。

## 2026-12-14 真實 Supabase 連線驗收

| 驗收項目 | 實際結果 |
| --- | --- |
| `backend/.env`、`frontend/.env` | 各三個必要欄位齊全，Supabase URL 與公開金鑰一致。檢查只輸出欄位名稱及結果 |
| 真實 Supabase Auth | `GET /auth/v1/settings` 回傳 200。Email 註冊已啟用，需驗證信箱。錯誤 Bearer 回傳 403；Chrome 以不存在的測試信箱執行登入，真實 Auth 回傳 400 `invalid_credentials`，頁面顯示中文錯誤 |
| 真實 Supabase Data API | 帶 Publishable Key 的匿名讀取在九張業務表都收到 HTTP 401／PostgreSQL 權限碼 `42501`。Data API 的 OpenAPI 根路徑要求 secret key，匿名業務端點和根路徑有不同的拒絕原因 |
| 本機 FastAPI、Vite | FastAPI `/health` 和 `/openapi.json` 回傳 200，Vite 登入畫面回傳 200；CORS 預檢回傳 200。未登入與無效 Bearer 呼叫 `/tasks` 都回傳 401；其中無效 Bearer 已送到真實 Supabase Auth 驗證 |
| 本機回歸 | 前端 typecheck、production build 通過，FastAPI 19 項通過（1 則既有 TestClient 棄用警告），PGlite migration 與 SQL 權限情境通過。另以 HTTP 測試替身重跑 375 px 畫面的首次設定、待辦、刷新、週曆與登出 |

本次雲端查詢使用唯讀請求與失敗登入。使用者已在 Supabase 執行 migration，本次只在獨立的本機 PGlite 測試資料庫套用 migration。雲端驗收期間沒有建立帳號或變更業務資料。本次沒有發現需要修改程式的問題。

## 待登入後的雲端驗收與實機驗收

- [ ] 使用可收信的測試信箱建立 A、B 兩個帳號，完成 Email 確認與回跳，測試登入、刷新後保留工作階段及登出。
- [ ] 用測試帳號新增及編輯待辦和行程，測試待辦完成／取消、行程改期／取消以及個人化設定。刷新並重新登入確認資料與操作紀錄均從雲端讀回。
- [ ] 驗證 B 看不到 A 的私人資料；依 README 以 B 的使用者 JWT 測試 FastAPI 與 Data API 均拒絕直接讀取或修改 A 建立的測試資料。匿名拒絕已驗證，登入帳號之間的真實 RLS 隔離待驗證。
- [ ] 驗證好友申請的接受、拒絕及重複送出；驗證共享邀請接受前只在邀請區顯示、接受後才進日曆、拒絕不入曆。加上重疊時段驗證衝突提示與既有時段保留，再驗證站內通知、改期及撤回同步。
- [ ] 用實際手機瀏覽器驗證日期控制項與收件流程。

## 2026-12-14 待辦截止日期與行事曆

- 月曆與週曆以使用者設定的時區顯示有截止日期的待辦。格子內用獨立藍色待辦標記，已完成的待辦用綠色勾號與刪除線表示。點擊標記會開啟原待辦編輯表單。
- 新增、改期、完成或刪除後，使用 FastAPI 確認的資料立即更新兩種檢視；儲存失敗保留原本的標記。無截止日期的待辦留在待辦清單。待辦標記全部取自既有 `tasks` 資料。
- 前端 TypeScript 檢查與 Vite production build 通過。
- Chromium 瀏覽器回歸測試通過，涵蓋 375 px 行動版、瀏覽器與個人設定時區不同造成的跨午夜日期、月／週標記、原待辦表單、儲存失敗、改期、完成、刪除、無截止日及固定行程保留。測試使用 HTTP 測試替身，未在 Supabase 修改資料。

瀏覽器測試位於 `frontend/tests/calendar.mjs`。重新執行時，先從專案根目錄建置前端（Supabase 設定可用測試佔位值，Auth 與 API 均由測試攔截），再執行下列命令。

```powershell
npm install --prefix frontend --no-save --package-lock=false playwright-core
$env:CHROMIUM_EXECUTABLE = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node frontend/tests/calendar.mjs
```

## 2026-12-14 第二批 A — AI 秘書與智慧排程

- 已加入繁體中文助理對話、Groq Tool Calling Provider、按帳號保存的對話歷史、工具結果、重試與預覽卡片。每輪最多 4 次模型請求、6 個工具呼叫；單次後端對話逾時為 32 秒。
- 已加入待辦與固定行程查詢、建議新增／修改／取消、完成、工時更新、偏好與可用時段查詢。所有助理異動先預覽。只有使用者確認後，資料庫才會重新驗證並寫入；確認的結果可安全重讀。假設分析只回傳比較、缺口與工時集中提示。
- Python 排程考慮帳號時區、日曆固定／共享行程、工作偏好、睡眠、截止緩衝、剩餘工時、專注／休息、每日工時與臨時限制。規劃範圍為今天起最多 42 天。月／週曆以工作時段連回原待辦，重排只替換規劃中、尚未開始的相關時段，保留已完成工時。
- 新 migration `20261214010000_assistant.sql` 增加本人 RLS、對話、工作時段、確認交易與工作時段異動紀錄。未在使用者的 Supabase 專案執行 migration 或建立測試資料。

| 實際驗證 | 結果 |
| --- | --- |
| `npm --prefix frontend run typecheck`、`npm --prefix frontend run build` | 通過 |
| `python -m pytest -q backend` | 34 項通過，1 則既有 Starlette TestClient 棄用警告。包含相對日期、時區/DST、六小時試排、臨時限制、進度、對話上下文、權限與模型錯誤 |
| `node supabase/tests/run-local.mjs` | PGlite PostgreSQL 19.0 套用兩份 migration，通過 `first_batch.sql` 與 `assistant.sql`，涵蓋 RLS、取消、重試冪等、衝突造成整批回滾、重排、部分完成及已完成工時保留 |
| Chromium `frontend/tests/assistant.mjs`、`frontend/tests/calendar.mjs` | 通過。以 HTTP 測試替身驗證手機介面、重試、確認、取消、日曆工作時段連回原待辦及第一批月／週曆流程 |

上述模型及瀏覽器測試使用程式化工具回應和 HTTP 測試替身。

### 2026-12-14 第二批 A 雲端驗收現況

| 本次實際檢查 | 結果 |
| --- | --- |
| 真實 Supabase Data API | `assistant_turns` 與 `work_blocks` 均可由 API 辨識，匿名查詢回傳 HTTP 401／PostgreSQL `42501`。兩個第二批 RPC `resolve_assistant_turn`、`assistant_decision_from_chat` 亦回傳 401／`42501`；不存在的對照 RPC 則回傳 404／`PGRST202`。第二批主要物件已可見，本次未重跑 migration |
| 環境設定 | 前後端 Supabase 設定一致。後端 `.env` 與執行環境均未讀到可用的 `GROQ_API_KEY`；`GROQ_MODEL` 未設定，程式使用預設模型名稱。檢查未輸出憑證 |
| 本機服務 | 重新啟動舊版 FastAPI，確認 `/health` 為 200，OpenAPI 已包含第二批路由；保護的助理與工作時段端點均拒絕匿名請求。既有 Vite 已在 5173 埠運作，首頁及助理模組均回傳 200 |
| 真實 Groq Tool Calling 與登入後的 Supabase 寫入 | 尚未執行，需先設定 Groq 金鑰並登入測試帳號。匿名權限檢查沒有新增或修改資料 |

### 2026-12-14 真實 Groq Tool Calling 複驗

- 後端已讀取使用者填入的 Groq 金鑰，檢查未輸出金鑰。Groq 的模型清單 API 回傳 200；原設定 `llama-3.3-70b-versatile` 不在此帳號的模型清單，呼叫回傳 404／`model_not_found`。
- 將本機 `GROQ_MODEL`、設定範例及程式預設改為 `openai/gpt-oss-120b`，重新啟動 FastAPI。該模型以真實 Groq API 回傳 `get_preferences` 及 `draft_task` 工具呼叫，後端實際執行工具、送回結果，各自收到模型最終回應。待辦測試取得含日期與時間的預覽，未套用到資料庫。
- 連續診斷請求中曾收到 Groq 429，後續重新驗證待辦工具時已通過。後端回歸測試 34 項通過，仍有一則既有 TestClient 棄用警告。

待實測：登入測試帳號後的真實 Supabase 固定行程、截止待辦、工作時段寫入及讀回，以及取消預覽、確認、重複確認和新增衝突後的確認情境。上述 Groq 測試使用合成的使用者設定與輸入，未建立或修改 Supabase 資料。

## 後續批次

- [ ] 第二批後續：主動提醒、Web Push 與外部搜尋。
- [ ] 第三批：日記、照片、年度回顧與明年目標。

