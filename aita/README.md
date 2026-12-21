# BIIBO · Local Personal AI Tutor

[English](../README.md) | **繁體中文**

> **專為學生與研究者打造的本機個人 AI 助教與課程工作區** —— 將 PDF 閱讀、MinerU 結構化解析、課綱自動化規劃、附頁碼引用的蘇格拉底問答、Markdown／KaTeX 筆記與課後自測整合在同一個本機環境中。

BIIBO 將講義、PDF、筆記與 AI 問答整合在同一個工作區，支援依課程整理，並可從具備頁碼的來源跳回原文對照。

---

## 功能亮點與 Demo

### 1. 三欄式學習工作區與教材庫

在 `/library` 以卡片視圖搜尋、篩選並整理所有課程與教材（每次顯示 12 份，往下捲會自動載入更多）；進入工作區後，左欄集中管理多門課程與每週單元資料夾，中欄可在「原始 PDF」與「解析內容」間同步頁碼切換並提供四色畫記，右欄隨時與 BIIBO 互動學習。

**三欄式學習工作區**

![BIIBO 學習工作區](../docs/demo/workspace.png)

**教材庫（`/library`）**

![BIIBO 教材庫](../docs/demo/library.png)

### 2. 課綱三階段自動化規劃與每週課前預習

上傳課程大綱（支援 PDF、截圖圖片、剪貼簿直接 `Ctrl+V`／`Cmd+V` 貼圖、Markdown 或 TXT），即可一鍵執行 **「MinerU 解析 → LLM 自動規劃 → 建立分類與置頂總覽筆記」** 三階段流程。系統會彈性依照實際課綱編排（不綁定固定週數），自動略過放假、純考試與互評週的空講義資料夾，並可一鍵觸發附帶 KaTeX 公式整理的每週課前預習。

![置頂課程總覽與每週課前預習](../docs/demo/syllabus-preview.png)

### 3. 附原文頁碼引用的 AI 助教（提示／概念／除錯／直接提問）

點擊 **「問這一頁」** 或反白講義段落，可依需求切換 **先給提示**、**解釋概念**、**協助除錯** 或 **直接提問** 模式。有可用證據時，回答可附引用標籤（`S1`、`S2`…）及原文摘錄；證據不足時助教可能不作答。引用標號只能指出來源，不能保證回答正確或確實受到來源支持，請對照原文。

「助教設定 → 進階 AI 設定」可選自動或進階模式。進階模式可設定 context、輸出上限、檢索 Top-k 與 temperature；自動模式根據 context 和問題長度調整候選數。這些參數用於助教問答；課綱規劃、筆記與測驗使用各自的生成參數。Ollama 的模型上限取自本機 metadata；Gemini 已設定金鑰時會向 Google 查詢個別的輸入與輸出 token 上限。其他模型或無法取得資料時，系統可能依供應商或模型名稱採用估計值，這些並非已驗證的上限。系統扣除保留空間後，以每 token 約 2.5 個 UTF-8 位元組估算輸入預算；本機模型在偵測得到上限時，自動模式最多使用 8192 context，否則 4096。過長的課綱會分批完整送給模型；套用智慧排程時勾選取代，只會移除本次課程中未修改的項目，已編輯與已完成的會保留。系統會優先保留當前問題與教材，放不下的完整歷史輪次會省略並提示；這並非模型專用 tokenizer，不能保證不會超出各供應商的實際限制。CLI 模型的輸出長度與 temperature 由 CLI 控制。檢索、生成與引用仍須依實際教材及模型結果驗證。

頁碼只有在來源 PDF 的解析區塊存在對應頁面時才顯示；無法核實時改顯示教材段落並提示。引用筆記時可開啟筆記及其明示、且存在於原 PDF 的單一頁碼；目前不會自動展開頁碼範圍。這只能確認頁面存在，無法保證整段筆記均由該頁支持，跨頁來源仍需人工核對。部分供應商或模型可能忽略 temperature 等參數。

若 Ollama 明確回報模型僅支援 embedding，設定頁會提示其不支援文字生成，問答也會要求改選模型。模型能力未回報時不會自行猜測。

| 思考過程顯示 | 附頁碼引用與原文摘錄的回答 |
| :---: | :---: |
| ![思考過程顯示](../docs/demo/ask-ai-thinking.png) | ![附頁碼引用與原文摘錄](../docs/demo/ask-ai-citations.png) |

### 4. Markdown ＋ KaTeX 個人筆記與「BIIBO 幫你寫草稿」

在右側直接開啟個人筆記，支援 **編輯 / 雙欄 / 預覽** 三種模式與完整 LaTeX 數學公式（`$...$`／`$$...$$`）。點擊 **「BIIBO 幫你寫草稿」** 可針對「目前頁面」或「整份教材」（長文件自動分頁均勻抽樣）生成結構化重點、公式推導或比較表格，預覽確認後再插入或附加至筆記；已儲存的筆記也會自動納入後續問答檢索。

![PDF 與個人筆記草稿並列視圖](../docs/demo/note-draft.png)

### 5. 專注課後自測 Q&A 與弱點追蹤

可依「目前頁面」或「整份 PDF」快速生成 3 題或 5 題互動自測。作答過程提供分步提示、即時解析與 **原文頁碼跳轉**（跳回講義對照時會自動暫存作答進度）；完成測驗後可一鍵把錯題加入筆記，或針對弱點觀念直接向 BIIBO 追問。

| 互動自測與原文對照 | 測驗總結與弱點複習引導 |
| :---: | :---: |
| ![課後自測互動視窗](../docs/demo/socratic-quiz.png) | ![測驗結果與弱點複習建議](../docs/demo/quiz-result.png) |

### 6. 多 AI 模型引擎與本機隱私優先

在 **「助教設定」** 中可自由切換偏好的模型引擎，並獨立設定介面語言與助教回應語言（繁體中文／English）：

| 引擎類型 | 支援來源 |
| :--- | :--- |
| **本地模型** | **Ollama**（預設）、**LM Studio** |
| **本機 CLI** | **Antigravity CLI**、**Claude Code**、**Codex CLI**（直接沿用本機 CLI 登入，支援推理強度與 Fast 模式） |
| **雲端 API** | **Gemini**、**OpenAI**、**Claude**、**OpenCode**、**DeepSeek**、**OpenRouter** |

所有教材、分類、筆記、對話與課綱資料皆保存在本機 `./data/biibo-store.json` 與 `./data/blobs/`。

---

## PDF 解析引擎：MinerU

BIIBO 預設採用 **[MinerU](https://github.com/opendatalab/MinerU)** 作為本機 PDF 與課綱截圖的解析引擎（預設位址 `http://127.0.0.1:8000`，可透過 `.env` 中的 `AITA_MINERU_URL` 調整）。

**為什麼使用 MinerU？**
- 精準還原學術論文與投影片的多欄版面、表格、圖片與 LaTeX 數學公式，並對應至正確的 PDF 實體頁碼。
- 內建 OCR 讀圖能力，支援掃描版 PDF 與課綱圖片截圖（`PNG` / `JPG` / `WebP` / 剪貼簿貼上）直接解析。
- 若本機 MinerU 尚未啟動，一般文字型 PDF 會自動退回內建 **PDF.js** 解析（也支援將 PDF 搭配既有的 MinerU 解析 `.zip` 壓縮檔直接匯入）。

### 給 AI Agent 的本機 MinerU 一鍵部署 Prompt

若想讓本機的 Coding Agent（如 **Claude Code**、**Codex CLI**、**Antigravity** 或 **Cursor**）幫你自動安裝並啟動 MinerU，直接複製以下 Prompt 貼上即可：

```text
請幫我在這台電腦部署供 BIIBO（Local Personal AI Tutor）使用的本機 MinerU HTTP API 服務：

1. 先偵測我的作業系統、Python 版本與硬體環境（NVIDIA CUDA GPU、Apple Silicon MPS 或純 CPU），選擇最適合的 MinerU 安裝方式（優先使用 `uv` 或獨立的 Python 虛擬環境）。
2. 安裝對應的 MinerU 套件（例如 `mineru[all]` 或符合我硬體的官方套件），並完成所需的 OCR／版面模型初始化。
3. 啟動本機 MinerU HTTP API 服務並綁定 loopback 8000 埠（`http://127.0.0.1:8000`，例如 `mineru-api --host 127.0.0.1 --port 8000` 或對應版本的 API 啟動指令）。
4. 測試服務的 `/openapi.json`，確認回傳的 OpenAPI 規格中有提供 `/v1/tasks`、`/v1/file_parse` 或 `/file_parse` 端點。
5. 在啟動 BIIBO 時使用的程序環境中設定 `AITA_MINERU_URL=http://127.0.0.1:8000`；若使用 `.env`，請依下方說明以 Node 的 `--env-file=.env` 啟動 BIIBO。
6. 最後給我一行日後重新啟動 MinerU 服務用的指令。
```

---

## 快速上手（Quick Start）

### 環境需求

- **Node.js 22+**（建議 Node.js 24）與 **Bun**（或 `npm`）
- **Ollama**（完全本機運行）—— 或任一支援的本機 CLI／雲端 API
- *（選配）* 本機 **MinerU** 服務（`http://127.0.0.1:8000`），用於高精準度公式、表格與圖片 OCR 解析

### 安裝與啟動

1. **安裝依賴並下載預設本地模型**（確認 Ollama 已啟動）：

```bash
# 使用 Bun（推薦）
bun install --frozen-lockfile
ollama pull qwen3.5:0.8b
bun run start
```

```bash
# 或使用 npm
npm install
ollama pull qwen3.5:0.8b
npm run start
```

2. *（選配）* **啟用語意檢索（Dense）與混合檢索（Hybrid RRF）**（TF-IDF 無需額外模型即可直接使用）：

```bash
ollama pull bge-m3
```

Dense／Hybrid 預設使用 `bge-m3`；若要使用其他已下載的 Ollama embedding 模型，可在啟動前設定 `AITA_EMBED_MODEL`。向量快取會依模型 digest 區分。`AITA_DENSE_MIN_SIMILARITY` 可設定 -1 至 1 的最低餘弦相似度，預設維持 `0.48`；請依模型及教材評估檢索品質與延遲，再決定門檻。若門檻格式不正確，Dense／Hybrid 會顯示提示並回退至 TF-IDF。

預設的 `qwen3.5:0.8b` 適合作為輕量起點，但本機測試發現，即使找到相關教材也會出現重大事實錯誤。本工作區另測試 `qwen3.5:9b-q4_K_M` 搭配 Hybrid；它需要較多記憶體，仍可能出錯。硬體足夠時可執行 `ollama pull qwen3.5:9b-q4_K_M`，再於設定選擇該模型與 Hybrid；系統不會自動覆蓋既有偏好。

同一個 `data/` 目錄請只啟動一個 BIIBO 服務。更新後端程式後，請在原終端機停止既有服務，並從專案根目錄重新啟動；只重新整理瀏覽器不會載入新版後端。

3. **開啟瀏覽器開始使用**：

```text
http://127.0.0.1:3000/library
```

4. *（選配）* **自訂環境變數**：

```bash
cp .env.example .env
```

可在 `.env` 中調整 `HOST`、`PORT`、`OLLAMA_URL`、`LMSTUDIO_URL`、`AITA_MINERU_URL`、`AITA_EMBED_MODEL`、`AITA_DENSE_MIN_SIMILARITY` 或伺服器端雲端 API 金鑰。使用 Node.js 22 以上版本時，請從專案根目錄執行以下指令，明確載入該檔案：

```bash
node --env-file=.env --import tsx server.ts
```

`npm run start`／`bun run start` 腳本沒有明確載入 `.env`，使用這些指令時不要假設檔案內容已生效；也可先在終端機設定環境變數再啟動。程序中已存在的環境變數優先於 `.env`。

### 課後自測、弱點追蹤與智慧排程

課後自測、筆記草稿、錯題回問與行事曆智慧排程皆使用助教設定中所選定的引擎與模型，支援 CLI。選定的引擎會收到相關教材摘錄；出題與筆記草稿會附上待加強觀念的精簡觀念標籤，智慧排程會附上每週錯題統計與短標籤，錯題回問則會加上選取的單題作答摘要。交卷由後端直接批改，完成的測驗和弱點分別存在 `BIIBO_DATA_DIR`（預設 `./data`）下的兩個 JSON 檔案。重啟後可在「弱點與測驗紀錄」分頁查看目前教材的待加強觀念、針對單一觀念出三題、手動標記已掌握、檢視或刪除紀錄，也可經確認清除這份教材的全部歷史；清除後相關弱點會重算並移除。未交卷的測驗在重啟後需重新出題。同一觀念連續兩份測驗都答對後會自動標記已掌握，再次答錯會列回待加強觀念。智慧排程的複習建議可帶入行事曆事件草稿，由使用者確認再儲存。

### 常見操作速查

| 使用情境 | 操作方式 |
| :--- | :--- |
| **匯入 PDF 或 MinerU ZIP** | 點擊 **「+ 匯入」**，上傳 PDF（由本機 MinerU 自動解析，離線時自動改用 PDF.js），或同時選擇 PDF 與 MinerU 產出的 `.zip` 解析包。 |
| **課綱自動化規劃** | 開啟 **「匯入 → 課綱規劃」**，上傳 PDF／截圖、直接貼上剪貼簿圖片（`Ctrl+V`／`Cmd+V`）或貼上大綱文字，點擊 **「開始 AI 規劃」** 即可自動完成三階段建置。 |
| **匯入後確認日期** | 規劃完成的畫面會列出讀到的開學日、上課星期、考試與截止日，可直接修正，再按 **「確認並查看月曆」**。沒有開學日就無法把週次排上月曆；若有寫明日期的考試，BIIBO 會據此建議開學日。重新匯入課綱會保留你自己加的時程，並列出變動的日期。 |
| **建立專案與里程碑** | 開啟 **「匯入 → 建立專案」**，可套用內建模板（競賽，或開發／專題），再依需要調整分類。在 **「貼上時程文字」** 貼上時程即可帶入里程碑，核對檔案清單後建立專案。若有檔案上傳失敗，按 **「繼續匯入」** 只會補傳剩下的檔案。 |
| **安排讀書時間** | 在 **課程管理** 開啟 **「BIIBO 智慧排程」**，設定排程視窗、每日上限與不安排的星期，確認預覽後再套用。排程不會把任務排到截止日之後，排不進去的項目會列出來。 |
| **讓課程筆記連回 PDF 頁碼** | 在 UTF-8 Markdown 的標題下一行單獨寫入 `<!-- page: N -->`（1 起算的 PDF 實體頁碼），匯入時指定對應的原始 PDF。 |
| **標記教師正式課程規定** | 匯入課程公告或評分規則時勾選 **「這份來源是教師發布的正式規定」**，讓助教回答規範問題時以正式公告為準。 |
| **切換 AI 模型引擎** | 開啟右上角 **「設定」**，可在 **本地模型**、**本機 CLI** 與 **雲端 API** 間即時切換並測試連線；於介面儲存的雲端金鑰會存在已被 Git 忽略的 `data/provider-keys.json`。 |
| **管理與匯出對話** | 開啟 **「對話管理」** 預覽歷史問答，並勾選批量匯出為 **AITA JSON** 或 **Markdown**。每則新問答會記錄時間，預覽與匯出皆會顯示；舊紀錄沒有時間。 |
| **不可編輯的對話日誌** | 每則助教回覆也會追加寫入 `BIIBO_DATA_DIR`（預設 `./data`）下的 `turn-log.jsonl`，記錄時間、階段、模式、提示層級、檢索到的段落與輸出檢查結果。刪除或匯入對話都不會改動這個檔案。每行都存有前一行的雜湊值，`GET /api/turn-log/verify` 會指出第一筆被修改、刪除或調換順序的紀錄；以 `GET /api/turn-log` 下載。 |
| **刪除課程或專案** | 在課程選單選「刪除課程」。**只移除課程規劃**會保留所有教材、筆記、資料夾與對話。**連同內容一起刪除**會先列出要刪除的數量，再刪除課程資料夾、放在其中的教材與筆記、課程總覽筆記、標記為這門課的問答（同一段對話裡的其他問答會保留）、這些教材的測驗紀錄，以及智慧排程與複習事件。你自己建立的月曆事件會保留並解除關聯，放在課程外的筆記也會保留。刪除前會先把資料庫、被刪除的檔案與測驗紀錄複製到 `data/backups/course-delete-<時間>-<id>/`；要還原時先停止伺服器，再把檔案複製回 `data/`。對話日誌不會被改動。 |

### 從 Python AITA 升級與備份

- 首次啟動若尚未建立 `data/biibo-store.json`，BIIBO 會以唯讀模式讀取 `aita/data/aita.sqlite3`（或 `AITA_DATA` 指定的資料夾），自動遷移文件、片段、分類、筆記、對話與設定至 `data/biibo-store.json` 與 `data/blobs/`。
- 備份時請先停止 BIIBO，直接複製整個 `data/` 目錄（請妥善保管內含金鑰的 `data/provider-keys.json`）。
- 若需保留舊版 `127.0.0.1:8766` 的瀏覽器畫記與閱讀進度，可在程序環境設定 `PORT=8766`，或在 `.env` 設定後使用上述明確載入檔案的指令啟動。

### 網路存取與安全性

BIIBO 預設僅監聽本機 loopback（`127.0.0.1`）。若需於內網或遠端存取，請在 `.env` 設定 `HOST`、`BIIBO_ACCESS_TOKEN` 與精確的 HTTPS `BIIBO_PUBLIC_ORIGIN`，並搭配保留公開 `Host` 標頭的反向代理使用（瀏覽器登入帳號為 `biibo`、密碼為 token；API 可使用 `Authorization: Bearer <token>`）。

### 本機驗證

```bash
bun run build
bun run test
# 或：npm run build && npm test
```

測試使用隔離的暫存資料目錄。若資料庫參照的本機檔案遺失，伺服器會停止啟動以避免進一步損失；請先從備份還原缺失檔案。

---

## 貢獻與授權（Contributing & License）

歡迎提交 Issue 回報問題、提出功能建議，或發送 Pull Request 參與開發！

### 參與開發流程

1. Fork 本專案並建立開發分支（`git checkout -b feat/your-feature`）。
2. 提交 PR 前，請先於本機確認型別檢查與單元測試皆通過：
   ```bash
   bun run build
   bun run test
   ```
3. 回報 Bug 時請一併提供作業系統、Node／Bun 版本、使用的模型引擎與重現步驟；大型架構調整建議先開 Issue 討論。

### 致謝

本專案使用 [PDF.js](https://github.com/mozilla/pdf.js)、[KaTeX](https://katex.org/) 與 [MinerU](https://github.com/opendatalab/MinerU)，設計理念參考 [OpenTutor](https://github.com/zijinz456/OpenTutor) 與 [haiku.rag](https://github.com/ggozad/haiku.rag)。

### 開源授權

本專案採用 **MIT License** 開源授權。
