"use strict";

(() => {
  // ============================================================
  // State
  // ============================================================
  let coursePlan = null;
  let courses = [];
  let coursePlanningReady = false;
  const startupParams = new URLSearchParams(location.search);
  const startupCourseParam = startupParams.get("course") || "";
  let pendingPreviewWeek = Number(startupParams.get("previewWeek") || 0) || 0;
  let pendingUploadWeek = Number(startupParams.get("uploadWeek") || 0) || 0;
  let pendingImportAction = startupParams.get("import") === "1";
  let pendingNewProject = startupParams.get("newProject") === "1";
  let selectedCourse = startupCourseParam || readLocal("biibo-active-course", "");
  window.getActiveCoursePlan = () => coursePlan;
  let courseRequest = 0;
  let syllabusTarget = null;
  let syllabusOpenState = readLocal("biibo-syllabus-open", true);
  let activePreviewWeek = null;
  let archivePending = false;
  let archiveStatus = "";
  let pastedSyllabusImage = null;
  let syllabusPreviewUrl = "";
  let syllabusRequest = 0;
  let syllabusStageTimer = 0;
  let syllabusTextFallbackMode = false;

  let draftScope = "page";
  let draftViewMode = "rendered";
  let currentDraft = null;
  let draftBusy = false;

  const quizState = {
    docId: "",
    docName: "",
    scope: "page",
    count: 3,
    tab: "setup",
    questions: [],
    sessionId: "",
    index: 0,
    answers: [],
    hintsShown: [],
    paused: false,
    generatingDocId: "",
    submittingSessionId: "",
    result: null
  };
  let quizGenSeq = 0;

  // ============================================================
  // Helpers
  // ============================================================
  function activeReadableDoc() {
    const doc = window.reader?.doc;
    if (!doc) return null;
    if (doc.kind === "personal" && doc.original_id) {
      return state.documents.find(d => d.id === doc.original_id) || doc;
    }
    return doc;
  }

  function currentPdfPage() {
    const r = window.reader;
    if (r?.doc?.kind === "pdf" && !r.unmapped && Number.isInteger(r.page) && r.page >= 1) {
      return r.page;
    }
    return null;
  }

  function syncContextLabels() {
    const doc = activeReadableDoc();
    const page = currentPdfPage();
    const isPdf = doc?.kind === "pdf";

    const draftPageBtn = $("draft-scope-page");
    if (draftPageBtn) {
      draftPageBtn.textContent = page
        ? (english() ? `Current page (P.${page})` : `目前頁面 (P.${page})`)
        : tr("目前頁面");
      draftPageBtn.disabled = !isPdf;
      if (!isPdf && draftScope === "page") setDraftScope("full");
    }

    const quizPageBtn = $("quiz-scope-page");
    if (quizPageBtn) {
      quizPageBtn.textContent = page
        ? (english() ? `Current page (P.${page})` : `目前頁面 (P.${page})`)
        : tr("目前頁面");
      quizPageBtn.disabled = !isPdf;
      if (!isPdf && quizState.scope === "page") setQuizScope("full");
    }

    const quizFullBtn = $("quiz-scope-full");
    if (quizFullBtn) {
      quizFullBtn.textContent = isPdf ? tr("整份 PDF") : tr("整份教材");
    }
  }

  window.onReaderContextChange = () => {
    syncContextLabels();
  };

  function isSyllabusImageFile(file) {
    if (!file) return false;
    return (file.type && file.type.startsWith("image/")) || /\.(png|jpe?g|webp|gif)$/i.test(file.name || "");
  }

  function formatByteSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function extensionForImageMime(mime) {
    const m = String(mime || "").toLowerCase();
    if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
    if (m.includes("webp")) return ".webp";
    if (m.includes("gif")) return ".gif";
    return ".png";
  }

  function revokeSyllabusPreviewUrl() {
    if (syllabusPreviewUrl) {
      URL.revokeObjectURL(syllabusPreviewUrl);
      syllabusPreviewUrl = "";
    }
  }

  function hideSyllabusOcrFallback() {
    syllabusTextFallbackMode = false;
    const box = $("syllabus-ocr-fallback");
    const msg = $("syllabus-ocr-fallback-msg");
    if (box) box.hidden = true;
    if (msg) msg.textContent = "";
    $("syllabus-text")?.classList.remove("is-fallback-highlight");
  }

  function showSyllabusOcrFallback(mineruUrlText, reason = "mineru") {
    const box = $("syllabus-ocr-fallback");
    const msg = $("syllabus-ocr-fallback-msg");
    const endpoint = mineruUrlText || state.effectiveMineruUrl || "http://127.0.0.1:8000";
    if (msg) {
      if (reason === "pdf") {
        msg.textContent = english()
          ? `This PDF has no extractable text (scanned PDFs need local MinerU at ${endpoint}). Paste plain-text syllabus below to continue, or adjust MinerU in Settings.`
          : `這份 PDF 無法擷取純文字（掃描檔需本機 MinerU：${endpoint}）。你可直接改用純文字繼續，或前往設定 MinerU。`;
      } else {
        msg.textContent = english()
          ? `Local MinerU (${endpoint}) is not running or unreachable for image OCR. You can paste the syllabus text below to continue, or configure MinerU in Settings.`
          : `目前未偵測到或無法連線本機 MinerU（${endpoint}），無法執行圖片 OCR。建議直接於下方貼上純文字課綱繼續，或前往設定 MinerU。`;
      }
    }
    if (box) box.hidden = false;
    $("syllabus-text")?.classList.add("is-fallback-highlight");
  }

  function clearSyllabusImagePreview(clearFileInput = false) {
    revokeSyllabusPreviewUrl();
    pastedSyllabusImage = null;
    hideSyllabusOcrFallback();
    if (clearFileInput && $("syllabus-file")) {
      $("syllabus-file").value = "";
    }
    const wrap = $("syllabus-image-preview");
    const img = $("syllabus-preview-img");
    if (img) img.removeAttribute("src");
    if (wrap) wrap.hidden = true;
    updateSyllabusFileLabel();
  }

  function showSyllabusImagePreview(file, sourceKind) {
    revokeSyllabusPreviewUrl();
    hideSyllabusOcrFallback();
    syllabusPreviewUrl = URL.createObjectURL(file);
    const wrap = $("syllabus-image-preview");
    const img = $("syllabus-preview-img");
    const nameEl = $("syllabus-preview-name");
    const metaEl = $("syllabus-preview-meta");
    if (img) img.src = syllabusPreviewUrl;
    if (nameEl) {
      nameEl.textContent = sourceKind === "clipboard"
        ? (english() ? `Clipboard image · ${file.name}` : `剪貼簿截圖 · ${file.name}`)
        : file.name;
    }
    if (metaEl) {
      const size = formatByteSize(file.size);
      metaEl.textContent = english()
        ? `${size ? `${size} · ` : ""}Uses local MinerU OCR (or paste plain text below if MinerU is offline)`
        : `${size ? `${size} · ` : ""}圖片將以本機 MinerU OCR 辨識（未啟用時可改貼純文字）`;
    }
    if (wrap) wrap.hidden = false;
  }

  function attachClipboardImage(blobOrFile) {
    if (!blobOrFile) return false;
    cancelSyllabusPending();
    const ext = extensionForImageMime(blobOrFile.type);
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
    const name = blobOrFile.name && /\.(png|jpe?g|webp|gif)$/i.test(blobOrFile.name)
      ? blobOrFile.name
      : `clipboard-syllabus-${stamp}${ext}`;
    const file = new File([blobOrFile], name, { type: blobOrFile.type || "image/png" });
    if ($("syllabus-file")) $("syllabus-file").value = "";
    pastedSyllabusImage = file;
    showSyllabusImagePreview(file, "clipboard");
    updateSyllabusFileLabel();
    $("syllabus-status").textContent = english()
      ? "Clipboard image attached. Click Start AI planning to organize your course."
      : "已貼上剪貼簿圖片，點擊「開始 AI 規劃」即可由 BIIBO 自動規劃課程。";
    return true;
  }

  // ============================================================
  // Feature 1: Syllabus Upload, Weekly Cards, Gaps & Preview Handoff
  // ============================================================
  function getWeekCardVisual(week) {
    const weekType = week.week_type || "lecture";
    const count = Number(week.material_count || 0);
    if (weekType === "holiday") {
      return {
        cardClass: "week-card is-holiday",
        statusClass: "week-card-status is-holiday",
        statusText: english() ? "Holiday" : "放假"
      };
    }
    if (weekType === "exam") {
      if (count > 0) {
        return {
          cardClass: "week-card is-ready",
          statusClass: "week-card-status is-ready",
          statusText: english() ? `${count} file${count > 1 ? "s" : ""}` : `${count} 份資料`
        };
      }
      return {
        cardClass: "week-card is-exam",
        statusClass: "week-card-status is-exam",
        statusText: english() ? "Exam · Review plan" : "考試週 · 考前複習"
      };
    }
    if (weekType === "activity") {
      if (count > 0) {
        return {
          cardClass: "week-card is-ready",
          statusClass: "week-card-status is-ready",
          statusText: english() ? `${count} file${count > 1 ? "s" : ""}` : `${count} 份資料`
        };
      }
      return {
        cardClass: "week-card is-activity",
        statusClass: "week-card-status is-activity",
        statusText: english() ? "Activity · Checklist" : "活動週 · 準備清單"
      };
    }
    if (week.has_gap) {
      return {
        cardClass: "week-card is-gap",
        statusClass: "week-card-status is-gap",
        statusText: english() ? "Missing slides · Preview" : "尚缺講義 · 點擊預習"
      };
    }
    return {
      cardClass: "week-card is-ready",
      statusClass: "week-card-status is-ready",
      statusText: english() ? `${count} slides` : `${count} 份講義`
    };
  }

  async function autoArchive() {
    if (archivePending || !coursePlan) return;
    const courseId = coursePlan.id || "";
    archivePending = true;
    archiveStatus = "";
    renderSyllabusPanel();
    try {
      const result = await post("/api/syllabus/auto-archive", { course_id: courseId });
      await refreshDocuments();
      if (selectedCourse !== courseId) return;
      coursePlan = result.plan;
      const moved = result.assignments.length;
      const remaining = result.remaining;
      archiveStatus = english() ? `Filed ${moved} materials.` : `已歸檔 ${moved} 份教材。`;
      if (remaining.length) {
        archiveStatus += english() ? ` Unclassified (${remaining.length}): ` : ` ${remaining.length} 份待確認：`;
        archiveStatus += remaining.join(english() ? ", " : "、");
      }
      if (!moved && !remaining.length && courses.length > 1) {
        archiveStatus = tr("先把教材移到這門課的教材分類，再執行歸檔。");
      }
    } catch (error) {
      if (selectedCourse === courseId) archiveStatus = friendlyError(error, tr("無法自動歸檔。"));
    } finally {
      archivePending = false;
      renderSyllabusPanel();
      if (selectedCourse === courseId) $("syllabus-archive")?.focus({ preventScroll: true });
    }
  }

  function nextProjectMilestone(plan) {
    const nowDt = new Date();
    const pad = n => String(n).padStart(2, "0");
    const today = `${nowDt.getFullYear()}-${pad(nowDt.getMonth() + 1)}-${pad(nowDt.getDate())}`;
    const items = [];
    for (const ex of plan?.exams || []) {
      const raw = String(ex.date || ex.title || "").normalize("NFKC");
      const m = raw.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
      const zh = !m ? raw.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/) : null;
      let iso = "";
      if (m) {
        iso = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
      } else if (zh) {
        iso = `${zh[1]}-${zh[2].padStart(2, "0")}-${zh[3].padStart(2, "0")}`;
      } else {
        const md = String(ex.date || "").normalize("NFKC").match(/(\d{1,2})[./-](\d{1,2})/);
        const zhShort = !md ? String(ex.date || "").normalize("NFKC").match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日?/) : null;
        if (md) {
          const y = nowDt.getFullYear();
          iso = `${y}-${md[1].padStart(2, "0")}-${md[2].padStart(2, "0")}`;
        } else if (zhShort) {
          const y = nowDt.getFullYear();
          iso = `${y}-${zhShort[1].padStart(2, "0")}-${zhShort[2].padStart(2, "0")}`;
        }
      }
      if (!iso) continue;
      const t1 = Date.parse(`${today}T00:00:00Z`);
      const t2 = Date.parse(`${iso}T00:00:00Z`);
      if (Number.isNaN(t2)) continue;
      const days = Math.round((t2 - t1) / 86_400_000);
      if (days >= 0) items.push({ title: ex.title, date: iso, days });
    }
    items.sort((a, b) => a.date.localeCompare(b.date));
    return items[0] || null;
  }

  function attachWorkspaceSummaryMenu(summary, titleEl, plan) {
    if (!summary || !titleEl || !plan) return;
    const isProject = plan.workspace_type === "project";
    titleEl.tabIndex = 0;
    titleEl.setAttribute("aria-haspopup", "menu");
    const openMenu = point => {
      closeKindAddMenu();
      const menu = element("div", undefined, "kind-add-menu");
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", plan.course_title);
      const rename = button(tr(isProject ? "重新命名專案" : "重新命名課程"), () => {
        closeKindAddMenu();
        if ($("edit-course-title")) {
          $("edit-course-title").textContent = tr(isProject ? "重新命名專案" : "重新命名課程");
        }
        if ($("edit-course-label")) {
          $("edit-course-label").textContent = tr(isProject ? "專案名稱" : "課程名稱");
        }
        $("edit-course-name").value = plan.course_title;
        $("edit-course-status").textContent = "";
        $("edit-course-dialog").showModal();
        $("edit-course-name").select();
      }, "kind-add-option");
      rename.setAttribute("role", "menuitem");
      menu.append(rename);

      if (plan.id) {
        const sep = element("div", undefined, "menu-separator");
        sep.setAttribute("role", "separator");
        const remove = button(tr(isProject ? "刪除專案" : "刪除課程"), async () => {
          closeKindAddMenu();
          const confirmed = await window.biiboConfirm?.({
            title: tr(isProject ? "移除專案規劃？" : "移除課程規劃？"),
            message: isProject
              ? (english()
                  ? `This will remove the project workspace “${plan.course_title}”. Uploaded materials, notes, and folders will be kept.`
                  : `將移除「${plan.course_title}」的專案規劃，已上傳的教材、筆記與資料夾皆會完整保留。`)
              : (english()
                  ? `This will remove the course plan for “${plan.course_title}”. Uploaded materials, notes, and folders will be kept.`
                  : `將移除「${plan.course_title}」的規劃，已上傳的教材、筆記與資料夾皆會完整保留。`),
            confirmLabel: tr("確定移除"),
            cancelLabel: tr("取消"),
            tone: "danger"
          });
          if (!confirmed) return;
          try {
            const endpoint = `/api/courses/${encodeURIComponent(plan.id)}`;
            await parseJson(await api(endpoint, { method: "DELETE" }), endpoint);
            hideWeekPreviewBanner();
            selectedCourse = "";
            await refreshDocuments();
            await refreshCoursePlan();
            if (typeof window.refreshCoursesView === "function") await window.refreshCoursesView();
            showBiiboToast(tr(isProject ? "已移除專案規劃" : "已移除課程規劃"), plan.course_title);
          } catch (error) {
            report(error);
          }
        }, "kind-add-option is-danger");
        remove.setAttribute("role", "menuitem");
        menu.append(sep, remove);
      }
      positionLibraryMenu(menu, titleEl, point);
    };
    summary.addEventListener("contextmenu", event => {
      event.preventDefault();
      openMenu({ x: event.clientX, y: event.clientY });
    });
    titleEl.addEventListener("keydown", event => {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        openMenu();
      }
    });
  }

  function renderProjectOverviewCard(panel, content) {
    panel.hidden = false;
    const stages = Array.isArray(coursePlan.stages) ? coursePlan.stages : [];
    const totalFiles = Number(coursePlan.total_materials_count ?? 0);
    const metaText = english()
      ? `Project · ${stages.length} categories · ${totalFiles} files`
      : `專案 · ${stages.length} 個分類 · ${totalFiles} 份資料`;

    const details = element("details", undefined, "syllabus-card-shell is-project");
    details.open = Boolean(syllabusOpenState);
    details.addEventListener("toggle", () => {
      syllabusOpenState = details.open;
      try { saveLocal("biibo-syllabus-open", syllabusOpenState); } catch { /* ignore */ }
    });

    const summary = element("summary", undefined, "syllabus-summary");
    const chevron = element("span", undefined, "kind-chevron");
    chevron.setAttribute("aria-hidden", "true");
    const titleWrap = element("span", undefined, "syllabus-summary-text");
    const stats = element("span", undefined, "syllabus-meta-row");
    const actions = element("span", undefined, "syllabus-header-actions");

    const editLink = element("a", tr("編輯"), "syllabus-header-action");
    editLink.href = `/courses?edit=${encodeURIComponent(coursePlan.id)}`;
    editLink.addEventListener("click", event => event.stopPropagation());
    actions.append(editLink);

    if (coursePlan.root_folder_id) {
      const importBtn = element("button", tr("匯入"), "syllabus-header-action");
      importBtn.type = "button";
      importBtn.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        window.openImportDialog?.("course", coursePlan.root_folder_id);
      });
      actions.append(importBtn);
    }

    stats.append(element("span", metaText, "syllabus-course-meta"), actions);
    const projectTitleEl = element("span", coursePlan.course_title, "syllabus-course-title");
    titleWrap.append(projectTitleEl, stats);
    attachWorkspaceSummaryMenu(summary, projectTitleEl, coursePlan);
    summary.append(chevron, titleWrap);

    const body = element("div", undefined, "syllabus-body");

    const topRow = element("div", undefined, "syllabus-toolbar");
    const overviewBtn = button(
      `📄 ${tr("專案總覽")}`,
      async () => {
        if (coursePlan.overview_document_id) {
          await openDocument(coursePlan.overview_document_id);
          return;
        }
        overviewBtn.disabled = true;
        try {
          const res = await post(`/api/courses/${encodeURIComponent(coursePlan.id)}/overview`, {});
          if (res.plan) coursePlan = res.plan;
          await refreshDocuments();
          if (res.document_id) await openDocument(res.document_id);
        } finally {
          overviewBtn.disabled = false;
        }
      },
      "syllabus-link-btn"
    );
    topRow.append(overviewBtn);
    const milestoneBtn = button(
      `＋ ${tr("新增里程碑")}`,
      () => openProjectMilestoneDialog(),
      "syllabus-link-btn"
    );
    topRow.append(milestoneBtn);
    if (stages.length) {
      const autoBtn = button(
        tr(archivePending ? "歸檔中…" : "自動歸類"),
        () => autoArchive(),
        "syllabus-link-btn"
      );
      autoBtn.id = "syllabus-archive";
      autoBtn.disabled = archivePending;
      topRow.append(autoBtn);
    }
    body.append(topRow);

    const list = element("ul", undefined, "project-stage-list");
    if (!stages.length) {
      const emptyLi = element("li", english() ? "No stage folders yet." : "尚未建立分類資料夾", "project-stage-empty");
      list.append(emptyLi);
    } else {
      for (const stage of stages) {
        const li = element("li", undefined, "project-stage-item");
        const btn = element("button", undefined, "project-stage-row");
        btn.type = "button";
        const nameEl = element("span", stage.name, "project-stage-name");
        const badgeEl = element(
          "span",
          stage.official ? tr("官方規範") : tr("參考"),
          `project-stage-badge${stage.official ? " is-official" : ""}`
        );
        const countEl = element(
          "span",
          english() ? `${stage.material_count}` : `${stage.material_count} 份`,
          "project-stage-count"
        );
        btn.append(nameEl, badgeEl, countEl);
        btn.addEventListener("click", () => {
          window.expandCourseFolder?.(stage.id);
        });
        li.append(btn);
        list.append(li);
      }
    }
    body.append(list);

    const upcoming = nextProjectMilestone(coursePlan);
    if (upcoming) {
      const shortDate = upcoming.date.slice(5).replace("-", "/");
      const remain = upcoming.days === 0
        ? (english() ? "Today" : "今天截止")
        : (english() ? `${upcoming.days}d left` : `剩 ${upcoming.days} 天`);
      const msRow = element(
        "div",
        english()
          ? `⏱ Next due: ${shortDate} ${upcoming.title} (${remain})`
          : `⏱ 近期截止：${shortDate} ${upcoming.title}（${remain}）`,
        "project-upcoming-milestone"
      );
      body.append(msRow);
    }

    details.append(summary, body);
    const feedback = element("p", archiveStatus, "syllabus-archive-status");
    feedback.setAttribute("role", "status");
    feedback.hidden = !archiveStatus;
    content.replaceChildren(details, feedback);
  }

  function renderSyllabusPanel() {
    const panel = $("syllabus-panel");
    const content = $("syllabus-content");
    const controls = $("syllabus-course-controls");
    if (controls) controls.hidden = !courses.length;
    window.syncWorkspaceLabels?.();
    if (!panel) return;
    if (!coursePlan) {
      panel.hidden = true;
      content.replaceChildren();
      return;
    }

    if (coursePlan.workspace_type === "project" || !Array.isArray(coursePlan.weeks) || !coursePlan.weeks.length) {
      renderProjectOverviewCard(panel, content);
      return;
    }

    panel.hidden = false;
    const materialWeeks = coursePlan.weeks.filter(w => w.requires_material !== false);
    const gapCount = materialWeeks.filter(w => w.has_gap).length;
    const readyCount = materialWeeks.length - gapCount;

    const metaText = english()
      ? `${readyCount}/${materialWeeks.length} lectures ready`
      : `授課 ${readyCount}/${materialWeeks.length} 堂就緒`;

    const details = element("details", undefined, "syllabus-card-shell");
    details.open = Boolean(syllabusOpenState);
    details.addEventListener("toggle", () => {
      syllabusOpenState = details.open;
      try { saveLocal("biibo-syllabus-open", syllabusOpenState); } catch { /* ignore */ }
    });

    const summary = element("summary", undefined, "syllabus-summary");
    const chevron = element("span", undefined, "kind-chevron");
    chevron.setAttribute("aria-hidden", "true");
    const titleWrap = element("span", undefined, "syllabus-summary-text");
    const stats = element("span", undefined, "syllabus-meta-row");
    const archive = element("button", tr(archivePending ? "歸檔中…" : "自動歸類"), "syllabus-header-action");
    archive.type = "button";
    archive.id = "syllabus-archive";
    archive.disabled = archivePending;
    archive.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      autoArchive();
    });
    const actions = element("span", undefined, "syllabus-header-actions");
    actions.append(archive);
    if (coursePlan.id) {
      const update = element("button", tr("更新課綱"), "syllabus-header-action");
      update.type = "button";
      update.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        openSyllabusDialog(coursePlan);
      });
      actions.append(update);
    }
    stats.append(element("span", metaText, "syllabus-course-meta"), actions);
    const courseTitle = element("span", coursePlan.course_title, "syllabus-course-title");
    titleWrap.append(courseTitle, stats);
    attachWorkspaceSummaryMenu(summary, courseTitle, coursePlan);
    summary.append(chevron, titleWrap);

    const body = element("div", undefined, "syllabus-body");

    const topRow = element("div", undefined, "syllabus-toolbar");
    if (coursePlan.overview_document_id) {
      const overviewBtn = button(
        english() ? "Overview note" : "開啟課程總覽筆記",
        () => openDocument(coursePlan.overview_document_id),
        "syllabus-link-btn"
      );
      topRow.append(overviewBtn);
    }
    if (coursePlan.root_folder_id) {
      topRow.append(button(tr("匯入這門課的教材"), () => openImportDialog("course", coursePlan.root_folder_id), "syllabus-link-btn"));
    }
    if (topRow.childElementCount) body.append(topRow);

    const previousScroll = content.querySelector(".syllabus-week-list")?.scrollTop || 0;
    const list = element("ul", undefined, "syllabus-week-list");
    for (const week of coursePlan.weeks) {
      const visual = getWeekCardVisual(week);
      const li = element("li", undefined, "syllabus-week-item");
      const btn = element("button", undefined, visual.cardClass);
      btn.type = "button";
      btn.setAttribute("aria-label", `${week.label} ${week.title}`);

      const rowTop = element("div", undefined, "week-card-top");
      rowTop.append(
        element("span", week.label, "week-card-label"),
        element("span", visual.statusText, visual.statusClass)
      );

      const titleEl = element("div", week.title, "week-card-title");
      btn.append(rowTop, titleEl);

      if (week.milestone) {
        btn.append(element("div", week.milestone, "week-card-milestone"));
      }

      btn.addEventListener("click", () => handleWeekCardClick(week));
      const weekMenu = point => {
        closeKindAddMenu();
        const menu = element("div", undefined, "kind-add-menu");
        menu.setAttribute("role", "menu");
        for (const [type, label] of [["lecture", "課程"], ["activity", "活動"], ["holiday", "放假"], ["exam", "考試"]]) {
          const choice = button(tr(label), async () => {
            closeKindAddMenu();
            if (type === week.week_type) return;
            await api(`/api/syllabus/weeks/${week.week_number}`, { method: "PATCH", ...json({ course_id: coursePlan.id, week_type: type }) });
            hideWeekPreviewBanner();
            await refreshDocuments();
          }, "kind-add-option");
          choice.setAttribute("role", "menuitemradio");
          choice.setAttribute("aria-checked", String(type === week.week_type));
          menu.append(choice);
        }
        positionLibraryMenu(menu, btn, point);
      };
      btn.setAttribute("aria-haspopup", "menu");
      btn.addEventListener("contextmenu", event => {
        event.preventDefault();
        weekMenu({ x: event.clientX, y: event.clientY });
      });
      btn.addEventListener("keydown", event => {
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          weekMenu();
        }
      });
      li.append(btn);
      list.append(li);
    }

    body.append(list, groupResizeHandle("syllabus", tr("課綱規劃"), list, 230));
    details.append(summary, body);
    const feedback = element("p", archiveStatus, "syllabus-archive-status");
    feedback.setAttribute("role", "status");
    feedback.hidden = !archiveStatus;
    content.replaceChildren(details, feedback);
    list.scrollTop = previousScroll;
  }

  $("active-course").addEventListener("change", async event => {
    const picker = event.currentTarget;
    const previousId = selectedCourse;
    selectedCourse = picker.value;
    archiveStatus = "";
    hideWeekPreviewBanner();
    picker.disabled = true;
    $("syllabus-content").inert = true;
    try {
      await refreshCoursePlan();
    } catch (error) {
      selectedCourse = previousId;
      picker.value = previousId;
      renderSyllabusPanel();
      report(error);
    } finally {
      picker.disabled = false;
      syncAllCustomSelects();
      if (!$("import-dialog").open) picker.focus({ preventScroll: true });
      $("syllabus-content").inert = false;
    }
  });

  bindForm("edit-course-form", async () => {
    const name = $("edit-course-name").value.trim();
    if (!name) throw Error(tr("請輸入分類名稱。"));
    await api("/api/syllabus/plan", { method: "PATCH", ...json({ course_id: coursePlan.id, course_title: name }) });
    await refreshDocuments();
    $("edit-course-dialog").close();
  }, "edit-course-status");

  function handleWeekCardClick(week) {
    if (week.folder_id && week.material_count > 0) {
      hideWeekPreviewBanner();
      if (typeof window.expandCourseFolder === "function") {
        window.expandCourseFolder(week.folder_id);
      }
      const firstDoc = week.materials?.[0];
      if (firstDoc?.id && state.document !== firstDoc.id) {
        openDocument(firstDoc.id).catch(report);
      }
      return;
    }

    // Switch right pane to Tutor and display tailored guidance for lecture gap, exam, activity, or holiday.
    activePreviewWeek = week;
    if (typeof window.setRightPaneTab === "function") {
      window.setRightPaneTab("tutor", true);
    }
    showWeekPreviewBanner(week);
  }

  function showWeekPreviewBanner(week) {
    const banner = $("week-preview-banner");
    if (!banner) return;
    const weekType = week.week_type || "lecture";
    banner.dataset.weekType = weekType;

    const goBtn = $("week-preview-go");
    const uploadBtn = $("week-preview-upload");
    const topicsText = (week.topics || []).slice(0, 4).join(" · ");
    const objText = (week.objectives || [])[0] || "";

    $("week-preview-title").textContent = week.title;

    if (weekType === "holiday") {
      $("week-preview-kicker").textContent = english()
        ? `${week.label} · Holiday`
        : `${week.label} · 放假`;
      $("week-preview-desc").textContent = english()
        ? "No class this week."
        : "本週放假。";
      if (goBtn) {
        goBtn.hidden = !coursePlan?.overview_document_id;
        goBtn.textContent = english() ? "Open course overview note" : "檢視課程總覽筆記";
      }
      if (uploadBtn) {
        uploadBtn.textContent = week.folder_id
          ? (english() ? "Upload supplemental file" : "上傳補充資料")
          : (english() ? "Create folder anyway" : "仍要建立此週分類");
      }
    } else if (weekType === "exam") {
      $("week-preview-kicker").textContent = english()
        ? `${week.label} · Exam week`
        : `${week.label} · 考試週`;
      $("week-preview-desc").textContent =
        topicsText || objText || (english()
          ? "Ask BIIBO to synthesize a focused exam study plan from earlier weeks, or create a folder if you want to upload past exams."
          : "可請 BIIBO 彙整考前重點，或建立分類上傳考古題與複習資料。");
      if (goBtn) {
        goBtn.hidden = false;
        goBtn.textContent = english() ? "Build exam review roadmap" : "幫我規劃考前重點複習";
      }
      if (uploadBtn) {
        uploadBtn.textContent = week.folder_id
          ? (english() ? "Upload exam prep files" : "上傳考前複習資料")
          : (english() ? "Create folder & upload" : "為此週建立分類並上傳");
      }
    } else if (weekType === "activity") {
      $("week-preview-kicker").textContent = english()
        ? `${week.label} · Activity / review week`
        : `${week.label} · 評量／活動週`;
      $("week-preview-desc").textContent =
        topicsText || objText || (english()
          ? "Ask BIIBO for a preparation checklist, or create a folder to store project rubrics or slides."
          : "可請 BIIBO 整理準備清單，或建立分類存放評分表與簡報。");
      if (goBtn) {
        goBtn.hidden = false;
        goBtn.textContent = english() ? "Generate prep checklist" : "整理本週活動準備清單";
      }
      if (uploadBtn) {
        uploadBtn.textContent = week.folder_id
          ? (english() ? "Upload activity files" : "上傳活動相關資料")
          : (english() ? "Create folder & upload" : "為此週建立分類並上傳");
      }
    } else {
      $("week-preview-kicker").textContent = english()
        ? `${week.label} · Slides not uploaded yet`
        : `${week.label} · 尚缺講義`;
      $("week-preview-desc").textContent =
        topicsText || objText || (english()
          ? "Preview the core ideas from the syllabus before class."
          : "這週尚未匯入課程講義，可先請 BIIBO 依課綱帶你預習核心觀念。");
      if (goBtn) {
        goBtn.hidden = false;
        goBtn.textContent = english() ? "Preview this week's core concepts" : "先幫我預習本週核心觀念";
      }
      if (uploadBtn) {
        uploadBtn.textContent = english() ? "Upload week slides" : "上傳本週講義";
      }
    }

    banner.hidden = false;
    (goBtn && !goBtn.hidden ? goBtn : uploadBtn)?.focus();
  }

  function hideWeekPreviewBanner() {
    activePreviewWeek = null;
    const banner = $("week-preview-banner");
    if (banner) banner.hidden = true;
  }

  async function runWeekPreview() {
    if (!activePreviewWeek) return;
    const week = activePreviewWeek;
    const courseId = coursePlan.id || "";
    if ((week.week_type || "lecture") === "holiday") {
      if (coursePlan?.overview_document_id) {
        hideWeekPreviewBanner();
        await openDocument(coursePlan.overview_document_id);
      }
      return;
    }

    const btn = $("week-preview-go");
    const status = $("chat-status");
    if (btn) btn.disabled = true;
    if (status) {
      const actionLabel = week.week_type === "exam"
        ? (english() ? `BIIBO is building an exam review plan for ${week.label}…` : `BIIBO 正在幫你規劃 ${week.label} 考前複習重點…`)
        : week.week_type === "activity"
          ? (english() ? `BIIBO is preparing a checklist for ${week.label}…` : `BIIBO 正在幫你整理 ${week.label} 活動準備清單…`)
          : (english() ? `BIIBO is preparing a preview for ${week.label}…` : `BIIBO 正在幫你整理 ${week.label} 預習重點…`);
      status.textContent = actionLabel;
    }

    try {
      const reply = await post("/api/syllabus/preview", {
        course_id: courseId,
        week_number: week.week_number,
        conversation_id: state.conversation || null
      });
      if (selectedCourse !== courseId || activePreviewWeek !== week) return;
      if (reply.note_id) {
        groupExpanded.add("personal");
        await refreshDocuments();
        hideWeekPreviewBanner();
        if (status) status.textContent = "";
        if (!noteDirty) {
          await openNotes(null, "", reply.note_id);
          setNoteViewMode("preview");
        } else {
          status.textContent = english()
            ? "Checklist saved to Personal notes. Your current draft is still open."
            : "活動清單已存到個人筆記，目前的草稿仍可繼續編輯。";
          window.setRightPaneTab("notes", true);
          $("note-status").textContent = status.textContent;
        }
        return;
      }
      state.conversation = reply.conversation_id;
      state.turns = await get(`/api/conversations/${encodeURIComponent(state.conversation)}`);
      await refreshChats();
      showTurns();
      hideWeekPreviewBanner();
      if (status) status.textContent = "";
    } catch (error) {
      if (status) status.textContent = "";
      report(error, "無法產生預習內容，請檢查所選模型及課程資料後再試。");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function openUploadForActiveWeek() {
    if (!activePreviewWeek) {
      openImportDialog("course", "");
      return;
    }
    const week = activePreviewWeek;
    const courseId = coursePlan.id || "";
    let folderId = week.folder_id || "";
    if (!folderId) {
      const uploadBtn = $("week-preview-upload");
      if (uploadBtn) uploadBtn.disabled = true;
      try {
        const res = await post(`/api/syllabus/weeks/${encodeURIComponent(week.week_number)}/folder`, { course_id: courseId });
        if (selectedCourse !== courseId) return;
        folderId = res.folder_id || "";
        if (res.plan) {
          coursePlan = res.plan;
          activePreviewWeek = coursePlan.weeks.find(w => w.week_number === week.week_number) || week;
        }
        await refreshDocuments();
        renderSyllabusPanel();
        if (activePreviewWeek) showWeekPreviewBanner(activePreviewWeek);
      } catch (error) {
        report(error, "無法為此週建立分類資料夾，請稍後再試。");
        return;
      } finally {
        if (uploadBtn) uploadBtn.disabled = false;
      }
    }
    openImportDialog("course", folderId);
  }

  async function refreshCoursePlan() {
    const seq = ++courseRequest;
    const requestedCourse = selectedCourse;
    const data = await get(`/api/syllabus/plan?course_id=${encodeURIComponent(requestedCourse)}`);
    if (seq !== courseRequest) return;
    if (selectedCourse !== requestedCourse) return refreshCoursePlan();
    coursePlanningReady = Array.isArray(data.courses);
    courses = data.courses || [];
    coursePlan = data.plan;
    selectedCourse = coursePlan?.id || "";
    try { saveLocal("biibo-active-course", selectedCourse); } catch { /* Keep the current selection in memory. */ }
    const picker = $("active-course");
    if (picker) {
      picker.replaceChildren(...courses.map(course => new Option(course.course_title, course.id)));
      picker.value = selectedCourse;
    }
    renderSyllabusPanel();
    if (typeof renderMaterials === "function") renderMaterials();

    if (location.pathname !== "/courses" && pendingNewProject) {
      pendingNewProject = false;
      try {
        const cleanUrl = new URL(location.href);
        cleanUrl.searchParams.delete("newProject");
        history.replaceState(history.state, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      } catch { /* ignore */ }
      window.openNewProjectModal?.();
    } else if (location.pathname !== "/courses" && coursePlan && pendingImportAction) {
      pendingImportAction = false;
      try {
        const cleanUrl = new URL(location.href);
        cleanUrl.searchParams.delete("course");
        cleanUrl.searchParams.delete("import");
        history.replaceState(history.state, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      } catch { /* ignore */ }
      window.openImportDialog?.("course", coursePlan.root_folder_id || "");
    }

    if (location.pathname !== "/courses" && coursePlan && (pendingPreviewWeek || pendingUploadWeek)) {
      const targetPreview = pendingPreviewWeek;
      const targetUpload = pendingUploadWeek;
      pendingPreviewWeek = 0;
      pendingUploadWeek = 0;
      try {
        const cleanUrl = new URL(location.href);
        cleanUrl.searchParams.delete("course");
        cleanUrl.searchParams.delete("previewWeek");
        cleanUrl.searchParams.delete("uploadWeek");
        history.replaceState(history.state, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      } catch { /* ignore */ }
      const targetWeek = coursePlan.weeks.find(w => w.week_number === (targetPreview || targetUpload));
      if (targetWeek) {
        activePreviewWeek = targetWeek;
        if (typeof window.setRightPaneTab === "function") window.setRightPaneTab("tutor", true);
        showWeekPreviewBanner(targetWeek);
        if (targetPreview) {
          runWeekPreview().catch(report);
        } else if (targetUpload) {
          openUploadForActiveWeek().catch(report);
        }
      }
    }
  }

  window.refreshSyllabusPlan = async () => {
    try {
      await refreshCoursePlan();
    } catch {
      // Ignore silent refresh error on startup.
    }
  };

  window.openSyllabusDialogForCourse = course => {
    if (course) openSyllabusDialog(course);
  };

  window.openNewSyllabusImport = () => {
    syllabusTarget = null;
    cancelSyllabusPending();
    $("syllabus-form")?.reset();
    renderSyllabusDialogMode();
    clearSyllabusImagePreview(false);
    if ($("syllabus-status")) $("syllabus-status").textContent = "";
    resetSyllabusStages();
    updateSyllabusFileLabel();
    showIntakeDialog("syllabus");
  };

  function updateSyllabusFileLabel() {
    const meta = $("syllabus-file-name");
    const file = $("syllabus-file")?.files?.[0] || pastedSyllabusImage;
    if (!meta) return;
    if (file) {
      meta.textContent = pastedSyllabusImage && !$("syllabus-file")?.files?.[0]
        ? (english() ? `Clipboard image: ${file.name}` : `已貼上剪貼簿圖片：${file.name}`)
        : file.name;
    } else {
      meta.textContent = english()
        ? "Supports PDF, PNG/JPG/WebP images, Markdown, TXT"
        : "支援 PDF、PNG/JPG/WebP 截圖、Markdown、TXT";
    }
  }

  function renderSyllabusDialogMode() {
    $("syllabus-dialog-lead").textContent = syllabusTarget
      ? `${tr("更新課綱")} · ${syllabusTarget.course_title}`
      : tr("上傳課綱或貼上內容，由 BIIBO 建立授課週次分類和課程總覽筆記。");
    $("syllabus-submit").textContent = syllabusTarget
      ? tr("更新課綱")
      : tr("開始 AI 規劃");
  }

  function clearSyllabusStageTimer() {
    if (syllabusStageTimer) {
      clearTimeout(syllabusStageTimer);
      syllabusStageTimer = 0;
    }
  }

  function cancelSyllabusPending() {
    syllabusRequest++;
    clearSyllabusStageTimer();
    const submitBtn = $("syllabus-submit");
    if (submitBtn) submitBtn.disabled = false;
  }

  function resetSyllabusStages() {
    const box = $("syllabus-stages");
    if (!box) return;
    box.hidden = true;
    const video = $("syllabus-stage-video");
    if (video && !video.paused) {
      try { video.pause(); } catch { /* ignore */ }
    }
    for (const li of box.querySelectorAll("li")) {
      li.classList.remove("is-active", "is-done");
    }
  }

  function openSyllabusDialog(course) {
    syllabusTarget = course;
    cancelSyllabusPending();
    $("syllabus-form").reset();
    $("syllabus-course-title").value = course.course_title;
    renderSyllabusDialogMode();
    clearSyllabusImagePreview(false);
    $("syllabus-status").textContent = "";
    resetSyllabusStages();
    updateSyllabusFileLabel();
    showIntakeDialog("syllabus");
  }

  function setSyllabusStage(stageNum) {
    const box = $("syllabus-stages");
    if (!box) return;
    box.hidden = false;
    const video = $("syllabus-stage-video");
    if (video && video.paused) {
      video.play().catch(() => {});
    }
    for (const li of box.querySelectorAll("li")) {
      const n = Number(li.dataset.stage);
      li.classList.toggle("is-done", n < stageNum);
      li.classList.toggle("is-active", n === stageNum);
    }
  }

  let toastHideTimer = 0;

  function hideBiiboToast() {
    if (toastHideTimer) {
      clearTimeout(toastHideTimer);
      toastHideTimer = 0;
    }
    const toast = $("biibo-toast");
    if (!toast) return;
    toast.classList.remove("is-open");
    try {
      if (typeof toast.hidePopover === "function" && toast.matches(":popover-open")) {
        toast.hidePopover();
      }
    } catch { /* ignore */ }
  }

  function showBiiboToast(title, detail = "", durationMs = 5600) {
    const toast = $("biibo-toast");
    if (!toast) return;
    if (toastHideTimer) {
      clearTimeout(toastHideTimer);
      toastHideTimer = 0;
    }
    const titleEl = $("biibo-toast-title");
    const detailEl = $("biibo-toast-detail");
    if (titleEl) titleEl.textContent = title || "";
    if (detailEl) {
      detailEl.textContent = detail || "";
      detailEl.hidden = !detail;
    }
    try {
      if (typeof toast.hidePopover === "function" && toast.matches(":popover-open")) {
        toast.hidePopover();
      }
      if (typeof toast.showPopover === "function") {
        toast.showPopover();
      }
    } catch { /* fallback to fixed overlay */ }
    toast.classList.add("is-open");
    if (durationMs > 0) {
      toastHideTimer = window.setTimeout(hideBiiboToast, durationMs);
    }
  }

  window.showBiiboToast = showBiiboToast;
  $("biibo-toast-close")?.addEventListener("click", hideBiiboToast);

  let syllabusCompletePrimaryAction = null;
  let syllabusCompleteSecondaryAction = null;

  function showSyllabusCompleteModal(info) {
    const dialog = $("syllabus-complete-dialog");
    if (!dialog) return;

    const kickerEl = $("syllabus-complete-kicker-text");
    const titleEl = $("syllabus-complete-title");
    const descEl = $("syllabus-complete-desc");
    const statsEl = $("syllabus-complete-stats");
    const primaryBtn = $("syllabus-complete-primary");
    const secondaryBtn = $("syllabus-complete-secondary");
    const video = $("syllabus-complete-video");

    if (kickerEl) {
      kickerEl.textContent = info.isUpdate
        ? (english() ? "Syllabus Updated" : "課綱更新完成")
        : (english() ? "Syllabus Planning Complete" : "課綱規劃完成");
    }
    if (titleEl) {
      titleEl.textContent = info.courseTitle || (english() ? "Your Course" : "課程規劃");
    }
    if (descEl) {
      descEl.textContent = info.description || "";
    }

    if (statsEl) {
      const statItems = [
        { value: info.unitCount, label: english() ? "Weekly units" : "單元週次" },
        { value: info.folderTotal, label: english() ? "Lecture folders" : "授課分類" },
        { value: info.examCount, label: english() ? "Exams & milestones" : "考試與時程" }
      ];
      statsEl.replaceChildren(...statItems.map(item => {
        const card = element("div", undefined, "syllabus-complete-stat");
        card.append(
          element("span", String(item.value), "syllabus-complete-stat-val"),
          element("span", item.label, "syllabus-complete-stat-label")
        );
        return card;
      }));
    }

    const onCoursesPage = location.pathname === "/courses";
    const onWorkspace = location.pathname === "/" || location.pathname === "";

    if (onCoursesPage) {
      primaryBtn.textContent = english() ? "View courses & calendar" : "查看課程與月曆";
      syllabusCompletePrimaryAction = () => dialog.close();
      if (info.overviewDocumentId) {
        secondaryBtn.hidden = false;
        secondaryBtn.textContent = english() ? "Open overview note" : "開啟課程總覽筆記";
        syllabusCompleteSecondaryAction = () => {
          dialog.close();
          location.href = `/?document=${encodeURIComponent(info.overviewDocumentId)}`;
        };
      } else {
        secondaryBtn.hidden = true;
        syllabusCompleteSecondaryAction = null;
      }
    } else if (onWorkspace && info.overviewDocumentId) {
      primaryBtn.textContent = english() ? "Open overview note" : "查看課程總覽筆記";
      syllabusCompletePrimaryAction = () => {
        dialog.close();
        openDocument(info.overviewDocumentId).catch(report);
      };
      secondaryBtn.hidden = false;
      secondaryBtn.textContent = english() ? "Go to Courses" : "前往課程管理";
      syllabusCompleteSecondaryAction = () => {
        dialog.close();
        location.href = "/courses";
      };
    } else if (info.overviewDocumentId) {
      primaryBtn.textContent = english() ? "Open overview note" : "查看課程總覽筆記";
      syllabusCompletePrimaryAction = () => {
        dialog.close();
        location.href = `/?document=${encodeURIComponent(info.overviewDocumentId)}`;
      };
      secondaryBtn.hidden = false;
      secondaryBtn.textContent = english() ? "Go to Courses" : "前往課程管理";
      syllabusCompleteSecondaryAction = () => {
        dialog.close();
        location.href = "/courses";
      };
    } else {
      primaryBtn.textContent = english() ? "Done" : "完成";
      syllabusCompletePrimaryAction = () => dialog.close();
      secondaryBtn.hidden = true;
      syllabusCompleteSecondaryAction = null;
    }

    if (!dialog.open) dialog.showModal();
    if (video) {
      try {
        video.currentTime = 0;
        video.play().catch(() => {});
      } catch { /* ignore */ }
    }
    primaryBtn?.focus();
  }

  $("syllabus-complete-primary")?.addEventListener("click", () => {
    if (typeof syllabusCompletePrimaryAction === "function") syllabusCompletePrimaryAction();
  });
  $("syllabus-complete-secondary")?.addEventListener("click", () => {
    if (typeof syllabusCompleteSecondaryAction === "function") syllabusCompleteSecondaryAction();
  });
  $("syllabus-complete-dialog")?.addEventListener("close", () => {
    const video = $("syllabus-complete-video");
    if (video && !video.paused) {
      try { video.pause(); } catch { /* ignore */ }
    }
  });

  $("import-dialog")?.addEventListener("close", () => {
    if (syllabusTarget) $("syllabus-course-title").value = "";
    syllabusTarget = null;
    cancelSyllabusPending();
    clearSyllabusImagePreview(false);
    resetSyllabusStages();
    renderSyllabusDialogMode();
    if ($("project-status")) $("project-status").textContent = "";
  });

  $("syllabus-file")?.addEventListener("change", () => {
    cancelSyllabusPending();
    const file = $("syllabus-file")?.files?.[0];
    pastedSyllabusImage = null;
    if (file && isSyllabusImageFile(file)) {
      showSyllabusImagePreview(file, "file");
    } else {
      clearSyllabusImagePreview(false);
    }
    updateSyllabusFileLabel();
    $("syllabus-status").textContent = "";
  });

  $("syllabus-preview-clear")?.addEventListener("click", () => {
    cancelSyllabusPending();
    clearSyllabusImagePreview(true);
    $("syllabus-status").textContent = "";
  });

  $("syllabus-use-text-fallback")?.addEventListener("click", () => {
    syllabusTextFallbackMode = true;
    const textEl = $("syllabus-text");
    if (textEl) {
      textEl.classList.add("is-fallback-highlight");
      textEl.focus();
      textEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    if ($("syllabus-status")) {
      $("syllabus-status").textContent = english()
        ? "Plain-text mode active. Paste the syllabus text above and click Start AI planning."
        : "已切換為純文字模式：請於上方輸入框貼上課綱文字後，再點擊「開始 AI 規劃」。";
    }
  });

  $("syllabus-open-mineru-settings")?.addEventListener("click", () => {
    const importDialog = $("import-dialog");
    if (importDialog?.open) importDialog.close();
    if (typeof window.openSettings === "function") {
      window.openSettings({ focusMineru: true });
    }
  });

  $("intake-syllabus")?.addEventListener("paste", event => {
    const items = event.clipboardData?.items;
    if (!items || !items.length) return;
    for (const item of items) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const imgFile = item.getAsFile();
        if (imgFile) {
          event.preventDefault();
          attachClipboardImage(imgFile);
          return;
        }
      }
    }
  });

  const syllabusDropzone = $("syllabus-dropzone");
  if (syllabusDropzone) {
    let depth = 0;
    syllabusDropzone.addEventListener("dragenter", e => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      depth++;
      syllabusDropzone.classList.add("is-dragover");
    });
    syllabusDropzone.addEventListener("dragover", e => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      syllabusDropzone.classList.add("is-dragover");
    });
    syllabusDropzone.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (!depth) syllabusDropzone.classList.remove("is-dragover");
    });
    syllabusDropzone.addEventListener("drop", e => {
      e.preventDefault();
      depth = 0;
      syllabusDropzone.classList.remove("is-dragover");
      const file = [...(e.dataTransfer?.files || [])].find(
        f => /\.(pdf|md|txt|png|jpe?g|webp|gif)$/i.test(f.name) || (f.type && f.type.startsWith("image/"))
      );
      if (!file) {
        $("syllabus-status").textContent = english()
          ? "Only PDF, images (PNG/JPG/WebP/GIF), Markdown, or TXT are supported."
          : "僅支援 PDF、圖片（PNG/JPG/WebP/GIF）、Markdown 或 TXT 檔案。";
        return;
      }
      cancelSyllabusPending();
      pastedSyllabusImage = null;
      const dt = new DataTransfer();
      dt.items.add(file);
      $("syllabus-file").files = dt.files;
      if (isSyllabusImageFile(file)) {
        showSyllabusImagePreview(file, "file");
      } else {
        clearSyllabusImagePreview(false);
      }
      updateSyllabusFileLabel();
      $("syllabus-status").textContent = "";
    });
  }

  $("syllabus-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const selectedFile = $("syllabus-file")?.files?.[0] || null;
    const activeFile = selectedFile || pastedSyllabusImage;
    const text = ($("syllabus-text")?.value || "").trim();
    const status = $("syllabus-status");
    const submitBtn = $("syllabus-submit");
    const target = syllabusTarget;
    const courseId = target?.id;
    const courseTitle = $("syllabus-course-title").value.trim();

    if (!coursePlanningReady) {
      status.textContent = tr("課綱匯入需要支援多課程的 BIIBO 服務。請重新載入頁面或重啟服務。");
      return;
    }

    if (!activeFile && !text) {
      status.textContent = english()
        ? "Please upload a syllabus file/image, paste a screenshot, or enter text."
        : "請先上傳課綱檔案／截圖、貼上剪貼簿圖片，或貼上課程大綱文字。";
      return;
    }

    if (activeFile && isSyllabusImageFile(activeFile) && syllabusTextFallbackMode && !text) {
      $("syllabus-text")?.focus();
      status.textContent = english()
        ? "Paste or type the syllabus plain text above before starting AI planning."
        : "請先於上方貼上或輸入純文字課綱內容，再按「開始 AI 規劃」。";
      return;
    }

    const request = ++syllabusRequest;
    clearSyllabusStageTimer();
    submitBtn.disabled = true;
    setSyllabusStage(1);
    status.textContent = activeFile
      ? (english() ? "Parsing syllabus file and extracting content…" : "正在解析課綱檔案並擷取內容…")
      : (english() ? "Reading syllabus content…" : "正在讀取課綱內容…");

    syllabusStageTimer = window.setTimeout(() => {
      if (request !== syllabusRequest) return;
      setSyllabusStage(2);
      status.textContent = english()
        ? "BIIBO is planning units, lecture folders, and key milestones…"
        : "BIIBO 正在自動規劃課程單元、授課分類與重要時程…";
    }, activeFile ? 2000 : 800);

    try {
      let result;
      const name = activeFile?.name || (english() ? "Pasted Syllabus" : "課程大綱");
      if (activeFile) {
        const form = new FormData();
        form.append("file", activeFile, name);
        if (text) form.append("text", text);
        if (syllabusTextFallbackMode && text) form.append("skip_ocr", "1");
        if (courseId) form.append("course_id", courseId);
        if (courseTitle) form.append("course_title", courseTitle);
        const res = await api("/api/syllabus/plan", { method: "POST", body: form });
        result = await parseJson(res, "/api/syllabus/plan");
      } else {
        result = await post("/api/syllabus/plan", {
          text,
          name,
          course_id: courseId || undefined,
          course_title: courseTitle
        });
      }

      if (request !== syllabusRequest) return;
      clearSyllabusStageTimer();
      setSyllabusStage(3);
      status.textContent = english()
        ? "Creating folders and updating pinned course overview…"
        : "正在建立分類資料夾與置頂課程總覽筆記…";

      coursePlan = result.plan;
      selectedCourse = coursePlan.id || "";
      courseRequest++;
      archiveStatus = "";
      hideWeekPreviewBanner();
      syllabusOpenState = true;
      try {
        saveLocal("biibo-syllabus-open", true);
        const groups = readLocal("biibo-groups-expanded", ["course", "personal"]);
        const nextGroups = [...new Set([...groups, "course", "personal"])];
        saveLocal("biibo-groups-expanded", nextGroups);
      } catch { /* ignore */ }

      await refreshDocuments();
      await refreshCoursePlan();
      if (typeof window.refreshCoursesView === "function") {
        await window.refreshCoursesView();
      }
      if (request !== syllabusRequest) return;

      setSyllabusStage(4);
      const isUpdate = Boolean(target);
      const plannedCourseTitle = result.plan?.course_title || courseTitle || (english() ? "Course" : "課程");
      const folderTotal = (result.created_folders?.length || 0) + (result.reused_folders?.length || 0);
      const unitCount = result.plan?.weeks?.length || 0;
      const examWeeksCount = (result.plan?.weeks || []).filter(w => w.week_type === "exam").length;
      const examCount = Math.max(result.plan?.exams?.length || 0, examWeeksCount);
      const overviewDocumentId = result.plan?.overview_document_id || "";

      let summaryMsg;
      if (result.overview_update_mode === "appended") {
        summaryMsg = english()
          ? `Planned ${unitCount} units, prepared ${folderTotal} lecture folders, and appended updates to your overview note.`
          : `已規劃 ${unitCount} 個單元、整理 ${folderTotal} 堂授課分類，並在原有總覽筆記末尾附加更新。`;
      } else {
        summaryMsg = english()
          ? `Planned ${unitCount} units, prepared ${folderTotal} lecture folders, and pinned your course overview note.`
          : `已規劃 ${unitCount} 個單元、整理 ${folderTotal} 堂授課分類，並置頂課程總覽筆記。`;
      }
      const fullSummary =
        summaryMsg +
        (result.enriched
          ? ""
          : (english()
              ? " (Saved with automatic structure extraction while the AI model was offline.)"
              : "（AI 模型暫時離線，已以自動結構解析完成建立。）")) +
        (result.fallback_notice ? ` ${result.fallback_notice}` : "");

      if (syllabusTarget === target) {
        $("syllabus-text").value = "";
        $("syllabus-course-title").value = "";
        clearSyllabusImagePreview(true);
        hideSyllabusOcrFallback();
        updateSyllabusFileLabel();
      }
      status.textContent = "";

      const importDialog = $("import-dialog");
      if (importDialog?.open) {
        importDialog.close();
      } else {
        resetSyllabusStages();
      }

      showSyllabusCompleteModal({
        isUpdate,
        courseTitle: plannedCourseTitle,
        description: fullSummary,
        unitCount,
        folderTotal,
        examCount,
        overviewDocumentId
      });

      const toastTitle = isUpdate
        ? (english() ? `Updated syllabus · ${plannedCourseTitle}` : `課綱更新完成 · ${plannedCourseTitle}`)
        : (english() ? `Syllabus planned · ${plannedCourseTitle}` : `課綱規劃完成 · ${plannedCourseTitle}`);
      const toastDetail = english()
        ? `${unitCount} units · ${folderTotal} folders ready`
        : `已建立 ${unitCount} 個單元與 ${folderTotal} 堂授課分類`;
      showBiiboToast(toastTitle, toastDetail);
    } catch (error) {
      if (request !== syllabusRequest) return;
      clearSyllabusStageTimer();
      resetSyllabusStages();
      const needsTextFallback =
        error?.code === "MINERU_UNAVAILABLE" ||
        error?.code === "PDF_TEXT_EMPTY" ||
        (activeFile && isSyllabusImageFile(activeFile) && error?.status === 503);
      if (needsTextFallback) {
        showSyllabusOcrFallback(
          error?.mineruUrl || state.effectiveMineruUrl || "http://127.0.0.1:8000",
          error?.code === "PDF_TEXT_EMPTY" ? "pdf" : "mineru"
        );
      }
      status.textContent = friendlyError(
        error,
        "無法完成課綱規劃，請確認檔案格式或貼上課綱文字後再試。"
      );
    } finally {
      if (request === syllabusRequest) {
        clearSyllabusStageTimer();
        submitBtn.disabled = false;
      }
    }
  });

  $("week-preview-close")?.addEventListener("click", hideWeekPreviewBanner);
  $("week-preview-go")?.addEventListener("click", () => runWeekPreview().catch(report));
  $("week-preview-upload")?.addEventListener("click", () => openUploadForActiveWeek().catch(report));

  // ============================================================
  // Smart Week Folder Recommendation on Material Import
  // ============================================================
  window.recommendImportFolder = async (filename, previewText = "") => {
    const box = $("import-folder-rec");
    const select = $("import-folder");
    if (!box || !select) return;
    box.hidden = true;
    box.replaceChildren();
    try {
      const courseId = selectedCourse;
      const data = await post("/api/syllabus/recommend-folder", {
        filename,
        preview: previewText.slice(0, 800),
        course_id: courseId || undefined
      });
      if (courseId !== selectedCourse) return;
      const rec = data?.recommendation;
      if (!rec || !rec.folder_id) return;
      if (![...select.options].some(o => o.value === rec.folder_id)) return;

      // Auto-select if user hasn't manually chosen a folder yet.
      if (!select.value) {
        select.value = rec.folder_id;
        window.syncOfficialCheckboxWithFolder?.();
      }

      const textSpan = element(
        "span",
        english()
          ? `Recommended folder: ${rec.folder_name} (${rec.reason})`
          : `推薦歸檔至：${rec.folder_name}（${rec.reason}）`,
        "import-folder-rec-text"
      );
      const applyBtn = button(
        select.value === rec.folder_id
          ? (english() ? "Clear" : "改回未分類")
          : (english() ? "Apply" : "套用推薦"),
        () => {
          if (select.value === rec.folder_id) {
            select.value = "";
            applyBtn.textContent = english() ? "Apply" : "套用推薦";
          } else {
            select.value = rec.folder_id;
            applyBtn.textContent = english() ? "Clear" : "改回未分類";
          }
          window.syncOfficialCheckboxWithFolder?.();
        },
        "import-folder-rec-btn"
      );
      box.replaceChildren(textSpan, applyBtn);
      box.hidden = false;
    } catch {
      // Optional recommendation; never block upload.
    }
  };

  // ============================================================
  // Feature 2: BIIBO Note Draft (Markdown + LaTeX + Tables)
  // ============================================================
  function setDraftScope(scope) {
    draftScope = scope === "full" ? "full" : "page";
    for (const btn of document.querySelectorAll("[data-draft-scope]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.draftScope === draftScope));
    }
  }

  function setDraftView(mode) {
    draftViewMode = mode === "raw" ? "raw" : "rendered";
    for (const btn of document.querySelectorAll("[data-draft-view]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.draftView === draftViewMode));
    }
    $("draft-preview-rendered").hidden = draftViewMode === "raw";
    $("draft-preview-raw").hidden = draftViewMode !== "raw";
  }

  function toggleDraftDrawer(forceOpen) {
    const drawer = $("note-draft-drawer");
    const toggleBtn = $("note-draft-toggle");
    if (!drawer || !toggleBtn) return;
    const nextOpen = typeof forceOpen === "boolean" ? forceOpen : drawer.hidden;
    drawer.hidden = !nextOpen;
    toggleBtn.setAttribute("aria-expanded", String(nextOpen));
    if (nextOpen) {
      syncContextLabels();
      $("draft-status").textContent = "";
    }
  }

  async function runNoteDraft() {
    if (draftBusy) return;
    const doc = activeReadableDoc();
    const status = $("draft-status");
    if (!doc) {
      status.textContent = english()
        ? "Open a course material in the center reader first."
        : "請先在中間閱讀器開啟一份教材，再請 BIIBO 幫你擬定草稿。";
      return;
    }

    const scope = doc.kind === "pdf" ? draftScope : "full";
    const page = scope === "page" ? currentPdfPage() : null;
    const style = $("draft-style")?.value || "structured";

    draftBusy = true;
    $("draft-generate-btn").disabled = true;
    $("draft-regenerate").disabled = true;
    status.textContent = english()
      ? "BIIBO is drafting Markdown + LaTeX notes for you…"
      : "BIIBO 正在閱讀教材並以 Markdown / LaTeX / 表格擬定草稿…";

    try {
      const result = await post("/api/notes/draft", {
        document_id: doc.id,
        scope,
        page,
        style
      });
      currentDraft = result;
      $("draft-preview-rendered").innerHTML = result.html;
      math($("draft-preview-rendered"));
      $("draft-preview-raw").textContent = result.markdown;

      const pagesDesc = result.scope === "page"
        ? (english() ? `Page ${result.page}` : `第 ${result.page} 頁`)
        : result.total_pages > result.sampled_pages.length
          ? (english()
            ? `Sampled ${result.sampled_pages.length} of ${result.total_pages} pages (P.${result.sampled_pages.join(", ")})`
            : `整份教材（共 ${result.total_pages} 頁，均勻抽樣 P.${result.sampled_pages.join("、")}）`)
          : (english()
            ? `Full material (${result.total_pages} pages)`
            : `整份教材（共 ${result.total_pages} 頁）`);

      $("draft-preview-meta").textContent = `${doc.name} · ${pagesDesc}`;
      $("note-draft-preview-wrap").hidden = false;
      setDraftView("rendered");
      status.textContent = "";
    } catch (error) {
      status.textContent = friendlyError(
        error,
        "無法產生筆記，請檢查所選模型及教材後再試。"
      );
    } finally {
      draftBusy = false;
      $("draft-generate-btn").disabled = false;
      $("draft-regenerate").disabled = false;
    }
  }

  $("note-draft-toggle")?.addEventListener("click", () => toggleDraftDrawer());
  for (const btn of document.querySelectorAll("[data-draft-scope]")) {
    btn.addEventListener("click", () => setDraftScope(btn.dataset.draftScope));
  }
  for (const btn of document.querySelectorAll("[data-draft-view]")) {
    btn.addEventListener("click", () => setDraftView(btn.dataset.draftView));
  }
  $("draft-generate-btn")?.addEventListener("click", () => runNoteDraft().catch(report));
  $("draft-regenerate")?.addEventListener("click", () => runNoteDraft().catch(report));
  $("draft-insert-cursor")?.addEventListener("click", () => {
    if (!currentDraft?.markdown) return;
    if (typeof window.insertIntoPersonalNote === "function") {
      window.insertIntoPersonalNote(currentDraft.markdown, "cursor");
    }
    $("note-draft-preview-wrap").hidden = true;
    toggleDraftDrawer(false);
    $("note-status").textContent = english()
      ? "Draft inserted at cursor. Remember to save."
      : "已將草稿插入游標位置，記得點擊「儲存筆記」。";
  });
  $("draft-append-end")?.addEventListener("click", () => {
    if (!currentDraft?.markdown) return;
    if (typeof window.insertIntoPersonalNote === "function") {
      window.insertIntoPersonalNote(currentDraft.markdown, "append");
    }
    $("note-draft-preview-wrap").hidden = true;
    toggleDraftDrawer(false);
    $("note-status").textContent = english()
      ? "Draft appended to note. Remember to save."
      : "已將草稿附加到筆記尾端，記得點擊「儲存筆記」。";
  });
  $("draft-discard")?.addEventListener("click", () => {
    currentDraft = null;
    $("note-draft-preview-wrap").hidden = true;
    toggleDraftDrawer(false);
  });

  // ============================================================
  // Feature 3: PDF Self-Test Q&A Focus Modal + Pause Bar + Auto-Collapse
  // ============================================================
  function setQuizScope(scope) {
    quizState.scope = scope === "full" ? "full" : "page";
    for (const btn of document.querySelectorAll("[data-quiz-scope]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.quizScope === quizState.scope));
    }
  }

  function setQuizCount(count) {
    quizState.count = Number(count) === 5 ? 5 : 3;
    for (const btn of document.querySelectorAll("[data-quiz-count]")) {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.quizCount) === quizState.count));
    }
  }

  function showQuizView(view) {
    const inTabs = view === "setup";
    $("quiz-tabs").hidden = !inTabs;
    $("quiz-setup").hidden = !inTabs || quizState.tab !== "setup";
    $("quiz-history-panel").hidden = !inTabs || quizState.tab !== "history";
    $("quiz-loading").hidden = view !== "loading";
    $("quiz-stage").hidden = view !== "stage";
    $("quiz-summary").hidden = view !== "summary";
  }

  function setQuizTab(tab) {
    quizState.tab = tab === "history" ? "history" : "setup";
    for (const key of ["setup", "history"]) {
      const node = $(`quiz-tab-${key}`);
      node.setAttribute("aria-selected", String(key === quizState.tab));
      node.tabIndex = key === quizState.tab ? 0 : -1;
    }
    $("quiz-history-status").textContent = "";
    showQuizView("setup");
    if (quizState.tab === "history") refreshQuizHistory();
  }

  function hidePausedBar() {
    quizState.paused = false;
    const bar = $("quiz-paused-bar");
    if (bar) bar.hidden = true;
  }

  function showPausedBar() {
    quizState.paused = true;
    const bar = $("quiz-paused-bar");
    if (!bar) return;
    const idx = Math.min(quizState.index + 1, quizState.questions.length);
    const total = quizState.questions.length;
    $("quiz-paused-text").textContent = english()
      ? `Quiz paused (${idx}/${total}) · Click to continue`
      : `測驗暫停中（第 ${idx} / ${total} 題）· 點此繼續`;
    bar.hidden = false;
  }

  function forgetQuizSession() {
    hidePausedBar();
    quizState.questions = [];
    quizState.sessionId = "";
    quizState.result = null;
    quizState.index = 0;
    quizState.answers = [];
    quizState.hintsShown = [];
  }

  function resetQuizSession() {
    forgetQuizSession();
    $("quiz-status").textContent = "";
    $("quiz-submit-status").textContent = "";
    $("quiz-history-status").textContent = "";
    setQuizTab("setup");
  }

  function openQuizDialog() {
    const doc = activeReadableDoc();
    if (!doc) {
      report("請先從教材庫選擇一份教材。");
      return;
    }

    const sameDoc = quizState.docId === doc.id;
    if (!sameDoc) resetQuizSession();
    quizState.docId = doc.id;
    quizState.docName = doc.name;
    $("quiz-doc-name").textContent = doc.name;
    syncContextLabels();
    hidePausedBar();
    $("quiz-history-status").textContent = "";

    if (quizState.generatingDocId === doc.id && !quizState.questions.length) showQuizView("loading");
    else if (quizState.result) renderQuizSummary(quizState.result);
    else if (quizState.questions.length) {
      showQuizView("stage");
      renderCurrentQuestion();
    } else setQuizTab("setup");
    $("quiz-dialog").showModal();
    refreshQuizHistory();
  }

  async function startQuizGeneration(weaknessId = "") {
    const doc = activeReadableDoc();
    if (!doc) return;
    if (quizState.generatingDocId === doc.id || (quizState.submittingSessionId && quizState.submittingSessionId === quizState.sessionId)) return;

    const originTab = weaknessId ? "history" : quizState.tab;
    quizState.docId = doc.id;
    quizState.docName = doc.name;
    const scope = doc.kind === "pdf" ? quizState.scope : "full";
    const page = scope === "page" ? currentPdfPage() : null;
    const targetCount = weaknessId ? 3 : quizState.count;
    const genSeq = ++quizGenSeq;

    resetQuizSession();
    quizState.generatingDocId = doc.id;
    hidePausedBar();
    $("quiz-status").textContent = "";
    $("quiz-loading-text").textContent = targetCount === 5
      ? (english()
        ? "BIIBO is reading the material and preparing 5 self-test questions…"
        : "BIIBO 正在閱讀教材並為你設計 5 題課後自測…")
      : (english()
        ? "BIIBO is reading the material and preparing 3 self-test questions…"
        : "BIIBO 正在閱讀教材並為你設計 3 題課後自測…");
    showQuizView("loading");

    try {
      const data = await post(`/api/documents/${encodeURIComponent(doc.id)}/quiz`, {
        scope,
        page,
        count: targetCount,
        ...(weaknessId ? { weakness_id: weaknessId } : {}),
        course_id: resolveCourseIdForDoc(doc.id) || selectedCourse || ""
      });
      if (genSeq !== quizGenSeq || quizState.docId !== doc.id) return;
      if (typeof data.session_id !== "string") {
        throw Error(tr("目前後端版本缺少測驗紀錄功能，請重新啟動 BIIBO 後端。"));
      }
      quizState.sessionId = data.session_id;
      quizState.questions = data.questions || [];
      quizState.index = 0;
      quizState.answers = new Array(quizState.questions.length).fill(null);
      quizState.hintsShown = new Array(quizState.questions.length).fill(false);
      showQuizView("stage");
      renderCurrentQuestion();
    } catch (error) {
      if (genSeq !== quizGenSeq || quizState.docId !== doc.id) return;
      const errMsg = friendlyError(
        error,
        "無法產生測驗，請檢查所選模型及教材後再試。"
      );
      if (originTab === "history") {
        setQuizTab("history");
        $("quiz-history-status").textContent = errMsg;
      } else {
        showQuizView("setup");
        $("quiz-status").textContent = errMsg;
      }
    } finally {
      if (genSeq === quizGenSeq) quizState.generatingDocId = "";
      if (quizState.docId !== doc.id && !$("quiz-loading").hidden && quizState.generatingDocId !== quizState.docId) {
        showQuizView("setup");
      }
    }
  }

  function renderCurrentQuestion() {
    const q = quizState.questions[quizState.index];
    if (!q) return;
    const total = quizState.questions.length;
    const answered = quizState.answers[quizState.index];
    const hintShown = quizState.hintsShown[quizState.index];

    $("quiz-progress-label").textContent = english()
      ? `Question ${quizState.index + 1} / ${total}`
      : `第 ${quizState.index + 1} / ${total} 題`;
    $("quiz-concept-label").textContent = formatWeaknessTagDisplay(q.concept);
    $("quiz-progress-fill").style.width = `${Math.round(((quizState.index + 1) / total) * 100)}%`;

    const stemEl = $("quiz-stem");
    stemEl.innerHTML = q.stem_html;
    math(stemEl);

    const optRoot = $("quiz-options");
    optRoot.replaceChildren();
    const letters = ["A", "B", "C", "D"];

    q.options_html.forEach((optHtml, optIdx) => {
      const btn = element("button", undefined, "quiz-option");
      btn.type = "button";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(answered === optIdx));

      if (answered !== null) {
        btn.disabled = true;
        if (optIdx === q.correct_index) btn.classList.add("is-correct");
        else if (optIdx === answered) btn.classList.add("is-wrong");
      }

      const key = element("span", letters[optIdx], "quiz-option-key");
      const body = element("span", undefined, "quiz-option-body");
      body.innerHTML = optHtml;
      btn.append(key, body);

      if (answered !== null && (optIdx === q.correct_index || optIdx === answered)) {
        const mark = element(
          "span",
          optIdx === q.correct_index ? "✓" : "✕",
          optIdx === q.correct_index ? "quiz-option-mark is-correct" : "quiz-option-mark is-wrong"
        );
        btn.append(mark);
      }

      btn.addEventListener("click", () => selectQuizOption(optIdx));
      optRoot.append(btn);
    });
    math(optRoot);

    const hintBtn = $("quiz-hint-btn");
    const hintBox = $("quiz-hint-box");
    hintBtn.hidden = answered !== null || hintShown;
    hintBox.hidden = !hintShown;
    if (hintShown) {
      hintBox.innerHTML = `<strong>${english() ? "Hint" : "解題提示"}：</strong>` + q.hint_html;
      math(hintBox);
    }

    $("quiz-page-meta").textContent = q.page_ref ? `P.${q.page_ref}` : "";

    const feedback = $("quiz-feedback");
    if (answered !== null) {
      const isRight = answered === q.correct_index;
      feedback.hidden = false;
      feedback.classList.toggle("is-correct", isRight);
      feedback.classList.toggle("is-wrong", !isRight);
      $("quiz-feedback-head").textContent = isRight
        ? (english() ? "✓ Correct — Great grasp of this concept!" : "✓ 答對了！觀念很清楚")
        : (english()
          ? `✕ Not quite — Correct answer is ${letters[q.correct_index]}`
          : `✕ 再核對一下 — 正確答案是 ${letters[q.correct_index]}`);
      const fbBody = $("quiz-feedback-body");
      fbBody.innerHTML = q.explanation_html;
      math(fbBody);

      const jumpBtn = $("quiz-jump-page");
      if (q.page_ref) {
        jumpBtn.hidden = false;
        jumpBtn.textContent = english()
          ? `Jump to P.${q.page_ref} source`
          : `P.${q.page_ref} 原文對照`;
      } else {
        jumpBtn.hidden = true;
      }
    } else {
      feedback.hidden = true;
    }

    const nextBtn = $("quiz-next-btn");
    const submitting = Boolean(quizState.submittingSessionId && quizState.submittingSessionId === quizState.sessionId);
    nextBtn.disabled = submitting || answered === null;
    $("quiz-reset-btn").disabled = submitting;
    nextBtn.textContent = quizState.index + 1 >= total ? tr("查看結果") : tr("下一題 →");
  }

  function selectQuizOption(optIdx) {
    if (quizState.answers[quizState.index] !== null) return;
    quizState.answers[quizState.index] = optIdx;
    renderCurrentQuestion();
  }

  function jumpToQuizSourcePage() {
    const q = quizState.questions[quizState.index];
    if (!q?.page_ref) return;
    // Refinement #3: Pause quiz into floating bar and preserve progress while jumping PDF reader.
    $("quiz-dialog").close();
    showPausedBar();
    if (window.reader?.doc?.id === quizState.docId && typeof goPage === "function") {
      goPage(q.page_ref);
    } else {
      openDocument(quizState.docId, { page: q.page_ref }).catch(report);
    }
  }

  function formatQuestionAsNoteMarkdown(q, userAnswerIdx) {
    const letters = ["A", "B", "C", "D"];
    const lines = [
      `## ${english() ? "Self-Test Review" : "課後自測重點"} · ${formatWeaknessTagDisplay(q.concept)}`
    ];
    if (q.page_ref) lines.push(`<!-- page: ${q.page_ref} -->`);
    lines.push("", `**Q：** ${q.stem}`, "");
    q.options.forEach((opt, i) => {
      const marker = i === q.correct_index ? "✓" : i === userAnswerIdx ? "✕" : " ";
      lines.push(`- [${marker}] **${letters[i]}.** ${opt}`);
    });
    lines.push("", `> **${english() ? "Explanation" : "解析"}：** ${q.explanation}`);
    return lines.join("\n");
  }

  function clipCurrentQuestionToNotes() {
    const q = quizState.questions[quizState.index];
    if (!q) return;
    const md = formatQuestionAsNoteMarkdown(q, quizState.answers[quizState.index]);
    $("quiz-dialog").close();
    if (!quizState.result) showPausedBar();
    openNotes(quizState.docId, md).catch(report);
  }

  function askMissedQuestion(session, q) {
    window.pendingQuizQuestion = { session_id: session.id, q_id: q.q_id, doc_id: session.doc_id };
    $("quiz-question-context").hidden = false;
    $("quiz-dialog").close();
    window.setRightPaneTab?.("tutor", true);
    $("question").value = tr("請引導我理解這題以及錯誤的原因。");
    $("question").focus();
  }

  function renderQuizSummary(session) {
    hidePausedBar();
    showQuizView("summary");
    const { correct, total } = session.score;
    const wrong = session.questions.filter(q => !q.is_correct);
    const pct = total ? Math.round((correct / total) * 100) : 0;
    $("quiz-score-value").textContent = `${correct} / ${total} (${pct}%)`;
    $("quiz-score-desc").textContent = tr(wrong.length ? "可逐題複習錯題，或加入個人筆記。" : "這輪測驗全部答對。");
    $("quiz-weak-wrap").hidden = !wrong.length;
    $("quiz-mistakes-note").hidden = !wrong.length;
    $("quiz-weak-list").replaceChildren(...wrong.map(q => {
      const li = element("li");
      const label = formatWeaknessTagDisplay(q.concept_tag);
      li.append(element("span", `${label}${q.source_page ? ` · P.${q.source_page}` : ""}`));
      li.append(button(tr("針對這題問助教"), () => askMissedQuestion(session, q)));
      return li;
    }));
  }

  function stripDocExtension(name) {
    return String(name || "").replace(/\.[a-z0-9]{1,8}$/i, "").trim() || String(name || "");
  }

  function formatQuizTimestamp(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso || "");
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function inferQuizScope(session) {
    if (session?.scope_type === "weakness") {
      return { type: "weakness", page: session.scope_page ?? null };
    }
    if (session?.scope_type === "page" && Number.isInteger(session.scope_page) && session.scope_page > 0) {
      return { type: "page", page: session.scope_page };
    }
    if (session?.scope_type === "full") {
      return { type: "full", page: null };
    }
    const pages = (session?.questions || [])
      .map(q => q?.source_page)
      .filter(p => Number.isInteger(p) && p > 0);
    if (pages.length && pages.length === (session?.questions || []).length && new Set(pages).size === 1) {
      return { type: "page", page: pages[0] };
    }
    return { type: "full", page: null };
  }

  function formatScopeLabel(scope) {
    if (scope.type === "weakness") return tr("弱點強化");
    if (scope.type === "page" && scope.page) return `P.${scope.page}`;
    return tr("整份測驗");
  }

  function attachInlineConfirm(triggerBtn, onConfirm, options = {}) {
    let confirmWrap = null;
    let revertTimer = 0;

    const reset = () => {
      window.clearTimeout(revertTimer);
      revertTimer = 0;
      if (confirmWrap) {
        confirmWrap.remove();
        confirmWrap = null;
      }
      triggerBtn.hidden = false;
      triggerBtn.disabled = false;
      options.onStateChange?.(false);
    };

    triggerBtn.addEventListener("click", () => {
      if (confirmWrap) return;
      triggerBtn.hidden = true;
      confirmWrap = element("span", undefined, `quiz-inline-confirm ${options.wrapClass || ""}`.trim());
      const confirmBtn = button(tr("確定刪除"), async () => {
        window.clearTimeout(revertTimer);
        confirmBtn.disabled = cancelBtn.disabled = true;
        try {
          await onConfirm();
        } finally {
          reset();
        }
      }, "quiz-confirm-delete");
      const cancelBtn = button(tr("取消"), () => reset(), "quiz-confirm-cancel");
      confirmWrap.append(confirmBtn, cancelBtn);
      triggerBtn.insertAdjacentElement("afterend", confirmWrap);
      options.onStateChange?.(true);
      revertTimer = window.setTimeout(reset, 4000);
    });

    return reset;
  }

  let resetClearAllConfirm = () => {};
  const clearAllBtn = $("quiz-clear-history");
  if (clearAllBtn) {
    resetClearAllConfirm = attachInlineConfirm(clearAllBtn, async () => {
      const docId = quizState.docId;
      try {
        await api(`/api/quiz-history?document_id=${encodeURIComponent(docId)}`, { method: "DELETE" });
        if (window.pendingQuizQuestion?.doc_id === docId) window.clearQuizQuestion?.();
        if (quizState.docId !== docId) return;
        forgetQuizSession();
        $("quiz-history-status").textContent = tr("已清除這份教材的測驗紀錄。");
        await refreshQuizHistory();
      } catch (error) { $("quiz-history-status").textContent = friendlyError(error); }
    });
  }

  function formatWeaknessTagDisplay(raw) {
    const text = String(raw || "").replace(/\s+/g, " ").trim();
    if (!text) return "";
    let cleaned = text.replace(/^[\[\u3010]\s*([^\[\]\u3010\u3011]+?)\s*[\]\u3011]$/, "$1").trim();
    for (let i = 0; i < 3; i++) {
      const next = cleaned
        .replace(/[\s、，,：:；;（(\-]+$/g, "")
        .replace(/\s+[a-z]$/g, "")
        .replace(/[\s]*(?:的|與|和|及|或|之|將|把|被|對|為|於|由|從|以|在)$/g, "")
        .trim();
      if (next === cleaned) break;
      cleaned = next;
    }
    return cleaned || text;
  }

  function appendQuizRichText(parent, rawText) {
    const text = String(rawText || "");
    if (!text) return;
    const tokenRe = /\\\$|\$\$([\s\S]+?)\$\$|\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\$)|`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
    let last = 0;
    let match;
    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > last) {
        parent.append(document.createTextNode(text.slice(last, match.index)));
      }
      if (match[0] === "\\$") {
        parent.append(document.createTextNode("$"));
      } else if (match[1] !== undefined) {
        parent.append(element("span", match[1].trim(), "math block"));
      } else if (match[2] !== undefined) {
        if (/^\d[\d,]*(?:\.\d+)?\s/.test(match[2])) {
          parent.append(document.createTextNode(match[0]));
        } else {
          parent.append(element("span", match[2].trim(), "math inline"));
        }
      } else if (match[3] !== undefined) {
        parent.append(element("code", match[3]));
      } else if (match[4] !== undefined) {
        parent.append(element("strong", match[4]));
      }
      last = match.index + match[0].length;
    }
    if (last < text.length) {
      parent.append(document.createTextNode(text.slice(last)));
    }
  }

  function resolveCourseIdForDoc(docId) {
    if (!docId || !Array.isArray(courses) || !courses.length) return "";
    const doc = (state.documents || []).find(d => d.id === docId);
    if (!doc) return "";
    const folderById = new Map((state.folders || []).map(f => [f.id, f]));
    let folderId = doc.folder_id || "";
    const seen = new Set();
    while (folderId && !seen.has(folderId)) {
      seen.add(folderId);
      const matched = courses.find(c =>
        c.root_folder_id === folderId ||
        (Array.isArray(c.weeks) && c.weeks.some(w => w.folder_id === folderId)) ||
        (Array.isArray(c.stages) && c.stages.some(s => s.id === folderId))
      );
      if (matched) return matched.id;
      folderId = folderById.get(folderId)?.parent_id || "";
    }
    const overviewMatch = courses.find(c => c.overview_document_id === docId);
    return overviewMatch ? overviewMatch.id : "";
  }

  let quizHistoryRequest = 0;
  async function refreshQuizHistory() {
    const docId = quizState.docId;
    const root = $("quiz-history-list");
    const activeRoot = $("quiz-active-list");
    const requestId = ++quizHistoryRequest;
    root.replaceChildren(element("p", tr("正在讀取測驗紀錄…")));
    activeRoot.replaceChildren(element("p", tr("正在讀取測驗紀錄…")));
    resetClearAllConfirm();
    $("quiz-clear-history").hidden = true;
    $("quiz-weak-hint").hidden = true;
    try {
      const data = await get(`/api/quiz-history?document_id=${encodeURIComponent(docId)}`);
      if (docId !== quizState.docId || requestId !== quizHistoryRequest) return;
      const weaknesses = Array.isArray(data.weaknesses) ? data.weaknesses : [];
      const hint = $("quiz-weak-hint");
      hint.hidden = !weaknesses.length;
      hint.textContent = weaknesses.length ? (english()
        ? `${weaknesses.length} previously missed concepts found. This quiz will reinforce them when supported by the material.`
        : `已偵測到 ${weaknesses.length} 個歷史易錯觀念，本次出題將依教材加強複習。`) : "";
      activeRoot.replaceChildren();
      if (!weaknesses.length) activeRoot.append(element("p", tr("目前沒有待加強的弱點，繼續保持！"), "quiz-empty"));
      for (const weakness of weaknesses) {
        const card = element("div", undefined, "quiz-active-card");
        const copy = element("div", undefined, "quiz-active-copy");
        const count = element("span", english() ? `${weakness.error_count} mistakes` : `錯 ${weakness.error_count} 次`, "quiz-error-badge");
        const title = element("strong", formatWeaknessTagDisplay(weakness.concept_tag));
        title.append(count);
        const trapDesc = element("p");
        if (weakness.trap_note) appendQuizRichText(trapDesc, weakness.trap_note);
        else trapDesc.textContent = tr("尚無常見誤區說明。");
        copy.append(title, trapDesc);
        const actions = element("div", undefined, "quiz-active-actions");
        const masterBtn = button(tr("標記已掌握"), async () => {
          if (masterBtn.disabled) return;
          masterBtn.disabled = true;
          $("quiz-history-status").textContent = "";
          try {
            await post(`/api/weaknesses/${encodeURIComponent(weakness.id)}/mastered`, { document_id: docId });
            await refreshQuizHistory();
          } catch (error) {
            masterBtn.disabled = false;
            $("quiz-history-status").textContent = friendlyError(error);
          }
        }, "quiz-weak-master-btn");
        actions.append(
          button(tr("針對弱點出 3 題"), () => startQuizGeneration(weakness.id), "quiz-weak-drill-btn"),
          masterBtn
        );
        card.append(copy, actions);
        activeRoot.append(card);
      }
      math(activeRoot);
      root.replaceChildren();
      const rawSessions = Array.isArray(data.sessions) ? data.sessions : [];
      const sortedAsc = [...rawSessions].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
      const perDocCount = new Map();
      const fallbackAttempt = new Map();
      for (const s of sortedAsc) {
        const next = (perDocCount.get(s.doc_id) || 0) + 1;
        perDocCount.set(s.doc_id, next);
        fallbackAttempt.set(s.id, next);
      }
      const sessionsDesc = [...rawSessions].sort((a, b) => (a.created_at > b.created_at ? -1 : a.created_at < b.created_at ? 1 : 0));

      $("quiz-clear-history").hidden = !sessionsDesc.length;
      if (!sessionsDesc.length) root.append(element("p", tr("尚無測驗紀錄。"), "quiz-empty"));
      for (const session of sessionsDesc) {
        const detail = element("details", undefined, "quiz-history-entry");
        detail.open = false;
        const summary = element("summary", undefined, "quiz-history-summary");
        const titleGroup = element("span", undefined, "quiz-history-title-group");
        const caret = element("span", undefined, "quiz-history-caret");
        caret.setAttribute("aria-hidden", "true");
        const docName = stripDocExtension(session.doc_title || activeReadableDoc()?.name || tr("教材"));
        const scopeLabel = formatScopeLabel(inferQuizScope(session));
        const attemptNum = Number.isInteger(session.attempt_number) ? session.attempt_number : (fallbackAttempt.get(session.id) || 1);
        const attemptText = english() ? `Attempt #${attemptNum}` : `第 ${attemptNum} 次`;

        titleGroup.append(
          caret,
          element("span", `${docName} · ${scopeLabel}`, "quiz-history-title"),
          element("span", attemptText, "quiz-attempt-badge")
        );
        const totalQ = Number(session.score?.total) || 0;
        const correctQ = Number(session.score?.correct) || 0;
        const ratio = totalQ > 0 ? correctQ / totalQ : 0;
        const scoreTone = ratio <= 0 || ratio < 0.5 ? "is-low" : ratio < 1 ? "is-mid" : "is-high";
        const meta = element("span", undefined, "quiz-history-meta");
        meta.append(
          element("span", `${correctQ}/${totalQ}`, `quiz-score-pill ${scoreTone}`),
          document.createTextNode(formatQuizTimestamp(session.created_at))
        );
        summary.append(titleGroup, meta);
        detail.append(summary);

        const deleteBtn = button(tr("刪除此紀錄"), () => {}, "quiz-history-delete");
        attachInlineConfirm(deleteBtn, async () => {
          $("quiz-history-status").textContent = "";
          try {
            await api(`/api/quiz-history/${encodeURIComponent(session.id)}`, { method: "DELETE" });
            if (window.pendingQuizQuestion?.session_id === session.id) window.clearQuizQuestion?.();
            if (quizState.result?.id === session.id) forgetQuizSession();
            await refreshQuizHistory();
          } catch (error) { $("quiz-history-status").textContent = friendlyError(error); }
        }, {
          wrapClass: "quiz-history-delete-confirm",
          onStateChange: confirming => detail.classList.toggle("is-confirming", confirming),
        });
        detail.append(deleteBtn);

        for (const q of session.questions) {
          const item = element("div", undefined, "quiz-history-question");
          const stemP = element("p", undefined, "quiz-history-stem");
          stemP.append(
            element("span", q.is_correct ? "✓ " : "✕ ", q.is_correct ? "is-correct" : "is-wrong")
          );
          appendQuizRichText(stemP, q.question);
          item.append(stemP);
          q.options.forEach((option, i) => {
            const letter = "ABCD"[i];
            const isCorrectOpt = letter === q.correct_answer;
            const isPickedWrong = !q.is_correct && letter === q.user_answer;
            const optClass = isCorrectOpt
              ? "quiz-history-option is-correct"
              : isPickedWrong
                ? "quiz-history-option is-wrong"
                : "quiz-history-option";
            const optEl = element("div", undefined, optClass);
            optEl.append(element("span", `${letter}. `, "quiz-history-option-key"));
            appendQuizRichText(optEl, option);
            item.append(optEl);
          });
          const answer = element("p", undefined, "quiz-history-answer-row");
          answer.append(element("span", `${tr("你的答案")} · ${q.user_answer}`, q.is_correct ? "is-correct" : "is-wrong"),
            document.createTextNode("　"), element("span", `${tr("正確答案")} · ${q.correct_answer}`, "is-correct"));
          item.append(answer);
          if (q.trap_note) {
            const trapP = element("p", undefined, "quiz-history-trap");
            trapP.append(document.createTextNode(`${tr("常見誤區")} · `));
            appendQuizRichText(trapP, q.trap_note);
            item.append(trapP);
          }
          if (q.source_page && activeReadableDoc()?.kind === "pdf") item.append(button(`P.${q.source_page} · ${tr("對照原文")}`, () => {
            $("quiz-dialog").close();
            if (window.reader?.doc?.id === session.doc_id && typeof goPage === "function") {
              goPage(q.source_page);
            } else {
              openDocument(session.doc_id, { page: q.source_page }).catch(report);
            }
          }));
          if (!q.is_correct) item.append(button(tr("針對這題問助教"), () => askMissedQuestion(session, q)));
          detail.append(item);
        }
        math(detail);
        root.append(detail);
      }
    } catch (error) {
      if (docId === quizState.docId && requestId === quizHistoryRequest) {
        root.replaceChildren(element("p", friendlyError(error)));
        activeRoot.replaceChildren();
      }
    }
  }

  for (const key of ["setup", "history"]) {
    $(`quiz-tab-${key}`)?.addEventListener("click", () => setQuizTab(key));
  }
  $("quiz-tabs")?.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "ArrowLeft" || event.key === "Home" ? "setup" : "history";
    setQuizTab(next);
    $(`quiz-tab-${next}`).focus();
  });
  $("quiz-open-history")?.addEventListener("click", () => {
    setQuizTab("history");
    $("quiz-tab-history").focus();
  });

  $("reader-quiz")?.addEventListener("click", openQuizDialog);
  $("quiz-close-btn")?.addEventListener("click", () => {
    const hasUnfinished = quizState.questions.length > 0 && !$("quiz-stage").hidden && !quizState.result;
    $("quiz-dialog").close();
    if (hasUnfinished) showPausedBar();
  });
  $("quiz-dialog")?.addEventListener("cancel", () => {
    const hasUnfinished = quizState.questions.length > 0 && !$("quiz-stage").hidden && !quizState.result;
    if (hasUnfinished) showPausedBar();
  });

  $("quiz-resume-main")?.addEventListener("click", () => {
    if (!quizState.questions.length) {
      hidePausedBar();
      return;
    }
    hidePausedBar();
    $("quiz-doc-name").textContent = quizState.docName;
    showQuizView("stage");
    renderCurrentQuestion();
    $("quiz-dialog").showModal();
  });
  $("quiz-discard-btn")?.addEventListener("click", () => {
    resetQuizSession();
  });

  for (const btn of document.querySelectorAll("[data-quiz-scope]")) {
    btn.addEventListener("click", () => setQuizScope(btn.dataset.quizScope));
  }
  for (const btn of document.querySelectorAll("[data-quiz-count]")) {
    btn.addEventListener("click", () => setQuizCount(btn.dataset.quizCount));
  }
  $("quiz-start-btn")?.addEventListener("click", () => startQuizGeneration().catch(report));
  $("quiz-hint-btn")?.addEventListener("click", () => {
    quizState.hintsShown[quizState.index] = true;
    renderCurrentQuestion();
  });
  $("quiz-jump-page")?.addEventListener("click", jumpToQuizSourcePage);
  $("quiz-clip-note")?.addEventListener("click", clipCurrentQuestionToNotes);
  $("quiz-reset-btn")?.addEventListener("click", resetQuizSession);
  $("quiz-next-btn")?.addEventListener("click", async () => {
    if (quizState.index + 1 < quizState.questions.length) {
      quizState.index += 1;
      renderCurrentQuestion();
      return;
    }
    const sessionId = quizState.sessionId;
    if (!sessionId || quizState.submittingSessionId === sessionId) return;
    const status = $("quiz-submit-status");
    const reset = $("quiz-reset-btn");
    quizState.submittingSessionId = sessionId;
    $("quiz-next-btn").disabled = reset.disabled = true;
    status.textContent = tr("正在儲存測驗結果…");
    try {
      const session = await post(`/api/quiz-history/${encodeURIComponent(sessionId)}/submit`, { answers: quizState.answers });
      if (quizState.sessionId !== sessionId) return;
      quizState.result = session;
      renderQuizSummary(session);
      refreshQuizHistory();
    } catch (error) {
      if (quizState.sessionId === sessionId) status.textContent = friendlyError(error);
    } finally {
      if (quizState.submittingSessionId === sessionId) quizState.submittingSessionId = "";
      if (quizState.sessionId === sessionId) {
        reset.disabled = false;
        $("quiz-next-btn").disabled = quizState.answers[quizState.index] === null;
      }
    }
  });
  $("quiz-retry-btn")?.addEventListener("click", () => {
    resetQuizSession();
  });
  $("quiz-mistakes-note")?.addEventListener("click", () => {
    const wrongMd = quizState.questions
      .map((q, i) => (quizState.answers[i] !== q.correct_index ? formatQuestionAsNoteMarkdown(q, quizState.answers[i]) : ""))
      .filter(Boolean)
      .join("\n\n---\n\n");
    if (!wrongMd) return;
    $("quiz-dialog").close();
    openNotes(quizState.docId, wrongMd).catch(report);
  });
  // ============================================================
  // Project Milestone Quick Modal + Create Project Tab (#intake-project) + Weakness Review Plan
  // ============================================================
  function openProjectMilestoneDialog() {
    if (!coursePlan?.id) return;
    $("project-milestone-form")?.reset();
    const nowDt = new Date();
    const pad = n => String(n).padStart(2, "0");
    $("pm-date").value = `${nowDt.getFullYear()}-${pad(nowDt.getMonth() + 1)}-${pad(nowDt.getDate())}`;
    $("pm-status").textContent = "";
    $("project-milestone-dialog")?.showModal();
    $("pm-title")?.focus();
  }

  $("project-milestone-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!coursePlan?.id) return;
    const status = $("pm-status");
    const saveBtn = $("pm-save");
    const title = $("pm-title").value.trim();
    const date = $("pm-date").value.trim();
    const notes = $("pm-notes").value.trim();
    if (!title || !date) {
      status.textContent = english() ? "Enter a title and due date." : "請輸入里程碑名稱與日期。";
      return;
    }
    saveBtn.disabled = true;
    status.textContent = english() ? "Saving…" : "儲存中…";
    try {
      await post(`/api/courses/${encodeURIComponent(coursePlan.id)}/milestones`, { title, date, notes });
      $("project-milestone-dialog")?.close();
      await refreshDocuments();
      await refreshCoursePlan();
      showBiiboToast(
        english() ? "Milestone added" : "已新增專案里程碑",
        `${title} · ${date}`
      );
    } catch (error) {
      status.textContent = friendlyError(error);
    } finally {
      saveBtn.disabled = false;
    }
  });

  const PROJECT_PALETTE = [
    { id: "mint", label_zh: "森綠", label_en: "Mint", accent: "#2d8f74", tint: "rgba(45,143,116,0.12)", ink: "#1b5e4b" },
    { id: "lavender", label_zh: "薰衣草", label_en: "Lavender", accent: "#7a68b8", tint: "rgba(122,104,184,0.13)", ink: "#4b3a84" },
    { id: "amber", label_zh: "暖琥珀", label_en: "Amber", accent: "#c88a2e", tint: "rgba(200,138,46,0.13)", ink: "#7a4d0c" },
    { id: "slate", label_zh: "海霧藍", label_en: "Slate", accent: "#3b7ea1", tint: "rgba(59,126,161,0.12)", ink: "#1f526e" },
    { id: "rose", label_zh: "豆沙紅", label_en: "Rose", accent: "#c46572", tint: "rgba(196,101,114,0.12)", ink: "#842d3a" },
    { id: "sage", label_zh: "鼠尾草", label_en: "Sage", accent: "#5a8a63", tint: "rgba(90,138,99,0.12)", ink: "#2f5a38" },
    { id: "indigo", label_zh: "岩灰藍", label_en: "Indigo", accent: "#5c6f82", tint: "rgba(92,111,130,0.12)", ink: "#334354" },
    { id: "terracotta", label_zh: "珊瑚橘", label_en: "Terracotta", accent: "#cc734c", tint: "rgba(204,115,76,0.13)", ink: "#873a19" }
  ];

  const COMPETITION_TEMPLATE_STAGES = () => english()
    ? [
        { name: "00-Official Rules", official: true },
        { name: "01-Data & Formats", official: true },
        { name: "02-Papers & Baseline", official: false },
        { name: "03-Experiment Logs", official: false }
      ]
    : [
        { name: "00-官方規範", official: true },
        { name: "01-資料與格式", official: true },
        { name: "02-論文與 Baseline", official: false },
        { name: "03-實驗紀錄", official: false }
      ];

  const DEV_TEMPLATE_STAGES = () => english()
    ? [
        { name: "00-Requirements & Rubric", official: true },
        { name: "01-System Design", official: false },
        { name: "02-Dev Notes", official: false }
      ]
    : [
        { name: "00-需求與評分標準", official: true },
        { name: "01-系統設計文件", official: false },
        { name: "02-開發筆記", official: false }
      ];

  let projectColor = "mint";
  let projectStages = COMPETITION_TEMPLATE_STAGES();
  let projectMilestones = [];
  let projectQueuedFiles = [];

  function renderProjectColorGrid() {
    const grid = $("project-color-grid");
    if (!grid) return;
    grid.replaceChildren();
    for (const entry of PROJECT_PALETTE) {
      const selected = projectColor === entry.id;
      const btn = element("button", undefined, `ce-color-swatch${selected ? " is-selected" : ""}`);
      btn.type = "button";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(selected));
      if (selected) {
        btn.style.backgroundColor = entry.tint;
        btn.style.color = entry.ink;
        btn.style.borderColor = entry.accent;
      }
      const dot = element("span", undefined, "ce-color-dot");
      dot.style.backgroundColor = entry.accent;
      btn.append(dot, element("span", english() ? entry.label_en : entry.label_zh, "ce-color-label"));
      btn.addEventListener("click", () => {
        projectColor = entry.id;
        renderProjectColorGrid();
      });
      grid.append(btn);
    }
  }

  function syncProjectTargetStageSelect() {
    const sel = $("project-target-stage");
    if (!sel) return;
    const prev = sel.value;
    const validStages = projectStages.filter(s => (s.name || "").trim());
    const opts = [
      new Option(english() ? "Project root folder" : "專案根目錄", ""),
      ...validStages.map(s => new Option(
        s.official ? `${s.name.trim()} (${tr("官方規範")})` : s.name.trim(),
        s.name.trim()
      ))
    ];
    sel.replaceChildren(...opts);
    if (prev && [...sel.options].some(o => o.value === prev)) {
      sel.value = prev;
    } else if (validStages.length) {
      sel.value = validStages[0].name.trim();
    }
    if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
  }

  function renderProjectStagesList() {
    const list = $("project-stages-list");
    if (!list) return;
    list.replaceChildren();
    projectStages.forEach((stage, idx) => {
      const row = element("div", undefined, "project-stage-edit-row");
      const nameInput = element("input", undefined, "project-stage-edit-input");
      nameInput.type = "text";
      nameInput.maxLength = 80;
      nameInput.value = stage.name || "";
      nameInput.placeholder = english() ? "Category folder name" : "分類資料夾名稱";
      nameInput.addEventListener("input", () => {
        stage.name = nameInput.value;
        syncProjectTargetStageSelect();
      });
      const offLabel = element("label", undefined, "checkbox-row project-official-toggle");
      const offCheck = element("input");
      offCheck.type = "checkbox";
      offCheck.checked = Boolean(stage.official);
      offCheck.addEventListener("change", () => {
        stage.official = offCheck.checked;
        syncProjectTargetStageSelect();
      });
      offLabel.append(offCheck, element("span", tr("官方規範")));
      const rmBtn = button("×", () => {
        projectStages.splice(idx, 1);
        renderProjectStagesList();
      }, "ce-row-remove");
      rmBtn.setAttribute("aria-label", english() ? "Remove category" : "移除分類");
      row.append(nameInput, offLabel, rmBtn);
      list.append(row);
    });
    syncProjectTargetStageSelect();
  }

  function renderProjectMilestonesList() {
    const list = $("project-milestones-list");
    if (!list) return;
    list.replaceChildren();
    projectMilestones.forEach((ms, idx) => {
      const row = element("div", undefined, "project-ms-edit-row");
      const titleIn = element("input", undefined, "project-ms-title");
      titleIn.type = "text";
      titleIn.maxLength = 80;
      titleIn.value = ms.title || "";
      titleIn.placeholder = english() ? "Milestone title" : "里程碑名稱（如：初賽繳交）";
      titleIn.addEventListener("input", () => { ms.title = titleIn.value; });
      const dateIn = element("input", undefined, "project-ms-date");
      dateIn.type = "date";
      dateIn.value = ms.date || "";
      dateIn.addEventListener("input", () => { ms.date = dateIn.value; });
      const rmBtn = button("×", () => {
        projectMilestones.splice(idx, 1);
        renderProjectMilestonesList();
      }, "ce-row-remove");
      rmBtn.setAttribute("aria-label", english() ? "Remove milestone" : "移除里程碑");
      row.append(titleIn, dateIn, rmBtn);
      list.append(row);
    });
  }

  function updateProjectFilesSummary() {
    const el = $("project-files-summary");
    if (!el) return;
    if (!projectQueuedFiles.length) {
      el.textContent = english() ? "Supports PDF, Markdown, TXT" : "支援 PDF、Markdown、TXT";
      return;
    }
    el.textContent = english()
      ? `${projectQueuedFiles.length} supported file(s) ready to import`
      : `已選取 ${projectQueuedFiles.length} 份支援文件準備匯入`;
  }

  async function collectDroppedFiles(dataTransfer) {
    const out = [];
    const readEntry = entry => new Promise(resolve => {
      if (entry.isFile) {
        entry.file(f => { out.push(f); resolve(); }, () => resolve());
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readBatch = () => {
          reader.readEntries(async entries => {
            if (!entries.length) { resolve(); return; }
            for (const sub of entries) await readEntry(sub);
            readBatch();
          }, () => resolve());
        };
        readBatch();
      } else {
        resolve();
      }
    });
    const items = [...(dataTransfer?.items || [])];
    if (items.length && typeof items[0].webkitGetAsEntry === "function") {
      // Extract all entries synchronously before the first await so Chromium does not clear DataTransferItemList.
      const entries = items.map(item => item.webkitGetAsEntry()).filter(Boolean);
      for (const entry of entries) {
        await readEntry(entry);
      }
    } else {
      out.push(...(dataTransfer?.files || []));
    }
    return out.filter(f => /\.(pdf|md|txt)$/i.test(f.name));
  }

  function resetProjectCreateForm() {
    $("project-create-form")?.reset();
    projectColor = "mint";
    projectStages = COMPETITION_TEMPLATE_STAGES();
    projectMilestones = [];
    projectQueuedFiles = [];
    $("project-status").textContent = "";
    renderProjectColorGrid();
    renderProjectStagesList();
    renderProjectMilestonesList();
    updateProjectFilesSummary();
  }

  window.openNewProjectModal = () => {
    resetProjectCreateForm();
    window.showIntakeDialog?.("project");
    $("project-title")?.focus();
  };

  if ($("project-create-form")) {
    resetProjectCreateForm();
    $("project-tpl-competition")?.addEventListener("click", () => {
      projectStages = COMPETITION_TEMPLATE_STAGES();
      renderProjectStagesList();
    });
    $("project-tpl-dev")?.addEventListener("click", () => {
      projectStages = DEV_TEMPLATE_STAGES();
      renderProjectStagesList();
    });
    $("project-add-stage")?.addEventListener("click", () => {
      projectStages.push({ name: "", official: false });
      renderProjectStagesList();
      $("project-stages-list")?.querySelector(".project-stage-edit-row:last-child input")?.focus();
    });
    $("project-add-milestone")?.addEventListener("click", () => {
      projectMilestones.push({ title: "", date: "" });
      renderProjectMilestonesList();
      $("project-milestones-list")?.querySelector(".project-ms-edit-row:last-child input")?.focus();
    });
    $("project-files")?.addEventListener("change", () => {
      const files = [...($("project-files")?.files || [])].filter(f => /\.(pdf|md|txt)$/i.test(f.name));
      projectQueuedFiles = files;
      updateProjectFilesSummary();
    });
    $("project-pick-folder")?.addEventListener("click", () => {
      $("project-folder-files")?.click();
    });
    $("project-folder-files")?.addEventListener("change", () => {
      const files = [...($("project-folder-files")?.files || [])].filter(f => /\.(pdf|md|txt)$/i.test(f.name));
      projectQueuedFiles = files;
      updateProjectFilesSummary();
    });

    const pDrop = $("project-dropzone");
    if (pDrop) {
      let depth = 0;
      pDrop.addEventListener("dragenter", e => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        depth++;
        pDrop.classList.add("is-dragover");
      });
      pDrop.addEventListener("dragover", e => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        pDrop.classList.add("is-dragover");
      });
      pDrop.addEventListener("dragleave", () => {
        depth = Math.max(0, depth - 1);
        if (!depth) pDrop.classList.remove("is-dragover");
      });
      pDrop.addEventListener("drop", async e => {
        e.preventDefault();
        depth = 0;
        pDrop.classList.remove("is-dragover");
        const dropped = await collectDroppedFiles(e.dataTransfer);
        if (!dropped.length) {
          $("project-status").textContent = tr("僅支援 PDF、Markdown 或 TXT 檔案。");
          return;
        }
        projectQueuedFiles = dropped;
        $("project-status").textContent = "";
        updateProjectFilesSummary();
      });
    }

    $("project-create-form").addEventListener("submit", async event => {
      event.preventDefault();
      const status = $("project-status");
      const submitBtn = $("project-submit");
      const title = $("project-title").value.trim();
      if (!title) {
        status.textContent = english() ? "Please enter a project name." : "請輸入專案名稱。";
        $("project-title").focus();
        return;
      }
      const stages = projectStages
        .map(s => ({ name: (s.name || "").trim(), official: Boolean(s.official) }))
        .filter(s => s.name);
      const exams = projectMilestones
        .map(m => ({ title: (m.title || "").trim(), date: (m.date || "").trim(), week: null, notes: "" }))
        .filter(m => m.title);

      submitBtn.disabled = true;
      status.textContent = english() ? "Creating project workspace…" : "正在建立專案工作區…";
      try {
        const res = await post("/api/courses", {
          workspace_type: "project",
          course_title: title,
          summary: $("project-summary").value.trim(),
          schedule: { color: projectColor, weekdays: [], start_date_override: null, location: "" },
          weeks: [],
          stages,
          exams
        });
        const createdPlan = res.plan;
        const createdStages = Array.isArray(res.created_stages) ? res.created_stages : [];
        const targetStageName = ($("project-target-stage")?.value || "").replace(/\s+/g, " ").trim();
        const matchedStage = createdStages.find(s => s.name === targetStageName);
        const targetFolderId = matchedStage?.id || createdPlan.root_folder_id || "";
        const targetOfficial = Boolean(matchedStage?.official);

        const importedCount = projectQueuedFiles.length;
        if (importedCount && typeof window.uploadMaterialFiles === "function") {
          status.textContent = english()
            ? `Importing ${importedCount} file(s)…`
            : `正在匯入 ${importedCount} 份資料…`;
          await window.uploadMaterialFiles(projectQueuedFiles, {
            folderId: targetFolderId,
            official: targetOfficial,
            onProgress: (done, total) => {
              status.textContent = english()
                ? `Queued ${done} / ${total} files…`
                : `已排入匯入 ${done} / ${total} 份資料…`;
            }
          });
        }

        selectedCourse = createdPlan.id;
        coursePlan = createdPlan;
        courseRequest++;
        await refreshDocuments();
        await refreshCoursePlan();
        if (typeof window.refreshCoursesView === "function") await window.refreshCoursesView();
        resetProjectCreateForm();
        $("import-dialog")?.close();
        showBiiboToast(
          english() ? `Project created · ${title}` : `專案建立完成 · ${title}`,
          english()
            ? `${createdStages.length} categories ready${importedCount ? ` · imported ${importedCount} file(s)` : ""}`
            : `已建立 ${createdStages.length} 個分類${importedCount ? `並匯入 ${importedCount} 份資料` : ""}`
        );
      } catch (error) {
        status.textContent = friendlyError(error);
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  let weaknessDraft = null;
  let weaknessReqSeq = 0;

  function syncQuizScheduleButtons(hasSuggestion) {
    const runBtn = $("quiz-schedule-run");
    const saveNoteBtn = $("quiz-schedule-save-note");
    const eventBtn = $("quiz-schedule-event");
    if (runBtn) {
      runBtn.textContent = tr(hasSuggestion ? "重新產生" : "產生複習建議");
      runBtn.classList.toggle("primary", !hasSuggestion);
    }
    if (saveNoteBtn) {
      saveNoteBtn.hidden = !hasSuggestion;
      saveNoteBtn.disabled = false;
    }
    if (eventBtn) {
      eventBtn.hidden = !hasSuggestion;
    }
  }

  function setQuizScheduleStatus(message = "") {
    const statusEl = $("quiz-schedule-status");
    if (statusEl) statusEl.textContent = message;
  }

  function trimEventNotesCleanly(text, maxChars = 500) {
    const clean = String(text || "").trim();
    if (clean.length <= maxChars) return clean;
    const cut = clean.slice(0, maxChars);
    const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf("。"), cut.lastIndexOf(". "));
    return lastBreak > maxChars * 0.6 ? `${cut.slice(0, lastBreak + 1).trim()} …` : `${cut.trim()} …`;
  }

  $("quiz-open-weakness-plan")?.addEventListener("click", () => {
    const select = $("quiz-schedule-course");
    if (!select) return;
    select.replaceChildren(...courses.map(c => new Option(c.course_title, c.id)));
    const docCourseId = resolveCourseIdForDoc(quizState.docId);
    const preferredCourse = (docCourseId && courses.some(c => c.id === docCourseId))
      ? docCourseId
      : (selectedCourse && courses.some(c => c.id === selectedCourse) ? selectedCourse : "");
    if (preferredCourse) select.value = preferredCourse;
    weaknessDraft = null;
    weaknessReqSeq++;
    const hasCourses = courses.length > 0;
    $("quiz-schedule-run").disabled = !hasCourses;
    select.disabled = !hasCourses;
    if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
    $("quiz-schedule-result").textContent = "";
    setQuizScheduleStatus(hasCourses ? "" : (english() ? "Create or import a course first." : "請先建立或匯入課程。"));
    syncQuizScheduleButtons(false);
    $("quiz-schedule-dialog")?.showModal();
  });
  $("quiz-schedule-course")?.addEventListener("change", () => {
    weaknessDraft = null;
    weaknessReqSeq++;
    syncQuizScheduleButtons(false);
    $("quiz-schedule-result").textContent = "";
    setQuizScheduleStatus("");
  });
  $("quiz-schedule-run")?.addEventListener("click", async () => {
    const btn = $("quiz-schedule-run");
    const result = $("quiz-schedule-result");
    const select = $("quiz-schedule-course");
    const courseId = select.value;
    if (!courseId) { setQuizScheduleStatus(english() ? "Select a course first." : "請先選擇課程。"); return; }
    const reqSeq = ++weaknessReqSeq;
    btn.disabled = true;
    select.disabled = true;
    if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
    syncQuizScheduleButtons(false);
    setQuizScheduleStatus("");
    result.textContent = english() ? "Generating…" : "正在產生建議…";
    try {
      const data = await post(`/api/courses/${encodeURIComponent(courseId)}/quiz-schedule`, {});
      if (reqSeq !== weaknessReqSeq || select.value !== courseId || !$("quiz-schedule-dialog").open) return;
      if (data.no_data) {
        result.textContent = english()
          ? "No active mistakes to review for this course yet."
          : "目前這門課沒有待複習的弱點紀錄。";
      } else if (data.html) {
        result.innerHTML = data.html;
        if (typeof math === "function") math(result);
      } else {
        result.textContent = data.suggestion || "";
      }
      weaknessDraft = data.suggestion ? { courseId, notes: data.suggestion } : null;
      syncQuizScheduleButtons(Boolean(weaknessDraft));
    } catch (error) {
      if (reqSeq === weaknessReqSeq && $("quiz-schedule-dialog").open) {
        result.textContent = "";
        setQuizScheduleStatus(friendlyError(error));
        syncQuizScheduleButtons(Boolean(weaknessDraft));
      }
    } finally {
      if (reqSeq === weaknessReqSeq) {
        btn.disabled = false;
        select.disabled = false;
        if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
      }
    }
  });
  $("quiz-schedule-save-note")?.addEventListener("click", async () => {
    if (!weaknessDraft?.notes) return;
    const saveBtn = $("quiz-schedule-save-note");
    const runBtn = $("quiz-schedule-run");
    const eventBtn = $("quiz-schedule-event");
    const courseTitle = courses.find(c => c.id === weaknessDraft.courseId)?.course_title || "";
    const nowDt = new Date();
    const pad = n => String(n).padStart(2, "0");
    const today = `${nowDt.getFullYear()}-${pad(nowDt.getMonth() + 1)}-${pad(nowDt.getDate())}`;
    const noteTitle = english()
      ? `${courseTitle || "Study"} · Weakness Review Plan (${today})`
      : `${courseTitle || "課程"} · 錯題複習建議 (${today})`;
    const activeDoc = activeReadableDoc();
    const candidateSourceId = (typeof originalDocument === "function" ? originalDocument(activeDoc) : null) || quizState.docId || null;
    const candidateCourseId = candidateSourceId ? resolveCourseIdForDoc(candidateSourceId) : "";
    const sourceId = candidateSourceId && (!candidateCourseId || candidateCourseId === weaknessDraft.courseId)
      ? candidateSourceId
      : null;
    const markdown = `# ${noteTitle}\n\n${weaknessDraft.notes.trim()}`;

    saveBtn.disabled = true;
    if (runBtn) runBtn.disabled = true;
    if (eventBtn) eventBtn.disabled = true;
    setQuizScheduleStatus("");
    const originalLabel = saveBtn.textContent;
    saveBtn.textContent = tr("正在儲存筆記…");
    try {
      const saved = await post("/api/notes", {
        original_id: sourceId,
        title: noteTitle,
        markdown
      });
      await refreshDocuments();
      $("quiz-schedule-dialog")?.close();
      $("quiz-dialog")?.close();
      if (typeof openNotes === "function") {
        await openNotes(sourceId, "", saved.id);
      }
      showBiiboToast(tr("已儲存至個人筆記"), noteTitle);
    } catch (error) {
      setQuizScheduleStatus(friendlyError(error));
    } finally {
      saveBtn.textContent = originalLabel;
      saveBtn.disabled = false;
      if (runBtn) runBtn.disabled = false;
      if (eventBtn) eventBtn.disabled = false;
    }
  });
  $("quiz-schedule-event")?.addEventListener("click", async () => {
    if (!weaknessDraft) return;
    setQuizScheduleStatus("");
    const eventNotes = trimEventNotesCleanly(weaknessDraft.notes, 500);
    if (typeof window.openCustomEventWithDraft === "function") {
      $("quiz-schedule-dialog").close();
      window.openCustomEventWithDraft({
        title: tr("複習弱點"),
        course_id: weaknessDraft.courseId,
        notes: eventNotes
      });
      return;
    }
    try {
      const tmr = new Date();
      tmr.setDate(tmr.getDate() + 1);
      const pad = n => String(n).padStart(2, "0");
      const tomorrow = `${tmr.getFullYear()}-${pad(tmr.getMonth() + 1)}-${pad(tmr.getDate())}`;
      await post("/api/calendar/events", {
        title: tr("複習弱點"),
        date: tomorrow,
        category: "todo",
        course_id: weaknessDraft.courseId,
        notes: eventNotes,
        source: "quiz_review"
      });
      $("quiz-schedule-dialog").close();
      showBiiboToast(tr("已新增複習事件"), `${tr("複習弱點")} · ${tomorrow}`);
    } catch (error) {
      setQuizScheduleStatus(friendlyError(error));
    }
  });

  // ============================================================
  // Init & Language Sync
  // ============================================================
  document.addEventListener("aita-language", () => {
    renderSyllabusDialogMode();
    renderSyllabusPanel();
    syncContextLabels();
    updateSyllabusFileLabel();
    renderProjectColorGrid();
    renderProjectStagesList();
    renderProjectMilestonesList();
    updateProjectFilesSummary();
    if (activePreviewWeek) showWeekPreviewBanner(activePreviewWeek);
    if (quizState.paused) showPausedBar();
    if ($("quiz-dialog")?.open && quizState.result && !$("quiz-summary").hidden) renderQuizSummary(quizState.result);
    if ($("quiz-dialog")?.open) refreshQuizHistory();
  });

  window.refreshSyllabusPlan();
})();
