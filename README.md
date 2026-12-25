# BIIBO · Local Personal AI Tutor

**English** | [繁體中文](aita/README.md)

> **A local-first personal AI tutor and course workspace for students and researchers** — uniting PDF reading, MinerU structured parsing, automated syllabus planning, page-cited Socratic Q&A, Markdown/KaTeX note-taking, and self-test quizzes on your own machine.

BIIBO brings lecture slides, PDFs, notes, and AI chats into one workspace. Course materials and answers can be linked to their original pages. Citation labels identify supplied passages; they do not guarantee that an answer is correct or supported by the passage.

> **Get the app:** download the [desktop version for Windows or macOS](https://github.com/YuriyLin/Local-Personal-AI-Tutor/releases/latest) ([details](#desktop-app-windows--macos)), or [run it from source](#quick-start).

---

## Core Features

The screenshots use demo courses written for this README. The tutor replies, note draft and quiz in them were generated on one computer by the local model `qwen3.5:9b-q4_K_M`.

### 1. Three-Pane Workspace & Material Library

Course folders on the left, the PDF in the middle, the tutor or your notes on the right. Switch between the original PDF and the parsed content of the same physical page, highlight in four colors, and ask about the page you are reading.

![Workspace with course weeks, a lecture slide and a cited tutor answer](docs/demo/workspace.en.png)

The library (`/library`) shows every course file and note as a card, with search and a type filter. It lists 12 cards at a time and loads more as you scroll.

![Material library](docs/demo/library.en.png)

### 2. From a Syllabus to a Term Plan

Upload a syllabus as a PDF, screenshot, Markdown or TXT file, or paste text or a picture (`Ctrl+V`/`Cmd+V`). BIIBO reads it with MinerU, plans the weeks with the selected model, then creates the weekly folders and a pinned overview note. It follows the actual schedule and creates no slide folders for holidays, exams or peer-review weeks. Before a class, open a week to generate a preview with its key concepts and formulas.

After the import, BIIBO lists the term, start date, class days, exams and deadlines it found, so you can correct them before you open the calendar. **Smart Schedule** then proposes study tasks from upcoming deadlines, project stages, missing slides and quiz mistakes. You can edit or untick each task before applying it.

| Check the dates found in the syllabus | Review study tasks before applying them |
| :---: | :---: |
| ![Confirming the term, class days and exams after a syllabus import](docs/demo/syllabus-confirm.en.png) | ![Smart Schedule preview with editable tasks](docs/demo/smart-schedule.en.png) |

### 3. Courses, Projects & Calendar by Term

One page holds the courses and projects of a term, with slide progress, the next deadline and a shared monthly calendar. Switch terms to return to earlier courses. Projects use stage folders and milestones instead of weeks, and can start from a built-in template.

![Course cards and the monthly calendar](docs/demo/courses.en.png)

### 4. An AI Tutor That Cites Pages and Guides Step by Step

Choose **Ask about this page** or select a passage, then pick a mode: **Give a hint**, **Explain a concept**, **Help debug** or **Ask directly**. When evidence is available, answers may include citations (`S1`, `S2`, ...) that open the source page, with expandable excerpts. Check the excerpt against the answer; when evidence is insufficient, the tutor may abstain. In **Give a hint** and **Help debug** it instead gives a hint based only on what you wrote, without citations, and says that the material does not cover the question.

| Hints that follow your progress | Questions about a picture |
| :---: | :---: |
| ![A Tier 2 hint below the progress card](docs/demo/progress.en.png) | ![A tutor hint about a pasted training curve](docs/demo/picture.en.png) |

**Hints that follow your progress.** **Give a hint** and **Help debug** have three tiers: direction, concrete steps, and a key example: a code skeleton of at most 10 lines, or a small worked example when the question needs no programming. There is no button for more hints. Before each reply, the model reads the dialogue and works out whether you are still on the same problem, what you think, and what you have tried. If you are still stuck, the next hint goes up one tier; a new question starts again at Tier 1; asking for the finished answer keeps the current tier. The next hint builds on your idea and avoids what you already tried.

**Progress card.** Above each hint, a card shows the idea, attempts and sticking point the tutor understood, and why the tier changed. If it misread you, choose **This is not right** and correct your idea; the next hint uses the correction. You can turn the card off in Settings.

**Pictures in a question.** Paste a copied picture into the question box or use the picture button beside it (PNG, JPEG or WebP), then ask about it. A model that can read pictures first turns it into text: the type, visible words and what can be seen. The tutor works from that text, also in later messages about the same problem, and you can open it under the picture to check it. Ollama models with vision, Gemini, OpenAI and Claude read the picture themselves; with a cloud provider, the picture is sent to that provider. For other engines, a local Ollama vision model reads it, and without one the question is refused with an explanation. Values read from a chart are estimates and can be wrong. Pictures are stored in `data/attachments`; deleting a conversation leaves the file there, because the turn log refers to it.

**Checks before a hint is shown.** Rules reject long code, complete functions and cut-off replies. A second model call then judges whether the reply already solves your task, even in a few lines of code or in plain prose. A blocked reply is rewritten as a hint. The judge can be wrong: in our tests with a local 9B model it sometimes let through a complete explanation in prose. These steps add about two model calls per question.

See [Tutor settings and limits](#tutor-settings-and-limits) for context size, retrieval and page-number checks.

### 5. Markdown + KaTeX Notes with AI Drafts

Write notes beside the PDF in **Edit**, **Split** or **Preview** mode, with Markdown and LaTeX (`$...$` / `$$...$$`). **Draft with BIIBO** writes a structured summary, formula sheet or exam cheat sheet from the current page or the whole document (long PDFs are sampled evenly by page). You review the draft before inserting it. Saved notes are indexed, so the tutor can use them in later answers.

![Lecture slide beside a note with rendered formulas](docs/demo/note-draft.en.png)

### 6. Self-Tests & Weakness Tracking

Generate 3 or 5 questions from the current page or the full PDF. Each question has a hint, an explanation and a link to its source page; opening the page keeps your progress. Missed concepts are saved as weaknesses that you can review with the tutor, add to your notes, or schedule for practice.

| Explanation with a link to the source page | Result and concepts to review |
| :---: | :---: |
| ![A quiz question with the correct answer explained](docs/demo/quiz.en.png) | ![Quiz result listing a concept to review](docs/demo/quiz-result.en.png) |

### 7. Your Choice of AI Engine, Your Data on Your Computer

Pick the engine in **Settings**. The interface language and the tutor's response language (Traditional Chinese / English) are set separately.

<p align="center"><img src="docs/demo/settings.en.png" alt="Tutor settings with local, CLI and cloud engines" width="460"></p>

| Category | Supported Engines |
| :--- | :--- |
| **Local Models** | **Ollama** (default), **LM Studio** |
| **Local CLI** | **Antigravity CLI**, **Claude Code**, **Codex CLI** (uses your local CLI login; supports reasoning effort & Fast mode) |
| **Cloud API** | **Gemini**, **OpenAI**, **Claude**, **OpenCode**, **DeepSeek**, **OpenRouter** |

Documents, folders, notes, conversations and course plans are stored locally in `./data/biibo-store.json` and `./data/blobs/`. With a local model, questions and materials stay on your computer. A CLI or cloud engine receives the question and the relevant excerpts.

---

## PDF Parsing Engine: MinerU

BIIBO uses **[MinerU](https://github.com/opendatalab/MinerU)** as its primary local PDF and image parsing engine (`http://127.0.0.1:8000` by default, configurable via `AITA_MINERU_URL`).

**Why MinerU?**
- Accurately extracts multi-column academic layouts, tables, embedded figures, and LaTeX mathematical formulas into structured Markdown and page-mapped blocks.
- Provides OCR for scanned PDFs and syllabus screenshots (`PNG` / `JPG` / `WebP` / clipboard paste).
- If local MinerU is offline, BIIBO automatically falls back to built-in **PDF.js** text extraction for digital PDFs (you can also import a PDF together with a pre-generated MinerU ZIP bundle).

### Agent Prompt: Deploy Local MinerU Automatically

Copy and paste the prompt below into your local coding agent (such as **Claude Code**, **Codex CLI**, **Antigravity**, or **Cursor**) to install, launch, and verify a local MinerU HTTP service compatible with BIIBO:

```text
Please deploy a local MinerU HTTP API service on this machine for BIIBO (Local Personal AI Tutor):

1. Detect my OS, Python version, and hardware acceleration (NVIDIA CUDA GPU, Apple Silicon MPS, or CPU-only) and choose the most suitable MinerU installation method (prefer `uv` or an isolated Python virtual environment).
2. Install MinerU (`mineru[all]` or the appropriate official package for my hardware) and download any required OCR/layout models if prompted.
3. Start the local MinerU HTTP API server bound to loopback on port 8000 (`http://127.0.0.1:8000`, e.g., `mineru-api --host 127.0.0.1 --port 8000` or the equivalent server entry point for the installed version).
4. Verify the service is healthy by requesting its `/openapi.json` and confirming that `/v1/tasks`, `/v1/file_parse`, or `/file_parse` is exposed in the OpenAPI schema.
5. Configure `AITA_MINERU_URL=http://127.0.0.1:8000` in the environment used to start BIIBO. If using `.env`, start BIIBO with Node's `--env-file=.env` as described below.
6. Provide me with the exact single command to restart the MinerU service in the future.
```

---

## Quick Start

### Prerequisites

- **Node.js 22+** (Node.js 24 recommended) and **Bun** (or `npm`)
- **Ollama** (for local-first usage) — or any supported Local CLI / Cloud API provider
- *(Optional)* Local **MinerU** at `http://127.0.0.1:8000` for high-accuracy PDF layout, math, table, and image OCR parsing

### Installation & Run

1. **Install dependencies and pull a local model** (with Ollama running):

```bash
# Using Bun (recommended)
bun install --frozen-lockfile
ollama pull qwen3.5:0.8b
bun run start
```

```bash
# Or using npm
npm install
ollama pull qwen3.5:0.8b
npm run start
```

2. *(Optional)* **Enable Dense / Hybrid RAG retrieval** (TF-IDF works out of the box):

```bash
ollama pull bge-m3
```

Dense and Hybrid use `bge-m3` by default. To use another locally installed Ollama embedding model, set `AITA_EMBED_MODEL` before starting the server; its model digest keeps vector caches separate. `AITA_DENSE_MIN_SIMILARITY` optionally sets the minimum cosine similarity from -1 to 1; its default remains `0.48`. Choose a threshold by evaluating retrieval quality and latency for your model and materials. An invalid threshold causes Dense / Hybrid requests to fall back to TF-IDF with a warning.

The default `qwen3.5:0.8b` is a lightweight starting point, but local tests found serious factual errors even with relevant evidence. For comparison, this workspace tested `qwen3.5:9b-q4_K_M` with Hybrid retrieval; it needs more memory and can still make mistakes. If your hardware supports it, install it with `ollama pull qwen3.5:9b-q4_K_M`, then select it and Hybrid in Settings. Existing saved preferences are not changed automatically.

Run only one BIIBO server against the same `data/` directory. After updating backend code, stop the existing server from its terminal and start it again from the project root; refreshing the browser alone does not reload the backend.

3. **Open BIIBO** in your browser:

```text
http://127.0.0.1:3000/library
```

4. *(Optional)* **Customize environment variables**:

```bash
cp .env.example .env
```

Edit `.env` to adjust `HOST`, `PORT`, `OLLAMA_URL`, `LMSTUDIO_URL`, `AITA_MINERU_URL`, `AITA_EMBED_MODEL`, `AITA_DENSE_MIN_SIMILARITY`, or server-side Cloud API keys. To explicitly load that file with the Node.js 22+ prerequisite, start the server from the project root:

```bash
node --env-file=.env --import tsx server.ts
```

The `npm run start` / `bun run start` scripts do not explicitly load `.env`; do not assume values in the file are active with those commands. Alternatively, export environment variables in the shell before starting. Existing process environment variables take precedence over values in `.env`.

### Desktop App (Windows & macOS)

BIIBO is also available as a normal desktop app that needs no Node.js or terminal. Download it from the [latest release](https://github.com/YuriyLin/Local-Personal-AI-Tutor/releases/latest). Ollama and MinerU are not included: install [Ollama](https://ollama.com) separately, or enter a cloud API key in Settings. If the selected Ollama model is missing, BIIBO shows the command that downloads it.

To build the installers yourself:

```bash
bun install --frozen-lockfile   # in the project root
cd desktop
npm ci
npm run win                     # on Windows: desktop/dist/installers/BIIBO-<version>-win-x64.exe
npm run mac                     # on a Mac: one .dmg for Apple silicon (arm64) and one for Intel (x64)
```

To publish a new release, set the version in `desktop/package.json`, commit, and push the tag `v<version>`. GitHub Actions then builds both platforms and publishes the installers.

- **First launch:** the installers are not signed with a paid certificate. On Windows choose **More info → Run anyway**. On macOS try to open the app once, then choose **System Settings → Privacy & Security → Open Anyway**.
- **Your data:** the app starts with an empty library of its own, separate from the `data/` folder of this project. It is in `%APPDATA%\BIIBO\library` on Windows and `~/Library/Application Support/BIIBO/library` on macOS (**File → Show my data folder**). Uninstalling the app keeps it.

### Self-Test Quiz, Weakness Tracking & Study Planning

Quiz history and its derived weakness profile are stored separately in `BIIBO_DATA_DIR` (default `./data`). Quiz generation, note drafts, missed question review, and calendar study planning all use the provider and model selected in Tutor Settings, including CLI engines. The selected provider receives relevant material excerpts, brief concept tags from active weaknesses for quiz generation and note drafts, weekly mistake counts/tags for study planning, and a short summary of the selected attempt for missed question review. Submissions are graded locally without calling a model. Completed results survive a restart. An unsubmitted quiz expires on restart. Two consecutive quizzes with all answers correct for a previously missed concept mark it mastered; you can also mark one mastered manually. A later mistake reactivates it. The **Weaknesses & quiz history** tab lists active weaknesses and past results for the current material. It can start a three-question review focused on one concept, delete a result, or clear that material's history after confirmation. Clearing history also removes the weaknesses derived from it. Calendar review suggestions can prefill an event for you to check and save. Weakness summaries use conservative UTF-8 byte limits rather than exact model token counts. If the frontend reports that quiz history is unavailable, restart the BIIBO backend and generate a new quiz.

### Tutor Settings and Limits

Settings includes an optional advanced section for context, output limit, retrieval Top-k, and temperature. These controls apply to tutor answers; syllabus planning, notes, and quizzes use their own generation settings. Auto mode chooses a candidate count based on the context budget and question length. Ollama limits are read from local metadata; when a Gemini key is configured, its separate input and output limits are requested from Google. For other models or unavailable metadata, the app may use estimates based on the provider or model name; these are not verified limits. The input budget reserves space and converts tokens to UTF-8 bytes at an estimated 2.5 bytes per token; this is not a model tokenizer, so provider limits cannot be guaranteed. For local models, auto mode uses up to 8192 tokens of context when the model limit is detected, and 4096 otherwise. Long syllabi are sent to the model in several complete batches. Replacing smart-schedule tasks only removes untouched ones for the courses being applied; edited and completed tasks are kept. Older conversation turns that do not fit are omitted with a warning. CLI tools control their own output length and temperature. Citations still require checking against their sources.

PDF page numbers are displayed only when that page exists among the source document's parsed blocks; otherwise the citation is shown as a passage with a warning. Notes can link to explicitly mentioned, existing single PDF pages; page ranges are not expanded. Page existence does not establish semantic support or complete multi-page provenance. Some providers or models may ignore parameters such as temperature.

When Ollama explicitly reports an embedding-only model, Settings warns that it cannot generate text and tutor requests ask for a generation model. Missing capability metadata is treated as unknown.

### Common Workflows

| Task | How to do it |
| :--- | :--- |
| **Import PDFs or MinerU ZIPs** | Click **+ Import** in `/library` or the sidebar. Upload a PDF (parsed automatically by local MinerU with PDF.js fallback), or select both a PDF and its MinerU results `.zip`. |
| **Plan a Course from Syllabus** | Open **Import → Syllabus plan**, upload a PDF/image, paste a screenshot (`Ctrl+V`/`Cmd+V`), or paste text, then click **Start AI planning**. BIIBO runs the 3-stage automated flow to build weekly folders and a pinned course overview note. |
| **Update a Syllabus** | Import the new syllabus into the same course. The overview note gets the new week and exam tables, and text you wrote in it stays. If you changed a table yourself, your version stays and the new one is added at the end of the note. Week folders follow the new topics, except folders you renamed; a topic that moves to another week keeps its folder. If you deleted the overview note, choose **Recreate overview note** on the course card. |
| **Terms** | Every course belongs to a term: August to January is semester 1, February to July is semester 2. The term menu on the course page switches the cards, the calendar and Smart Schedule together, and each term has its own first day of class. Past terms stay in the menu and can still be opened and edited; **All terms** shows everything. The home workspace lists only the courses and conversations of the selected term, and the conversation manager lists all of them. A project can be set to **Every term**. Change the term of a course in its editor. A syllabus import works out the term from the semester or the dates in the syllabus, including dates without a year, and you can pick one before importing. The folder menu of a material import lists the folders of one term at a time. On the first start with this version, existing courses are assigned a term from their start date without moving any date, after a copy is saved as `data/biibo-store.before-terms.<time>.json`. |
| **Confirm Dates After Import** | The finish screen lists the term, start date, class weekdays, exams and deadlines BIIBO found. Correct them there, then choose **Confirm and open calendar**. Without a start date, weeks cannot be placed on the calendar; BIIBO suggests one when a dated exam allows it. Re-importing a syllabus keeps milestones you added and lists changed dates. |
| **Create a Project with Milestones** | Open **Import → New Project**. Start from a built-in template (competition, or development / capstone) and adjust its folders as needed. Paste a timetable under **Paste a timeline** to fill in milestones, review the file list, then create the project. If an upload fails, **Continue import** resumes with the remaining files. |
| **Plan Study Time** | On **Courses**, open **BIIBO Smart Schedule**, choose the window, daily limit and weekdays to leave free, then review the preview before applying it. It never plans work after its deadline and lists anything that did not fit. |
| **Link Markdown Notes to PDF Pages** | In a UTF-8 Markdown file, add `<!-- page: N -->` (1-based physical page number) on its own line below a heading, then pick the matching source PDF during import. |
| **Mark Official Course Policies** | Check **This source contains official course requirements** when importing syllabus rules or grading policies so BIIBO treats them as authoritative references. |
| **Switch AI Engines** | Open **Settings** to switch between **Local Models** (Ollama / LM Studio), **Local CLI** (Antigravity / Claude Code / Codex), and **Cloud API**. Cloud keys entered in the UI are saved locally to the Git-ignored `data/provider-keys.json`. |
| **Review & Export Conversations** | Open **Conversations** in the top bar to preview past threads and batch-export selected chats as **JSON** or **Markdown**. Each new turn records its time, which appears in the preview and exports; older turns have no time. |
| **Keep an Uneditable Turn Log** | Every tutor reply is also appended to `turn-log.jsonl` in `BIIBO_DATA_DIR` (default `./data`) with its time, stage, mode, hint tier, retrieved passages, progress assessment, timings and output-check result. Deleting or importing conversations does not change this file. Each line holds the hash of the previous line, so `GET /api/turn-log/verify` reports the first line that was edited, removed or reordered. Download it with `GET /api/turn-log`. |
| **Delete a Course or Project** | Choose **Delete course** from the course menu. **Remove the course plan only** keeps every material, note, folder and conversation. **Also delete its content** shows what it will remove, then deletes the course folders and the materials and notes filed in them, the course overview note, conversation turns labelled with the course (a conversation that also has other turns keeps them), quiz history for those materials, and smart-schedule and review events. Calendar events you added yourself are kept and unlinked, and notes filed outside the course are kept. The store, the removed files and quiz history are first copied to `data/backups/course-delete-<time>-<id>/`; restore from there by stopping the server and copying the files back into `data/`. The turn log is never changed. |

### Upgrade from Python AITA & Backups

- On first startup, if `data/biibo-store.json` does not yet exist, BIIBO reads `aita/data/aita.sqlite3` (or the directory set in `AITA_DATA`) in read-only mode and migrates documents, chunks, folders, notes, conversations, and settings into `data/biibo-store.json` and `data/blobs/`.
- Stop BIIBO and back up the entire `data/` directory to preserve your library (keep `data/provider-keys.json` private).
- To keep browser preferences (highlights and reading positions) from a previous `127.0.0.1:8766` setup, set `PORT=8766` in the process environment, or in `.env` when using the explicit `--env-file` startup command above.

### Network Access & Security

BIIBO binds to loopback (`127.0.0.1`) by default for single-user local security. If you intentionally expose it over a network, set `HOST`, `BIIBO_ACCESS_TOKEN`, and the exact HTTPS `BIIBO_PUBLIC_ORIGIN` behind a reverse proxy that preserves the public `Host` header (sign in with username `biibo` and your token as password, or pass `Authorization: Bearer <token>`).

### Local Verification

```bash
bun run build
bun run test
# or: npm run build && npm test
```

Tests run in an isolated temporary data directory. If referenced local files are missing, the server refuses to start to prevent further data loss; restore the missing files from a backup.

---

## Contributing & License

Contributions, bug reports, and feature ideas are warmly welcome!

### How to Contribute

1. Fork the repository and create a feature branch (`git checkout -b feat/your-feature`).
2. Keep changes focused and run type-checking plus the test suite locally before opening a Pull Request:
   ```bash
   bun run build
   bun run test
   ```
3. Open an Issue to report bugs (please include OS, Node/Bun version, AI engine used, and reproduction steps) or discuss larger architectural changes before implementing.

### Acknowledgments

Built with [PDF.js](https://github.com/mozilla/pdf.js), [KaTeX](https://katex.org/), and [MinerU](https://github.com/opendatalab/MinerU). Inspired by [OpenTutor](https://github.com/zijinz456/OpenTutor) and [haiku.rag](https://github.com/ggozad/haiku.rag).

### License

This project is open source under the **MIT License**.
