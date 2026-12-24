"use strict";
const $ = id => document.getElementById(id);
const state = {
  documents: [],
  folders: [],
  courses: [],
  chats: [],
  records: [],
  conversation: "",
  term: "",
  document: "",
  selected: "",
  turns: [],
  provider: "ollama",
  modelName: "",
  modelOnline: null,
  modelCanChat: null,
  engines: [],
  draftProvider: "ollama",
  draftGroup: "local",
  mineruUrl: "",
  defaultMineruUrl: "http://127.0.0.1:8000",
  effectiveMineruUrl: "http://127.0.0.1:8000"
};
const labels = {pdf:"原始 PDF",note:"課程筆記",personal:"個人筆記",text:"文字教材"};
// ---- School terms (same rules as src/terms.ts) ----
// The course page and the workspace share one selected term. The server sends which terms exist.
let schoolTerms = { current: "", list: [], choices: [], starts: {} };
let termChoice = null;

function setSchoolTerms(data) {
  if (data?.current) schoolTerms = data;
}
const inTerm = (item, id) => id === "all" || !item?.term_id || item.term_id === id;
const termOfYearMonth = (year, month) => month >= 8 ? `${year}-1` : month === 1 ? `${year - 1}-1` : `${year - 1}-2`;

function termLabel(id) {
  if (!id) return english() ? "Every term" : "不分學期";
  const [year, semester] = id.split("-").map(Number);
  return english()
    ? `${year}–${String(year + 1).slice(2)} · Semester ${semester}`
    : `${year - 1911} 學年度${semester === 1 ? "上" : "下"}學期`;
}

function startDateFitsTerm(id, date) {
  const [year, semester] = id.split("-").map(Number);
  return semester === 1
    ? date >= `${year}-07-01` && date <= `${year + 1}-01-31`
    : date >= `${year + 1}-01-01` && date <= `${year + 1}-07-31`;
}

/** The term on screen, or "all". A choice from before the current term changed no longer counts. */
function selectedTerm() {
  const { current, list } = schoolTerms;
  const saved = termChoice ??= readLocal("biibo-term", {});
  if (saved.current !== current) return current;
  return saved.id === "all" || list.some(term => term.id === saved.id) ? saved.id : current;
}
function selectTerm(id) {
  termChoice = { id, current: schoolTerms.current };
  try { saveLocal("biibo-term", termChoice); } catch { /* the choice applies until reload */ }
}
/** The term for something new: the one on screen, or the current one when every term is shown. */
const termForNew = () => selectedTerm() === "all" ? schoolTerms.current : selectedTerm();

/** Fills a term menu. Terms before the current one form their own group, newest first. */
function fillTermSelect(select, terms, value, { all = false, none = false } = {}) {
  const option = ({ id, count }) => new Option(termLabel(id)
    + (id === schoolTerms.current ? (english() ? " (current)" : "（目前）")
      : count ? (english() ? ` (${count})` : `（${count}）`) : ""), id);
  const past = terms.filter(term => term.id < schoolTerms.current);
  const nodes = terms.filter(term => term.id >= schoolTerms.current).map(option);
  if (none) nodes.unshift(new Option(termLabel(null), ""));
  if (all) nodes.push(new Option(english() ? "All terms" : "全部學期", "all"));
  if (past.length) {
    const group = element("optgroup");
    group.label = english() ? "Past terms" : "歷史學期";
    group.append(...past.map(option));
    nodes.push(group);
  }
  select.replaceChildren(...nodes);
  select.value = value;
}
/** A term menu for assigning a course or project. */
function fillTermChoices(select, value, none = false) {
  const ids = schoolTerms.choices.includes(value) || !value ? schoolTerms.choices : [...schoolTerms.choices, value];
  fillTermSelect(select, ids.map(id => ({ id })), value ?? "", { none });
}

/** The term menu of a syllabus import. By default BIIBO reads the term from the syllabus. */
function fillSyllabusImportTerm() {
  const select = $("syllabus-import-term");
  fillTermChoices(select, "");
  select.prepend(new Option(english() ? "Detect automatically" : "自動判斷", ""));
  select.value = "";
  renderSyllabusImportTermHint();
}
function renderSyllabusImportTermHint() {
  const fallback = termLabel(termForNew());
  $("syllabus-import-term-hint").textContent = $("syllabus-import-term").value ? ""
    : english() ? `Uses the term or dates in the syllabus. If there are none, ${fallback}.`
      : `依課綱寫的學期或日期判斷，都沒有時放進 ${fallback}。`;
}

const modes = {hint:"先給提示",concept:"解釋概念",debug:"協助除錯",ask:"直接提問"};
const json = data => ({headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});

const technicalErrorPattern = /unexpected token|not valid json|<!doctype|<html|syntaxerror|typeerror|referenceerror|failed to fetch|networkerror|load failed|econnrefused|enotfound|etimedout|aborterror|cannot read propert|undefined is not|json\.parse|fetch failed/i;

function friendlyError(error, fallback = "操作暫時無法完成，請稍後再試。") {
  const raw = typeof error === "string" ? error : (error?.message || "");
  const clean = raw.trim();
  if (!clean || technicalErrorPattern.test(clean)) return tr(fallback);
  const unitLimit = /^更新課程最多可包含 (\d+) 個單元。$/.exec(clean);
  if (unitLimit && english()) return `A course update can contain at most ${unitLimit[1]} units.`;
  const milestoneLimit = /^課程最多可包含 (\d+) 個里程碑。$/.exec(clean);
  if (milestoneLimit && english()) return `A course can contain at most ${milestoneLimit[1]} milestones.`;
  if (typeof uiStrings === "object" && (uiStrings[clean] || Object.values(uiStrings).includes(clean))) {
    return tr(clean);
  }
  if (/[\u4e00-\u9fff]/.test(clean) && !/(error|exception|stack|sqlite|http\s*\d{3})/i.test(clean)) {
    return tr(clean);
  }
  return tr(fallback);
}

async function api(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw Error(tr("無法連線到伺服器，請確認網路與本機服務是否正常運作。"));
  }
  if (!response.ok) {
    const httpErr = (msg) => {
      const err = Object.assign(Error(msg), { status: response.status });
      if (typeof error.code === "string") err.code = error.code;
      if (typeof error.mineru_url === "string") err.mineruUrl = error.mineru_url;
      if (typeof error.fallback === "string") err.fallback = error.fallback;
      return err;
    };
    const contentType = response.headers.get("content-type") || "";
    const error = contentType.includes("application/json")
      ? await response.json().catch(() => ({}))
      : {};
    const detail = typeof error.detail === "string" ? error.detail.trim() : "";
    if (url.startsWith("/api/quiz-history")) {
      if (response.status === 404 && !detail) throw httpErr(tr("目前後端版本缺少測驗紀錄功能，請重新啟動 BIIBO 後端。"));
      if (response.status === 410) throw httpErr(tr("這份測驗已失效，請重新出題。"));
      if (response.status >= 500 && url.endsWith("/submit")) throw httpErr(tr("暫時無法儲存測驗紀錄，請再按一次查看結果。"));
    }
    if (detail && !technicalErrorPattern.test(detail)) {
      throw httpErr(friendlyError(detail));
    }
    if ([502, 503, 504].includes(response.status)) {
      if (
        url.includes("/models") ||
        url.includes("/engines") ||
        url.includes("/ask") ||
        url.includes("/syllabus") ||
        url.includes("/notes/draft") ||
        url.includes("/quiz")
      ) {
        throw httpErr(tr("目前無法連線至所選的模型引擎，請至「助教設定」確認服務狀態或切換其他引擎。"));
      }
      throw httpErr(tr("服務暫時忙碌或無法連線，請稍後再試。"));
    }
    if (response.status === 404) throw httpErr(tr("找不到對應的教材或資料，請重新整理後再試。"));
    if (response.status === 413) throw httpErr(tr("檔案大小超過上限，請選擇較小的檔案後再試。"));
    if (response.status === 400 || response.status === 422) throw httpErr(tr("輸入內容或檔案格式不正確，請確認後再試。"));
    throw httpErr(tr("系統處理時發生暫時性問題，請稍後再試。"));
  }
  return response;
}

async function parseJson(response, url) {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw Error(tr(url.includes("/models")
      ? "目前無法取得本機 Ollama 模型清單，請確認本機服務已啟動。"
      : "伺服器回應格式異常，請稍後再試或重新整理頁面。"));
  }
  try {
    return await response.json();
  } catch {
    throw Error(tr(url.includes("/models")
      ? "目前無法取得本機 Ollama 模型清單，請確認本機服務已啟動。"
      : "伺服器回應格式異常，請稍後再試或重新整理頁面。"));
  }
}

const get = async url => parseJson(await api(url), url);
const post = async (url, data) => parseJson(await api(url, {method:"POST",...json(data)}), url);
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, action, className) {
  const b = element("button",text,className);
  b.type = "button";
  b.addEventListener("click",() => Promise.resolve().then(action).catch(report));
  return b;
}

let pendingConfirmCancel = null;
function biiboConfirm(options) {
  if (typeof pendingConfirmCancel === "function") {
    pendingConfirmCancel();
    pendingConfirmCancel = null;
  }
  const opts = typeof options === "string" ? { message: options } : (options || {});
  const dialog = $("biibo-confirm-dialog");
  const titleEl = $("biibo-confirm-title");
  const descEl = $("biibo-confirm-desc");
  const cancelBtn = $("biibo-confirm-cancel");
  const okBtn = $("biibo-confirm-ok");
  if (!dialog || !titleEl || !descEl || !cancelBtn || !okBtn) {
    return Promise.resolve(false);
  }

  const title = opts.title || tr("確認操作？");
  const message = opts.message || "";
  const cancelLabel = opts.cancelLabel || tr("取消");
  const confirmLabel = opts.confirmLabel || tr("確定移除");
  const tone = opts.tone || "danger";

  titleEl.textContent = title;
  descEl.textContent = message;
  cancelBtn.textContent = cancelLabel;
  const setOk = (label, okTone) => {
    okBtn.textContent = label;
    okBtn.className = okTone === "primary" ? "primary" : "biibo-confirm-danger";
  };
  setOk(confirmLabel, tone);

  // Optional choices: a radio list; the dialog then resolves to the chosen value (or false on cancel).
  const choicesEl = $("biibo-confirm-choices");
  const choices = Array.isArray(opts.choices) && opts.choices.length && choicesEl ? opts.choices : null;
  let chosen = null;
  if (choicesEl) {
    choicesEl.replaceChildren();
    choicesEl.hidden = !choices;
  }
  if (choices) {
    const legend = element("legend", opts.choicesLabel || tr("刪除方式"), "visually-hidden");
    choicesEl.append(legend);
    const groupName = `biibo-confirm-choice-${Date.now()}`;
    const initial = choices.some(c => c.value === opts.defaultChoice) ? opts.defaultChoice : choices[0].value;
    for (const choice of choices) {
      const row = element("label", undefined, `biibo-confirm-choice${choice.tone === "danger" ? " is-danger" : ""}`);
      const input = element("input");
      input.type = "radio";
      input.name = groupName;
      input.value = choice.value;
      input.checked = choice.value === initial;
      const text = element("span", undefined, "biibo-confirm-choice-text");
      text.append(element("span", choice.label, "biibo-confirm-choice-label"));
      for (const line of [].concat(choice.description || [])) {
        if (line) text.append(element("span", line, "biibo-confirm-choice-desc"));
      }
      input.addEventListener("change", () => {
        if (!input.checked) return;
        chosen = choice.value;
        setOk(choice.confirmLabel || confirmLabel, choice.tone || tone);
      });
      row.append(input, text);
      choicesEl.append(row);
      if (input.checked) {
        chosen = choice.value;
        setOk(choice.confirmLabel || confirmLabel, choice.tone || tone);
      }
    }
  }

  return new Promise(resolve => {
    let settled = false;
    const cleanup = () => {
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onDialogCancel);
      dialog.removeEventListener("close", onDialogClose);
      dialog.removeEventListener("click", onBackdropClick);
      if (pendingConfirmCancel === forceCancel) pendingConfirmCancel = null;
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (dialog.open) dialog.close();
      resolve(choices ? (result || false) : Boolean(result));
    };
    const forceCancel = () => finish(false);
    const onOk = () => finish(choices ? chosen : true);
    const onCancel = () => finish(false);
    const onDialogCancel = (event) => {
      event.preventDefault();
      finish(false);
    };
    const onDialogClose = () => finish(false);
    const onBackdropClick = (event) => {
      if (event.target === dialog) finish(false);
    };

    pendingConfirmCancel = forceCancel;
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onDialogCancel);
    dialog.addEventListener("close", onDialogClose);
    dialog.addEventListener("click", onBackdropClick);
    dialog.showModal();
    cancelBtn.focus();
  });
}
window.biiboConfirm = biiboConfirm;

// Asks how to delete a course or project (plan only, or with its materials, notes, conversations and
// quiz history), then deletes it. Resolves to { mode, outcome } or null when cancelled.
async function biiboDeleteCourse(plan, isProjectOverride) {
  const isProject = typeof isProjectOverride === "boolean" ? isProjectOverride : plan.workspace_type === "project";
  const name = plan.course_title || "";
  const en = english();
  // The counts only inform the choice; if they cannot be loaded, the dialog still opens.
  let counts = null;
  try {
    const previewUrl = `/api/courses/${encodeURIComponent(plan.id)}/delete-preview`;
    counts = await parseJson(await api(previewUrl), previewUrl);
  } catch (error) {
    console.warn("[course-delete] preview unavailable:", error);
  }
  let removes;
  if (!counts) {
    removes = en
      ? "Could not count what will be deleted. Everything filed in this course will be removed."
      : "無法取得要刪除的數量，屬於這門課的內容都會被刪除。";
  } else {
    const parts = [];
    const add = (n, zh, enOne, enMany) => {
      if (n > 0) parts.push(en ? `${n} ${n === 1 ? enOne : enMany}` : `${n} ${zh}`);
    };
    add(counts.documents, "份教材", "material", "materials");
    add(counts.notes, "則筆記", "note", "notes");
    add(counts.turns, "則問答", "chat turn", "chat turns");
    add(counts.quiz_sessions, "次測驗紀錄", "quiz attempt", "quiz attempts");
    add(counts.events_deleted, "個排程事件", "scheduled event", "scheduled events");
    add(counts.folders, "個資料夾", "folder", "folders");
    removes = parts.length
      ? (en ? `Deletes ${parts.join(", ")}.` : `會刪除 ${parts.join("、")}。`)
      : (en ? "Nothing besides the plan is filed under it." : "除了規劃以外，沒有其他屬於它的內容。");
  }
  const kept = [];
  if (counts?.events_unlinked > 0) {
    kept.push(en ? `${counts.events_unlinked} calendar events you added` : `你自己加的 ${counts.events_unlinked} 個月曆事件`);
  }
  if (counts?.kept_outside_notes > 0) {
    kept.push(en ? `${counts.kept_outside_notes} notes outside it` : `課程外的 ${counts.kept_outside_notes} 則筆記`);
  }
  const keepLine = en
    ? `${kept.length ? `Keeps ${kept.join(" and ")}. ` : ""}A backup is saved first, but this cannot be undone in the app.`
    : `${kept.length ? `保留${kept.join("與")}。` : ""}會先備份，但無法在程式內復原。`;

  const choice = await biiboConfirm({
    title: en
      ? `Delete ${isProject ? "project" : "course"} “${name}”?`
      : `刪除${isProject ? "專案" : "課程"}「${name}」？`,
    message: "",
    choicesLabel: tr("刪除方式"),
    choices: [
      {
        value: "plan",
        label: isProject ? tr("只移除專案規劃") : tr("只移除課程規劃"),
        description: en
          ? "Materials, notes, folders and conversations are kept."
          : "教材、筆記、資料夾與對話都會保留。",
        confirmLabel: tr("移除規劃")
      },
      {
        value: "content",
        label: tr("連同內容一起刪除"),
        description: [removes, keepLine],
        confirmLabel: tr(isProject ? "刪除專案與內容" : "刪除課程與內容"),
        tone: "danger"
      }
    ],
    defaultChoice: "plan",
    cancelLabel: tr("取消")
  });
  if (!choice) return null;
  const endpoint = `/api/courses/${encodeURIComponent(plan.id)}${choice === "content" ? "?with_content=1" : ""}`;
  const outcome = await parseJson(await api(endpoint, { method: "DELETE" }), endpoint);
  return { mode: choice, outcome };
}
window.biiboDeleteCourse = biiboDeleteCourse;

// After a course was deleted with its content: drop the open reader and chat if they went with it.
window.refreshLibraryAfterCourseDelete = async () => {
  await refreshDocuments();
  const openDoc = state.document || window.reader?.doc?.id || "";
  if (openDoc && !state.documents.some(d => d.id === openDoc)) window.clearActiveReader?.();
  await refreshChats();
  const stillThere = state.conversation && state.chats.some(c => c.id === state.conversation);
  await changeChat(stillThere ? state.conversation : "");
  if (typeof window.refreshCoursesView === "function") await window.refreshCoursesView();
};
let errorTimer;
function report(error, fallback) {
  window.clearTimeout(errorTimer);
  const banner = $("error");
  banner.textContent = friendlyError(error, fallback);
  banner.hidden = false;
  errorTimer = window.setTimeout(() => { banner.hidden = true; }, 6500);
}
$("error").addEventListener("click", () => { $("error").hidden = true; });
function math(container) {
  if (!window.katex) return;
  for (const node of container.querySelectorAll(".math")) {
    window.katex.render(node.textContent.trim(),node,{displayMode:node.classList.contains("block"),throwOnError:false,trust:false});
  }
}
function setSelection(value, description = "") {
  state.selected = value;
  $("selection").hidden = !value;
  $("selection-text").textContent = description;
  syncSelection();
}
async function refreshDocuments() {
  [state.documents,state.folders] = await Promise.all([get("/api/documents"),get("/api/folders")]);
  state.documentsReady = true;
  const source = $("original").value;
  $("original").replaceChildren(new Option(tr("一般教材")));
  $("original").options[0].value = "";
  for (const d of state.documents.filter(d => d.kind === "pdf")) $("original").add(new Option(d.name,d.id));
  if ([...$("original").options].some(o => o.value === source)) $("original").value = source;
  renderMaterials();
  renderLibrary();
  renderPromptChips();
  if (typeof window.refreshSyllabusPlan === "function") window.refreshSyllabusPlan().catch(() => {});
}

function suggestedQuestions() {
  const active = window.reader?.doc || state.documents[0] || null;
  if (active?.name) {
    const clean = active.name.replace(/\.(pdf|md|txt)$/i, "").trim();
    const title = clean.length > 34 ? clean.slice(0, 34) + "…" : clean;
    if (english()) {
      return [
        `Summarize the key concepts and structure of "${title}".`,
        `What are the common misconceptions or tricky points in "${title}"?`,
        `Give me 3 practice questions to check my understanding of "${title}".`
      ];
    }
    return [
      `幫我整理《${title}》的核心重點與觀念脈絡`,
      `《${title}》中有哪些容易混淆的概念或常見錯誤？`,
      `根據《${title}》出 3 題練習題幫我檢核理解程度`
    ];
  }
  if (english()) {
    return [
      "Why should we not estimate missing value imputations from the validation set?",
      "How can I tell if my model is overfitting vs. underfitting?",
      "Explain cross-validation intuitively with a simple example."
    ];
  }
  return [
    "為什麼驗證集不能用來估計填補值？",
    "要如何判斷模型出現過擬合（Overfitting）還是欠擬合？",
    "請用簡單的例子解釋交叉驗證（Cross-validation）的原理"
  ];
}

function renderPromptChips() {
  const container = $("prompt-chips");
  if (!container) return;
  container.replaceChildren();
  for (const prompt of suggestedQuestions()) {
    const chip = element("button", prompt, "prompt-chip");
    chip.type = "button";
    chip.addEventListener("click", () => {
      const box = $("question");
      box.value = prompt;
      box.focus();
      $("ask").requestSubmit($("send"));
    });
    container.append(chip);
  }
}

function createMascotVideo(src, poster, altLabel) {
  const video = element("video", undefined, "mascot-video");
  video.autoplay = true;
  video.loop = true;
  video.muted = true;
  video.playsInline = true;
  video.poster = poster;
  if (altLabel) video.setAttribute("aria-label", altLabel);
  const source = element("source");
  source.src = src;
  source.type = "video/mp4";
  video.append(source);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    video.autoplay = false;
  }
  return video;
}

const tierBadgeLabels = {
  1: "Tier 1 · 方向引導",
  2: "Tier 2 · 方法建議",
  3: "Tier 3 · 關鍵範例"
};

let askInFlight = false;

function setAskControlsDisabled(disabled) {
  if ($("send")) $("send").disabled = disabled;
  for (const id of ["ask-image-pick", "ask-image-remove"]) if ($(id)) $(id).disabled = disabled;
  if ($("chats")) $("chats").disabled = disabled;
  if ($("new-chat")) $("new-chat").disabled = disabled;
}

async function copyPlainText(text) {
  const value = String(text ?? "");
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement("textarea");
  ta.value = value;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  ta.style.opacity = "0";
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function splitWallOfText(text) {
  const trimmed = String(text ?? "").trim();
  if (trimmed.length < 90) return [trimmed];

  const mergeSmallFragments = (items) => {
    const merged = [];
    for (const raw of items) {
      const item = raw.trim();
      if (!item) continue;
      if (merged.length && (item.length < 10 || merged[merged.length - 1].length < 10)) {
        merged[merged.length - 1] = `${merged[merged.length - 1]}${item}`;
      } else {
        merged.push(item);
      }
    }
    return merged;
  };

  const rawTransitions = trimmed.split(
    /(?<=[。！？；：，、\s])(?=(?:首先|其次|此外|另外|最後|因此|具體而言|需要注意的是))/
  );
  const transitionChunks = mergeSmallFragments(rawTransitions);

  const result = [];
  for (const chunk of transitionChunks) {
    const sentences = chunk.match(/[^。]+[。]?/g) || [chunk];
    const periodCount = (chunk.match(/。/g) || []).length;
    if (periodCount >= 3 || (transitionChunks.length === 1 && periodCount >= 2 && !chunk.endsWith("。"))) {
      const grouped = [];
      for (let i = 0; i < sentences.length; i += 2) {
        const pair = (sentences[i] + (sentences[i + 1] || "")).trim();
        if (pair) grouped.push(pair);
      }
      result.push(...mergeSmallFragments(grouped));
    } else {
      result.push(chunk);
    }
  }
  return result.length ? result : [trimmed];
}

function enhanceTurnAnswer(container) {
  if (!container) return;

  for (const codeEl of container.querySelectorAll("code")) {
    const walker = document.createTreeWalker(codeEl, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) textNodes.push(current);
    for (const node of textNodes) {
      const fixed = (node.nodeValue || "")
        .replace(/[≧≥]/g, ">=")
        .replace(/[≦≤]/g, "<=")
        .replace(/≠/g, "!=")
        .replace(/＝/g, "=");
      if (fixed !== node.nodeValue) node.nodeValue = fixed;
    }
  }

  for (const pre of container.querySelectorAll("pre")) {
    if (pre.querySelector(".code-copy-btn")) continue;
    const copyBtn = element("button", tr("複製"), "code-copy-btn");
    copyBtn.type = "button";
    copyBtn.setAttribute("aria-label", tr("複製程式碼"));
    copyBtn.addEventListener("click", async () => {
      const codeNode = pre.querySelector("code");
      let codeText;
      if (codeNode) {
        codeText = codeNode.textContent || "";
      } else {
        const clone = pre.cloneNode(true);
        for (const btn of clone.querySelectorAll(".code-copy-btn")) btn.remove();
        codeText = clone.textContent || "";
      }
      await copyPlainText(codeText.replace(/\n$/, ""));
      window.clearTimeout(copyBtn._copyTimer);
      copyBtn.classList.add("is-copied");
      copyBtn.textContent = tr("已複製");
      copyBtn._copyTimer = window.setTimeout(() => {
        copyBtn.classList.remove("is-copied");
        copyBtn.textContent = tr("複製");
      }, 1400);
    });
    pre.append(copyBtn);
  }

  if (
    !container.querySelector("ul, ol, pre, blockquote, table") &&
    container.children.length === 1 &&
    container.firstElementChild?.tagName === "P"
  ) {
    const p = container.firstElementChild;
    if (!p.querySelector("br, code, .math")) {
      const raw = (p.textContent || "").trim();
      if (raw.length >= 90) {
        const parts = splitWallOfText(raw);
        if (parts.length >= 2) {
          p.replaceWith(...parts.map(part => element("p", part)));
        }
      }
    }
  }
}

// Verification caveats that do not call for action; they stay inside the answer's details.
// Must match the server wording in server.ts and src/tutor.ts.
const detailWarnings = [
  "選擇題選項可能包含錯誤敘述，已排除作為事實依據。請參考題解或經確認的課程筆記。",
  "Multiple-choice options may be incorrect and were excluded as factual evidence. Consult an explanation or verified course notes.",
  "筆記另提及不同的 PDF 頁碼；請核對原文中的所有相關頁面。",
  "This note mentions a different PDF page; verify all referenced pages in the original.",
  "部分來源頁碼無法核實，已改以教材段落顯示。",
  "A source page could not be verified and is shown as a passage instead.",
  "對話超出上下文預算，部分較早對話未送入模型。",
  "Some earlier conversation was omitted due to the context limit."
];

function createTutorHead() {
  const head = element("div", undefined, "turn-tutor-head");
  const avatar = element("img", undefined, "turn-avatar");
  avatar.src = "/static/assets/biibo-mascot.png";
  avatar.alt = "";
  avatar.referrerPolicy = "no-referrer";
  avatar.addEventListener("error", () => { avatar.style.display = "none"; });
  head.append(avatar, element("h3", "BIIBO"));
  return head;
}

function splitWarning(warning) {
  let rest = warning || "";
  const details = detailWarnings.filter(message => rest.includes(message));
  for (const message of details) rest = rest.replace(message, "");
  return { details, visible: rest.replace(/\s{2,}/g, " ").trim() };
}

const tierReasonLabels = {
  new_problem: "新的問題，從方向引導開始",
  still_stuck: "你還卡在同一題，提示更具體一級",
  max_tier: "已是最具體的提示，換個角度再試",
  progressing: "你有進展，維持目前層級",
  solved: "你說已經解決，維持目前層級",
  wants_answer: "先試一小步，再給更具體的提示",
  asking: "你在釐清提示，維持目前層級",
  no_evidence: "還看不出你是否卡住，維持目前層級",
  no_previous_hint: "上一則沒有給出提示，維持目前層級",
  assessment_unavailable: "這次無法判讀對話，維持目前層級"
};

// Shows what the tutor understood from the dialogue, so the student can see why the tier changed and fix a wrong reading.
function createLearningCard(turn, editable) {
  const learner = turn.learner_state;
  const decision = turn.tier_decision;
  if (!learner && !decision) return null;
  const card = element("section", undefined, "learning-card");
  const title = element("h4", tr("解題歷程"), "learning-card-title");
  title.id = `learning-card-${turn.turn_id}`;
  card.setAttribute("aria-labelledby", title.id);
  card.append(title);
  if (decision) {
    const step = element("p", undefined, "learning-card-tier");
    const change = decision.action === "advance" ? `Tier ${decision.previous_tier} → ${decision.tier}` : `Tier ${decision.tier}`;
    step.append(element("strong", change), document.createTextNode(` · ${tr(tierReasonLabels[decision.reason] || "維持目前層級")}`));
    // The quote is checked against the message on the server, so these are the student's own words.
    if (decision.action === "advance" && learner?.evidence_quote) step.append(element("q", learner.evidence_quote));
    card.append(step);
  }
  const list = element("dl");
  const idea = element("dd", learner?.student_idea || tr("你還沒說自己的想法"));
  if (!learner?.student_idea) idea.className = "learning-card-empty";
  list.append(element("dt", tr("你的想法")), idea);
  if (learner?.tried?.length) {
    const tried = element("dd");
    const items = element("ul");
    items.append(...learner.tried.map(item => element("li", item)));
    tried.append(items);
    list.append(element("dt", tr("試過的方法")), tried);
  }
  if (learner?.stuck_on) list.append(element("dt", tr("目前卡在")), element("dd", learner.stuck_on));
  card.append(list);
  if (turn.idea_correction) card.append(element("p", tr("已依你的更正，下一則提示會採用。"), "learning-card-note"));
  if (editable && turn.turn_id) card.append(createIdeaEditor(turn));
  return card;
}

function createIdeaEditor(turn) {
  const wrap = element("div", undefined, "learning-card-edit");
  const open = element("button", tr(turn.learner_state?.student_idea ? "這裡不對" : "補上我的想法"), "learning-card-btn");
  open.type = "button";
  const form = element("form", undefined, "learning-card-form");
  form.hidden = true;
  const id = `idea-${turn.turn_id}`;
  const label = element("label", tr("你真正的想法"));
  label.htmlFor = id;
  const input = element("textarea");
  input.id = id;
  input.rows = 2;
  input.maxLength = 200;
  input.required = true;
  input.value = turn.learner_state?.student_idea || "";
  const status = element("p", undefined, "learning-card-status");
  status.setAttribute("role", "status");
  const save = element("button", tr("儲存更正"), "learning-card-btn");
  save.type = "submit";
  const close = () => { form.hidden = true; open.hidden = false; open.focus(); };
  const cancel = element("button", tr("取消"), "learning-card-btn");
  cancel.type = "button";
  cancel.addEventListener("click", close);
  open.addEventListener("click", () => { form.hidden = false; open.hidden = true; input.focus(); });
  form.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const idea = input.value.trim();
    if (!idea || save.disabled) return;
    save.disabled = true;
    try {
      const saved = await parseJson(await api(`/api/turns/${turn.turn_id}/idea`, { method: "PUT", ...json({ idea }) }), "/api/turns");
      Object.assign(turn, { idea_correction: saved.idea_correction, learner_state: saved.learner_state });
      const next = createLearningCard(turn, true);
      wrap.closest(".learning-card").replaceWith(next);
      next.querySelector(".learning-card-btn")?.focus();
    } catch (error) {
      status.textContent = friendlyError(error, "無法儲存更正，請稍後再試。");
      save.disabled = false;
    }
  });
  const actions = element("div", undefined, "learning-card-actions");
  actions.append(save, cancel);
  form.append(label, input, actions, status);
  wrap.append(open, form);
  return wrap;
}

function showTurns() {
  const area = $("turns");
  area.replaceChildren();
  if (!state.turns.length) {
    const welcome = element("div", undefined, "empty-chat-card");
    const art = element("div", undefined, "empty-art empty-art-tutor");
    art.append(createMascotVideo("/static/assets/biibo-tutor-welcome.mp4?v=3", "/static/assets/biibo-tutor-welcome.jpg", "BIIBO"));
    const chips = element("div", undefined, "prompt-chips");
    chips.id = "prompt-chips";
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", tr("建議提問"));
    welcome.append(
      art,
      element("h3", tr("開始與 BIIBO 一起學習")),
      element("p", tr("這裡會顯示你的提問、助教回覆與來源。也可以先從教材選一段。"), "empty-chat"),
      chips
    );
    area.append(welcome);
    renderPromptChips();
  }
  const latestAnsweredIndexByChain = new Map();
  for (let i = 0; i < state.turns.length; i++) {
    const t = state.turns[i];
    if ((t.mode === "hint" || t.mode === "debug") && t.status === "answered") {
      const chainKey = t.root_turn_id ?? t.turn_id ?? `__idx_${i}`;
      latestAnsweredIndexByChain.set(chainKey, i);
    }
  }
  for (let i = 0; i < state.turns.length; i++) {
    const turn = state.turns[i];
    const isGuidedTurn = (turn.mode === "hint" || turn.mode === "debug") && turn.status === "answered";
    const parsedTier = Number(turn.hint_tier);
    const hintTier = [1, 2, 3].includes(parsedTier) ? parsedTier : null;
    const chainKey = turn.root_turn_id ?? turn.turn_id ?? `__idx_${i}`;
    const isLatestInChain = isGuidedTurn && latestAnsweredIndexByChain.get(chainKey) === i;

    const w = element("div", undefined, "turn");
    const userBox = element("div", undefined, "turn-user");
    userBox.append(element("h3", tr("你")), element("p", turn.question));
    if (turn.image?.id) userBox.append(createTurnImage(turn.image));
    const tutorBox = element("div", undefined, "turn-tutor");
    const tutorHead = createTutorHead();
    if (isGuidedTurn && hintTier && tierBadgeLabels[hintTier]) {
      tutorHead.append(element("span", tr(tierBadgeLabels[hintTier]), `tier-badge tier-${hintTier}`));
    }
    const answer = element("div", undefined, "turn-answer");
    answer.innerHTML = turn.html;
    enhanceTurnAnswer(answer);
    const card = isGuidedTurn && state.showLearningCard !== false ? createLearningCard(turn, isLatestInChain) : null;
    tutorBox.append(tutorHead, ...(card ? [card] : []), answer);
    if (turn.citations?.length) {
      const sources = element("div", undefined, "sources");
      for (const c of turn.citations) {
        const location = c.page ? "PDF " + pageLabel(c.page) : tr("教材段落");
        const isNote = c.document_kind === "personal" || c.document_kind === "note";
        const label = isNote ? tr(c.document_kind === "personal" ? "個人筆記" : "課程筆記") : location;
        sources.append(button(c.label + " · " + label, () => openDocument(c.document_id, c)));
        if (isNote && c.source_id && c.source_id !== c.document_id) {
          const pages = [...new Set([c.page, ...(Array.isArray(c.related_pages) ? c.related_pages : [])].filter(page => Number.isInteger(page) && page > 0))];
          for (const page of pages) sources.append(button(c.label + " · " + tr("筆記標示的原 PDF") + " " + pageLabel(page), () => openDocument(c.source_id, { page })));
        }
      }
      tutorBox.append(sources);
    }
    if (turn.citations?.length || turn.status === "answered") {
      const citation = turn.citations?.length
        ? turn.citations.find(c => c.source_id && (c.page || ["pdf", "note", "personal"].includes(c.document_kind)))
        : undefined;
      const noteRow = element("div", undefined, "turn-note-row");
      noteRow.append(button(tr("加入到筆記"), () => noteFromTurn(turn, citation), "turn-note turn-note-btn"));
      tutorBox.append(noteRow);
    }
    const warning = splitWarning(turn.warning);
    if (turn.citations?.length || turn.retrieved_evidence?.length || turn.status !== "imported" || warning.details.length) {
      const evidenceDetails = element("details", undefined, "turn-evidence");
      const refCount = turn.retrieved_evidence?.length || turn.citations?.length || 0;
      const summaryText = refCount ? `${tr("參考來源與檢索詳情")} (${refCount})` : tr("參考來源與檢索詳情");
      evidenceDetails.append(element("summary", summaryText));
      if (warning.details.length) {
        const noteSec = element("div", undefined, "turn-evidence-section");
        noteSec.append(element("h4", tr("查證提醒")), ...warning.details.map(message => element("p", message, "turn-caveat")));
        evidenceDetails.append(noteSec);
      }

      if (turn.citations?.length) {
        const citeSec = element("div", undefined, "turn-evidence-section");
        citeSec.append(element("h4", tr("引用原文")), element("p", tr("引用由模型選擇，請核對原文是否支持回答。"), "hint"));
        for (const c of turn.citations) {
          const title = c.document_name && c.document_name !== c.source_name ? `${c.document_name} · ${c.source_name}` : c.source_name;
          const strongLine = element("p");
          strongLine.append(element("strong", `${c.label} · ${title}`));
          citeSec.append(strongLine, element("blockquote", c.excerpt));
        }
        evidenceDetails.append(citeSec);
      }

      if (turn.retrieved_evidence?.length) {
        const evSec = element("div", undefined, "turn-evidence-section");
        const evidenceTitle = turn.evidence_in_model_request === true
          ? "查看模型請求中的參考段落"
          : turn.evidence_in_model_request === false
            ? "查看未送出模型的檢索段落"
            : "查看參考段落（傳送狀態未知）";
        evSec.append(element("h4", tr(evidenceTitle)));
        for (const c of turn.retrieved_evidence) {
          const location = c.page ? `${c.source_name} · ${pageLabel(c.page)}` : c.document_name;
          evSec.append(button(location, () => openDocument(c.document_id, c)), element("blockquote", c.excerpt));
        }
        evidenceDetails.append(evSec);
      }

      if (turn.status !== "imported") {
        const usage = [];
        if (typeof turn.prompt_tokens === "number") usage.push(`${english() ? "Input" : "輸入"} ${turn.prompt_tokens} tokens`);
        if (typeof turn.output_tokens === "number") usage.push(`${english() ? "Output" : "輸出"} ${turn.output_tokens} tokens`);
        if (typeof turn.reasoning_tokens === "number") usage.push(`${english() ? "Reasoning" : "推理"} ${turn.reasoning_tokens} tokens`);
        evidenceDetails.append(element("div",
          [tr(modes[turn.mode]), turn.retriever, turn.search_scope, turn.latency_ms == null ? "" : (turn.latency_ms / 1000).toFixed(2) + (english() ? " s" : " 秒"), ...usage].filter(Boolean).join(" · "), "meta"));
      }
      tutorBox.append(evidenceDetails);
    }
    // Only a server that ignored the course scope is a real fault; other messages are neutral notes.
    const scopeFault = tr("伺服器未確認課程檢索範圍，請重新啟動後端。");
    const note = warning.visible.replace(scopeFault, "").trim();
    if (note) tutorBox.append(element("p", tr(note), "turn-caveat"));
    if (warning.visible.includes(scopeFault)) tutorBox.append(element("p", scopeFault, "alert"));
    w.append(userBox, tutorBox, turnLogLine(turn));
    area.append(w);
  }
  math(area);
  if (state.turns.length && area.lastElementChild) {
    area.lastElementChild.scrollIntoView({ behavior: "smooth", block: "start" });
  } else {
    area.scrollTop = 0;
  }
}
async function refreshChats() {
  state.chats = await get("/api/conversations");
  renderChatOptions();
}
/** Lists the conversations of the workspace's term. The open one stays listed; the rest are in the conversation manager. */
function renderChatOptions() {
  const chats = state.chats.filter(c => c.id === state.conversation || inTerm(c, state.term || "all"));
  $("chats").replaceChildren(new Option(tr("新對話"),""),...chats.map(c => new Option(c.title,c.id)));
  $("chats").value = state.conversation;
}
async function changeChat(key) {
  state.conversation = key;
  state.turns = key ? await get("/api/conversations/" + key) : [];
  $("chats").value = key;
  setSelection("");
  showTurns();
}
function bindForm(id, listener, status, fallback = "操作暫時無法完成，請稍後再試。") {
  $(id).addEventListener("submit",async e => {
    e.preventDefault();
    const submit = e.submitter;
    if (!submit || submit.disabled) return;
    submit.disabled = true;
    $(status).textContent = "";
    try { await listener(); } catch (error) { $(status).textContent = friendlyError(error, fallback); }
    finally { submit.disabled = false; }
  });
}
$("chats").addEventListener("change",() => changeChat($("chats").value).catch(report));
$("new-chat").addEventListener("click",() => changeChat("").catch(report));
$("clear-selection").addEventListener("click",() => setSelection(""));

// One picture can go with a question: chosen as a file or pasted into the text box.
const MAX_IMAGE_EDGE = 1600;
const MAX_IMAGE_CHARS = 4_000_000;
let pendingImage = "";

function setPendingImage(dataUrl, name = "") {
  pendingImage = dataUrl;
  $("ask-image").hidden = !dataUrl;
  $("ask-image-name").textContent = name;
  if (dataUrl) $("ask-image-preview").src = dataUrl;
  else $("ask-image-preview").removeAttribute("src");
}

async function attachImage(file) {
  $("chat-status").textContent = "";
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { $("chat-status").textContent = tr("無法開啟這張圖片，請使用 PNG、JPEG 或 WebP。"); return; }
  // Drawing it again limits the size and drops metadata such as the location of a photo.
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let dataUrl = canvas.toDataURL("image/png");
  if (dataUrl.length > MAX_IMAGE_CHARS) dataUrl = canvas.toDataURL("image/jpeg", 0.88);
  if (dataUrl.length > MAX_IMAGE_CHARS) { $("chat-status").textContent = tr("圖片太大，請裁切後再試。"); return; }
  setPendingImage(dataUrl, file.name && file.name !== "image.png" ? file.name : tr("貼上的圖片"));
  $("chat-status").textContent = tr("已加入圖片，請輸入想問的問題。");
  $("question").focus();
}

$("ask-image-pick").addEventListener("click", () => $("ask-image-file").click());
$("ask-image-file").addEventListener("change", event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) attachImage(file).catch(report);
});
$("ask-image-remove").addEventListener("click", () => {
  setPendingImage("");
  $("chat-status").textContent = "";
  $("question").focus();
});
$("question").addEventListener("paste", event => {
  // Text copied from Word or Excel also carries a picture of itself; keep pasting that as text.
  if (event.clipboardData.types.includes("text/plain")) return;
  const file = [...event.clipboardData.files].find(item => item.type.startsWith("image/"));
  if (!file) return;
  event.preventDefault();
  attachImage(file).catch(report);
});

// The student can check what the tutor read, because a wrong reading leads to a wrong hint.
function createTurnImage(image) {
  const box = element("div", undefined, "turn-image");
  const link = element("a");
  link.href = `/api/attachments/${encodeURIComponent(image.id)}`;
  link.target = "_blank";
  link.rel = "noopener";
  const picture = element("img");
  picture.src = link.href;
  picture.alt = image.note?.kind ? `${tr("附上的圖片")}：${image.note.kind}` : tr("附上的圖片");
  link.append(picture);
  box.append(link);
  if (image.note) {
    const details = element("details");
    details.append(element("summary", tr("助教從圖片讀到的內容")));
    if (image.note.observations?.length) {
      const list = element("ul");
      list.append(...image.note.observations.map(item => element("li", item)));
      details.append(list);
    }
    if (image.note.text) details.append(element("p", `${tr("圖中文字")}：${image.note.text}`));
    if (image.note.unclear) details.append(element("p", `${tr("看不清楚")}：${image.note.unclear}`));
    details.append(element("p", tr("若有讀錯，請在下一則訊息說明。")));
    box.append(details);
  }
  return box;
}

function mountPendingTurn(questionText, image = "") {
  const area = $("turns");
  area.querySelector(".empty-chat-card")?.remove();
  const pending = element("div", undefined, "turn turn-pending");
  const userBox = element("div", undefined, "turn-user");
  userBox.append(element("h3", tr("你")), element("p", questionText));
  if (image) {
    const picture = element("img", undefined, "turn-image-pending");
    picture.src = image;
    picture.alt = tr("附上的圖片");
    userBox.append(picture);
  }
  const tutorBox = element("div", undefined, "turn-tutor");
  const tutorHead = createTutorHead();
  const stages = element("div", undefined, "thinking-stages");
  const mascotFrame = element("div", undefined, "thinking-mascot-frame");
  mascotFrame.setAttribute("aria-hidden", "true");
  mascotFrame.append(createMascotVideo("/static/assets/biibo-tutor-thinking.mp4?v=2", "/static/assets/biibo-tutor-thinking.jpg"));
  const stageBody = element("div", undefined, "thinking-stage-body");
  const dots = element("span", undefined, "thinking-dots");
  dots.setAttribute("aria-hidden", "true");
  dots.append(element("span"), element("span"), element("span"));
  const stageLabel = element("span", tr(image ? "正在讀取圖片…" : "正在檢索教材…"), "thinking-stage-label");
  stageBody.append(dots, stageLabel);
  stages.append(mascotFrame, stageBody);
  tutorBox.append(tutorHead, stages);
  pending.append(userBox, tutorBox);
  area.append(pending);
  area.scrollTop = area.scrollHeight;
  return { pending, stageLabel };
}

function clearQuizQuestion() {
  window.pendingQuizQuestion = null;
  $("quiz-question-context").hidden = true;
}
window.clearQuizQuestion = clearQuizQuestion;
$("quiz-question-clear")?.addEventListener("click", clearQuizQuestion);

bindForm("ask",async () => {
  if (askInFlight) return;
  const questionText = $("question").value.trim();
  if (!questionText) return;
  askInFlight = true;
  const image = pendingImage;
  const readingTime = image ? 5000 : 0;
  $("chat-status").textContent = tr(image ? "正在讀取圖片…" : "正在檢索教材…");
  setAskControlsDisabled(true);
  const { pending, stageLabel } = mountPendingTurn(questionText, image);
  const stageTimers = [
    window.setTimeout(() => {
      stageLabel.textContent = tr("正在思考回覆…");
      $("chat-status").textContent = tr("正在思考回覆…");
    }, readingTime + 650),
    window.setTimeout(() => {
      stageLabel.textContent = tr("正在整理來源與引用…");
      $("chat-status").textContent = tr("正在整理來源與引用…");
    }, readingTime + 2200)
  ];
  let replied = false;
  try {
    const quizQuestion = window.pendingQuizQuestion || null;
    const courseId = !quizQuestion && $("search-scope").value === "course" ? ($("active-course")?.value || null) : null;
    const reply = await post("/api/ask",{
      question:questionText,conversation_id:state.conversation||null,
      scope:quizQuestion ? null : state.selected||null,course_id:courseId,mode:$("mode").value,
      quiz_question:quizQuestion ? { session_id: quizQuestion.session_id, q_id: quizQuestion.q_id } : null,
      ...(image ? { image } : {})
    });
    if (courseId && reply.course_id !== courseId) {
      reply.warning = [reply.warning, tr("伺服器未確認課程檢索範圍，請重新啟動後端。")].filter(Boolean).join(" ");
    }
    replied = true;
    clearQuizQuestion();
    state.conversation = reply.conversation_id;
    state.turns.push(reply);
    if (reply.status !== "error") {
      $("question").value = "";
      setSelection("");
      setPendingImage("");
    }
    showTurns();
    await refreshChats();
    $("chat-status").textContent = reply.status === "error" ? tr("保留問題，可再次送出。") : "";
  } catch (err) {
    if (window.pendingQuizQuestion && err?.status === 410) clearQuizQuestion();
    throw err;
  } finally {
    for (const id of stageTimers) window.clearTimeout(id);
    pending.remove();
    askInFlight = false;
    if (!replied) showTurns();
    setAskControlsDisabled(false);
  }
},"chat-status","無法送出提問，請確認本地模型服務正常後再試。");

let jobTimer;
async function refreshJobs() {
  window.clearTimeout(jobTimer);
  const jobs = await get("/api/jobs");
  const active = jobs.some(j => ["queued","processing"].includes(j.state));
  const place = $("catalog").hidden ? $("jobs") : $("catalog-jobs");
  place.replaceChildren();
  for (const j of jobs.filter(j => j.state !== "ready").slice(0,5)) {
    const line = element("div",j.name+" · "+tr(j.message || (j.state==="queued" ? "排隊中" : "解析中")),"job");
    if (j.state === "failed") line.append(button(tr("重試"),async () => {
      await api("/api/jobs/"+j.id+"/retry",{method:"POST"});
      await refreshJobs();
    }));
    place.append(line);
  }
  await refreshDocuments();
  if (active) jobTimer = window.setTimeout(() => refreshJobs().catch(report),1300);
}

async function uploadMaterialFiles(files, options = {}) {
  const supported = [...files].filter(f => /\.(pdf|md|txt)$/i.test(f.name));
  if (!supported.length) throw Error("僅支援 PDF、Markdown 或 TXT 檔案。");
  const BATCH_SIZE = 8;
  for (let i = 0; i < supported.length; i += BATCH_SIZE) {
    // Wait for import queue capacity to drain below threshold before every batch to avoid 429 queue-full errors.
    for (let attempt = 0; attempt < 300; attempt++) {
      const jobs = await get("/api/jobs").catch(() => []);
      const pending = Array.isArray(jobs)
        ? jobs.filter(j => j.state === "queued" || j.state === "processing").length
        : 0;
      if (pending <= 20) break;
      await new Promise(resolve => setTimeout(resolve, 600));
    }
    const batch = supported.slice(i, i + BATCH_SIZE);
    for (const file of batch) {
      const buildForm = () => {
        const form = new FormData();
        form.append("file", file);
        const isPdf = /\.pdf$/i.test(file.name);
        const isNote = Boolean(options.originalId && !isPdf);
        const isPersonal = Boolean(options.personal && !isPdf);
        if (isNote) form.append("original_id", options.originalId);
        if (isPersonal) form.append("personal", "true");
        if (!isNote && !isPersonal) {
          if (options.official) form.append("official", "true");
          else if (options.official === false) form.append("official", "false");
        }
        if (options.folderId) form.append("folder_id", options.folderId);
        return form;
      };
      for (let retry = 0; retry < 5; retry++) {
        try {
          await api("/api/import", { method: "POST", body: buildForm() });
          options.onUploaded?.(file);
          break;
        } catch (err) {
          if (err?.status === 429 && retry < 4) {
            await new Promise(resolve => setTimeout(resolve, 1000 * (retry + 1)));
            continue;
          }
          throw err;
        }
      }
    }
    if (typeof options.onProgress === "function") {
      options.onProgress(Math.min(i + batch.length, supported.length), supported.length);
    }
  }
  await refreshJobs();
  return supported;
}
window.uploadMaterialFiles = uploadMaterialFiles;

let importKindContext = "";

function importHintForContext() {
  if (importKindContext === "pdf") return tr("僅選擇 PDF 檔案（可多選）");
  if (importKindContext === "personal") return tr("支援 Markdown、TXT 個人文檔（可多選）");
  if (importKindContext === "note" || importKindContext === "text") return tr("支援 Markdown、TXT（可多選）");
  return tr("支援 PDF、Markdown、TXT（可多選）");
}

function updateMaterialFileLabel() {
  const meta = $("material-file-name");
  if (!meta) return;
  const files = [...($("material-file")?.files || [])];
  if (!files.length) meta.textContent = importHintForContext();
  else if (files.length === 1) meta.textContent = files[0].name;
  else meta.textContent = `${files[0].name} (+${files.length - 1})`;
}

const intakeTabs = ["material", "syllabus", "project"];

function selectIntakeTab(panel, focus = false) {
  for (const item of intakeTabs) {
    const active = item === panel;
    const tab = $(`intake-${item}-tab`);
    const pane = $(`intake-${item}`);
    if (tab) {
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    if (pane) pane.hidden = !active;
    if (active && focus && tab) tab.focus();
  }
  if (panel === "project" && typeof syncAllCustomSelects === "function") {
    syncAllCustomSelects();
  }
}

function showIntakeDialog(panel) {
  selectIntakeTab(panel);
  if (!$("import-dialog").open) {
    fillSyllabusImportTerm();
    $("import-dialog").showModal();
  }
  $(`intake-${panel}-tab`)?.focus();
}
window.showIntakeDialog = showIntakeDialog;

for (const [index, item] of intakeTabs.entries()) {
  const tab = $(`intake-${item}-tab`);
  if (!tab) continue;
  tab.addEventListener("click", () => selectIntakeTab(item));
  tab.addEventListener("keydown", event => {
    const next = {
      Home: 0,
      End: intakeTabs.length - 1,
      ArrowLeft: (index - 1 + intakeTabs.length) % intakeTabs.length,
      ArrowRight: (index + 1) % intakeTabs.length
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectIntakeTab(intakeTabs[next], true);
  });
}

function isFolderOfficialInState(folderId) {
  let cur = folderId || null;
  const visited = new Set();
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const f = (state.folders || []).find(item => item.id === cur);
    if (!f) return false;
    if (typeof f.official === "boolean") return f.official;
    cur = f.parent_id;
  }
  return false;
}

function syncOfficialCheckboxWithFolder() {
  const folderId = $("import-folder")?.value || "";
  const officialBox = $("official");
  const officialWrap = $("import-official-wrap");
  const isNoteOrPersonal = importKindContext === "personal" || importKindContext === "note" || Boolean($("original")?.value);
  if (officialWrap) officialWrap.hidden = isNoteOrPersonal;
  if (!officialBox) return;
  if (isNoteOrPersonal) {
    officialBox.checked = false;
    delete officialBox.dataset.autoFromFolder;
    return;
  }
  if (folderId && isFolderOfficialInState(folderId)) {
    officialBox.checked = true;
    officialBox.dataset.autoFromFolder = "1";
  } else if (officialBox.dataset.autoFromFolder === "1") {
    officialBox.checked = false;
    delete officialBox.dataset.autoFromFolder;
  }
}

/** The term of the course that holds a folder, or "" for folders outside courses and projects without a term. */
function termOfFolder(id) {
  const path = folderPath(id);
  return state.courses.find(course => course.root_folder_id && path.includes(course.root_folder_id))?.term_id || "";
}

/** Lists the folders of the chosen term. With every term shown, each term is a group of its own. */
function fillImportFolders(value) {
  const select = $("import-folder");
  const personal = importKindContext === "personal";
  const term = personal ? "all" : $("import-term").value || "all";
  const shared = [];
  const byTerm = new Map();
  for (const option of folderOptions("未分類", personal ? "personal" : "course")) {
    const own = option.value ? termOfFolder(option.value) : "";
    if (!own || own === term) shared.push(option);
    else if (term === "all") byTerm.set(own, [...(byTerm.get(own) || []), option]);
  }
  const groups = [...byTerm].sort(([a], [b]) => b.localeCompare(a)).map(([id, options]) => {
    const group = element("optgroup");
    group.label = termLabel(id);
    group.append(...options);
    return group;
  });
  select.replaceChildren(...shared, ...groups);
  select.value = [...select.options].some(option => option.value === value) ? value : "";
}

function openImportDialog(kind = "", preselectedFolderId = "") {
  importKindContext = kind || "";
  $("import-form").reset();
  $("import-status").textContent = "";
  $("preview").hidden = true;
  if ($("official")) delete $("official").dataset.autoFromFolder;
  if ($("import-folder-rec")) {
    $("import-folder-rec").hidden = true;
    $("import-folder-rec").replaceChildren();
  }
  const usedTerms = schoolTerms.list.filter(term => term.count);
  fillTermSelect($("import-term"), usedTerms, (preselectedFolderId && termOfFolder(preselectedFolderId)) || state.term || "all", { all: true });
  $("import-term-field").hidden = kind === "personal" || usedTerms.length < 2;
  fillImportFolders(preselectedFolderId);
  const fileInput = $("material-file");
  const officialWrap = $("import-official-wrap");
  const originalLabel = $("import-original-label");
  if (officialWrap) officialWrap.hidden = kind === "personal";
  if (originalLabel) {
    originalLabel.textContent = tr(kind === "personal" ? "關聯教材（選填）" : "筆記的原始 PDF（選填）");
  }
  if (kind === "pdf") {
    fileInput.accept = ".pdf";
    $("original").value = "";
  } else if (kind === "personal") {
    fileInput.accept = ".md,.txt";
    $("original").value = "";
    $("official").checked = false;
  } else if (kind === "note") {
    fileInput.accept = ".md,.txt";
    const pdfs = state.documents.filter(d => d.kind === "pdf");
    const activePdf = window.reader?.doc?.kind === "pdf"
      ? window.reader.doc.id
      : window.reader?.doc?.original_id || pdfs[0]?.id || "";
    $("original").value = activePdf;
    $("official").checked = false;
    if (!pdfs.length) {
      $("import-status").textContent = tr("課程筆記需搭配一份原始 PDF，請先匯入原始 PDF 教材。");
    }
  } else if (kind === "text") {
    fileInput.accept = ".md,.txt";
    $("original").value = "";
  } else if (kind === "course") {
    fileInput.accept = ".pdf,.md,.txt";
    $("original").value = "";
  } else {
    fileInput.accept = ".pdf,.md,.txt";
  }
  syncOfficialCheckboxWithFolder();
  updateMaterialFileLabel();
  showIntakeDialog("material");
}
window.openImportDialog = openImportDialog;
window.syncOfficialCheckboxWithFolder = syncOfficialCheckboxWithFolder;
$("import-folder")?.addEventListener("change", syncOfficialCheckboxWithFolder);
$("original")?.addEventListener("change", syncOfficialCheckboxWithFolder);
$("official")?.addEventListener("change", () => {
  delete $("official").dataset.autoFromFolder;
});

document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click",() => b.closest("dialog").close()));
$("import-open").addEventListener("click",() => openImportDialog(""));
$("catalog-import").addEventListener("click",() => openImportDialog(""));
document.querySelectorAll(".empty-import-trigger").forEach(b => b.addEventListener("click",() => openImportDialog("")));
function recommendFolderForFile() {
  const file = $("material-file").files[0];
  if (file && importKindContext !== "personal" && typeof window.recommendImportFolder === "function") {
    window.recommendImportFolder(file.name, $("preview").hidden ? "" : $("preview").textContent).catch(() => {});
  }
}
$("import-term").addEventListener("change", () => {
  fillImportFolders($("import-folder").value);
  $("import-folder-rec").hidden = true;
  syncOfficialCheckboxWithFolder();
  recommendFolderForFile();
});
$("syllabus-import-term").addEventListener("change", renderSyllabusImportTermHint);
$("material-file").addEventListener("change",async () => {
  updateMaterialFileLabel();
  const f = $("material-file").files[0];
  $("preview").hidden = !f || !/\.(md|txt)$/i.test(f.name);
  if (!$("preview").hidden) $("preview").textContent = await f.slice(0,5000).text();
  recommendFolderForFile();
});
$("import-form").addEventListener("reset", () => {
  queueMicrotask(() => {
    updateMaterialFileLabel();
    $("preview").hidden = true;
  });
});

const importDropzone = $("import-dropzone");
if (importDropzone) {
  let dropDepth = 0;
  importDropzone.addEventListener("dragenter", event => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    dropDepth++;
    importDropzone.classList.add("is-dragover");
  });
  importDropzone.addEventListener("dragover", event => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    importDropzone.classList.add("is-dragover");
  });
  importDropzone.addEventListener("dragleave", () => {
    dropDepth = Math.max(0, dropDepth - 1);
    if (!dropDepth) importDropzone.classList.remove("is-dragover");
  });
  importDropzone.addEventListener("drop", event => {
    event.preventDefault();
    dropDepth = 0;
    importDropzone.classList.remove("is-dragover");
    const files = [...(event.dataTransfer?.files || [])].filter(f => /\.(pdf|md|txt)$/i.test(f.name));
    if (!files.length) {
      $("import-status").textContent = tr("僅支援 PDF、Markdown 或 TXT 檔案。");
      return;
    }
    const dt = new DataTransfer();
    for (const file of files) dt.items.add(file);
    $("material-file").files = dt.files;
    $("import-status").textContent = "";
    $("material-file").dispatchEvent(new Event("change"));
  });
}

bindForm("import-form",async () => {
  const files = [...$("material-file").files];
  if (importKindContext === "note" && !$("original").value) {
    throw Error(tr("課程筆記需搭配一份原始 PDF，請先匯入原始 PDF 教材。"));
  }
  await uploadMaterialFiles(files, {
    originalId: $("original").value,
    official: $("official").checked,
    personal: importKindContext === "personal",
    folderId: $("import-folder")?.value || ""
  });
  importKindContext = "";
  $("import-form").reset();
  $("preview").hidden = true;
  if (!$("intake-material").hidden) $("import-dialog").close();
},"import-status","匯入教材失敗，請確認檔案格式為 PDF、Markdown 或 TXT 後再試。");

function findEngine(providerId) {
  return (state.engines || []).find(e => e.id === providerId) || null;
}

function providerDisplayName(providerId) {
  const eng = findEngine(providerId);
  if (eng) return english() ? eng.name : eng.name_zh;
  const fallback = {
    ollama: "Ollama",
    lmstudio: "LM Studio",
    "antigravity-cli": "Antigravity CLI",
    "claude-code": "Claude Code",
    "codex-cli": "Codex CLI",
    gemini: "Gemini",
    openai: "OpenAI",
    claude: "Claude",
    opencode: "OpenCode",
    deepseek: "DeepSeek",
    openrouter: "OpenRouter"
  };
  return fallback[providerId] || providerId || "AI";
}

/** Whether Ollama runs but does not have the selected model. Ollama lists a model without a tag as ":latest". */
function ollamaModelMissing() {
  if (state.provider !== "ollama" || !state.modelOnline || !state.modelName) return false;
  const downloaded = findEngine("ollama")?.detected_models || [];
  return !downloaded.includes(state.modelName) && !downloaded.includes(`${state.modelName}:latest`);
}

/** Says what to do when the local model cannot answer yet, before the first question fails. */
function renderModelSetup() {
  const box = $("model-setup");
  $("model-setup-recheck").disabled = state.modelOnline === null;
  // The notice stays as it is while checking again.
  if (state.modelOnline === null) return;
  const missing = ollamaModelMissing();
  box.hidden = !(state.provider === "ollama" && (missing || !state.modelOnline));
  if (box.hidden) return;
  const others = findEngine("ollama")?.detected_models?.length;
  $("model-setup-title").textContent = missing
    ? (english() ? "The model is not downloaded yet" : "還沒有下載模型")
    : (english() ? "Ollama is not running" : "找不到 Ollama");
  $("model-setup-text").textContent = !missing
    ? (english() ? "Start Ollama, then check again. You can also choose a cloud model in the settings."
      : "請先啟動 Ollama，再按「重新偵測」。也可以在模型設定改用雲端模型。")
    : others
      ? (english() ? `Ollama does not have ${state.modelName}. Choose a model you already have in the settings, or run this command in a terminal:`
        : `Ollama 裡沒有 ${state.modelName}。可以在模型設定改選已下載的模型，或在終端機執行：`)
      : (english() ? `Ollama does not have ${state.modelName}. Run this command in a terminal, then check again:`
        : `Ollama 裡沒有 ${state.modelName}。請在終端機執行這行指令，完成後按「重新偵測」：`);
  $("model-setup-command").textContent = `ollama pull ${state.modelName}`;
  $("model-setup-command").hidden = $("model-setup-copy").hidden = !missing;
}

function renderModelBadge() {
  renderModelSetup();
  const badge = $("model-status-badge");
  const text = $("model-status-text");
  if (!badge || !text) return;
  badge.title = tr("點擊開啟模型設定");
  const pName = providerDisplayName(state.provider);
  const label = state.modelName ? `${pName} · ${state.modelName}` : pName;
  if (state.modelOnline === null) {
    badge.dataset.state = "checking";
    text.textContent = tr("偵測模型中…");
  } else if (state.modelOnline && state.modelCanChat === false) {
    badge.dataset.state = "offline";
    text.textContent = `${label} · ${tr("不支援文字生成")}`;
  } else if (ollamaModelMissing()) {
    badge.dataset.state = "offline";
    text.textContent = `${label} · ${tr("尚未下載")}`;
  } else if (state.modelOnline) {
    const group = findEngine(state.provider)?.group;
    badge.dataset.state = group === "cli" || group === "cloud" ? "untested" : "online";
    const status = group === "cli" ? "已偵測 CLI" : group === "cloud" ? "已設定金鑰" : "已就緒";
    text.textContent = `${label} · ${tr(status)}`;
  } else {
    badge.dataset.state = "offline";
    text.textContent = `${label} · ${tr("未就緒")}`;
  }
}

let badgeRequestSeq = 0;
async function checkModelStatus() {
  const seq = ++badgeRequestSeq;
  const provider = state.provider;
  const model = state.modelName;
  state.modelOnline = null;
  state.modelCanChat = null;
  renderModelBadge();
  try {
    const data = await get("/api/engines");
    if (seq !== badgeRequestSeq) return;
    if (Array.isArray(data?.engines)) {
      state.engines = data.engines;
    }
    const active = findEngine(state.provider);
    state.modelOnline = Boolean(active?.available);
    if (state.modelOnline && provider === "ollama" && model) {
      const capabilities = await get(`/api/runtime/capabilities?provider=ollama&model=${encodeURIComponent(model)}`).catch(() => null);
      if (seq !== badgeRequestSeq) return;
      state.modelCanChat = capabilities?.can_chat ?? null;
    }
  } catch {
    if (seq !== badgeRequestSeq) return;
    state.modelOnline = false;
  }
  renderModelBadge();
}

function setEngineGroupTab(group) {
  state.draftGroup = group;
  for (const tab of document.querySelectorAll(".engine-group-tab")) {
    const selected = tab.dataset.engineGroup === group;
    tab.setAttribute("aria-selected", String(selected));
  }
  renderEngineProviderGrid();
}

function syncCustomModelField() {
  const select = $("model");
  const wrap = $("custom-model-wrap");
  const input = $("custom-model");
  if (!select || !wrap || !input) return;
  const isCustom = select.value === "__custom__";
  wrap.hidden = !isCustom;
  input.required = isCustom;
  if (isCustom && !input.value) {
    input.focus();
  }
  syncModelReliability();
}

function syncModelReliability() {
  const note = $("model-reliability-note");
  if (!note) return;
  note.hidden = true;
  note.textContent = "";
}

let cloudKeyProvider = "";
let savedCliOptions = {};
let draftCliOptions = {};

function draftCloudKey(provider) {
  return provider === cloudKeyProvider ? $("cloud-key").value.trim() : "";
}

function readDraftCliOptions() {
  if (findEngine(state.draftProvider)?.group !== "cli") return undefined;
  const options = {};
  if ($("cli-reasoning").value) options.reasoning_effort = $("cli-reasoning").value;
  if (state.draftProvider === "codex-cli" && $("cli-service-tier").value) {
    options.service_tier = $("cli-service-tier").value;
  }
  return options;
}

function syncCliOptions() {
  const provider = state.draftProvider;
  const eng = findEngine(provider);
  const cli = eng?.group === "cli";
  $("cli-options").hidden = !cli;
  $("cli-service-tier-wrap").hidden = provider !== "codex-cli";
  if (!cli) return;

  const model = getSelectedModelValue();
  const catalog = eng.model_capabilities || {};
  const capabilities = Object.hasOwn(catalog, model) ? catalog[model] : undefined;
  const levels = capabilities?.reasoning_levels ?? eng.reasoning_levels ?? [];
  const saved = draftCliOptions[provider] || {};
  const effort = $("cli-reasoning");
  effort.replaceChildren(new Option(tr("沿用 CLI 設定"), ""), ...levels.map(level => new Option(level, level)));
  effort.value = levels.includes(saved.reasoning_effort) ? saved.reasoning_effort : "";
  const tier = $("cli-service-tier");
  const fast = tier.querySelector('option[value="fast"]');
  fast.disabled = capabilities?.fast === false;
  tier.value = !fast.disabled || saved.service_tier !== "fast" ? saved.service_tier || "" : "";
}

function populateModelsForProvider(providerId, preferredModel = "") {
  const select = $("model");
  const customInput = $("custom-model");
  const hint = $("engine-hint");
  if (!select) return;

  const eng = findEngine(providerId);
  const cloud = eng?.group === "cloud";
  const keyInput = $("cloud-key");
  if (cloudKeyProvider !== providerId || !cloud) keyInput.value = "";
  cloudKeyProvider = cloud ? providerId : "";
  $("cloud-key-wrap").hidden = !cloud;
  keyInput.placeholder = tr(eng?.available ? "已設定金鑰，留空沿用" : "輸入所選服務的金鑰");
  $("load-provider-models").hidden = !cloud && providerId !== "antigravity-cli";
  const models = eng ? [...eng.models] : [];
  let defaultModel = preferredModel || (providerId === state.provider ? state.modelName : "") || eng?.default_model || "";
  if (providerId === "antigravity-cli") {
    const legacy = /-(low|medium|high|xhigh|max)$/.exec(defaultModel);
    if (legacy && models.includes(defaultModel.slice(0, legacy.index))) {
      draftCliOptions[providerId] ??= { reasoning_effort: legacy[1] };
      defaultModel = defaultModel.slice(0, legacy.index);
    }
  }

  const isCustomValue = Boolean(defaultModel && !models.includes(defaultModel));
  const list = isCustomValue && !eng?.allow_custom_model ? [defaultModel, ...models] : models;

  select.replaceChildren(...list.map(name => new Option(
    name === "default" && eng?.group === "cli" ? tr("使用 CLI 預設模型") : name, name
  )));
  if (eng?.allow_custom_model) {
    select.add(new Option(english() ? "Custom model…" : "自訂模型名稱…", "__custom__"));
  }

  if (isCustomValue && eng?.allow_custom_model) {
    select.value = "__custom__";
    if (customInput) customInput.value = defaultModel;
  } else {
    select.value = list.includes(defaultModel) ? defaultModel : (list[0] || "");
    if (customInput) customInput.value = "";
  }

  syncCustomModelField();
  syncCliOptions();
  syncAllCustomSelects();

  if (hint && eng) {
    if (eng.group === "cloud") {
      hint.textContent = eng.available
        ? (english()
          ? `${eng.description} — Key configured. Test the model before use.`
          : `${eng.description_zh}。已設定金鑰，可測試模型連線。`)
        : (english()
          ? `${eng.description} — Enter a provider key or set ${eng.env_var} in .env.`
          : `${eng.description_zh}。可在這裡輸入金鑰，或在 .env 設定 ${eng.env_var}。`);
    } else if (eng.group === "cli") {
      const bins = (eng.cli_binaries || []).join(" / ");
      hint.textContent = eng.available
        ? (english()
          ? `${eng.description} — Detected ${eng.detected_binary}. Model access depends on your CLI login.`
          : `${eng.description_zh}。已偵測 ${eng.detected_binary}，請測試確認帳號能使用所選模型。`)
        : (english()
          ? `${eng.description} — Install local CLI (${bins}) and ensure it is on PATH.`
          : `${eng.description_zh}。請於本機安裝指令（${bins}）並加入 PATH 後點擊重新偵測。`);
    } else {
      hint.textContent = eng.available
        ? (english()
          ? `${eng.description} (${eng.endpoint_hint}) — ${eng.status_text_en}.`
          : `${eng.description_zh}（${eng.endpoint_hint}，${eng.status_text}）`)
        : (english()
          ? `${eng.description} (${eng.endpoint_hint}) — Start the local server and click Refresh.`
          : `${eng.description_zh}（${eng.endpoint_hint}）。啟動本機服務後點擊「重新偵測」即可載入模型清單。`);
    }
  }
}

let detectRequestSeq = 0;
let userPickedDraftDuringDetect = false;

function selectEngineProvider(providerId, preferredModel = "") {
  userPickedDraftDuringDetect = true;
  state.draftProvider = providerId;
  const eng = findEngine(providerId);
  if (eng && eng.group !== state.draftGroup) {
    state.draftGroup = eng.group;
    for (const tab of document.querySelectorAll(".engine-group-tab")) {
      tab.setAttribute("aria-selected", String(tab.dataset.engineGroup === eng.group));
    }
  }
  renderEngineProviderGrid();
  populateModelsForProvider(providerId, preferredModel);
  refreshRuntimeLimit();
  $("settings-status").textContent = "";
}

function renderEngineProviderGrid() {
  const grid = $("engine-provider-grid");
  if (!grid) return;
  const groupEngines = (state.engines || []).filter(e => e.group === state.draftGroup);
  grid.replaceChildren();

  for (const eng of groupEngines) {
    const selected = eng.id === state.draftProvider;
    const card = element("button", undefined, "engine-card" + (selected ? " is-selected" : ""));
    card.type = "button";
    card.setAttribute("role", "radio");
    card.setAttribute("aria-checked", String(selected));

    const head = element("div", undefined, "engine-card-head");
    const nameEl = element("span", english() ? eng.name : eng.name_zh, "engine-card-name");
    const dot = element("span", undefined, "engine-card-dot " + (eng.available ? "is-ready" : "is-offline"));
    dot.setAttribute("aria-hidden", "true");
    head.append(nameEl, dot);

    const sub = element("span", english() ? eng.status_text_en : eng.status_text, "engine-card-status");
    card.append(head, sub);

    card.addEventListener("click", () => {
      selectEngineProvider(eng.id);
    });
    grid.append(card);
  }
}

function getSelectedModelValue() {
  const select = $("model");
  if (!select) return "";
  if (select.value === "__custom__") {
    return ($("custom-model")?.value || "").trim();
  }
  return select.value;
}

function renderEmbeddingModel() {
  const option = document.querySelector('#retriever option[value="dense"]');
  if (option && state.embeddingModel) option.textContent = `${english() ? 'Semantic' : '語意檢索'} · ${state.embeddingModel}`;
}

async function loadPreferences() {
  const p = await get("/api/settings");
  state.provider = p.provider || "ollama";
  state.draftProvider = state.provider;
  state.modelName = p.model;
  state.modelReliabilityCautions = p.model_reliability_cautions || {};
  state.embeddingModel = p.embedding_model;
  state.showLearningCard = p.show_learning_card !== false;
  if ($("show-learning-card")) $("show-learning-card").checked = state.showLearningCard;
  state.mineruUrl = p.mineru_url || "";
  state.defaultMineruUrl = p.default_mineru_url || "http://127.0.0.1:8000";
  state.effectiveMineruUrl = p.effective_mineru_url || state.defaultMineruUrl;
  if ($("mineru-url")) {
    $("mineru-url").value = state.mineruUrl;
    $("mineru-url").placeholder = state.defaultMineruUrl;
  }
  renderEmbeddingModel();
  savedCliOptions = p.cli_options || {};
  $("mode").value = $("preferred-mode").value = p.mode;
  $("model").replaceChildren(new Option(p.model, p.model));
  $("retriever").value = p.retriever;
  $("response-language").value = p.language;
  const runtime = p.runtime || { mode: "auto", context: 4096, output: 512, top_k: 4, temperature: 0, evidence_ratio: 0.7 };
  applySavedRuntimeState(runtime);
  syncRuntimeFields();
  checkModelStatus();
}

const RUNTIME_BASE_TICKS = [2048, 4096, 8192, 16384, 32768, 65536];
const RUNTIME_OUTPUT_PRESETS = [512, 1024, 2048, 4096];

let runtimeRequest = 0;
const blankRuntimeCapabilities = (providerGroup = "local", index = null) => ({
  provider_group: providerGroup,
  context_limit: null,
  input_limit: null,
  output_limit: null,
  known_context_limit: null,
  known_output_limit: null,
  can_chat: null,
  recommended: null,
  index,
});
let runtimeCapabilities = blankRuntimeCapabilities();

const runtimeState = {
  mode: "auto",
  context: 4096,
  output: 512,
  top_k: 4,
  evidence_ratio: 0.7,
  temperature: 0,
};

function applySavedRuntimeState(runtime) {
  runtimeState.mode = runtime?.mode === "advanced" ? "advanced" : "auto";
  runtimeState.context = Number.isInteger(runtime?.context) ? runtime.context : 4096;
  runtimeState.output = Number.isInteger(runtime?.output) ? runtime.output : 512;
  runtimeState.top_k = Number.isInteger(runtime?.top_k) ? Math.min(16, Math.max(1, runtime.top_k)) : 4;
  runtimeState.evidence_ratio = typeof runtime?.evidence_ratio === "number" && Number.isFinite(runtime.evidence_ratio)
    ? Math.min(0.8, Math.max(0.5, runtime.evidence_ratio))
    : 0.7;
  runtimeState.temperature = typeof runtime?.temperature === "number" && Number.isFinite(runtime.temperature)
    ? Math.min(1, Math.max(0, runtime.temperature))
    : 0;
  $("runtime-mode").value = runtimeState.mode;
}

function runtimeEffectiveLimits() {
  const c = runtimeCapabilities;
  const ctxParts = [c.context_limit, c.input_limit, c.known_context_limit].filter(n => typeof n === "number" && n > 0);
  const outParts = [c.output_limit, c.known_output_limit].filter(n => typeof n === "number" && n > 0);
  return {
    contextCeiling: ctxParts.length ? Math.min(...ctxParts) : null,
    outputCeiling: outParts.length ? Math.min(...outParts) : null,
    detectedContext: c.context_limit || c.input_limit || null,
  };
}

function runtimeContextTicks() {
  const { contextCeiling } = runtimeEffectiveLimits();
  if ((contextCeiling && contextCeiling < 2048) || runtimeState.context < 2048) {
    return [1024, ...RUNTIME_BASE_TICKS];
  }
  return RUNTIME_BASE_TICKS;
}

function formatTokenTick(val) {
  return val >= 1024 && val % 1024 === 0 ? `${val / 1024}K` : String(val);
}

function closestTickIndex(ticks, value, maxAllowed) {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < ticks.length; i++) {
    if (maxAllowed !== null && ticks[i] > maxAllowed) continue;
    const dist = Math.abs(ticks[i] - value);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function setSliderFill(slider) {
  const min = Number(slider.min) || 0;
  const max = Number(slider.max) || 1;
  const val = Number(slider.value) || 0;
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  slider.style.setProperty("--slider-pct", `${pct}%`);
}

function renderRuntimeStatusLine() {
  const note = $("runtime-capability");
  if (!note) return;
  const model = getSelectedModelValue();
  const isEn = english();
  if (!model) {
    note.textContent = isEn ? "Select a model to view adaptive limits." : "請先選擇模型以檢視自適應上限。";
    note.classList.remove("is-warn");
    return;
  }

  const c = runtimeCapabilities;
  const group = c.provider_group || state.draftGroup || "local";
  const rec = c.recommended;
  const parts = [];

  if (runtimeState.mode === "auto") {
    const recCtx = rec?.context || (group === "local" ? 4096 : 16384);
    const fmtCtx = recCtx.toLocaleString("en-US");
    if (group === "local") {
      parts.push(isEn ? `Local safe mode · ${fmtCtx} context` : `本機安全模式 · ${fmtCtx} context`);
    } else if (group === "cli") {
      parts.push(isEn ? `Local CLI adaptive · ${fmtCtx} context` : `本機 CLI 自適應 · ${fmtCtx} context`);
    } else {
      parts.push(c.context_limit || c.input_limit
        ? (isEn ? `Cloud adaptive · Budget based on detected limit (${fmtCtx} context)` : `雲端自適應 · 依偵測上限調整預算（${fmtCtx} context）`)
        : (isEn ? `Cloud adaptive · Estimated budget (${fmtCtx} context)` : `雲端自適應 · 估算預算（${fmtCtx} context）`));
    }
  } else {
    const detected = c.context_limit || c.input_limit;
    if (detected) {
      parts.push(isEn ? `Detected limit: ${detected.toLocaleString("en-US")} tokens` : `偵測上限 ${detected.toLocaleString("en-US")} tokens`);
    } else if (c.known_context_limit) {
      parts.push(isEn ? `Estimated model window: ${c.known_context_limit.toLocaleString("en-US")} tokens` : `估計模型視窗上限 ${c.known_context_limit.toLocaleString("en-US")} tokens`);
    } else {
      parts.push(isEn ? "Model limit unknown · Configure for your hardware" : "模型上限未知 · 可依硬體自行調整");
    }
    const outLim = c.output_limit || c.known_output_limit;
    if (outLim) {
      parts.push(c.output_limit
        ? (isEn ? `Detected max output ${outLim.toLocaleString("en-US")}` : `偵測輸出上限 ${outLim.toLocaleString("en-US")}`)
        : (isEn ? `Estimated max output ${outLim.toLocaleString("en-US")}` : `估計輸出上限 ${outLim.toLocaleString("en-US")}`));
    }
  }

  if (c.can_chat === false) {
    parts.push(isEn ? "Model cannot generate text" : "此模型不支援文字生成");
  } else if (c.context_limit && c.context_limit < 1024) {
    parts.push(isEn ? "Model limit is below minimum configurable context" : "模型上限低於最小可調值");
  }

  note.classList.toggle("is-warn", c.can_chat === false || Boolean(c.context_limit && c.context_limit < 1024));
  note.textContent = parts.join(" · ");
}

function renderRuntimeIndexStats() {
  const el = $("runtime-index-stats");
  if (!el) return;
  const idx = runtimeCapabilities.index;
  if (!idx) {
    el.textContent = "";
    return;
  }
  const chunks = Number(idx.chunks || 0).toLocaleString("en-US");
  const vecs = Number(idx.cached_vectors || 0).toLocaleString("en-US");
  el.textContent = english()
    ? `${chunks} chunks · ${vecs} cached vectors`
    : `${chunks} 切塊 · ${vecs} 筆向量快取`;
}

function syncRuntimeFields() {
  const isAdvanced = runtimeState.mode === "advanced";
  $("runtime-mode").value = runtimeState.mode;
  for (const btn of document.querySelectorAll("#runtime-mode-group [data-runtime-mode]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.runtimeMode === runtimeState.mode));
  }

  const panel = $("runtime-advanced-panel");
  if (panel) panel.hidden = !isAdvanced;

  renderRuntimeStatusLine();
  if (!isAdvanced) return;

  const { contextCeiling, outputCeiling } = runtimeEffectiveLimits();
  const ticks = runtimeContextTicks();
  const slider = $("runtime-context");
  const ticksHost = $("runtime-context-ticks");

  // Clamp stored context if model ceiling is lower than current context
  if (contextCeiling !== null && runtimeState.context > contextCeiling) {
    const allowedTicks = ticks.filter(t => t <= contextCeiling);
    runtimeState.context = allowedTicks.length ? allowedTicks[allowedTicks.length - 1] : Math.max(1024, contextCeiling);
  }

  slider.min = "0";
  slider.max = String(ticks.length - 1);
  const activeTickIdx = closestTickIndex(ticks, runtimeState.context, contextCeiling);
  slider.value = String(activeTickIdx);
  setSliderFill(slider);
  $("runtime-context-value").textContent = `${runtimeState.context.toLocaleString("en-US")} tokens`;

  if (ticksHost) {
    ticksHost.style.setProperty("--tick-count", String(ticks.length));
    const buttons = [];
    for (let i = 0; i < ticks.length; i++) {
      const val = ticks[i];
      const overLimit = contextCeiling !== null && val > contextCeiling;
      const isSelected = val === runtimeState.context || (i === activeTickIdx && !ticks.includes(runtimeState.context));
      const b = document.createElement("button");
      b.type = "button";
      b.className = "runtime-tick-btn runtime-mono" + (isSelected ? " is-active" : "");
      b.textContent = formatTokenTick(val);
      b.dataset.contextTick = String(val);
      b.disabled = overLimit;
      if (overLimit) {
        b.title = english()
          ? `Exceeds model limit (${contextCeiling.toLocaleString("en-US")} tokens)`
          : `超出模型上限（${contextCeiling.toLocaleString("en-US")} tokens）`;
      }
      b.addEventListener("click", () => {
        if (b.disabled) return;
        runtimeState.context = val;
        syncRuntimeFields();
      });
      buttons.push(b);
    }
    ticksHost.replaceChildren(...buttons);
  }

  // Output segmented presets: auto-disable presets above Context/2 or model output ceiling
  const maxOutput = Math.min(4096, Math.floor(runtimeState.context / 2), outputCeiling || 4096);
  const validOutputs = RUNTIME_OUTPUT_PRESETS.filter(v => v <= maxOutput);
  if (runtimeState.output > maxOutput) {
    runtimeState.output = validOutputs.length ? validOutputs[validOutputs.length - 1] : Math.max(128, Math.floor(maxOutput / 128) * 128);
  }
  $("runtime-output-value").textContent = runtimeState.output.toLocaleString("en-US");
  for (const btn of document.querySelectorAll("#runtime-output-group [data-runtime-output]")) {
    const val = Number(btn.dataset.runtimeOutput);
    const disabled = val > maxOutput;
    btn.disabled = disabled;
    btn.setAttribute("aria-pressed", String(!disabled && runtimeState.output === val));
  }

  // Top-k precision stepper
  runtimeState.top_k = Math.min(16, Math.max(1, Math.round(runtimeState.top_k || 4)));
  const topKInput = $("runtime-top-k");
  if (topKInput && Number(topKInput.value) !== runtimeState.top_k) {
    topKInput.value = String(runtimeState.top_k);
  }
  const decBtn = $("runtime-top-k-dec");
  const incBtn = $("runtime-top-k-inc");
  if (decBtn) decBtn.disabled = runtimeState.top_k <= 1;
  if (incBtn) incBtn.disabled = runtimeState.top_k >= 16;

  // Evidence budget semantic segmented buttons
  $("runtime-evidence-value").textContent = `${Math.round(runtimeState.evidence_ratio * 100)}%`;
  for (const btn of document.querySelectorAll("#runtime-evidence-group [data-runtime-evidence]")) {
    const val = Number(btn.dataset.runtimeEvidence);
    btn.setAttribute("aria-pressed", String(Math.abs(runtimeState.evidence_ratio - val) < 0.01));
  }

  // Temperature semantic segmented buttons (preserves any custom stored value until user picks a tier)
  $("runtime-temperature-value").textContent = runtimeState.temperature.toFixed(1);
  for (const btn of document.querySelectorAll("#runtime-temperature-group [data-runtime-temp]")) {
    const val = Number(btn.dataset.runtimeTemp);
    btn.setAttribute("aria-pressed", String(Math.abs(runtimeState.temperature - val) < 0.005));
  }

  renderRuntimeIndexStats();
}

async function refreshRuntimeLimit() {
  const seq = ++runtimeRequest;
  const model = getSelectedModelValue();
  const provider = state.draftProvider || state.provider;
  if (!model) {
    runtimeCapabilities = blankRuntimeCapabilities(state.draftGroup || "local", runtimeCapabilities.index);
    syncRuntimeFields();
    return;
  }
  try {
    const data = await get(`/api/runtime/capabilities?provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(model)}`);
    if (seq !== runtimeRequest) return;
    runtimeCapabilities = {
      provider_group: data.provider_group || state.draftGroup || "local",
      context_limit: data.context_limit || null,
      input_limit: data.input_limit || null,
      output_limit: data.output_limit || null,
      known_context_limit: data.known_context_limit || null,
      known_output_limit: data.known_output_limit || null,
      can_chat: data.can_chat ?? null,
      recommended: data.recommended || null,
      index: data.index || null,
    };
    syncRuntimeFields();
  } catch {
    if (seq === runtimeRequest) {
      runtimeCapabilities = blankRuntimeCapabilities(state.draftGroup || "local", runtimeCapabilities.index);
      syncRuntimeFields();
    }
  }
}

for (const btn of document.querySelectorAll("#runtime-mode-group [data-runtime-mode]")) {
  btn.addEventListener("click", () => {
    runtimeState.mode = btn.dataset.runtimeMode === "advanced" ? "advanced" : "auto";
    syncRuntimeFields();
  });
}

$("runtime-context")?.addEventListener("input", (event) => {
  const ticks = runtimeContextTicks();
  const idx = Math.min(ticks.length - 1, Math.max(0, Number(event.target.value) || 0));
  const { contextCeiling } = runtimeEffectiveLimits();
  let chosen = ticks[idx];
  if (contextCeiling !== null && chosen > contextCeiling) {
    const allowed = ticks.filter(t => t <= contextCeiling);
    chosen = allowed.length ? allowed[allowed.length - 1] : Math.max(1024, contextCeiling);
  }
  runtimeState.context = chosen;
  syncRuntimeFields();
});

for (const btn of document.querySelectorAll("#runtime-output-group [data-runtime-output]")) {
  btn.addEventListener("click", () => {
    if (btn.disabled) return;
    runtimeState.output = Number(btn.dataset.runtimeOutput);
    syncRuntimeFields();
  });
}

$("runtime-top-k-dec")?.addEventListener("click", () => {
  runtimeState.top_k = Math.max(1, runtimeState.top_k - 1);
  syncRuntimeFields();
});
$("runtime-top-k-inc")?.addEventListener("click", () => {
  runtimeState.top_k = Math.min(16, runtimeState.top_k + 1);
  syncRuntimeFields();
});
$("runtime-top-k")?.addEventListener("change", (event) => {
  const parsed = Number.parseInt(event.target.value, 10);
  runtimeState.top_k = Number.isFinite(parsed) ? Math.min(16, Math.max(1, parsed)) : 4;
  syncRuntimeFields();
});

for (const btn of document.querySelectorAll("#runtime-evidence-group [data-runtime-evidence]")) {
  btn.addEventListener("click", () => {
    runtimeState.evidence_ratio = Number(btn.dataset.runtimeEvidence);
    syncRuntimeFields();
  });
}

for (const btn of document.querySelectorAll("#runtime-temperature-group [data-runtime-temp]")) {
  btn.addEventListener("click", () => {
    runtimeState.temperature = Number(btn.dataset.runtimeTemp);
    syncRuntimeFields();
  });
}

$("rebuild-index-btn")?.addEventListener("click", async () => {
  const btn = $("rebuild-index-btn");
  const status = $("runtime-index-status");
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  if (status) {
    status.classList.remove("is-error");
    status.textContent = english() ? "Rebuilding semantic chunks and clearing vector cache…" : "正在重建語意切塊並清理向量快取…";
  }
  try {
    const res = await post("/api/index/rebuild", {});
    runtimeCapabilities.index = {
      documents: res.documents,
      chunks: res.chunks,
      cached_vectors: res.cached_vectors,
      chunker_version: res.chunker_version,
    };
    renderRuntimeIndexStats();
    if (status) {
      status.textContent = english()
        ? `Rebuilt ${res.chunks.toLocaleString("en-US")} chunks across ${res.documents} documents. Vector cache refreshed.`
        : `已完成重建：共 ${res.documents} 份教材、${res.chunks.toLocaleString("en-US")} 個語意切塊，向量快取已重置。`;
    }
  } catch (error) {
    if (status) {
      status.classList.add("is-error");
      status.textContent = friendlyError(error, "重建索引失敗，請稍後再試。");
    }
  } finally {
    btn.disabled = false;
  }
});

async function detectModels(preserveSelection = false) {
  const seq = ++detectRequestSeq;
  userPickedDraftDuringDetect = false;
  const status = $("settings-status");
  const refreshBtn = $("refresh-models");
  if (refreshBtn) refreshBtn.disabled = true;
  status.textContent = tr("正在偵測模型引擎…");

  const initialProvider = preserveSelection ? state.draftProvider : state.provider;
  const initialModel = preserveSelection ? getSelectedModelValue() : state.modelName;

  try {
    const data = await get(preserveSelection ? "/api/engines?refresh=1" : "/api/engines");
    if (seq !== detectRequestSeq) return;
    state.engines = Array.isArray(data?.engines) ? data.engines : [];
    const activeEng = findEngine(state.provider);
    state.modelOnline = Boolean(activeEng?.available);
    renderModelBadge();

    const keepDraft = preserveSelection || userPickedDraftDuringDetect;
    const prevProvider = keepDraft ? state.draftProvider : initialProvider;
    const prevModel = keepDraft ? getSelectedModelValue() : initialModel;

    const targetProvider = findEngine(prevProvider) ? prevProvider : (state.engines[0]?.id || "ollama");
    const targetEng = findEngine(targetProvider);
    state.draftProvider = targetProvider;
    state.draftGroup = targetEng?.group || "local";

    for (const tab of document.querySelectorAll(".engine-group-tab")) {
      tab.setAttribute("aria-selected", String(tab.dataset.engineGroup === state.draftGroup));
    }
    renderEngineProviderGrid();
    populateModelsForProvider(targetProvider, prevModel);
    refreshRuntimeLimit();
    status.textContent = "";
  } catch (error) {
    if (seq !== detectRequestSeq) return;
    state.modelOnline = false;
    renderModelBadge();
    status.textContent = friendlyError(error, "目前無法偵測模型引擎狀態，請稍後再試。");
  } finally {
    if (seq === detectRequestSeq && refreshBtn) refreshBtn.disabled = false;
  }
}

for (const tab of document.querySelectorAll(".engine-group-tab")) {
  tab.addEventListener("click", () => {
    userPickedDraftDuringDetect = true;
    const nextGroup = tab.dataset.engineGroup;
    setEngineGroupTab(nextGroup);
    const groupEngines = (state.engines || []).filter(e => e.group === nextGroup);
    if (groupEngines.length && !groupEngines.some(e => e.id === state.draftProvider)) {
      const preferred = groupEngines.find(e => e.available) || groupEngines[0];
      selectEngineProvider(preferred.id);
    }
  });
}

$("model")?.addEventListener("change", () => {
  syncCustomModelField();
  syncCliOptions();
  syncAllCustomSelects();
  refreshRuntimeLimit();
});
$("custom-model").addEventListener("input", () => {
  syncModelReliability();
  syncCliOptions();
  syncAllCustomSelects();
  refreshRuntimeLimit();
});
$("cli-options").addEventListener("change", () => {
  draftCliOptions[state.draftProvider] = readDraftCliOptions();
});

$("load-provider-models").addEventListener("click", async () => {
  const btn = $("load-provider-models");
  const provider = state.draftProvider;
  const status = $("settings-status");
  btn.disabled = true;
  status.textContent = tr("正在取得模型清單…");
  try {
    const { models, model_capabilities } = await post("/api/engines/models", { provider, api_key: draftCloudKey(provider) });
    if (provider !== state.draftProvider || !$("settings-dialog").open) return;
    if (!models.length) throw Error(tr("無法取得模型清單。"));
    const engine = findEngine(provider);
    const current = getSelectedModelValue();
    engine.models = models;
    engine.model_capabilities = model_capabilities;
    populateModelsForProvider(provider, provider === "antigravity-cli" || models.includes(current) ? current : models[0]);
    status.textContent = english() ? `Loaded ${models.length} models.` : `已取得 ${models.length} 個模型。`;
  } catch (error) {
    if (provider === state.draftProvider) status.textContent = friendlyError(error, "無法取得模型清單。");
  } finally {
    btn.disabled = false;
  }
});

$("test-engine")?.addEventListener("click", async () => {
  const btn = $("test-engine");
  const status = $("settings-status");
  const provider = state.draftProvider || state.provider;
  const model = getSelectedModelValue();
  const cliOptions = readDraftCliOptions();
  if (!model) {
    status.textContent = english() ? "Please select or enter a model name first." : "請先選擇或輸入模型名稱。";
    return;
  }
  btn.disabled = true;
  status.textContent = english()
    ? `Testing ${providerDisplayName(provider)} (${model})…`
    : `正在測試 ${providerDisplayName(provider)}（${model}）連線…`;
  try {
    const res = await post("/api/engines/test", { provider, model, api_key: draftCloudKey(provider), cli_options: cliOptions });
    if (provider !== state.draftProvider || model !== getSelectedModelValue()) return;
    const secs = typeof res.latency_ms === "number" ? (res.latency_ms / 1000).toFixed(2) : "0";
    status.textContent = english()
      ? `Connected to ${providerDisplayName(provider)} (${model}) in ${secs}s.`
      : `連線成功！${providerDisplayName(provider)}（${model}）回應耗時 ${secs} 秒。`;
  } catch (error) {
    if (provider === state.draftProvider && model === getSelectedModelValue()) {
      status.textContent = friendlyError(error, "連線測試未通過，請確認引擎服務與設定。");
    }
  } finally {
    btn.disabled = false;
  }
});

$("test-mineru")?.addEventListener("click", async () => {
  const btn = $("test-mineru");
  const status = $("mineru-status");
  const urlVal = ($("mineru-url")?.value || "").trim();
  if (!btn || !status) return;
  btn.disabled = true;
  status.classList.remove("is-error", "is-ok");
  status.textContent = english() ? "Testing local MinerU connection…" : "正在測試本機 MinerU 連線…";
  try {
    const res = await post("/api/mineru/test", { mineru_url: urlVal });
    const secs = typeof res.latency_ms === "number" ? (res.latency_ms / 1000).toFixed(2) : "0";
    status.classList.add("is-ok");
    status.textContent = english()
      ? `Connected to MinerU (${res.url} · ${res.api_mode}) in ${secs}s.`
      : `連線成功！MinerU 服務就緒（${res.url} · ${res.api_mode} · ${secs} 秒）。`;
  } catch (error) {
    status.classList.add("is-error");
    status.textContent = friendlyError(
      error,
      "無法連線至本機 MinerU，請確認服務已啟動且位址為本機 HTTP 位址。"
    );
  } finally {
    btn.disabled = false;
  }
});

function openSettings(options = {}) {
  draftCliOptions = { ...savedCliOptions };
  if ($("mineru-settings-section")) {
    $("mineru-settings-section").open = Boolean(options && options.focusMineru);
  }
  $("runtime-settings").open = false;
  const idxStatus = $("runtime-index-status");
  if (idxStatus) {
    idxStatus.textContent = "";
    idxStatus.classList.remove("is-error");
  }
  if ($("mineru-url")) {
    $("mineru-url").value = state.mineruUrl || "";
    $("mineru-url").placeholder = state.defaultMineruUrl || "http://127.0.0.1:8000";
  }
  const mineruStatus = $("mineru-status");
  if (mineruStatus) {
    mineruStatus.textContent = "";
    mineruStatus.classList.remove("is-error", "is-ok");
  }
  $("settings-dialog").showModal();
  if (options && options.focusMineru) {
    $("mineru-settings-section")?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => $("mineru-url")?.focus(), 40);
  }
  detectModels(false);
  refreshRuntimeLimit();
}
window.openSettings = openSettings;
$("settings-open").addEventListener("click", () => openSettings());
$("settings-dialog").addEventListener("close", () => { $("cloud-key").value = ""; });
$("model-status-badge")?.addEventListener("click", () => openSettings());
$("model-setup-settings").addEventListener("click", () => openSettings());
$("model-setup-recheck").addEventListener("click", async () => {
  await checkModelStatus();
  if (!$("model-setup").hidden) $("model-setup-recheck").focus();
});
$("model-setup-copy").addEventListener("click", async event => {
  const copy = event.currentTarget;
  if (!await copyPlainText($("model-setup-command").textContent)) return;
  copy.textContent = tr("已複製");
  window.setTimeout(() => { copy.textContent = tr("複製指令"); }, 1600);
});
$("refresh-models").onclick = () => detectModels(true);

bindForm("settings-form", async () => {
  const mode = $("preferred-mode").value;
  const provider = state.draftProvider || state.provider || "ollama";
  const model = getSelectedModelValue();
  if (!model) {
    throw Error(english() ? "Please enter a valid model name." : "請選擇或輸入有效的模型名稱。");
  }
  const saved = await parseJson(await api("/api/settings", {
    method: "PUT",
    ...json({
      mode,
      provider,
      model,
      api_key: draftCloudKey(provider),
      cli_options: readDraftCliOptions(),
      retriever: $("retriever").value,
      language: $("response-language").value,
      show_learning_card: $("show-learning-card").checked,
      mineru_url: ($("mineru-url")?.value || "").trim(),
      runtime: {
        mode: runtimeState.mode,
        context: runtimeState.context,
        output: runtimeState.output,
        top_k: runtimeState.top_k,
        temperature: runtimeState.temperature,
        evidence_ratio: runtimeState.evidence_ratio,
      }
    })
  }), "/api/settings");
  state.provider = provider;
  state.modelName = model;
  state.mineruUrl = saved.mineru_url || "";
  state.defaultMineruUrl = saved.default_mineru_url || state.defaultMineruUrl;
  state.effectiveMineruUrl = saved.effective_mineru_url || state.defaultMineruUrl;
  savedCliOptions = saved.cli_options || {};
  state.showLearningCard = saved.show_learning_card !== false;
  showTurns();
  $("mode").value = mode;
  $("settings-dialog").close();
  checkModelStatus();
}, "settings-status", "無法儲存設定，請稍後再試。");
let recordsDeleteConfirmTimer = 0;

function resetRecordsDeleteConfirm() {
  window.clearTimeout(recordsDeleteConfirmTimer);
  const btn = $("records-delete");
  if (!btn) return;
  if (btn.dataset.confirm) $("records-status").textContent = "";
  btn.dataset.confirm = "";
  btn.classList.remove("is-confirming");
  btn.textContent = tr("批量刪除");
}

function selectedRecordItems() {
  const selection = { conversations: [], records: [] };
  for (const b of $("record-list").querySelectorAll("input[type='checkbox']:checked")) {
    selection[b.dataset.kind].push(b.value);
  }
  return selection;
}

let recordPreviewRequest = 0;
let recordsBusy = false;
const recordsMedia = matchMedia("(max-width: 620px)");

function updateRecordSelectionUI() {
  resetRecordsDeleteConfirm();
  const boxes = [...$("record-list").querySelectorAll("input[type='checkbox']")];
  const checkedCount = boxes.filter(b => b.checked).length;
  const selectAll = $("record-select-all");
  selectAll.disabled = !boxes.length || recordsBusy;
  selectAll.checked = boxes.length > 0 && checkedCount === boxes.length;
  selectAll.indeterminate = checkedCount > 0 && checkedCount < boxes.length;
  $("record-selected-count").textContent = english() ? `${checkedCount} selected` : `已選 ${checkedCount} 筆`;
  $("records-delete").disabled = !checkedCount || recordsBusy;
  $("records-export-btn").disabled = !checkedCount || recordsBusy;
}

function recordDate(created) {
  if (!created) return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(created) ? created.replace(" ", "T") + "Z" : created;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const locale = english() ? "en" : "zh-TW";
  return { iso: date.toISOString(), label: new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "short",
  }).format(date), compact: new Intl.DateTimeFormat(locale, {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date) };
}

// Time of one logged turn; older turns may have none.
function turnLogLine(turn) {
  const date = recordDate(turn.created_at);
  const line = element("p", undefined, "turn-log");
  if (date) {
    const time = element("time", date.label);
    time.dateTime = date.iso;
    line.append(time);
  } else line.append(element("span", tr("時間未記錄")));
  return line;
}

function showRecordMessage(text) {
  $("record-view").replaceChildren(element("p", text, "record-view-message"));
}

function clearRecordPreview() {
  recordPreviewRequest++;
  $("records-dialog").querySelector(".records-grid").dataset.view = "list";
  $("record-preview-head").hidden = true;
  $("record-preview-title").textContent = tr("對話預覽");
  showRecordMessage(tr("點擊左側任一對話即可預覽完整問答"));
}

function previewMessage(role, html, text, kind) {
  const message = element("section", undefined, `record-message record-message-${kind}`);
  const body = element("div", undefined, "record-message-body");
  if (typeof html === "string") body.innerHTML = html;
  else body.textContent = text || "";
  message.append(element("h4", role), body);
  return message;
}

async function previewRecord(item, kind, trigger) {
  const request = ++recordPreviewRequest;
  for (const old of $("record-list").querySelectorAll("[aria-current]")) old.removeAttribute("aria-current");
  trigger.setAttribute("aria-current", "true");
  $("records-dialog").querySelector(".records-grid").dataset.view = "preview";
  $("record-preview-head").hidden = false;
  $("record-preview-title").textContent = item.title || item.name;
  const date = recordDate(item.created);
  const time = $("record-preview-time");
  time.hidden = !date;
  time.dateTime = date?.iso || "";
  time.textContent = date?.label || "";
  if (recordsMedia.matches) $("record-back").focus();
  showRecordMessage(tr("正在載入對話…"));
  const view = $("record-view");
  view.scrollTop = 0;
  try {
    const result = await get(`/api/${kind}/${encodeURIComponent(item.id)}`);
    if (request !== recordPreviewRequest) return;
    if (kind === "records") {
      view.replaceChildren(previewMessage(tr("匯入紀錄"), result.html, result.content, "tutor"));
    } else if (result.length) {
      view.replaceChildren(...result.flatMap(turn => [
        previewMessage(tr("你"), turn.question_html, turn.question, "you"),
        ...(turn.image?.id ? [createTurnImage(turn.image)] : []),
        previewMessage(tr("BIIBO 助教"), turn.html, turn.answer, "tutor"),
        turnLogLine(turn),
      ]));
    } else {
      showRecordMessage(tr("這筆對話尚無問答。"));
    }
    math(view);
  } catch (error) {
    if (request === recordPreviewRequest) showRecordMessage(friendlyError(error, tr("無法載入對話預覽。")));
  }
}

$("record-back").addEventListener("click", () => {
  $("records-dialog").querySelector(".records-grid").dataset.view = "list";
  $("record-list").querySelector('[aria-current="true"]')?.focus();
});
$("records-dialog").addEventListener("close", clearRecordPreview);

async function listRecords() {
  const list = $("record-list");
  state.records = await get("/api/records");
  await refreshChats();
  $("records-status").textContent = "";
  list.replaceChildren();
  clearRecordPreview();
  const items = [[state.chats, "conversations"], [state.records, "records"]];
  for (const [rows, kind] of items) for (const item of rows) {
    const title = item.name || item.title;
    const box = element("input");
    box.type = "checkbox";
    box.dataset.kind = kind;
    box.value = item.id;
    box.setAttribute("aria-label", `${tr("選取對話")} · ${title}`);
    box.addEventListener("change", updateRecordSelectionUI);
    const trigger = element("button", undefined, "record-item-preview");
    trigger.type = "button";
    const text = element("span", undefined, "record-item-text");
    const titleLine = element("span", title, "record-item-title");
    titleLine.title = title;
    text.append(titleLine);
    const source = kind === "records" ? tr("匯入紀錄") : item.source_name || tr("未指定教材");
    const turns = kind === "conversations" ? (english() ? `${item.turn_count} turns` : `${item.turn_count} 則`) : "";
    const date = recordDate(item.created);
    const metaLine = element("span", undefined, "record-item-meta");
    metaLine.title = [source, date?.label, turns].filter(Boolean).join(" · ");
    metaLine.append(element("span", source, "record-item-source"));
    const details = [date?.compact, turns].filter(Boolean).join(" · ");
    if (details) metaLine.append(element("span", "· " + details, "record-item-detail"));
    text.append(metaLine);
    trigger.append(text);
    trigger.addEventListener("click", () => previewRecord(item, kind, trigger));
    const line = element("div", undefined, "record-item-row");
    line.append(box, trigger);
    list.append(line);
  }
  if (!list.childElementCount) list.append(element("p", tr("目前沒有對話紀錄。"), "record-view-message"));
  updateRecordSelectionUI();
}
$("record-select-all")?.addEventListener("change", () => {
  const checked = $("record-select-all").checked;
  for (const box of $("record-list").querySelectorAll("input[type='checkbox']")) {
    box.checked = checked;
  }
  updateRecordSelectionUI();
});
$("records-open").addEventListener("click", async () => {
  try { await listRecords(); $("records-dialog").showModal(); } catch (error) { report(error); }
});
$("records-delete")?.addEventListener("click", async () => {
  const btn = $("records-delete");
  const selection = selectedRecordItems();
  const count = selection.conversations.length + selection.records.length;
  if (!count) {
    $("records-status").textContent = tr("請勾選至少一筆對話。");
    return;
  }
  if (btn.dataset.confirm !== "1") {
    btn.dataset.confirm = "1";
    btn.classList.add("is-confirming");
    btn.textContent = english() ? `Confirm delete (${count})` : `確認刪除 (${count})`;
    $("records-status").textContent = english() ? "Click again to permanently delete selected items." : "再次點擊確認按鈕即可刪除所選對話。";
    recordsDeleteConfirmTimer = window.setTimeout(resetRecordsDeleteConfirm, 4000);
    return;
  }
  resetRecordsDeleteConfirm();
  recordsBusy = true;
  updateRecordSelectionUI();
  try {
    const activeDeleted = state.conversation && selection.conversations.includes(state.conversation);
    const res = await post("/api/records/delete", selection);
    const removed = (res?.deleted?.conversations || 0) + (res?.deleted?.records || 0);
    if (activeDeleted) {
      state.conversation = "";
      state.turns = [];
      setSelection("");
      showTurns();
    }
    await listRecords();
    $("records-status").textContent = english() ? `Deleted ${removed} item(s).` : `已刪除 ${removed} 筆對話。`;
  } catch (error) {
    $("records-status").textContent = friendlyError(error, "無法刪除所選對話，請稍後再試。");
  } finally {
    recordsBusy = false;
    updateRecordSelectionUI();
  }
});
$("records-export").addEventListener("submit", async event => {
  event.preventDefault();
  const selection = { ...selectedRecordItems(), format: $("format").value };
  if (recordsBusy || (!selection.conversations.length && !selection.records.length)) return;
  recordsBusy = true;
  updateRecordSelectionUI();
  $("records-status").textContent = "";
  try {
    const response = await api("/api/records/export", { method: "POST", ...json(selection) });
    const url = URL.createObjectURL(await response.blob());
    const link = element("a");
    link.download = "aita-records." + selection.format;
    link.href = url;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    $("records-status").textContent = friendlyError(error, "無法匯出互動紀錄，請稍後再試。");
  } finally {
    recordsBusy = false;
    updateRecordSelectionUI();
  }
});
document.addEventListener("aita-language", () => {
  renderEmbeddingModel();
  refreshJobs().catch(report);
  refreshChats().catch(report);
  showTurns();
  renderModelBadge();
  updateMaterialFileLabel();
  if ($("settings-dialog").open) {
    renderEngineProviderGrid();
    populateModelsForProvider(state.draftProvider, getSelectedModelValue());
    syncRuntimeFields();
  }
  if ($("records-dialog").open) listRecords().catch(report);
  syncAllCustomSelects();
});
renderPromptChips();
renderModelBadge();

const customSelectSyncers = [];
let openSelectCloser = null;

function syncAllCustomSelects() {
  for (let i = customSelectSyncers.length - 1; i >= 0; i--) {
    const entry = customSelectSyncers[i];
    if (!entry.select.isConnected) {
      entry.observer?.disconnect();
      customSelectSyncers.splice(i, 1);
      continue;
    }
    entry.sync();
  }
}

function enhanceBrandSelect(select) {
  if (!select || select.dataset.biiboEnhanced) return;
  select.dataset.biiboEnhanced = "1";

  const wrap = element("div", undefined, "biibo-select");
  const trigger = element("button", undefined, "biibo-select-trigger");
  trigger.type = "button";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  const labelSpan = element("span", undefined, "biibo-select-label");
  const caret = element("span", undefined, "biibo-select-caret");
  caret.setAttribute("aria-hidden", "true");
  trigger.append(labelSpan, caret);

  const menu = element("div", undefined, "biibo-select-menu");
  menu.setAttribute("role", "listbox");
  menu.hidden = true;

  select.parentNode.insertBefore(wrap, select);
  wrap.append(select, trigger, menu);
  select.classList.add("biibo-native-select");
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");

  const close = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    wrap.classList.remove("is-open", "drop-up");
    trigger.setAttribute("aria-expanded", "false");
    if (openSelectCloser === close) openSelectCloser = null;
  };

  const sync = () => {
    const selected = select.options[select.selectedIndex] || select.options[0];
    labelSpan.replaceChildren();
    if (selected?.dataset?.dot) {
      const dot = element("span", undefined, "biibo-option-dot");
      dot.style.backgroundColor = selected.dataset.dot;
      dot.setAttribute("aria-hidden", "true");
      labelSpan.append(dot);
    }
    labelSpan.append(document.createTextNode(selected ? selected.textContent : ""));
    trigger.disabled = select.disabled;
    const ariaLabel = select.getAttribute("aria-label");
    if (ariaLabel) trigger.setAttribute("aria-label", ariaLabel);

    menu.replaceChildren();
    let group = null;
    let groupBox = null;
    for (let i = 0; i < select.options.length; i++) {
      const opt = select.options[i];
      const parent = opt.parentElement.tagName === "OPTGROUP" ? opt.parentElement : null;
      if (parent !== group) {
        group = parent;
        groupBox = null;
        if (parent) {
          groupBox = element("div", undefined, "biibo-select-group");
          groupBox.setAttribute("role", "group");
          groupBox.setAttribute("aria-label", parent.label);
          const heading = element("span", parent.label, "biibo-select-group-label");
          heading.setAttribute("aria-hidden", "true");
          groupBox.append(heading);
          menu.append(groupBox);
        }
      }
      const item = element("button", undefined, "biibo-select-option");
      item.type = "button";
      item.setAttribute("role", "option");
      const isSelected = i === select.selectedIndex;
      item.setAttribute("aria-selected", String(isSelected));
      item.disabled = opt.disabled;
      const textWrap = element("span", undefined, "biibo-option-text");
      if (opt.dataset?.dot) {
        const dot = element("span", undefined, "biibo-option-dot");
        dot.style.backgroundColor = opt.dataset.dot;
        dot.setAttribute("aria-hidden", "true");
        textWrap.append(dot);
      }
      textWrap.append(document.createTextNode(opt.textContent || ""));
      const check = element("span", isSelected ? "✓" : "", "biibo-option-check");
      check.setAttribute("aria-hidden", "true");
      item.append(textWrap, check);
      item.addEventListener("click", () => {
        const changed = select.selectedIndex !== i;
        valueDesc.set.call(select, opt.value);
        sync();
        close();
        trigger.focus();
        if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      (groupBox || menu).append(item);
    }
  };

  const open = () => {
    if (trigger.disabled) return;
    if (openSelectCloser && openSelectCloser !== close) openSelectCloser();
    sync();
    menu.hidden = false;
    wrap.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const needed = Math.min(240, menu.scrollHeight + 12);
    // data-drop="up" pins the menu above, for selects at the bottom of a clipped dialog.
    wrap.classList.toggle("drop-up", select.dataset.drop === "up" || (spaceBelow < needed && spaceAbove > spaceBelow));
    openSelectCloser = close;
    const active = menu.querySelector('[aria-selected="true"]') || menu.firstElementChild;
    active?.scrollIntoView({ block: "nearest" });
  };

  trigger.addEventListener("click", () => (menu.hidden ? open() : close()));
  trigger.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (menu.hidden) { open(); return; }
      const opts = [...menu.querySelectorAll(".biibo-select-option:not(:disabled)")];
      const cur = opts.findIndex(o => o.getAttribute("aria-selected") === "true");
      const next = e.key === "ArrowDown" ? Math.min(opts.length - 1, cur + 1) : Math.max(0, cur - 1);
      opts[next]?.focus();
    } else if (e.key === "Escape") {
      close();
    }
  });
  menu.addEventListener("keydown", e => {
    const opts = [...menu.querySelectorAll(".biibo-select-option:not(:disabled)")];
    const idx = opts.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); opts[Math.min(opts.length - 1, idx + 1)]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); opts[Math.max(0, idx - 1)]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); opts[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); opts[opts.length - 1]?.focus(); }
    else if (e.key === "Escape") { e.preventDefault(); close(); trigger.focus(); }
  });

  const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  const idxDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex");
  Object.defineProperty(select, "value", {
    configurable: true,
    get() { return valueDesc.get.call(this); },
    set(v) { valueDesc.set.call(this, v); sync(); }
  });
  Object.defineProperty(select, "selectedIndex", {
    configurable: true,
    get() { return idxDesc.get.call(this); },
    set(v) { idxDesc.set.call(this, v); sync(); }
  });

  const observer = new MutationObserver(sync);
  observer.observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["disabled", "aria-label", "data-dot"] });
  select.addEventListener("change", sync);
  select.addEventListener("focus", () => trigger.focus());
  select.form?.addEventListener("reset", () => queueMicrotask(sync));
  customSelectSyncers.push({ select, sync, observer });
  sync();
}

window.enhanceBrandSelect = enhanceBrandSelect;

document.addEventListener("pointerdown", e => {
  if (openSelectCloser && !e.target.closest(".biibo-select")) openSelectCloser();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && openSelectCloser) openSelectCloser();
});

for (const select of document.querySelectorAll("select")) enhanceBrandSelect(select);
