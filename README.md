# 貼心鬼 DingDongGhost

## 年度回顧及示範模式

- 個人回顧從「日記 → 我的年度回顧」或「我的 → 年度回顧」進入。12/29 至 12/31 會在首頁和日記提示開始、稍後查看或關閉。可回看舊年份。期許能用「在年度目標寫下期許」，設定明年年份後寫到年度目標的補充紀錄。
- [查看 2026 示範年度回顧](https://dingdongghost.onrender.com/?demo=review) 以及 [開啟生活 Demo](https://dingdongghost.onrender.com/?demo=life)。登入頁和「我的 → 年度回顧」也有兩個入口。生活 Demo 可切換月份、展開待辦歷史、查看日曆和心情日記，並能用「重置展示」回到初始狀態。
- 示範資料由 `backend/demo_2026.py` 產生。兩條公用 Demo API 只有 GET，不接 Supabase、不寫入帳號，也不產生提醒或呼叫 Groq。照片是標示為「示範照片」的合成素材。完整生活 Demo 固定在 2026/12/21 的展示時間。
- 私人文字和照片預設隱藏，可在回顧第 4 張開啟。心情卡可隱藏心情。下載的文字版預設只含統計。只有明確勾選時才加入目前顯示的心情和日記片段。

| 項目 | 年度口徑 | 2026 示範驗收 |
| --- | --- | ---: |
| 完成、取消待辦 | `activity_logs` 中，該年度進入完成或取消狀態的待辦，各自依待辦去重 | 45 完成、4 取消 |
| 延期 | `activity_logs` 中，截止延後或進入延期狀態的更新。同一筆更新只計一次 | 4 次 |
| 建立行程 | `events.created_at` 與建立的稽核紀錄合併去重，只計自己建立的行程 | 35 筆 |
| 工作時段 | `work_blocks.start_at` 落在年度。列出所有留存時段及完成時段數，工時只加總完成時段填寫的 `worked_minutes` | 20 段、18 段完成、900 分鐘 |
| 心情 | `journal_entries.entry_date` 落在年度且未略過。分布只計有填心情，變化比較前後兩筆心情紀錄 | 50 天日記、49 天心情、47 次變化 |
| 回憶及目標 | 日記原文或已採用稿的節錄與私人照片。年度目標讀取當年及次年目前的進度 | 10 張示範照片、5 個目標 |

完整 Fixture 包含 67 筆待辦、35 筆行程、20 個工作時段、8 組週期事項、50 天日記、10 張照片、5 個年度目標與 278 筆操作紀錄。資料庫欄位沿用既有結構。

個人回顧預設使用內建旁白。按「用 AI 編排小鬼旁白」才會送出一次 Groq 請求。Groq 只收到後端統計、心情分布與可用的旁白選項。回覆對不上統計、格式不符、額度限制或逾時均保留內建旁白。

## 手機實際操作範例

建議用測試帳號和以下名稱操作。每條都包含可以確認的結果，方便測完後辨識與清除資料。

| 要試的功能 | 在 App 怎麼做 | 預期結果 |
| --- | --- | --- |
| 安裝、註冊及個人化 | iPhone 用 Safari 加入主畫面。Android 用 Chrome 選單安裝。登入後在「我的」把顯示名稱改成「小晴」，將助理改為「小鈴」，換成薄荷綠並儲存 | 回首頁會顯示「嗨，小晴」和助理名稱。關閉再開後設定仍在 |
| 手動待辦與逾期 | 首頁按今日待辦的「＋」，新增「測試・交報告」，截止時間填今天早一小時。接著從完整待辦把截止延到明天 | 原本顯示「逾期未完成」。延期後標記消失，日曆移到新日期 |
| 首頁與完整日曆 | 再建一筆今天稍晚到期的待辦，從首頁直接勾選。新增今天的「測試・開會」，再點精簡月曆的今天 | 待辦勾選後儲存為已完成。所選日期的事項會出現在迷你月曆下方，可再進完整月／週曆 |
| AI 確認、取消及改期 | 首頁輸入「明天下午兩點幫我安排一小時測試會議」。進入助理頁後按「傳送」，先取消一次，再重送並確認。從完整待辦的「請助理改期」補寫「改到明天下午五點」 | 取消時日曆沒有新增。確認後只出現一筆行程。改期卡片顯示選定的待辦 |
| 智慧排程與假設分析 | 新增「測試・做作業」，截止填三天後，預估六小時。對助理說「幫我安排六小時做測試・做作業」，再說「如果明晚六點到九點要出門，做作業會來不及嗎？」 | 排程確認後建立工作時段。假設分析只回報差異，原行程照常保留 |
| 週期待辦 | 完整待辦 →「週期性待辦」→「建立週期」。建立「測試・繳房租」，每 1 月，首次截止選明天。完成第一期，再調整後續週期或停止 | 下一期由背景工作生成，有獨立的完成狀態 |
| 自訂提醒與睡前／摘要 | 我的 →「提醒與摘要」啟用所需類型，核對安靜時段。從「自訂提醒」建立三分鐘後的「測試・包裹取件」。也可把明日摘要或睡前日記設在稍晚的整分鐘 | 排程器執行後出現在通知中心；「稍後提醒」會安排下一次發送。日記提醒開啟對應日期 |
| 手機 Web Push | 從主畫面開啟 App，至「我的 → 裝置推播」開啟通知，允許系統權限，再按「發送測試通知」。將手機鎖定，也可用另一台裝置訂閱或取消訂閱 | 已啟動正式工作程序時，允許的裝置可接收測試通知。點通知回到貼心鬼。通知中心分開顯示發送及已讀狀態 |
| 心情、照片與日記整理 | 日記 → 選「不錯」→ 儲存。換成昨天，輸入「今天整理桌面，晚上讀了半小時」，選兩張照片，按「請助理整理原文」，採用後儲存 | 只選心情也能儲存。重開昨天的日記可看到兩張照片、原文和整理版 |
| 好友、分享及隔離 | 兩個測試帳號分別登入，從「我的 → 好友與邀請」交換好友碼。A 建行程並邀請 B，B 在通知中心接受；再用 B 檢查日記及待辦 | B 接受後才看得到共享行程，A 改期後同步。B 只看得到自己的私人日記、照片和待辦 |
| 年度目標 | 我的 →「年度目標」→ 新增「學會拍照」，年度填明年，進度填 25%，稍後改成 50% | 重開仍顯示 50%，操作紀錄留下進度變動 |

手機推播需要 HTTPS、已套用 v1.0 migration、已配置 VAPID 且有正在執行的背景工作。iPhone Web Push 需要 iOS 16.4 以上並從主畫面 App 觸發。 [Apple Web Push 說明](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)

## v1.0 更新與背景服務

既有 Supabase 先查 Dashboard 的 migration 紀錄和資料表，將尚未套用的 v1.0 migration 按檔名順序套用。這三份新增 migration 以現有第一批及第二批 A 為基礎：

1. `20261220000000_life.sql` 建立週期、日記、私人照片 bucket、年度目標及相關權限。
2. `20261220010000_reminders.sql` 建立提醒設定、排程佇列、裝置及記錄。
3. `20261220020000_life_assistant.sql` 擴充助理確認交易。

部署前先以 Supabase 專案可用的方式備份資料庫及私人照片。更新程式失敗時，可回復上一版前後端映像並停止新背景服務。需要回復資料時，先在獨立環境驗證備份並核對更新後產生的資料。

前端和 FastAPI 使用 `render.yaml` 共用固定 HTTPS 網址。免費部署使用 Supabase Cron，每分鐘呼叫一次 `reminder-worker`，不依賴 Render Web 服務保持清醒。

1. 把 `supabase/functions/reminder-worker` 部署到正式 Supabase 專案。使用 CLI 時由 `supabase/config.toml` 設定 `verify_jwt = false`。使用 Dashboard 時，關閉該函式的舊 JWT 驗證選項。函式會自行驗證排程專用權杖。
2. 在 Edge Function Secrets 設定 `REMINDER_CRON_TOKEN`、`VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY` 和 `VAPID_SUBJECT`。Edge Function 的私鑰用 32 位元組原始私鑰的 Base64URL 格式。Python Worker 則用原本產生的 PKCS#8 格式。Render 只需 VAPID 公鑰。
3. 將同一個 `REMINDER_CRON_TOKEN` 存入 Supabase Vault，名稱為 `dingdongghost_reminder_cron_token`。在既有正式專案中執行 `supabase/reminder-cron.sql`。若用於其他專案，先修改其中的函式網址。
4. 核對 Cron 的執行紀錄及函式回應。從已安裝的 iPhone 貼心鬼開啟通知，發送測試通知並鎖定手機，確認實收後再試一筆短時間內開始的行程。通知提前分鐘數與安靜時段可在「我的 → 提醒與摘要」調整。

已有常駐主機時也可執行 `python -m backend.worker`，或每分鐘呼叫 `python -m backend.worker --once`。若選用 `render-worker.yaml`，Render Cron 則有最低每項每月 US$1 收費。 [Supabase 排程](https://supabase.com/docs/guides/functions/schedule-functions) · [Render Cron 計費](https://render.com/docs/cronjobs)

| 變數 | 放置位置及用途 |
| --- | --- |
| `SUPABASE_URL` | Web 與背景服務沿用相同專案 |
| `SUPABASE_PUBLISHABLE_KEY` | Web 服務，供瀏覽器 Auth 使用 |
| `GROQ_API_KEY`、`GROQ_MODEL` | Web 服務，沿用既有設定 |
| `VAPID_PUBLIC_KEY` | Web 服務，提供瀏覽器訂閱 |
| `SUPABASE_SECRET_KEY` | 僅背景服務，使用同一個 Supabase 專案的 Secret 或舊式 service_role key |
| `VAPID_PRIVATE_KEY`、`VAPID_SUBJECT` | 僅背景服務。聯絡資訊可使用你的 `mailto:` 電郵 |

VAPID 可以用已安裝後端依賴的 Python 在專案根目錄執行 `python -m backend.generate_vapid backend/.env.vapid --subject mailto:you@example.com --format edge` 產生。使用 Python Worker 時省略 `--format edge`。工具將金鑰寫入新檔並拒絕覆蓋舊檔。把環境變數分別填到 Web 或背景部署平台。保存同一對 VAPID 金鑰，以維持原有裝置訂閱。

## 歷史資料

- `activity_logs` 保存待辦、行程、共享邀請、已確認工時及年度目標操作。
- `tasks`、`task_series` 與 `work_blocks` 可查實際週期、各期狀態及已記錄工時。
- `journal_entries` 保存使用者選的心情、日記日期與原文。照片在 `journal-photos` 私有 bucket。
- `annual_goals` 保存年度和進度。正式年度回顧留待後續一起設計。

## iPhone 安裝

1. 用 Safari 開啟貼心鬼的 HTTPS 網址。
2. 點「分享」→「加入主畫面」。如果看到「以網頁 App 開啟」，請開啟後點「加入」。
3. 從主畫面的貼心鬼圖示開啟，使用原本的電子郵件與密碼登入。

安裝版支援原有的待辦、行事曆、好友共享及助理。助理執行模型功能需要伺服器端 Groq 設定。離線開啟時會顯示連線提示，Service Worker 只預存公開的離線頁面和圖示。

## 固定 HTTPS 網址

交付的 `Dockerfile` 把 Vite 前端與 FastAPI 放在同一個服務內，沿用現有 Supabase。可將專案原始碼放入私有 Git 儲存庫，在 Render 的 **New → Blueprint** 選取該儲存庫，使用 `render.yaml` 建立服務。設定下列值：

| 變數 | 設定 |
| --- | --- |
| `SUPABASE_URL` | 既有 Supabase 的 Project URL |
| `SUPABASE_PUBLISHABLE_KEY` | 既有 Supabase 的 Publishable Key，可供瀏覽器使用 |
| `GROQ_API_KEY` | 欲使用 AI 時，填入新發行的 Groq 金鑰。沒有金鑰時可先省略該變數 |
| `GROQ_MODEL` | 預設 `openai/gpt-oss-120b` |

Render 會提供 HTTPS 網址。若使用既有帳號，可直接用電子郵件及密碼驗收。要讓新帳號的驗證郵件回到新網址，請先把正式首頁的完整網址加入既有 Supabase **Authentication → URL Configuration → Redirect URLs**。如果這是唯一正式站，可一併設定 **Site URL**，以便預設驗證連結回到正式站。保留仍在用的其他轉址。

「忘記密碼」會寄出導向正式首頁 `/?recovery=1` 的連結。請把這個完整網址也加入供重設密碼使用的 Redirect URLs。用有授權接收郵件的測試帳號驗收寄出、開啟連結、設定新密碼及重新登入。

從全新的空白 Supabase 專案啟用時，依序套用 `supabase/migrations/` 的所有 SQL。先行版使用的 Groq 新金鑰可透過正式服務的環境變數沿用。

部署後先確認 `/health` 回傳 HTTP 200、`/manifest.webmanifest` 可載入，以及未登入的 `/tasks` 回傳 HTTP 401。從 iPhone 安裝後，登入、建立一筆測試待辦、關閉再開啟並確認仍讀得到。更新時重新部署同一服務並重跑檢查。如需還原程式版本，可由 Render 選回前一次成功部署。資料仍由原 Supabase 管理。

已安裝 `playwright-core` 的環境可用 `PWA_TEST_URL` 指定已啟動的應用程式網址，並執行 `node frontend/tests/pwa.mjs`。預設使用 Chromium，可透過 `CHROMIUM_EXECUTABLE` 指定瀏覽器。若已安裝 Playwright WebKit，設定 `PWA_TEST_ENGINE=webkit` 後可執行相同的檢查。

Render Blueprint 預設 Free。服務閒置 15 分鐘會休眠，下次開啟可能需要等約一分鐘。需要常駐時再選付費方案。Supabase 與 Groq 用量依各自帳號的方案計算。

- [Apple iPhone 安裝說明](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)
- [Render 免費主機限制](https://render.com/docs/free)
- [Supabase 驗證轉址設定](https://supabase.com/docs/guides/auth/redirect-urls)

貼心鬼是繁體中文的個人待辦與行事曆。第一批提供電子郵件帳號、助理個人化、公開好友 ID、好友申請、共享行程、站內通知與操作紀錄。

## 啟動

1. 準備 Python 3.12 以上、Node.js 22.12 以上與 npm，以及一個 Supabase 專案。
2. 在 Supabase 的 SQL Editor 執行 `supabase/migrations/20261214000000_initial.sql` 一次。請在專案啟用 Data API 與 Email 密碼登入。Email 確認若有啟用，請將 Auth 的 Site URL 及允許的 Redirect URL 設為 `http://localhost:5173`，並確認驗證郵件可送達。正式環境請改用部署的 HTTPS 網址。
3. 將環境範例複製到 `backend/.env` 與 `frontend/.env`，填入同一個 Supabase 專案的 URL 與 publishable key。已有設定檔時，請在原檔補上需要的欄位。

   ```powershell
   Copy-Item backend/.env.example backend/.env
   Copy-Item frontend/.env.example frontend/.env
   ```

4. 在專案根目錄啟動 FastAPI。

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
   .\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --port 8000
   ```

5. 另開終端機，在專案根目錄啟動前端。

   ```powershell
   cd frontend
   npm ci
   npm run dev
   ```

開啟 [貼心鬼](http://localhost:5173)。FastAPI 提供 [健康檢查](http://localhost:8000/health) 和 [API 文件](http://localhost:8000/docs)。

## 環境變數

| 檔案 | 變數 | 用途 |
| --- | --- | --- |
| `backend/.env` | `SUPABASE_URL` | Supabase 專案 URL |
| `backend/.env` | `SUPABASE_PUBLISHABLE_KEY` | 專案 publishable key |
| `backend/.env` | `CORS_ORIGINS` | 逗號分隔的允許來源，預設 `http://localhost:5173` |
| `backend/.env` | `GROQ_API_KEY` | 第二批 A 的 Groq 金鑰，僅由 FastAPI 讀取 |
| `backend/.env` | `GROQ_MODEL` | 支援本機工具呼叫的模型，預設 `openai/gpt-oss-120b` |
| `frontend/.env` | `VITE_SUPABASE_URL` | 同一個專案 URL |
| `frontend/.env` | `VITE_SUPABASE_PUBLISHABLE_KEY` | 同一個 publishable key |
| `frontend/.env` | `VITE_API_URL` | FastAPI URL，預設 `http://localhost:8000` |

在 Supabase 專案 Connect 面板取得 URL 與 publishable key。FastAPI 先透過 Supabase Auth 驗證登入 Token，再將同一個使用者 JWT 轉交給 Data API，由 PostgreSQL RLS 執行資料隔離。Supabase 部分只需 publishable key 和使用者登入憑證。 [Supabase API 金鑰說明](https://supabase.com/docs/guides/getting-started/api-keys)

## 第二批 A 啟用與真實模型驗收

1. 已有第一批資料庫時，在同一個 Supabase SQL Editor **只執行** `supabase/migrations/20261214010000_assistant.sql`。全新資料庫依檔名順序套用兩份 migration。先在測試專案驗收。
2. 在現有的 `backend/.env` 填好 Groq 金鑰及模型設定，重啟 FastAPI。前端環境變數沿用現有 Supabase 與 API 設定。 [Groq 本機工具呼叫與模型支援](https://console.groq.com/docs/tool-use/overview)
3. 用測試帳號登入，在「我的」確認時區、起床／就寢時間、可工作日及專注、休息、上限和緩衝。開啟「助理」，輸入「明天下午兩點開會」。核對預覽日期與時段，確認前日曆應沒有這筆行程。點「確認套用」，在日曆讀回。
4. 輸入「下週五交報告」，確認截止待辦。接著輸入「報告需要六小時，幫我安排，星期三晚上不要安排」。核對預覽及截止時間，輸入「可以，就這樣」或按卡片確認。在月／週曆點工作時段，應開啟原待辦。同一張建議重試只會回傳同一個結果。
5. 對另一張預覽輸入「不要了」，確定沒有新增時段。再以一張未確認的預覽測試事後衝突，從日曆在其中一段新增固定行程，再按確認，應提示衝突且整批都不寫入。重新排程後核對只有相關待辦的未來工作時段變動。
6. 試「報告今天只做了一半」並確認，回到待辦核對剩餘工時。試「取消報告星期四 14:00 的工作時段」或指定新時段，核對預覽及結果。試「如果下星期六出去玩一整天，作業會不會來不及」，確認只產生風險分析，日曆資料維持。
7. 用另一個測試帳號驗證助理不能讀取或修改前一個帳號的私人待辦、對話及工作時段。真實驗收只使用測試資料，請在本機填寫金鑰。

助理採單帳號對話歷史。每次最多 4 次模型請求、6 個工具呼叫、32 秒後端處理時間；模型上下文讀取最近 12 輪。每則可產生一份預覽，24 小時內可套用。簡短文字確認要求最新訊息有且只有一份有效待確認建議，其他情況可操作指定卡片。無明確結束時間的新行程預覽採用 60 分鐘；沒有時間的截止日使用帳號時區的 23:59。單次規劃上限 42 天。

排程由 Python 計算可用時段。確認交易會鎖定日曆及排程輸入，重新檢查待辦、作息、既有工作時段、固定／共享行程、截止時間及剩餘工時，再原子寫入。日曆分開顯示固定行程、待辦截止與工作時段。AI 請求會把必要的文字、偏好及查詢結果送到設定的模型供應商。

## 使用規則

- 初次登入可保留預設助理名稱 DingDong，並選擇配色、語氣、時區和選填作息。待辦與日曆時間依時區顯示，資料庫保存含時區的時間。
- 好友申請以兩個帳號為唯一組合。重送會回傳現有狀態，已拒絕的組合目前保留拒絕狀態。
- 每個原始行程對每位好友保留一筆邀請關係。待回覆時，對方在邀請頁可看標題與時段。接受後會讀到原始行程及其後續更新。接受時若有衝突，需再確認，原有行程會保留。
- 邀請在寄出七天或行程開始時到期，以較早為準。行程擁有者可以撤回共享，已接受的受邀者可以退出。取消或刪除原始行程會自受邀者日曆移除並留下通知。已終止的邀請保留結果，行程刪除時會一併移除邀請關係。
- 「通知中心」可標記已讀，重新整理、回到頁面或前景每 30 秒重新讀取資料。
- PostgreSQL 會將日曆寫入和邀請決策依交易序列化。這適用於本批的個人與少量好友使用情境。

## 本機測試

在專案根目錄執行。

```powershell
npm --prefix frontend run typecheck
npm --prefix frontend run build
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q backend
npm install --prefix supabase/tests --no-save --package-lock=false @electric-sql/pglite
node supabase/tests/run-local.mjs
```

API 測試用 HTTP 替身測試 FastAPI 驗證、轉送 JWT、更新篩選條件和錯誤格式。資料庫測試用 PGlite 執行真實 PostgreSQL migration、RLS 及交易函式，使用精簡的 Auth 測試 schema 提供兩組以上的資料庫身分。也可以在已套用 migration 的拋棄式 Supabase 開發專案執行 `supabase/tests/first_batch.sql`。SQL 測試會回滾測試資料。

## Supabase 雙帳號驗收

1. 用一般與無痕視窗分開註冊 A、B。若啟用郵件驗證，先完成驗證再登入。分別設定助理名稱、主題和語氣，刷新確認資料與登入狀態維持，並確認登出返回登入頁。
2. A 新增私人待辦與行程。一般與無痕視窗分別確認 A 看得到、B 看不到。用 B 的 JWT 呼叫 FastAPI 讀取 `GET /tasks`、`GET /events` 並嘗試更新 A 的 UUID，預期清單沒有 A 的私人資料，更新回傳 404。以同一 JWT 和 publishable key 直接呼叫 Supabase Data API 時，對 A 的私人資料應讀不到且更新不到任何資料列。
3. A 用 B 的好友 ID 送出申請兩次，B 只收到一個待處理申請。B 接受後，A 在一個未來行程選 B 送出邀請。先確認 B 的邀請區和通知中心看得到邀請，且 B 的日曆沒有該行程。
4. B 在個人日曆新增同時段的行程，再回到邀請區確認重疊警告。確認接受時原行程保留，A 的共享行程也顯示，而且重複接受只顯示一筆。確認拒絕另一筆邀請時日曆沒有該行程。
5. A 改期後，B 重新整理確認同一行程顯示新時段及收到通知。A 取消、刪除或撤回共享後，B 確認該行程移除。另以一筆已接受的邀請驗證 B 可以退出。
6. A 標記待辦完成或取消，刷新確認狀態仍在，在「我的」檢查完成、取消與改期紀錄。以手機瀏覽器檢查新增、日期欄位、主要導覽和收件流程。

