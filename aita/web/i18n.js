"use strict";

const uiStrings = Object.fromEntries(`
AI CUP 階段|AI CUP stage
階段未標記|No stage
任務理解|Task
資料處理|Data
模型建立|Modeling
結果提交|Submission
檢討改進|Review
時間未記錄|Time not recorded
BIIBO 智慧排程|BIIBO Smart Schedule
錯題複習建議|Weakness Review Plan
產生複習建議|Generate review suggestions
重新產生|Regenerate
儲存成個人筆記|Save to Personal Notes
已儲存至個人筆記|Saved to Personal Notes
正在儲存筆記…|Saving note…
新增複習事件|Add review event
已新增複習事件|Review event added
複習弱點|Review weak topics
建立專案|New Project
全部|All
專案|Projects
專案 / 競賽|Project / Competition
切換空間|Switch workspace
課綱與專案總覽|Syllabus & Project Overview
專案資料|Project Materials
文件閱讀器|Document Reader
匯入專案資料|Import project materials
複製|Copy
已複製|Copied
複製程式碼|Copy code
參考來源與檢索詳情|Sources & retrieval details
引用原文|Cited excerpts
想看更具體的方法與排查步驟（Tier 2）|Show more specific method and debugging steps (Tier 2)
請提供少量關鍵程式碼骨架提示（Tier 3）|Show a brief key code skeleton hint (Tier 3)
MinerU 文件解析與圖片 OCR|MinerU Document Parsing & Image OCR
選用|Optional
本機 MinerU 用於高精準 PDF 排版／表格／公式解析，以及課綱截圖的圖片 OCR。未啟用時，PDF 會自動改用內建 PDF.js，圖片課綱可改用純文字匯入。|Local MinerU handles high-accuracy PDF layout, tables, equations, and image OCR for syllabus screenshots. When disabled, PDFs fall back to built-in PDF.js and syllabus images can use plain text.
本機服務位址（Base URL）|Local service URL (Base URL)
僅支援本機 HTTP 位址（如 http://127.0.0.1:8000）；留空則沿用預設或環境變數 AITA_MINERU_URL。|Local HTTP loopback URLs only (e.g. http://127.0.0.1:8000); leave blank to use default or AITA_MINERU_URL.
改用純文字繼續|Continue with plain text
前往設定 MinerU|Configure MinerU
無法連線至本機 MinerU，請確認服務已啟動且位址為本機 HTTP 位址。|Could not connect to local MinerU. Check that the service is running at a local HTTP URL.
確認操作？|Confirm action?
確定移除|Remove
移除課程規劃？|Remove course plan?
移除專案規劃？|Remove project plan?
刪除分類？|Delete category?
重新命名專案|Rename project
刪除課程|Delete course
刪除專案|Delete project
已移除課程規劃|Course plan removed
已移除專案規劃|Project plan removed
官方規範|Official
官方|Official
參考|Ref
設為官方規範來源|Mark as official rules source
取消官方規範標記|Unmark official rules source
設為官方規範來源（優先納入規定／評分查詢）|Mark as official rules source (prioritized in policy/grading queries)
設為官方參考來源|Mark as official reference
取消官方參考標記|Unmark official reference
已設為官方參考來源|Marked as official reference
已取消官方參考標記|Unmarked official reference
重新命名教材|Rename material
教材名稱|Material name
請輸入教材名稱。|Enter a material name.
已重新命名|Renamed
移動與編輯概述|Move & edit summary
刪除教材|Delete material
已刪除教材|Material deleted
重新命名|Rename
刪除|Delete
專案總覽|Project overview
新增里程碑|Add milestone
編輯備註|Edit notes
儲存備註|Save notes
已更新備註|Notes updated
輸入考試範圍、準備提醒或專案備註…|Enter exam scope, prep reminders, or milestone notes…
新增專案里程碑|Add project milestone
里程碑名稱|Milestone title
截止日期|Due date
備註說明（選填）|Notes (optional)
＋ 建立專案|+ New Project
階段與分類|Stages & Categories
課程（週次課綱）|Course (Weekly Syllabus)
專案（資料夾與里程碑）|Project (Folders & Milestones)
空間類型|Workspace type
空間類型篩選|Filter by workspace type
卡片橫向捲動控制|Scroll cards horizontally
向左捲動卡片|Scroll cards left
向右捲動卡片|Scroll cards right
排程範圍|Schedule scope
起始日期|Start date
排程視窗|Time horizon
未來 7 天|Next 7 days
未來 14 天|Next 14 days
未來 21 天|Next 21 days
未來 30 天|Next 30 days
每日任務上限|Daily task limit
每日 1 項|1 task / day
每日 2 項|2 tasks / day
每日 3 項|3 tasks / day
每日 4 項|4 tasks / day
每日 5 項|5 tasks / day
偏好學習時段|Preferred time
設為全天待辦|Set all-day
排程考量目標|Planning goals
即將到期的考試與專案里程碑倒推|Backward plan upcoming exams & project milestones
課程缺漏講義預習|Preview missing course lecture slides
專案資料閱讀與階段推進|Read project materials & advance stages
測驗歷史弱點補強|Reinforce quiz weaknesses
使用 AI 細化執行步驟（離線自動降級為規則引擎）|Refine action steps with AI (falls back to rule engine offline)
取代本次課程中未修改的智慧排程（保留手動、已編輯與已完成事件）|Replace untouched smart tasks for these courses (keeps manual, edited and completed events)
生成排程預覽|Generate preview
清除已套用智慧排程|Clear smart tasks
一鍵套用至月行事曆|Apply to calendar
套用競賽專案模板|Use Competition Template
套用開發／專題模板|Use Dev / Capstone Template
＋ 新增自訂分類|+ Add custom folder
＋ 新增專案分類|+ Add project category
選擇文檔資料夾|Choose folder
歸入分類|Target category
空間色標|Workspace color
專案名稱|Project name
專案說明／目標（選填）|Project summary / goals (optional)
關鍵里程碑（選填，同步寫入月行事曆）|Key milestones (optional, synced to calendar)
設定專案階段或知識分類資料夾；勾選「官方規範」時，放入該分類的檔案將優先用於規定與評分查詢。刪除分類時，既有檔案將自動退回專案根目錄保存。|Configure project stage or topic folders; files placed in folders marked "Official" are prioritized for rule & grading queries. Deleting a category moves existing files safely back to the project root.
初始資料匯入（選填）|Initial materials import (optional)
選擇多個檔案或拖曳檔案／資料夾至此|Choose files or drag files / folder here
建立競賽、期末專題或研究專案空間，設定階段分類、官方規範與里程碑，並可批次匯入文檔或整個資料夾。|Create a competition, capstone, or research project space with stage folders, official rules, milestones, and batch file or folder import.
整合考試倒推、專案進度、講義缺口與錯題弱點，自動平衡每日負載並可微調寫入月行事曆。|Combine exam backward planning, project stages, slide gaps, and quiz weaknesses into an editable, load-balanced schedule.
還沒有建立任何課程或專案|No courses or projects yet
匯入課綱 PDF／截圖讓 BIIBO 自動規劃週次課程，或直接建立競賽／專題專案空間。|Import a syllabus PDF or screenshot to plan a weekly course, or create a project workspace with custom categories and milestones.
使用助教設定中的模型出題。測驗可查看提示與原文，結果會儲存在本機。|Questions use the model selected in Tutor Settings. You can view hints and sources, and results are saved on this device.
請先在設定選擇 Ollama 模型。|Select an Ollama model in Settings first.
這道錯題已無法讀取，請從測驗紀錄重新選取。|This missed question is no longer available.
這份測驗的原始教材已無法讀取。|The material for this quiz is no longer available.
找不到這份教材待加強的觀念，請重新整理測驗紀錄。|Could not find an active learning gap for this material. Refresh quiz history and try again.
請指定要清除紀錄的教材。|Specify the material whose quiz history should be cleared.
找不到這份教材待加強的觀念。|Could not find an active learning gap for this material.
課後自測分頁|Self-test quiz tabs
選擇課程|Select course
已選取一道錯題供提問|One missed question selected
取消選取|Clear selection
測驗紀錄|Quiz history
開始測驗|Start quiz
弱點與測驗紀錄|Weaknesses & quiz history
我的弱點追蹤|My learning gaps
目前沒有待加強的弱點，繼續保持！|No learning gaps to review right now. Keep it up!
尚無常見誤區說明。|No common pitfall noted.
針對弱點出 3 題|Quiz this concept (3 questions)
標記已掌握|Mark as mastered
清除全部紀錄|Clear all history
確定刪除|Confirm delete
取消|Cancel
整份測驗|Full Doc
弱點強化|Weakness Drill
確定清除這份教材的全部測驗紀錄？此操作無法復原。|Clear all quiz history for this material? This cannot be undone.
已清除這份教材的測驗紀錄。|Quiz history for this material was cleared.
正在讀取測驗紀錄…|Loading quiz history…
正在儲存測驗結果…|Saving quiz results…
目前後端版本缺少測驗紀錄功能，請重新啟動 BIIBO 後端。|This server version does not support quiz history. Restart the BIIBO backend.
這份測驗已失效，請重新出題。|This quiz has expired. Generate a new quiz to continue.
暫時無法儲存測驗紀錄，請再按一次查看結果。|Could not save the quiz yet. Select View results to retry.
請先完成所有題目。|Please answer every question.
請引導我理解這題以及錯誤的原因。|Help me understand this question and where I went wrong.
可逐題複習錯題，或加入個人筆記。|Review each missed question or add it to your notes.
這輪測驗全部答對。|You answered every question correctly.
常見誤區|Common pitfall
尚無測驗紀錄。|No quiz history yet.
針對這題問助教|Ask about this question
刪除此紀錄|Delete quiz
確定刪除此測驗紀錄？|Delete this quiz history?
你的答案|Your answer
正確答案|Correct answer
個人課程助教|Personal course tutor
跳到教材|Skip to the material
教材庫|Library
教材清單|Materials
閱讀|Read
問助教|Tutor
工作區|Workspace
設定|Settings
互動紀錄|Interaction records
切換介面語言|Switch interface language
搜尋教材|Search materials
搜尋名稱或概述|Search titles or summaries
類型|Type
全部教材|All materials
原始 PDF|Original PDF
課程筆記|Course notes
個人筆記|Personal notes
文字教材|Text materials
清除相關筆記篩選|Clear related notes filter
＋ 匯入教材|＋ Import materials
＋ 匯入|＋ Import
新增分類|New folder
教材與對話保存在這台電腦。|Materials and chats are stored on this computer.
課程閱讀器|Course reader
閱讀模式|Reading view
解析內容|Parsed content
PDF 翻頁|PDF navigation
PDF 實體頁碼|Physical PDF page
上一頁|Previous page
下一頁|Next page
頁碼待核|Unmapped pages
查證提醒|Verification notes
問這一頁|Ask about this page
問這份教材|Ask about this material
開啟原始 PDF ↗|Open original PDF ↗
教材內容|Material content
選擇一份教材|Choose a course material
閱讀 PDF 或選取教材文字向助教提問。|Read a PDF or select text to ask the tutor.
選取文字操作|Text selection actions
畫記樣式|Annotation style
畫記顏色|Annotation colors
螢光標記|Highlight
底線|Underline
黃色|Yellow
綠色|Green
藍色|Blue
粉紅色|Pink
問選取內容|Ask about selection
加入到筆記|Add to notes
移除畫記|Remove annotation
助教欄寬|Tutor pane width
對話|Conversation
新對話|New conversation
新增|New
問答紀錄|Conversation history
這裡會顯示你的提問、助教回覆與來源。也可以先從教材選一段。|Your questions, tutor replies and sources appear here. You can select a passage first.
取消選取|Clear selection
教學方式|Teaching mode
先給提示|Give a hint
解釋概念|Explain a concept
協助除錯|Help debug
不支援文字生成|Text generation unsupported
筆記標示的原 PDF|Original PDF referenced by note
自動模式使用預設值。上下文與輸入 token 為保守估算，實際用量依模型而異。|Auto mode uses defaults. Context and input token budgets are estimates and vary by model.
實際支援的參數取決於模型與供應商；部分模型可能忽略 temperature。本機 CLI 自行控制輸出長度與溫度。|Supported parameters vary by model and provider; some models may ignore temperature. Local CLI tools control their own output length and temperature.
Top-k 控制初始檢索候選數；同頁或相鄰段落可能作為脈絡加入，最後仍受輸入預算限制。|Top-k controls initial retrieved candidates. Nearby passages may be added as context, subject to the input budget.
直接提問|Ask directly
你的問題|Your question
例如：為什麼驗證集不能用來估計填補值？|For example, why not estimate missing values from the validation set?
送出問題 →|Send question →
匯入教材|Import materials
教材檔案|Course files
MinerU 解析 ZIP（選填，搭配單一 PDF）|MinerU ZIP (optional, with one PDF)
筆記的原始 PDF（選填）|Source PDF for a note (optional)
一般教材|Standalone material
這份來源是教師發布的正式規定|This source contains official course requirements
關閉|Close
確認匯入|Import
助教設定|Tutor settings
Ollama 模型|Ollama model
重新偵測|Refresh models
教材檢索|Retrieval
每次最多選取 100 筆對話及 100 筆參考紀錄，請分批操作。|Select at most 100 conversations and 100 reference records per operation. Please use multiple batches.
新課程最多可包含 48 個單元。|A new course can contain at most 48 units.
更新課程最多可包含 60 個單元。|A course update can contain at most 60 units.
語意檢索|Semantic
AITA_DENSE_MIN_SIMILARITY 須為 -1 至 1 的數值，本次改用 TF-IDF。|AITA_DENSE_MIN_SIMILARITY must be a number from -1 to 1; using TF-IDF for this request.
混合檢索 · RRF|Hybrid · RRF
預設教學方式|Default teaching mode
回應語言|Response language
儲存設定|Save settings
選擇要匯出的紀錄|Select records to export
匯出格式|Export format
下載選取的紀錄|Download selected records
分類名稱|Folder name
上層分類|Parent folder
教材資訊|Material details
分類|Folder
概述|Summary
儲存|Save
已存筆記|Saved notes
筆記標題|Note title
Markdown 工具列|Markdown toolbar
標題|Heading
粗體|Bold
清單|List
引用|Quote
程式碼|Code
預覽|Preview
Markdown 內容|Markdown content
筆記預覽|Note preview
儲存筆記|Save note
根目錄|Top level
未分類|Unfiled
開啟教材|Open material
編輯概述|Edit summary
移動教材|Move material
尚未填寫概述|No summary yet
找不到符合條件的教材。|No materials match these filters.
尚未匯入教材。|No materials imported yet.
載入教材中…|Loading materials…
新增筆記|New note
已儲存筆記|Note saved
開啟筆記編輯器|Edit note
查看引用的內容|View source passages
引用由模型選擇，請核對原文是否支持回答。|Citations are selected by the model. Check whether the passages support the answer.
查看模型請求中的參考段落|View passages included in the model request
查看未送出模型的檢索段落|View retrieved passages not sent to the model
查看參考段落（傳送狀態未知）|View passages (request status unknown)
教材段落|Passage
你|You
助教|Tutor
正在找教材並產生回覆…|Finding sources and generating a reply…
保留問題，可再次送出。|Your question was kept. You can try again.
排隊中|Queued
解析中|Parsing
重試|Retry
目前沒有互動紀錄。|No interaction records yet.
請勾選至少一筆紀錄。|Select at least one record.
正在載入 PDF…|Loading PDF…
無法顯示原始 PDF。|Could not display the original PDF.
切換至解析內容|Switch to parsed content
這一頁沒有解析內容。|No parsed content for this page.
頁碼待核的解析內容|Parsed content without page numbers
瀏覽器無法儲存這項變更。|The browser could not save this change.
已加入螢光標記|Highlight added
已加入底線|Underline added
已移除標記|Annotation removed
已更新畫記|Annotation updated
無法取得本機 Ollama 模型。|Could not detect local Ollama models.
未偵測到本機模型。|No local models found.
請先開啟原始 PDF 或選擇有 PDF 來源的引用。|Open a PDF or select a citation with a PDF source first.
解析 ZIP 須搭配一份 PDF。|A parser ZIP must accompany one PDF.
請填寫筆記標題和內容。|Enter a note title and content.
找不到資料。|Data not found.
請輸入分類名稱。|Enter a folder name.
本機模型回答逾時。請確認 Ollama 的模型狀態後再試。|The local model timed out. Check Ollama and try again.
本機 Ollama 無法回答。請確認服務及所選模型可用。|Ollama could not reply. Check the service and selected model.
模型回傳的回答格式無法驗證。請重試或更換模型。|The model returned an invalid response. Retry or select another model.
語意檢索暫不可用，本次改用 TF-IDF。|Semantic retrieval is unavailable. TF-IDF was used.
請輸入問題，長程式碼可擷取相關片段。|Enter a question. For long code, include the relevant snippet.
助教正在回答另一個問題。|The tutor is answering another question.
所選段落已更新，請重新選取。|The selected passage changed. Select it again.
匯入完成|Import complete
PDF 圖片|PDF image
來源|Source
問題|Question
回覆|Answer
請求未完成|Request did not complete
放在這裡移動教材或分類|Drop here to move a material or folder
沒有教材|No materials
正在偵測本機模型…|Detecting local models…
正在產生教材概述…|Generating a material summary…
請先從教材庫選擇一份教材。|Choose a course material from the library first.
草稿尚未儲存。|Unsaved draft.
目前使用的模型未出現在偵測結果。|The saved model is not in the detected list.
找不到可用的 PDF 文字層。|No selectable PDF text layer was found.
BIIBO 助教|BIIBO Tutor
閱讀 PDF 或選取教材文字向 BIIBO 助教提問。|Read a PDF or select text to ask BIIBO.
開始與 BIIBO 一起學習|Start learning with BIIBO
匯入 PDF、Markdown 或 TXT，BIIBO 會陪你閱讀並標註可追溯來源。|Import PDF, Markdown, or TXT materials. BIIBO helps you read and trace every citation.
書庫總覽|Library Catalog
顯示面板|Toggle panes
教材庫欄寬|Library pane width
直接將教材檔案拖曳至此|Drop course materials here
支援 PDF、Markdown（.md）與 TXT，放開即可匯入閱讀；也可以從左側教材庫選擇既有教材。|Supports PDF, Markdown (.md), and TXT. Release to import right away, or pick a file from the left sidebar.
拖曳檔案到此處，或點擊左側「＋ 匯入」|Drop files here, or click "+ Import" on the left
放開即可匯入教材|Release to import files
正在匯入拖曳的檔案…|Importing dropped files…
僅支援 PDF、Markdown 或 TXT 檔案。|Only PDF, Markdown, or TXT files are supported.
選擇檔案或拖曳至此|Choose files or drag here
支援 PDF、Markdown、TXT（可多選）|Supports PDF, Markdown, TXT (multiple)
所屬教材類型|Material category
此類別頂層|Top level of category
新增子分類|Add subfolder
目前沒有教材|No files yet
偵測模型中…|Checking model…
服務已連線|Connected
未偵測到本地模型|Local model offline
點擊開啟模型設定|Click to open model settings
建議提問|Suggested questions
正在檢索教材…|Searching materials…
正在思考回覆…|Thinking through the answer…
正在整理來源與引用…|Organizing citations…
收合或展開左側欄|Toggle left sidebar
收合／展開左側欄|Toggle left sidebar
收合或展開右側欄|Toggle right sidebar
收合／展開右側欄|Toggle right sidebar
無法連線到伺服器，請確認網路與本機服務是否正常運作。|Cannot reach the server. Please check your network or local service.
目前尚未連線到本機 Ollama 服務，請確認 Ollama 已啟動後再試。|Local Ollama service is not connected. Please start Ollama and try again.
無法產生預習內容，請檢查所選模型及課程資料後再試。|Could not generate the preview. Check the selected model and course material, then try again.
無法產生筆記，請檢查所選模型及教材後再試。|Could not generate notes. Check the selected model and material, then try again.
無法產生測驗，請檢查所選模型及教材後再試。|Could not generate the quiz. Check the selected model and material, then try again.
無法連線至本機 Ollama 服務，請確認 Ollama 已啟動後再點擊重新偵測。|Cannot connect to local Ollama. Please make sure Ollama is running and try refreshing.
目前無法取得本機 Ollama 模型清單，請確認本機服務已啟動。|Unable to load local Ollama models. Please check that Ollama is running.
服務暫時忙碌或無法連線，請稍後再試。|The service is temporarily unavailable. Please try again shortly.
找不到對應的教材或資料，請重新整理後再試。|The requested material or item could not be found. Please refresh and try again.
檔案大小超過上限，請選擇較小的檔案後再試。|The file is too large. Please choose a smaller file.
輸入內容或檔案格式不正確，請確認後再試。|Invalid input or unsupported file format. Please check and try again.
系統處理時發生暫時性問題，請稍後再試。|Something went wrong while processing your request. Please try again shortly.
伺服器回應格式異常，請稍後再試或重新整理頁面。|Received an unexpected server response. Please refresh and try again.
操作暫時無法完成，請稍後再試。|Could not complete this action right now. Please try again.
無法儲存設定，請稍後再試。|Could not save settings right now. Please try again.
匯入教材失敗，請確認檔案格式為 PDF、Markdown 或 TXT 後再試。|Import failed. Please make sure the file is PDF, Markdown, or TXT.
無法送出提問，請確認本地模型服務正常後再試。|Could not send your question. Please check your local model service and try again.
無法建立分類，請確認名稱後再試。|Could not create the folder. Please check the name and try again.
無法儲存教材資訊，請稍後再試。|Could not save material details. Please try again.
無法儲存筆記，請確認標題與內容後再試。|Could not save the note. Please check the title and content.
無法匯出互動紀錄，請稍後再試。|Could not export interaction records. Please try again.
新增教材或子資料夾|Add material or subfolder
建立子資料夾|New subfolder
重新命名分類|Rename folder
重新命名課程|Rename course
課程名稱|Course name
課程|Lecture
活動|Activity
報告 / 活動|Presentation / Activity
開啟課程總覽筆記|Open course overview note
教材搜尋範圍|Material search scope
目前課程|Current course
全部教材|All materials
此紀錄未標記課程，無法確認檢索範圍。|This record has no course label, so its search scope cannot be verified.
伺服器未確認課程檢索範圍，請重新啟動後端。|The server did not confirm the course search scope. Restart the backend.
查看詳情|View details
備註|Notes
尚未新增備註|No notes yet
近期無排定考試或截止日|No upcoming exams or deadlines
考試|Exam
移動分類|Move folder
移動|Move
無法移動分類，請稍後再試。|Could not move the folder. Please try again.
請提供分類名稱或上層分類。|Provide a folder name or parent folder.
無效的上層分類。|Invalid parent folder.
找不到上層分類。|Parent folder not found.
不能移入自己或下層分類。|A folder cannot be moved into itself or its descendants.
刪除分類|Delete folder
API 金鑰|API key
取得模型清單|Fetch models
使用 CLI 預設模型|Use CLI default
推理強度|Reasoning effort
沿用 CLI 設定|Use CLI settings
Fast 模式|Fast mode
標準速度|Standard
啟用 Fast|Enable Fast
已設定金鑰，留空沿用|Key configured. Leave blank to keep it.
輸入所選服務的金鑰|Enter the selected provider's key
正在取得模型清單…|Fetching models…
無法取得模型清單。|Could not fetch the model list.
匯入原始 PDF|Import original PDF
匯入課程筆記|Import course notes
新增個人筆記|New personal note
匯入文字教材|Import text material
僅選擇 PDF 檔案（可多選）|Choose PDF files (multiple)
支援 Markdown、TXT（可多選）|Supports Markdown, TXT (multiple)
課程筆記需搭配一份原始 PDF，請先匯入原始 PDF 教材。|Course notes must be linked to an original PDF. Please import a PDF first.
個人筆記需關聯一份原始 PDF，請先匯入原始 PDF 教材。|Personal notes must be linked to an original PDF. Please import a PDF first.
課程教材|Course materials
所屬區塊|Section
匯入課程教材|Import course material
匯入個人文檔|Import personal document
支援 Markdown、TXT 個人文檔（可多選）|Supports personal Markdown, TXT files (multiple)
關聯教材（選填）|Linked material (optional)
筆記|NOTE
編輯筆記|Edit note
右側工作區|Right workspace
獨立筆記|Standalone note
輸入筆記標題…|Enter note title…
使用 Markdown 撰寫論文與課程筆記，支援 $LaTeX$ 公式、表格、待辦清單與引用…|Write study or paper notes in Markdown — supports $LaTeX$ math, tables, checklists, and quotes…
編輯|Edit
雙欄|Split
筆記檢視模式|Note view mode
匯出 Markdown|Export Markdown
刪除筆記|Delete note
已刪除筆記|Note deleted
無法刪除筆記，請稍後再試。|Could not delete the note. Please try again.
尚未輸入內容，開始撰寫後即可即時預覽。|Nothing to preview yet. Start writing in Markdown to see a live preview.
插入目前 PDF 頁碼標記|Insert current PDF page anchor
大標題 (H1)|Heading 1
中標題 (H2)|Heading 2
小標題 (H3)|Heading 3
粗體 (Ctrl+B)|Bold (Ctrl+B)
斜體 (Ctrl+I)|Italic (Ctrl+I)
刪除線|Strikethrough
行內程式碼|Inline code
項目清單|Bullet list
編號清單|Numbered list
待辦核取清單|Task checklist
引用區塊|Blockquote
程式碼區塊|Code block
數學公式 (LaTeX)|Math formula (LaTeX)
插入表格|Insert table
插入連結|Insert link
分隔線|Horizontal divider
字|chars
對話管理|Conversations
匯入|Import
匯入類型|Import type
對話清單|Conversation list
對話預覽|Conversation preview
返回清單|Back to list
點擊左側任一對話即可預覽完整問答|Select a conversation to preview the full exchange.
正在載入對話…|Loading conversation…
這筆對話尚無問答。|This conversation has no messages yet.
無法載入對話預覽。|Could not load this conversation.
選取對話|Select conversation
未指定教材|No linked material
目前沒有對話紀錄。|No conversations yet.
匯入紀錄|Imported record
BIIBO 助教|BIIBO Tutor
自動歸類|Auto-classify
歸檔中…|Filing…
無法自動歸檔。|Could not auto-file materials.
上傳課綱或貼上內容，由 BIIBO 建立授課週次分類和課程總覽筆記。|Upload or paste your syllabus to create lecture folders and a course overview note.
切換課程|Switch course
更新課綱|Update syllabus
課程名稱（選填）|Course name (optional)
匯入這門課的教材|Import course materials
先把教材移到這門課的教材分類，再執行歸檔。|Move materials into this course folder before auto-filing.
請先選擇課程。|Select a course first.
找不到這門課程。|Course not found.
正在更新這門課程。|This course is already being updated.
課綱匯入需要支援多課程的 BIIBO 服務。請重新載入頁面或重啟服務。|Syllabus import requires a BIIBO server with multiple-course support. Reload the page or restart the server.
管理已儲存的對話|Manage saved conversations
全選|Select all
已選 0 筆|0 selected
批量匯出|Export selected
批量刪除|Delete selected
目前沒有對話紀錄。|No conversations yet.
請勾選至少一筆對話。|Select at least one conversation.
無法刪除所選對話，請稍後再試。|Could not delete the selected conversations. Please try again.
收合左側欄|Collapse left sidebar
展開左側欄|Expand left sidebar
收合右側欄|Collapse right sidebar
展開右側欄|Expand right sidebar
課綱規劃|Syllabus plan
課後自測|Self-test
測驗暫停中 · 點此繼續|Quiz paused · Click to resume
結束|End
結束測驗|End quiz
先幫我預習本週核心觀念|Preview this week's core concepts
上傳本週講義|Upload week slides
BIIBO 幫你寫草稿|Draft with BIIBO
目前頁面|Current page
整份教材|Full material
結構化重點整理|Structured summary
公式與推導整理|Formulas & derivations
考前速記表|Exam cheat sheet
生成草稿|Generate draft
原始碼|Raw
插入游標位置|Insert at cursor
附加到筆記尾端|Append to end
重新生成|Regenerate
歸檔分類（選填）|Target folder (optional)
上傳課程大綱 · AI 初步規劃|Upload Syllabus · AI Planning
開始 AI 規劃|Start AI planning
讀取課綱內容（支援 PDF、截圖與純文字）|Read syllabus content (PDF, images, or text)
依課綱整理單元、授課分類與考試時程|Organize units, lecture folders, and exam dates
建立分類資料夾與置頂課程總覽筆記|Create course folders and pinned overview note
選擇課綱檔案或拖曳至此|Choose syllabus file or drag here
課後自測 Q&A|Self-Test Q&A
測驗範圍|Quiz scope
整份 PDF|Full PDF
題數|Questions
3 題|3 Qs
5 題|5 Qs
開始出題|Generate quiz
先看提示|Show hint
對照原文|View source page
收入個人筆記|Clip to notes
重新設定|Reset
下一題 →|Next →
查看結果|View results
測驗完成|Quiz complete
建議再複習的概念|Concepts to review
把錯題加入筆記|Save misses to notes
針對弱點問 BIIBO|Ask BIIBO about gaps
再測一次|Try again
保持開啟|Keep open
尚缺講義|Missing slides
課綱檔案或截圖（PDF / 圖片 / MD / TXT）|Syllabus file or image (PDF / Image / MD / TXT)
選擇檔案、圖片或拖曳至此|Choose file, image, or drag here
支援 PDF、PNG/JPG/WebP 截圖、Markdown、TXT|Supports PDF, PNG/JPG/WebP images, Markdown, TXT
或直接貼上課綱文字／剪貼簿截圖（Ctrl+V / Cmd+V）|Or paste syllabus text / clipboard screenshot (Ctrl+V / Cmd+V)
移除圖片|Remove image
由 BIIBO 幫你出題，卡關可先看解題提示，並附上原文頁碼；中途跳回講義對照時會自動保留作答進度。|BIIBO creates the quiz for you with step-by-step hints and source page references; jumping back to the slides automatically saves your progress.
上傳 PDF 或課綱截圖後，由 BIIBO 讀取內容並建立授課週次分類與置頂總覽筆記；放假、純考試與互評週會自動略過空資料夾，不誤報缺講義。|Upload a PDF or syllabus screenshot and BIIBO will organize lecture folders and a pinned course overview—while automatically skipping holidays, exams, and review weeks.
AI 模型引擎|AI model engine
模型引擎類型|Engine category
模型引擎來源|Model provider
本地模型|Local models
本機 CLI|Local CLI
雲端 API|Cloud API
使用模型|Model
自訂模型名稱|Custom model name
測試連線|Test connection
正在偵測模型引擎…|Detecting model engines…
已就緒|Ready
已偵測 CLI|CLI detected
已設定金鑰|Key configured
未就緒|Not ready
課程管理|Courses
全學期開學基準日|Semester start date
＋ 匯入課綱|+ Import syllabus
＋ 手動新增課程|+ New course
課程總覽|Course overview
跨課程月行事曆|Multi-course calendar
還沒有建立任何課程|No courses yet
匯入課綱 PDF／截圖讓 BIIBO 自動辨識上課星期與每週單元，或直接手動建立一門新課程。|Import a syllabus PDF or screenshot for BIIBO to detect class weekdays and weekly units, or create a course manually.
上個月|Previous month
下個月|Next month
今天|Today
事件類型篩選|Filter by event type
課程色標篩選|Filter by course
當日詳情|Selected day details
＋ 新增事件|+ Add event
編輯課綱與排程|Edit course & schedule
課程編輯分頁|Course editor tabs
基本與排程|Basics & Schedule
每週單元|Weekly Units
考試與時程|Exams & Milestones
課程簡介（選填）|Course summary (optional)
簡述課程主題與評量重點…|Brief overview of course topics and grading…
課程色標|Course color
每週上課星期|Class weekdays
自訂本課開學日|Use custom start date
自訂開學日|Custom start date
教室／時間備註（選填）|Classroom / time note (optional)
例如：資電館 204 · 13:20–16:20|e.g. Room 204 · 13:20–16:20
例如：資料科學導論|e.g. Introduction to Data Science
修改週次標題會同步更新側邊欄資料夾名稱；刪除含講義或筆記的週次時，檔案將自動退回課程根目錄保存，不會遺失。|Renaming a week updates its sidebar folder automatically; deleting a week moves any PDFs or notes safely back to the course root folder.
若填寫明確日期（YYYY-MM-DD），月行事曆將優先以該日期顯示；否則依對應週次自動換算。|Explicit dates (YYYY-MM-DD) appear directly on the calendar; otherwise dates are mapped from the week number.
＋ 新增週次|+ Add week
＋ 新增里程碑|+ Add milestone
刪除課程規劃|Delete course plan
取消|Cancel
儲存變更|Save changes
新增自訂事件|New custom event
編輯自訂事件|Edit custom event
事件標題|Event title
例如：繳交作業三、期中考複習|e.g. Submit HW 3, Midterm review
日期|Date
時間（選填）|Time (optional)
事件類別|Category
待辦事項|To-do
作業截止|Deadline
提醒|Reminder
關聯課程（選填）|Course (optional)
備註（選填）|Notes (optional)
補充範圍、繳交連結或提醒事項…|Add scope, submission notes, or reminders…
刪除事件|Delete event
儲存事件|Save event
學期排程與跨課程月行事曆|Semester Schedule & Multi-Course Calendar
清除時間（設為全天）|Clear time (all-day)
留空代表全天事件|Leave blank for all-day
＋ 批次產生 16 週|+ Batch 16 weeks
＋ 批次產生 18 週|+ Batch 18 weeks
若選擇明確日期，月行事曆將優先以該日期顯示；否則依所選關聯週次自動換算。|When an explicit date is selected, it takes priority on the calendar; otherwise the linked week is mapped automatically.
課綱規劃完成|Syllabus Planning Complete
規劃結果摘要|Planning summary
關閉通知|Dismiss notification
進階 AI 設定|Advanced AI Settings
執行模式|Runtime mode
自動|Auto
進階|Advanced
上下文長度 (Context)|Context length
上下文刻度|Context ticks
輸出上限 (Output)|Output limit
檢索段落數 (Top-k)|Retrieved passages (Top-k)
段|passages
減少檢索段落數|Decrease Top-k
增加檢索段落數|Increase Top-k
證據預算比例|Evidence budget
平衡 60%|Balanced 60%
充裕 70%|Generous 70%
最大化 80%|Max 80%
回答風格 (Temperature)|Response style (Temperature)
嚴謹 0.0|Strict 0.0
平衡 0.2|Balanced 0.2
彈性 0.5|Flexible 0.5
重建切塊與向量索引|Rebuild chunks & vector index
此處參數用於助教問答；課綱、筆記及測驗使用各自的生成參數。實際生效參數依模型與供應商為準；本機 CLI 自行控制輸出長度與溫度。|These controls apply to tutor answers; syllabus planning, notes, and quizzes use their own generation settings. Effective parameters depend on the model and provider; local CLIs manage output length and temperature.
Tier 1 · 方向引導|Tier 1 · Directional Guidance
Tier 2 · 方法建議|Tier 2 · Method Suggestions
Tier 3 · 少量程式碼|Tier 3 · Minimal Code Snippet
Output Check ✓ 合規|Output Check ✓ Compliant
Output Check ↺ 已自動攔截並重寫|Output Check ↺ Auto-intercepted & Rewritten
Output Check ⚠ 已移除違規程式碼|Output Check ⚠ Violating Code Removed
查看 Output Check 攔截細節|View Output Check interception details
需要更多提示 → Tier 2 方法建議|Need more hints → Tier 2 Method Suggestions
需要程式片段 → Tier 3 少量範例|Need a code snippet → Tier 3 Minimal Example
已達最高提示層級 (Tier 3)|Maximum hint tier reached (Tier 3)
自動重試次數|Auto-retries used
有效程式行數|Effective code lines
此層級不允許出現程式碼區塊|Code blocks are not allowed at this hint tier
程式碼片段超過允許行數上限|Code snippet exceeds maximum allowed lines
偵測到完整函式實作|Complete function implementation detected
偵測到完整腳本或訓練主流程|Full script or main training flow detected
code_block_not_allowed|Code blocks are not allowed at this hint tier
code_lines_exceeded|Code snippet exceeds maximum allowed lines
complete_function_detected|Complete function implementation detected
full_script_detected|Full script or main training flow detected
`.trim().split("\n").map(line => line.split("|")));

let interfaceLanguage;
try { interfaceLanguage = localStorage.getItem("aita-interface-language") || "zh-Hant"; }
catch { interfaceLanguage = "zh-Hant"; }
const english = () => interfaceLanguage === "en";
const tr = value => english() ? (uiStrings[value] || value) : value;
const pageLabel = page => english() ? `Page ${page}` : `第 ${page} 頁`;
const staticCopy = [];
const copyWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
while (copyWalker.nextNode()) {
  const node = copyWalker.currentNode;
  if (uiStrings[node.nodeValue.trim()]) staticCopy.push([node,node.nodeValue.trim(),null]);
}
for (const node of document.querySelectorAll("[placeholder],[aria-label],[title]")) {
  for (const name of ["placeholder","aria-label","title"]) {
    const value = node.getAttribute(name);
    if (uiStrings[value]) staticCopy.push([node,value,name]);
  }
}
function applyLanguage() {
  document.documentElement.lang = interfaceLanguage;
  document.title = english() ? "BIIBO · Graduate Study Assistant" : "BIIBO · 研究所學習助教";
  for (const [node,value,attribute] of staticCopy) {
    if (attribute) node.setAttribute(attribute,tr(value));
    else node.nodeValue = tr(value);
  }
  document.getElementById("language-toggle").textContent = english() ? "繁中" : "EN";
}
applyLanguage();
document.getElementById("language-toggle").addEventListener("click", () => {
  interfaceLanguage = english() ? "zh-Hant" : "en";
  try { localStorage.setItem("aita-interface-language",interfaceLanguage); } catch { /* Applies to this tab. */ }
  applyLanguage();
  document.dispatchEvent(new Event("aita-language"));
});
