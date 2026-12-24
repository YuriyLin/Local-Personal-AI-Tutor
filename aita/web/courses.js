"use strict";

(() => {
  const inCourses = location.pathname === "/courses";
  const page = $("courses-page");
  if (!page) return;

  // ============================================================
  // Palette fallback (mirrors server COURSE_PALETTE WCAG AA pairs)
  // ============================================================
  const DEFAULT_PALETTE = [
    { id: "mint", label_zh: "森綠", label_en: "Forest Mint", accent: "#2d8f74", tint: "#e6f5f0", ink: "#1b5e4b", border: "#b8e2d4" },
    { id: "lavender", label_zh: "薰衣草紫", label_en: "Soft Lavender", accent: "#7b63c7", tint: "#f0ecfb", ink: "#4a368a", border: "#d6cbf5" },
    { id: "amber", label_zh: "暖琥珀", label_en: "Warm Amber", accent: "#c88a2e", tint: "#fdf3e2", ink: "#7c4f0e", border: "#ecd1a2" },
    { id: "slate", label_zh: "晴空藍", label_en: "Sky Slate", accent: "#4a78a8", tint: "#eaf2fa", ink: "#244b73", border: "#c1d8ef" },
    { id: "rose", label_zh: "豆沙紅", label_en: "Dusty Rose", accent: "#c46572", tint: "rgba(196, 101, 114, 0.12)", ink: "#842d3a", border: "rgba(196, 101, 114, 0.30)" },
    { id: "sage", label_zh: "鼠尾草綠", label_en: "Sage Moss", accent: "#5c8c61", tint: "#ebf4ec", ink: "#2d5732", border: "#c3ddc6" },
    { id: "indigo", label_zh: "暮光靛", label_en: "Dusk Indigo", accent: "#5a67b8", tint: "#eceefb", ink: "#2f3a80", border: "#c7cdf2" },
    { id: "terracotta", label_zh: "珊瑚橘", label_en: "Soft Terracotta", accent: "#cc734c", tint: "#fcefEA", ink: "#823c1e", border: "#f1cbb9" }
  ];

  const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
  const WEEKDAY_ZH_SHORT = ["日", "一", "二", "三", "四", "五", "六"];
  const WEEKDAY_ZH_FULL = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  const WEEKDAY_EN_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const WEEKDAY_EN_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTH_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  // ============================================================
  // State
  // ============================================================
  let coursesData = [];
  let customEvents = [];
  let palette = DEFAULT_PALETTE;
  let paletteMap = new Map(palette.map(entry => [entry.id, entry]));

  const now = new Date();
  let viewYear = now.getFullYear();
  let viewMonth = now.getMonth(); // 0..11
  let selectedDate = toLocalIso(now);

  const hiddenCourseIds = new Set(readLocal("biibo-calendar-hidden", []));
  let activeTypeFilter = "all"; // all | lecture | exam | deadline | holiday | activity | custom
  let activeCourseFilter = "all"; // all | course | project

  // Course editor modal state
  let editorCourseId = null; // null = creating manual course/project
  let editorWorkspaceType = "course";
  let editorTab = "basic";
  let editorColor = "mint";
  let editorWeekdays = [1];
  let editorWeeks = [];
  let editorStages = [];
  let editorExams = [];
  let deleteConfirmTimer = 0;
  let deleteArmed = false;

  function isProjectWorkspace(course) {
    if (!course) return false;
    if (course.workspace_type === "project") return true;
    if (course.workspace_type === "course") return false;
    return !Array.isArray(course.weeks) || course.weeks.length === 0;
  }

  /** The courses and projects of the selected term, with the projects that belong to every term. */
  const coursesInTerm = () => coursesData.filter(course => inTerm(course, selectedTerm()));

  // Custom event modal state
  let editingEventId = null;

  // ============================================================
  // Date Math (UTC-safe to match src/courses.ts)
  // ============================================================
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toLocalIso(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function isValidIso(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function parseUtcDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }

  function formatUtcIso(dt) {
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function addUtcDays(iso, days) {
    const dt = parseUtcDate(iso);
    dt.setUTCDate(dt.getUTCDate() + days);
    return formatUtcIso(dt);
  }

  function diffUtcDays(fromIso, toIso) {
    const a = parseUtcDate(fromIso).getTime();
    const b = parseUtcDate(toIso).getTime();
    return Math.round((b - a) / 86_400_000);
  }

  function projectWeekDates(anchorIso, weekNumber, weekdays) {
    if (!isValidIso(anchorIso) || !Number.isInteger(weekNumber) || weekNumber < 1) return [];
    const anchor = parseUtcDate(anchorIso);
    const anchorDay = anchor.getUTCDay();
    const daysSinceMonday = anchorDay === 0 ? 6 : anchorDay - 1;
    const mondayOfWeek1 = new Date(anchor.getTime());
    mondayOfWeek1.setUTCDate(anchor.getUTCDate() - daysSinceMonday);

    const days = Array.isArray(weekdays) && weekdays.length ? weekdays : [1];
    const results = [];
    for (const wd of days) {
      const offsetInWeek = wd === 0 ? 6 : wd - 1;
      const dt = new Date(mondayOfWeek1.getTime());
      dt.setUTCDate(mondayOfWeek1.getUTCDate() + (weekNumber - 1) * 7 + offsetInWeek);
      results.push(formatUtcIso(dt));
    }
    return [...new Set(results)].sort();
  }

  function parseExplicitDate(raw, fallbackYear) {
    const text = String(raw || "").normalize("NFKC").trim();
    if (!text) return null;
    const isoMatch = text.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
    if (isoMatch) {
      const iso = `${isoMatch[1]}-${pad2(isoMatch[2])}-${pad2(isoMatch[3])}`;
      if (isValidIso(iso)) return iso;
    }
    const fullZhMatch = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
    if (fullZhMatch) {
      const iso = `${fullZhMatch[1]}-${pad2(fullZhMatch[2])}-${pad2(fullZhMatch[3])}`;
      if (isValidIso(iso)) return iso;
      return null;
    }
    const year = fallbackYear || new Date().getFullYear();
    const zhMatch = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
    if (zhMatch) {
      const iso = `${year}-${pad2(zhMatch[1])}-${pad2(zhMatch[2])}`;
      if (isValidIso(iso)) return iso;
    }
    const mdMatch = text.match(/(?:^|\s)(\d{1,2})\/(\d{1,2})(?:\b|$)/);
    if (mdMatch) {
      const iso = `${year}-${pad2(mdMatch[1])}-${pad2(mdMatch[2])}`;
      if (isValidIso(iso)) return iso;
    }
    const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    const monthPat = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
    const enMatch = text.match(new RegExp(`\\b${monthPat}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, "i"));
    if (enMatch) {
      const m = months[enMatch[1].slice(0, 3).toLowerCase()];
      const y = enMatch[3] ? Number(enMatch[3]) : year;
      const iso = `${y}-${pad2(m)}-${pad2(enMatch[2])}`;
      if (isValidIso(iso)) return iso;
    }
    const dayFirstMatch = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthPat}\\.?,?\\s+(\\d{4})\\b`, "i"));
    if (dayFirstMatch) {
      const iso = `${dayFirstMatch[3]}-${pad2(months[dayFirstMatch[2].slice(0, 3).toLowerCase()])}-${pad2(dayFirstMatch[1])}`;
      if (isValidIso(iso)) return iso;
    }
    return null;
  }

  function getPalette(colorId) {
    return paletteMap.get(colorId) || palette[0] || DEFAULT_PALETTE[0];
  }

  function formatWeekdayList(weekdays) {
    const days = Array.isArray(weekdays) && weekdays.length ? weekdays : [1];
    const sorted = [...new Set(days)].sort((a, b) => WEEKDAY_ORDER.indexOf(a) - WEEKDAY_ORDER.indexOf(b));
    if (english()) {
      return sorted.map(d => WEEKDAY_EN_SHORT[d]).join(", ");
    }
    return `每週${sorted.map(d => WEEKDAY_ZH_SHORT[d]).join("、")}`;
  }

  function formatDisplayDate(iso) {
    if (!isValidIso(iso)) return iso;
    const dt = parseUtcDate(iso);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    const d = dt.getUTCDate();
    if (english()) return `${MONTH_EN[m]} ${d}, ${y}`;
    return `${y} 年 ${m + 1} 月 ${d} 日`;
  }

  function formatDisplayWeekday(iso) {
    if (!isValidIso(iso)) return "";
    const wd = parseUtcDate(iso).getUTCDay();
    return english() ? WEEKDAY_EN_FULL[wd] : WEEKDAY_ZH_FULL[wd];
  }

  function weekTypeLabel(type) {
    const map = english()
      ? { lecture: "Lecture", holiday: "Holiday", exam: "Exam", activity: "Activity" }
      : { lecture: "授課", holiday: "放假", exam: "考試", activity: "活動" };
    return map[type] || map.lecture;
  }

  function customCategoryLabel(cat) {
    const map = english()
      ? { todo: "To-do", deadline: "Due", exam: "Exam", reminder: "Note" }
      : { todo: "待辦", deadline: "截止", exam: "考試", reminder: "提醒" };
    return map[cat] || map.todo;
  }

  function customCategoryColors(cat, course) {
    if (cat === "exam") {
      return { accent: "#c8433e", tint: "#fdeeed", ink: "#8f2420", border: "#f2c1be", dot: course ? getPalette(course.schedule?.color).accent : "#c8433e" };
    }
    if (cat === "deadline") {
      return { accent: "#c88a2e", tint: "#fdf3e2", ink: "#7c4f0e", border: "#ecd1a2", dot: course ? getPalette(course.schedule?.color).accent : "#c88a2e" };
    }
    if (cat === "reminder") {
      return { accent: "#7b63c7", tint: "#f0ecfb", ink: "#4a368a", border: "#d6cbf5", dot: course ? getPalette(course.schedule?.color).accent : "#7b63c7" };
    }
    if (course) {
      const p = getPalette(course.schedule?.color);
      return { accent: p.accent, tint: p.tint, ink: p.ink, border: p.border, dot: p.accent };
    }
    return { accent: "#2d8f74", tint: "#e6f5f0", ink: "#1b5e4b", border: "#b8e2d4", dot: "#2d8f74" };
  }

  // ============================================================
  // Calendar Event Projection & Filtering
  // ============================================================
  // Milestone kinds and dates come resolved from the server (src/timeline.ts), so the calendar and the
  // scheduler always agree. This copy only classifies week titles.
  function milestoneKind(title, fallback = "activity") {
    const text = String(title || "").normalize("NFKC");
    if (/\b(?:deadline|due|submit|submission|turn\s+in|hand\s+in)\b|截止|繳交|提交/i.test(text)) return "deadline";
    if (/\bannounce(?:d|ment)?s?\b|公布|公告|放榜/i.test(text)) return "activity";
    if (/\b(?:presentations?|reports?|demos?|reviews?|discussions?)\b|發表|展示|報告|檢討/i.test(text)) return "activity";
    return /\b(?:mid[\s-]?terms?|final\s+exams?|exams?|quiz(?:zes)?|tests?)\b|期中考|期末考|考試|小考|測驗/i.test(text) ? "exam" : fallback;
  }

  function calendarTypeLabel(type) {
    if (type === "deadline") return customCategoryLabel("deadline");
    return type === "activity" ? tr("報告 / 活動") : weekTypeLabel(type);
  }

  const EVENT_WEIGHT = { lecture: 1, holiday: 2, activity: 2, exam: 3, deadline: 3 };

  // A milestone without a date is only a gap when no start date could give it one.
  function undatedMilestones(course) {
    const hasAnchor = Boolean(course.schedule_info?.anchor);
    return (course.exams || []).filter(ex => !ex.resolved_date && (hasAnchor || !ex.linked_week));
  }

  function needsStartDate(course) {
    return !isProjectWorkspace(course) && Boolean(course.weeks?.length) && !course.schedule_info?.anchor;
  }

  function courseCalendarItems(course) {
    const items = [];
    const p = getPalette(course.schedule?.color);
    const milestones = (course.exams || []).filter(ex => isValidIso(ex.resolved_date));
    const merged = new Set();

    for (const week of course.weeks || []) {
      const dates = week.dates || [];
      if (!dates.length) continue;
      const type = week.week_type === "exam" ? milestoneKind(week.title, "exam") : week.week_type || "lecture";
      const recurring = type === "lecture" || type === "holiday";
      // An exam or activity week and the milestone that names it are one event, shown on the milestone's date
      // even when that is not a class day.
      const exam = recurring ? null : milestones.find(ex => !merged.has(ex) && ex.linked_week === week.week_number);
      if (exam) merged.add(exam);
      const eventType = exam && (EVENT_WEIGHT[exam.kind] || 0) > EVENT_WEIGHT[type] ? exam.kind : type;
      // Lectures & holidays appear on all meeting weekdays; exams and activities on the first one.
      for (const d of exam ? [exam.resolved_date] : recurring ? dates : dates.slice(0, 1)) {
        items.push({
          id: `week-${course.id}-${week.week_number}-${d}`,
          date: d,
          kind: "course_week",
          eventType,
          visualWeight: EVENT_WEIGHT[eventType] || 1,
          course,
          week,
          ...(exam ? { exam } : {}),
          palette: p,
          title: exam?.title || week.title,
          shortLabel: `W${week.week_number}`,
          time: ""
        });
      }
    }

    for (const ex of milestones) {
      if (merged.has(ex)) continue;
      const sameTitle = items.find(item => !item.exam && item.date === ex.resolved_date
        && item.title.toLowerCase() === String(ex.title || "").toLowerCase());
      if (sameTitle) {
        sameTitle.exam = ex;
        continue;
      }
      items.push({
        id: `exam-${course.id}-${course.exams.indexOf(ex)}`,
        date: ex.resolved_date,
        kind: "course_exam",
        eventType: ex.kind || "activity",
        visualWeight: EVENT_WEIGHT[ex.kind] || 2,
        course,
        exam: ex,
        palette: p,
        title: ex.title,
        shortLabel: ex.linked_week ? `W${ex.linked_week}` : "",
        time: ""
      });
    }
    return items;
  }

  function buildAllCalendarItems() {
    const byDate = new Map();
    const pushItem = (date, item) => {
      if (!isValidIso(date)) return;
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(item);
    };

    const courseById = new Map(coursesData.map(c => [c.id, c]));

    for (const course of coursesInTerm()) {
      if (hiddenCourseIds.has(course.id)) continue;
      for (const item of courseCalendarItems(course)) pushItem(item.date, item);
    }

    for (const evt of customEvents) {
      if (evt.course_id && hiddenCourseIds.has(evt.course_id)) continue;
      const linkedCourse = evt.course_id ? courseById.get(evt.course_id) || null : null;
      if (linkedCourse && !inTerm(linkedCourse, selectedTerm())) continue;
      const colors = customCategoryColors(evt.category, linkedCourse);
      pushItem(evt.date, {
        id: `custom-${evt.id}`,
        date: evt.date,
        kind: "custom",
        eventType: evt.category === "exam" || evt.category === "deadline" ? evt.category : "custom",
        customCategory: evt.category,
        visualWeight: 3,
        course: linkedCourse,
        event: evt,
        palette: colors,
        title: evt.title,
        shortLabel: customCategoryLabel(evt.category),
        time: evt.time || ""
      });
    }

    // Apply type filter & sort within each date by visualWeight DESC -> time ASC -> title
    const filtered = new Map();
    for (const [date, list] of byDate.entries()) {
      const kept = list.filter(item => {
        if (activeTypeFilter === "all") return true;
        if (activeTypeFilter === "custom") return item.kind === "custom";
        if (activeTypeFilter === "exam" || activeTypeFilter === "deadline") return item.eventType === activeTypeFilter;
        return item.kind !== "custom" && item.eventType === activeTypeFilter;
      });
      if (!kept.length) continue;
      kept.sort((a, b) => {
        if (b.visualWeight !== a.visualWeight) return b.visualWeight - a.visualWeight;
        if (a.time && b.time && a.time !== b.time) return a.time.localeCompare(b.time);
        if (a.time && !b.time) return -1;
        if (!a.time && b.time) return 1;
        return a.title.localeCompare(b.title);
      });
      filtered.set(date, kept);
    }
    return filtered;
  }

  function findNextMilestone(course) {
    const today = toLocalIso(new Date());
    const projectMode = isProjectWorkspace(course);

    const candidates = [];
    const add = (title, date, kind) => {
      if (!date || date < today) return;
      const days = diffUtcDays(today, date);
      if (projectMode || days <= 30) candidates.push({ title, date, days, urgent: kind !== "activity" });
    };
    const scheduledWeeks = new Set();
    for (const ex of course.exams || []) {
      if (ex.resolved_date && ex.linked_week) scheduledWeeks.add(ex.linked_week);
      add(ex.title, ex.resolved_date, ex.kind);
    }
    for (const week of course.weeks || []) {
      if (scheduledWeeks.has(week.week_number) || (week.week_type !== "exam" && !week.milestone)) continue;
      const title = week.milestone || week.title;
      const classDate = week.dates?.[0];
      const written = classDate ? parseExplicitDate(title, Number(classDate.slice(0, 4))) : null;
      const weekKind = milestoneKind(week.title, week.week_type === "exam" ? "exam" : "activity");
      add(title, written || classDate, milestoneKind(title, weekKind));
    }
    for (const event of customEvents) {
      if (event.course_id === course.id && !event.completed && (event.category === "exam" || event.category === "deadline")) {
        add(event.title, event.date, event.category);
      }
    }
    candidates.sort((a, b) => a.date.localeCompare(b.date));
    const upcoming = candidates.find(item => item.urgent) || (projectMode ? candidates[0] : undefined);
    return { next: upcoming || candidates[0], upcoming };
  }

  function updateCarouselScrollState() {
    const grid = $("courses-grid");
    const carousel = $("courses-carousel");
    const prevBtn = $("courses-scroll-prev");
    const nextBtn = $("courses-scroll-next");
    if (!grid || !carousel) return;
    const maxScroll = Math.max(0, grid.scrollWidth - grid.clientWidth);
    const hasOverflow = maxScroll > 2;
    const canLeft = hasOverflow && grid.scrollLeft > 2;
    const canRight = hasOverflow && grid.scrollLeft < maxScroll - 2;
    carousel.classList.toggle("has-scroll-left", canLeft);
    carousel.classList.toggle("has-scroll-right", canRight);
    if (prevBtn) prevBtn.disabled = !canLeft;
    if (nextBtn) nextBtn.disabled = !canRight;
  }

  // ============================================================
  // Rendering: Course Overview Cards
  // ============================================================
  let shownTerm = "";
  function renderTermControls() {
    const term = selectedTerm();
    shownTerm = term;
    const past = term !== "all" && term < schoolTerms.current;
    fillTermSelect($("term-select"), schoolTerms.list, term, { all: true });
    $("semester-start-field").hidden = term === "all";
    const start = $("semester-start-input");
    if (document.activeElement !== start) start.value = schoolTerms.starts[term] || "";
    $("term-history").hidden = !past;
    if (past) {
      $("term-history-text").textContent = english()
        ? `You are viewing a past term: ${termLabel(term)}. Everything can still be opened and edited.`
        : `正在檢視歷史學期：${termLabel(term)}。內容仍可開啟與編輯。`;
    }
    // Schedules only cover today onwards, so a past term has nothing to schedule.
    $("cal-toolbar-smart-btn").hidden = past;
  }

  /** The day to open for a term: today for the current one, else its first day of class. */
  function dayInTerm(term) {
    if (term === "all" || term === schoolTerms.current) return toLocalIso(new Date());
    const [year, semester] = term.split("-").map(Number);
    return schoolTerms.starts[term] || (semester === 1 ? `${year}-09-01` : `${year + 1}-02-01`);
  }

  function showTerm(term, date = dayInTerm(term)) {
    selectTerm(term);
    renderTermControls();
    renderCoursesGrid();
    goToDate(date);
  }

  function renderCoursesGrid() {
    const grid = $("courses-grid");
    const empty = $("courses-empty");
    const filteredEmpty = $("courses-filtered-empty");
    const controls = $("courses-controls");
    const carousel = $("courses-carousel");
    const headerActions = $("courses-header-actions");
    if (!grid || !empty) return;

    const termCourses = coursesInTerm();
    const totalAll = termCourses.length;
    const projectCount = termCourses.filter(isProjectWorkspace).length;
    const courseCount = totalAll - projectCount;

    for (const btn of document.querySelectorAll(".courses-filter-btn")) {
      const f = btn.dataset.courseFilter;
      btn.setAttribute("aria-pressed", String(f === activeCourseFilter));
      const lbl = btn.querySelector(".courses-filter-label");
      if (lbl) {
        lbl.textContent = f === "project"
          ? (english() ? "Projects" : "專案")
          : f === "course"
            ? (english() ? "Courses" : "課程")
            : (english() ? "All" : "全部");
      }
      const badge = btn.querySelector("[data-filter-count]");
      if (badge) {
        badge.textContent = String(f === "project" ? projectCount : f === "course" ? courseCount : totalAll);
      }
    }

    if (!totalAll) {
      const elsewhere = coursesData.length > 0;
      $("courses-empty-title").textContent = tr(elsewhere ? "這個學期還沒有課程或專案" : "還沒有建立任何課程或專案");
      $("courses-empty-text").textContent = tr(elsewhere
        ? "匯入課綱或建立專案後會收在這個學期。其他學期的內容可從上方的學期選單查看。"
        : "匯入課綱 PDF／截圖讓 BIIBO 自動規劃週次課程，或直接建立競賽／專題專案空間。");
      grid.hidden = true;
      if (carousel) carousel.hidden = true;
      if (controls) controls.hidden = true;
      if (filteredEmpty) filteredEmpty.hidden = true;
      empty.hidden = false;
      if (headerActions) headerActions.hidden = true;
      grid.replaceChildren();
      return;
    }

    empty.hidden = true;
    if (controls) controls.hidden = false;
    if (headerActions) headerActions.hidden = false;

    const filteredCourses = termCourses.filter(c => {
      if (activeCourseFilter === "project") return isProjectWorkspace(c);
      if (activeCourseFilter === "course") return !isProjectWorkspace(c);
      return true;
    });

    if (!filteredCourses.length) {
      grid.hidden = true;
      if (carousel) carousel.hidden = true;
      if (filteredEmpty) {
        filteredEmpty.hidden = false;
        filteredEmpty.textContent = activeCourseFilter === "project"
          ? (english() ? "No projects yet. Click “+ New Project” above to create one." : "目前還沒有專案空間，可點擊右上角「＋ 建立專案」。")
          : (english() ? "No courses yet. Import a syllabus or create a course above." : "目前還沒有週次課程，可點擊右上角「＋ 匯入課綱」或「＋ 手動新增課程」。");
      }
      grid.replaceChildren();
      updateCarouselScrollState();
      return;
    }

    if (filteredEmpty) filteredEmpty.hidden = true;
    if (carousel) carousel.hidden = false;
    grid.hidden = false;
    const frag = document.createDocumentFragment();

    for (const course of filteredCourses) {
      const p = getPalette(course.schedule?.color);
      const isProject = isProjectWorkspace(course);
      const weeks = course.weeks || [];
      const stages = Array.isArray(course.stages) ? course.stages : [];
      const lectureWeeks = weeks.filter(w => w.requires_material !== false && (w.week_type || "lecture") === "lecture");
      const readyWeeks = lectureWeeks.filter(w => Number(w.material_count || 0) > 0);
      const pct = lectureWeeks.length ? Math.round((readyWeeks.length / lectureWeeks.length) * 100) : 100;
      const { next, upcoming } = findNextMilestone(course);

      const card = element("article", undefined, `course-card${isProject ? " is-project-card" : ""}`);
      card.style.setProperty("--course-accent", p.accent);
      card.style.setProperty("--course-tint", p.tint);
      card.style.setProperty("--course-ink", p.ink);
      card.style.setProperty("--course-border", p.border);

      // Header: color dot + title + schedule info
      const head = element("div", undefined, "course-card-head");
      const titleGroup = element("div", undefined, "course-card-title-group");
      const dot = element("span", undefined, "course-color-dot");
      dot.setAttribute("aria-hidden", "true");
      const titleEl = element("h3", course.course_title, "course-card-title");
      titleEl.title = course.course_title;
      titleGroup.append(dot, titleEl);

      const titleRow = element("div", undefined, "course-card-title-row");
      titleRow.append(titleGroup);
      if (upcoming) {
        const text = upcoming.days === 0 ? (english() ? "Today" : "今天")
          : (english() ? `In ${upcoming.days}d` : `${upcoming.days} 天後`);
        const badge = element("span", text, "course-card-countdown");
        badge.title = upcoming.title;
        titleRow.append(badge);
      }
      const menu = element("div", undefined, "course-card-menu");
      menu.id = `course-card-actions-${course.id}`;
      menu.setAttribute("popover", "auto");
      const menuButton = element("button", "⋯", "course-card-menu-button");
      menuButton.type = "button";
      menuButton.title = isProject
        ? (english() ? "Project actions" : "專案操作")
        : (english() ? "Course actions" : "課程操作");
      menuButton.setAttribute("aria-label", `${menuButton.title} · ${course.course_title}`);
      menuButton.setAttribute("popovertarget", menu.id);
      const closeMenu = () => {
        menu.hidePopover();
        menuButton.focus();
      };
      if (isProject) {
        menu.append(
          button(english() ? "Import project materials" : "匯入專案資料", () => {
            closeMenu();
            location.href = `/?course=${encodeURIComponent(course.id)}&import=1`;
          }),
          button(english() ? "Edit project settings" : "編輯專案設定", () => {
            closeMenu();
            openCourseEditor(course);
          })
        );
      } else {
        menu.append(
          button(english() ? "Update syllabus (AI re-import)" : "更新課綱（AI 重新匯入）", () => {
            closeMenu();
            window.openSyllabusDialogForCourse?.(course);
          })
        );
      }
      menu.append(
        button(
          isProject
            ? (english() ? "Remove project" : "移除專案規劃")
            : (english() ? "Remove course plan" : "移除課程規劃"),
          async () => {
            closeMenu();
            menuButton.disabled = true;
            try {
              const result = await window.biiboDeleteCourse(course, isProject);
              if (!result) return;
              await afterCourseDeleted(course, result, isProject);
              (grid.querySelector(".course-card-menu-button") || $("courses-empty-create"))?.focus();
            } finally {
              menuButton.disabled = false;
            }
          },
          "course-card-remove"
        )
      );
      titleRow.append(menuButton, menu);

      const scheduleMeta = element("p", undefined, "course-card-schedule");
      if (isProject) {
        const projParts = [tr("專案 / 競賽")];
        if (!course.term_id || selectedTerm() === "all") projParts.push(termLabel(course.term_id));
        if (course.schedule?.location) projParts.push(course.schedule.location);
        scheduleMeta.textContent = projParts.join(" · ");
      } else {
        const schedParts = [formatWeekdayList(course.schedule?.weekdays)];
        if (selectedTerm() === "all") schedParts.unshift(termLabel(course.term_id));
        if (course.schedule?.location) schedParts.push(course.schedule.location);
        if (course.schedule?.start_date_override) {
          schedParts.push(english()
            ? `Starts ${course.schedule.start_date_override}`
            : `開學 ${course.schedule.start_date_override}`);
        }
        scheduleMeta.textContent = schedParts.join(" · ");
      }
      scheduleMeta.title = scheduleMeta.textContent;
      head.append(titleRow, scheduleMeta);

      // Info block: differentiated for Course vs Project
      const info = element("div", undefined, "course-card-info");
      if (isProject) {
        const totalDocs = Number(course.total_materials_count ?? stages.reduce((acc, s) => acc + Number(s.material_count || 0), 0));
        const projectTodos = customEvents.filter(e => e.course_id === course.id);
        const doneTodos = projectTodos.filter(e => e.completed).length;

        const metaRow = element("p", undefined, "course-card-meta");
        metaRow.append(element("span", english()
          ? `${stages.length} categories · ${totalDocs} files`
          : `${stages.length} 個分類 · ${totalDocs} 份資料`));
        if (projectTodos.length > 0) {
          metaRow.append(element("span", english() ? `${doneTodos}/${projectTodos.length} tasks` : `待辦 ${doneTodos}/${projectTodos.length}`, "course-progress-pct"));
        } else {
          const officialCount = stages.filter(s => s.official).length;
          if (officialCount > 0) {
            metaRow.append(element("span", english() ? `${officialCount} official` : `${officialCount} 官方規範`, "course-progress-pct"));
          }
        }
        info.append(metaRow);

        if (projectTodos.length > 0) {
          const todoPct = Math.round((doneTodos / projectTodos.length) * 100);
          const track = element("div", undefined, "course-progress-track");
          track.setAttribute("role", "progressbar");
          track.setAttribute("aria-label", english() ? "Project tasks progress" : "專案待辦進度");
          track.setAttribute("aria-valuemin", "0");
          track.setAttribute("aria-valuemax", "100");
          track.setAttribute("aria-valuenow", String(todoPct));
          const fill = element("div", undefined, "course-progress-fill");
          fill.style.width = `${todoPct}%`;
          track.append(fill);
          info.append(track);
        }
      } else {
        const metaRow = element("p", undefined, "course-card-meta");
        metaRow.append(element("span", english()
          ? `${weeks.length} units · Slides ${readyWeeks.length}/${lectureWeeks.length}`
          : `${weeks.length} 週單元 · 講義 ${readyWeeks.length}/${lectureWeeks.length}`));
        metaRow.append(element("span", `${pct}%`, "course-progress-pct"));

        const track = element("div", undefined, "course-progress-track");
        track.setAttribute("role", "progressbar");
        track.setAttribute("aria-label", english() ? "Slide coverage" : "講義備齊進度");
        track.setAttribute("aria-valuemin", "0");
        track.setAttribute("aria-valuemax", "100");
        track.setAttribute("aria-valuenow", String(pct));
        const fill = element("div", undefined, "course-progress-fill");
        fill.style.width = `${pct}%`;
        track.append(fill);
        info.append(metaRow, track);
      }

      // Next milestone or summary
      const footInfo = element("p", undefined, next ? "course-card-milestone" : "course-card-summary");
      if (next) {
        const year = Number(next.date.slice(0, 4));
        const datePattern = /\s*[（(]((?:\d{4}[-/.])?\d{1,2}[-/.]\d{1,2})(?:\s*\([a-z.]+\))?\s*[)）]|\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}\/\d{1,2})\b/gi;
        const name = next.title.trim().replace(datePattern,
          (match, wrapped) => parseExplicitDate(wrapped || match, year) === next.date ? "" : match)
          .trim().replace(/[-·–／/\s]+$/, "");
        const shortDate = next.date.slice(5).replace("-", "/");
        footInfo.append(element("span", name || next.title, "course-card-milestone-text"), element("span", `· ${shortDate}`));
        footInfo.title = `${name || next.title} · ${shortDate}`;
      } else {
        footInfo.textContent = course.summary?.trim() || (isProject
          ? (english() ? "No upcoming milestones yet" : "尚未設定專案截止日或里程碑")
          : tr("近期無排定考試或截止日"));
        footInfo.title = footInfo.textContent;
      }
      info.append(footInfo);

      // Action bar
      const actions = element("div", undefined, "course-card-actions");
      const openWs = element("a", english() ? "Workspace" : "進入工作區", "course-card-btn is-primary");
      openWs.href = `/?course=${encodeURIComponent(course.id)}`;

      const editBtn = button(
        isProject
          ? (english() ? "Edit project" : "編輯專案與時程")
          : (english() ? "Edit & schedule" : "編輯與排程"),
        () => openCourseEditor(course),
        "course-card-btn"
      );

      actions.append(openWs, editBtn);
      card.append(head, info, actions);
      frag.append(card);
    }

    grid.replaceChildren(frag);
    requestAnimationFrame(updateCarouselScrollState);
  }

  // ============================================================
  // Rendering: Calendar Filters & Monthly Grid
  // ============================================================
  function renderCalendarFilters() {
    const typeContainer = $("cal-type-filters");
    if (typeContainer) {
      const types = english()
        ? [
            ["all", "All"],
            ["lecture", "Lectures"],
            ["exam", "Exams"],
            ["deadline", "Due"],
            ["holiday", "Holidays"],
            ["activity", calendarTypeLabel("activity")],
            ["custom", "Custom"]
          ]
        : [
            ["all", "全部"],
            ["lecture", "授課"],
            ["exam", "考試"],
            ["deadline", "截止"],
            ["holiday", "放假"],
            ["activity", calendarTypeLabel("activity")],
            ["custom", "自訂"]
          ];
      const frag = document.createDocumentFragment();
      for (const [id, label] of types) {
        const btn = button(label, () => {
          activeTypeFilter = id;
          renderCalendar();
          typeContainer.querySelector(`[data-type="${id}"]`)?.focus();
        }, "cal-type-btn");
        btn.dataset.type = id;
        btn.setAttribute("aria-pressed", String(activeTypeFilter === id));
        frag.append(btn);
      }
      typeContainer.replaceChildren(frag);
    }

    const courseContainer = $("cal-course-filters");
    if (courseContainer) {
      const termCourses = coursesInTerm();
      if (!termCourses.length) {
        courseContainer.hidden = true;
        courseContainer.replaceChildren();
      } else {
        courseContainer.hidden = false;
        const frag = document.createDocumentFragment();
        for (const course of termCourses) {
          const p = getPalette(course.schedule?.color);
          const visible = !hiddenCourseIds.has(course.id);
          const chip = element("button", undefined, `cal-course-toggle${visible ? " is-active" : ""}`);
          chip.type = "button";
          chip.dataset.courseId = course.id;
          chip.title = course.course_title;
          chip.setAttribute("aria-pressed", String(visible));
          chip.style.setProperty("--course-accent", p.accent);
          chip.style.setProperty("--course-tint", p.tint);
          chip.style.setProperty("--course-ink", p.ink);
          chip.style.setProperty("--course-border", p.border);
          const dot = element("span", undefined, "cal-course-dot");
          dot.setAttribute("aria-hidden", "true");
          const name = element("span", course.course_title, "cal-course-name");
          chip.append(dot, name);
          chip.addEventListener("click", () => {
            if (hiddenCourseIds.has(course.id)) hiddenCourseIds.delete(course.id);
            else hiddenCourseIds.add(course.id);
            try { saveLocal("biibo-calendar-hidden", [...hiddenCourseIds]); } catch { /* the choice still applies now */ }
            renderCalendar();
            [...courseContainer.querySelectorAll(".cal-course-toggle")].find(el => el.dataset.courseId === course.id)?.focus();
          });
          frag.append(chip);
        }
        courseContainer.replaceChildren(frag);
      }
    }

  }

  // ============================================================
  // Rendering: what the calendar cannot show yet, and how to fix it
  // ============================================================
  async function saveCourseStart(course, startDate) {
    const url = `/api/courses/${encodeURIComponent(course.id)}`;
    await parseJson(await api(url, {
      method: "PUT",
      ...json({ schedule: { ...course.schedule, start_date_override: startDate } })
    }), url);
    await loadCoursesData();
    window.showBiiboToast?.(
      english() ? "Start date saved" : "已設定開學日",
      `${course.course_title} · ${startDate}`
    );
  }

  function noticeRow(text, actions) {
    const row = element("div", undefined, "cal-notice");
    const wrap = element("div", undefined, "cal-notice-actions");
    wrap.append(...actions);
    row.append(element("p", text, "cal-notice-text"), wrap);
    return row;
  }

  function renderCalendarNotices() {
    const box = $("cal-notices");
    if (!box) return;
    const rows = [];
    const dismissed = readLocal("biibo-calendar-notices", []);

    const term = selectedTerm();
    const monthTerm = termOfYearMonth(viewYear, viewMonth + 1);
    if (term !== "all" && monthTerm !== term && schoolTerms.list.some(item => item.id === monthTerm && item.count)) {
      rows.push(noticeRow(
        english()
          ? `This month is in ${termLabel(monthTerm)}. Its courses are not shown.`
          : `這個月屬於 ${termLabel(monthTerm)}，該學期的課程目前沒有顯示。`,
        [button(english() ? "Switch to that term" : "切換到該學期", () => {
          showTerm(monthTerm, selectedDate);
          $("cal-prev-month")?.focus();
        }, "cal-notice-btn")]
      ));
    }

    const termCourses = coursesInTerm();
    const missing = termCourses.filter(needsStartDate);
    if (missing.length) {
      const weeks = missing.reduce((sum, c) => sum + c.weeks.length, 0);
      const names = missing.map(c => c.course_title).join(english() ? ", " : "、");
      const allSuggested = missing.every(c => c.schedule_info.suggested_start);
      rows.push(noticeRow(
        english()
          ? `${weeks} weeks are not on the calendar because ${missing.length} course${missing.length > 1 ? "s have" : " has"} no start date${allSuggested ? "" : `: ${names}`}`
          : `有 ${weeks} 週還沒排上月曆，因為 ${missing.length} 門課沒有開學日${allSuggested ? "" : `：${names}`}`,
        [button(english() ? "Set first day of term" : "設定學期開學日", () => {
          if (selectedTerm() === "all") showTerm(missing[0].term_id);
          const input = $("semester-start-input");
          input?.scrollIntoView({ block: "center" });
          input?.focus();
          try { input?.showPicker?.(); } catch { /* the field is focused either way */ }
        }, "cal-notice-btn")]
      ));
    }

    for (const course of termCourses) {
      const hint = course.schedule_info?.suggested_start;
      if (!hint || isProjectWorkspace(course) || !course.weeks?.length) continue;
      const unset = !course.schedule_info.anchor;
      // One date that disagrees with a start date the user chose is not enough to question it.
      if (!unset && hint.votes < 2) continue;
      const key = `${course.id}:${hint.date}`;
      if (dismissed.includes(key)) continue;
      const basis = hint.basis[0];
      const evidence = english()
        ? `“${basis.title}” is on ${basis.date} in Week ${basis.week}`
        : `「${basis.title}」在 ${basis.date}，是第 ${basis.week} 週`;
      const text = unset
        ? (english()
          ? `${course.course_title}: ${evidence}, so Week 1 starts ${hint.date}.`
          : `${course.course_title}：${evidence}，推算第 1 週從 ${hint.date} 開始。`)
        : (english()
          ? `${course.course_title}: ${evidence}, which does not match the start date ${course.schedule_info.anchor}.`
          : `${course.course_title}：${evidence}，和目前的開學日 ${course.schedule_info.anchor} 對不起來。`);
      const apply = button(english() ? `Use ${hint.date}` : `使用 ${hint.date}`, () => saveCourseStart(course, hint.date), "cal-notice-btn");
      const dismiss = button(english() ? "Dismiss" : "忽略", () => {
        try { saveLocal("biibo-calendar-notices", [...dismissed, key].slice(-60)); } catch { /* shown again next time */ }
        renderCalendarNotices();
        $("cal-prev-month")?.focus();
      }, "cal-notice-btn is-quiet");
      rows.push(noticeRow(text, [apply, dismiss]));
    }

    for (const course of termCourses) {
      const undated = undatedMilestones(course);
      if (!undated.length) continue;
      const names = undated.slice(0, 3).map(ex => ex.title).join(english() ? ", " : "、");
      const more = undated.length > 3 ? "…" : "";
      rows.push(noticeRow(
        english()
          ? `${course.course_title}: ${undated.length} milestone${undated.length > 1 ? "s have" : " has"} no date (${names}${more})`
          : `${course.course_title}：${undated.length} 個時程還沒有日期（${names}${more}）`,
        [button(english() ? "Add dates" : "補上日期", () => openCourseEditor(course, "exams"), "cal-notice-btn")]
      ));
    }

    box.replaceChildren(...rows);
    box.hidden = !rows.length;
  }

  function renderWeekdayHeader() {
    const header = $("cal-weekdays");
    if (!header) return;
    const labelsList = english()
      ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
      : ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];
    header.replaceChildren(...labelsList.map((txt, idx) =>
      element("div", txt, `cal-weekday-cell${idx >= 5 ? " is-weekend" : ""}`)
    ));
  }

  function buildCellEventNode(item) {
    if (item.visualWeight === 1) {
      // Low weight: subtle unboxed dot + single-line text for regular lectures
      const row = element("div", undefined, "cal-evt-lecture");
      const dot = element("span", undefined, "cal-evt-dot");
      dot.style.backgroundColor = item.palette.accent;
      const text = element("span", `${item.shortLabel} ${item.title}`, "cal-evt-text");
      row.append(dot, text);
      return row;
    }

    if (item.visualWeight === 2) {
      // Mid weight: soft hairline tag for holiday / activity
      const tag = element("div", undefined, `cal-evt-mid is-${item.eventType}`);
      // The full "報告 / 活動" label would leave no room for the title in a cell.
      const prefix = element("span", weekTypeLabel(item.eventType), "cal-evt-prefix");
      const text = element("span", item.title, "cal-evt-text");
      tag.append(prefix, text);
      return tag;
    }

    // High weight: paired ~12% tint + deep WCAG AA ink + crisp border
    const completed = item.kind === "custom" && Boolean(item.event?.completed);
    const block = element("div", undefined, `cal-evt-high${completed ? " is-completed" : ""}`);
    block.style.backgroundColor = item.palette.tint;
    block.style.color = item.palette.ink;
    block.style.borderColor = item.palette.border;

    const prefixLabel = item.kind === "custom"
      ? customCategoryLabel(item.customCategory)
      : calendarTypeLabel(item.eventType);
    const prefix = element("span", prefixLabel, "cal-evt-prefix");
    const text = element("span", item.title, "cal-evt-text");
    block.append(prefix, text);
    return block;
  }

  function goToDate(iso, focusCell = false) {
    selectedDate = iso;
    const dt = parseUtcDate(iso);
    viewYear = dt.getUTCFullYear();
    viewMonth = dt.getUTCMonth();
    renderCalendar();
    if (focusCell) $("cal-grid")?.querySelector(`[data-date="${iso}"]`)?.focus();
  }

  // Shows another month and keeps a selected day in it, so the grid always has one focusable cell.
  function shiftMonth(delta, focusCell = false) {
    const target = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(Number(selectedDate.slice(8)), lastDay));
    goToDate(formatUtcIso(target), focusCell);
  }

  function onCalendarKeydown(event) {
    const iso = event.target.closest?.("[data-date]")?.dataset.date;
    if (!iso || event.altKey || event.ctrlKey || event.metaKey) return;
    const weekday = (parseUtcDate(iso).getUTCDay() + 6) % 7;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      goToDate(addUtcDays(iso, step), true);
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      shiftMonth(event.key === "PageUp" ? -1 : 1, true);
    }
  }

  function renderCalendar() {
    renderCalendarNotices();
    renderCalendarFilters();
    renderWeekdayHeader();

    const titleEl = $("cal-month-title");
    if (titleEl) {
      titleEl.textContent = english()
        ? `${MONTH_EN[viewMonth]} ${viewYear}`
        : `${viewYear} 年 ${viewMonth + 1} 月`;
    }

    const itemsByDate = buildAllCalendarItems();
    const grid = $("cal-grid");
    if (!grid) return;

    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const firstWeekday = firstOfMonth.getUTCDay();
    const leadingDays = firstWeekday === 0 ? 6 : firstWeekday - 1;
    const gridStartIso = addUtcDays(formatUtcIso(firstOfMonth), -leadingDays);
    const todayIso = toLocalIso(new Date());

    const frag = document.createDocumentFragment();
    let row = null;
    for (let i = 0; i < 42; i++) {
      if (i % 7 === 0) {
        row = element("div", undefined, "calendar-row");
        row.setAttribute("role", "row");
        frag.append(row);
      }
      const iso = addUtcDays(gridStartIso, i);
      const dt = parseUtcDate(iso);
      const inCurrentMonth = dt.getUTCMonth() === viewMonth && dt.getUTCFullYear() === viewYear;
      const isToday = iso === todayIso;
      const isSelected = iso === selectedDate;
      const dayItems = itemsByDate.get(iso) || [];

      const cell = element("button", undefined, "calendar-cell");
      cell.type = "button";
      cell.dataset.date = iso;
      cell.setAttribute("role", "gridcell");
      cell.setAttribute("aria-selected", String(isSelected));
      cell.tabIndex = isSelected ? 0 : -1;
      if (isToday) cell.setAttribute("aria-current", "date");
      const spoken = dayItems.slice(0, 5).map(item =>
        `${item.kind === "custom" ? customCategoryLabel(item.customCategory) : calendarTypeLabel(item.eventType)} ${item.title}`);
      if (dayItems.length > 5) spoken.push(english() ? `${dayItems.length - 5} more` : `另有 ${dayItems.length - 5} 項`);
      cell.setAttribute("aria-label", [`${formatDisplayDate(iso)} ${formatDisplayWeekday(iso)}`, ...spoken].join(english() ? ", " : "，"));
      if (!inCurrentMonth) cell.classList.add("is-outside");
      if (isToday) cell.classList.add("is-today");
      if (isSelected) cell.classList.add("is-selected");

      const topRow = element("div", undefined, "cal-cell-top");
      const dayNum = element("span", String(dt.getUTCDate()), "cal-day-num");
      topRow.append(dayNum);
      if (isToday) {
        topRow.append(element("span", english() ? "Today" : "今", "cal-today-mark"));
      }

      const listWrap = element("div", undefined, "cal-cell-events");
      const visible = dayItems.slice(0, 3);
      for (const item of visible) {
        listWrap.append(buildCellEventNode(item));
      }
      if (dayItems.length > 3) {
        listWrap.append(element("div", `+${dayItems.length - 3}`, "cal-evt-more"));
      }

      cell.append(topRow, listWrap);
      cell.addEventListener("click", () => goToDate(iso, true));
      row.append(cell);
    }

    grid.replaceChildren(frag);
    renderDayDetailPanel(itemsByDate.get(selectedDate) || []);
  }

  // ============================================================
  // Rendering: Selected Day Detail Panel
  // ============================================================
  let activeMilestoneContext = null;

  function setMilestoneNotesEditing(editing) {
    const viewEl = $("cal-milestone-notes");
    const inputEl = $("cal-milestone-notes-input");
    const statusEl = $("cal-milestone-notes-status");
    const editBtn = $("cal-milestone-edit-notes");
    const cancelBtn = $("cal-milestone-cancel-notes");
    const saveBtn = $("cal-milestone-save-notes");
    const closeBtn = $("cal-milestone-close-btn");
    if (statusEl) statusEl.textContent = "";
    if (viewEl) viewEl.hidden = editing;
    if (inputEl) inputEl.hidden = !editing;
    if (editBtn) editBtn.hidden = editing || !activeMilestoneContext || activeMilestoneContext.examIndex < 0;
    if (cancelBtn) cancelBtn.hidden = !editing;
    if (saveBtn) {
      saveBtn.hidden = !editing;
      saveBtn.disabled = false;
    }
    if (closeBtn) closeBtn.hidden = editing;
    if (editing && inputEl) {
      inputEl.value = activeMilestoneContext?.notes || "";
      inputEl.focus();
      inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
    }
  }

  function openMilestoneDetails({ course, exam, date }) {
    const weekLabel = exam.week ? (english() ? `Week ${exam.week}` : `第 ${exam.week} 週`) : "";
    $("cal-milestone-title").textContent = exam.title;
    $("cal-milestone-course").textContent = [course.course_title, weekLabel].filter(Boolean).join(" · ");
    const dateLabel = $("cal-milestone-date");
    dateLabel.dateTime = date;
    dateLabel.textContent = `${formatDisplayDate(date)} · ${formatDisplayWeekday(date)}`;
    $("cal-milestone-type").textContent = calendarTypeLabel(exam.kind || "activity");
    $("cal-milestone-notes").textContent = exam.notes?.trim() || tr("尚未新增備註");

    const examIndex = Array.isArray(course.exams) ? course.exams.indexOf(exam) : -1;
    activeMilestoneContext = { courseId: course.id, examIndex, title: exam.title, notes: exam.notes || "" };
    setMilestoneNotesEditing(false);
    $("calendar-milestone-dialog").showModal();
  }

  function milestoneDetailsButton(item) {
    const trigger = button(tr("查看詳情"), () => openMilestoneDetails(item), "cal-detail-btn is-primary");
    trigger.setAttribute("aria-haspopup", "dialog");
    return trigger;
  }

  function renderDayDetailPanel(items) {
    const weekdayEl = $("cal-day-weekday");
    const titleEl = $("cal-day-title");
    const container = $("cal-day-items");
    if (!container) return;

    if (weekdayEl) weekdayEl.textContent = formatDisplayWeekday(selectedDate);
    if (titleEl) titleEl.textContent = formatDisplayDate(selectedDate);

    if (!items.length) {
      const emptyBox = element("div", undefined, "cal-day-empty");
      emptyBox.append(
        element("p", english() ? "No classes or events on this date." : "這一天沒有排定的課程或事件。"),
        element("p", english() ? "Click “+ Add event” above to record a deadline, exam, or study reminder." : "可點擊上方「＋ 新增事件」記錄作業截止、考試或讀書待辦。", "cal-day-empty-sub")
      );
      container.replaceChildren(emptyBox);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const card = element("article", undefined, `cal-detail-card is-weight-${item.visualWeight}`);

      if (item.kind === "course_week") {
        const { course, week, palette: p } = item;
        const head = element("div", undefined, "cal-detail-head");
        const courseBadge = element("span", undefined, "cal-detail-course");
        const dot = element("span", undefined, "cal-course-dot");
        dot.style.backgroundColor = p.accent;
        courseBadge.append(dot, document.createTextNode(`${course.course_title} · ${week.label}`));

        const typeTag = element("span", calendarTypeLabel(item.eventType), "cal-detail-type");
        if (item.visualWeight === 3) {
          typeTag.style.backgroundColor = p.tint;
          typeTag.style.color = p.ink;
          typeTag.style.borderColor = p.border;
        }
        head.append(courseBadge, typeTag);

        const titleEl2 = element("h4", item.title, "cal-detail-title");
        card.append(head, titleEl2);

        const descParts = [];
        if (item.title !== week.title) descParts.push(week.title);
        if (week.milestone) descParts.push(week.milestone);
        if (week.objectives?.length) descParts.push(week.objectives[0]);
        else if (week.topics?.length) descParts.push(week.topics.slice(0, 3).join(" · "));
        if (descParts.length) {
          card.append(element("p", descParts.join(" — "), "cal-detail-desc"));
        }

        // Slide readiness line
        if (week.requires_material !== false && (week.week_type || "lecture") === "lecture") {
          const matStatus = element(
            "p",
            week.material_count > 0
              ? (english() ? `${week.material_count} lecture file${week.material_count > 1 ? "s" : ""} ready` : `已備齊 ${week.material_count} 份本週講義`)
              : (english() ? "Slides not uploaded yet" : "尚未上傳本週講義"),
            `cal-detail-mat${week.has_gap ? " is-gap" : ""}`
          );
          card.append(matStatus);
        }

        const actions = element("div", undefined, "cal-detail-actions");
        const resourceClass = item.exam ? "cal-detail-btn" : "cal-detail-btn is-primary";
        if (item.exam) actions.append(milestoneDetailsButton(item));
        if (week.materials?.length > 0) {
          const openSlide = element("a", english() ? "Open slides" : "開啟本週講義", resourceClass);
          openSlide.href = `/?course=${encodeURIComponent(course.id)}&doc=${encodeURIComponent(week.materials[0].id)}`;
          actions.append(openSlide);
        } else if (week.week_type !== "holiday") {
          const previewLink = element(
            "a",
            item.eventType === "exam"
              ? (english() ? "Exam review with BIIBO" : "請 BIIBO 規劃考前複習")
              : item.eventType === "activity" || item.eventType === "deadline"
                ? (english() ? "Prepare checklist" : "產生課堂準備清單")
                : (english() ? "Pre-class preview" : "BIIBO 課前預習"),
            resourceClass
          );
          previewLink.href = `/?course=${encodeURIComponent(course.id)}&previewWeek=${encodeURIComponent(week.week_number)}`;
          actions.append(previewLink);

          if ((week.week_type || "lecture") === "lecture") {
            const uploadLink = element("a", english() ? "Upload slides" : "上傳講義", "cal-detail-btn");
            uploadLink.href = `/?course=${encodeURIComponent(course.id)}&uploadWeek=${encodeURIComponent(week.week_number)}`;
            actions.append(uploadLink);
          }
        }

        const editBtn = button(english() ? "Edit unit" : "微調本週", () => {
          openCourseEditor(course, "weeks");
        }, "cal-detail-btn");
        actions.append(editBtn);

        card.append(actions);
      } else if (item.kind === "course_exam") {
        const { course, exam, palette: p } = item;
        card.style.borderColor = p.border;
        const head = element("div", undefined, "cal-detail-head");
        const courseBadge = element("span", undefined, "cal-detail-course");
        const dot = element("span", undefined, "cal-course-dot");
        dot.style.backgroundColor = p.accent;
        courseBadge.append(dot, document.createTextNode(`${course.course_title}${exam.week ? ` · Week ${exam.week}` : ""}`));

        const typeTag = element("span", calendarTypeLabel(item.eventType), "cal-detail-type");
        typeTag.style.backgroundColor = p.tint;
        typeTag.style.color = p.ink;
        typeTag.style.borderColor = p.border;
        head.append(courseBadge, typeTag);

        card.append(head, element("h4", exam.title, "cal-detail-title"));

        const actions = element("div", undefined, "cal-detail-actions");
        actions.append(milestoneDetailsButton(item));
        actions.append(button(english() ? "Edit milestones" : "編輯時程", () => openCourseEditor(course, "exams"), "cal-detail-btn"));
        card.append(actions);
      } else if (item.kind === "custom") {
        const { event: evt, course, palette: colors } = item;
        card.style.borderColor = colors.border;
        if (evt.completed) card.classList.add("is-completed");

        const head = element("div", undefined, "cal-detail-head");
        const leftMeta = element("span", undefined, "cal-detail-course");
        const dot = element("span", undefined, "cal-course-dot");
        dot.style.backgroundColor = colors.dot;
        const metaText = [
          course ? course.course_title : (english() ? "Personal" : "個人行程"),
          evt.time || ""
        ].filter(Boolean).join(" · ");
        leftMeta.append(dot, document.createTextNode(metaText));

        const catTag = element("span", customCategoryLabel(evt.category), "cal-detail-type");
        catTag.style.backgroundColor = colors.tint;
        catTag.style.color = colors.ink;
        catTag.style.borderColor = colors.border;
        head.append(leftMeta, catTag);

        const titleRow = element("label", undefined, "cal-detail-check-row");
        const check = element("input");
        check.type = "checkbox";
        check.checked = Boolean(evt.completed);
        check.addEventListener("change", async () => {
          check.disabled = true;
          try {
            const res = await parseJson(
              await api(`/api/calendar/events/${encodeURIComponent(evt.id)}`, {
                method: "PATCH",
                ...json({ completed: check.checked })
              }),
              `/api/calendar/events/${evt.id}`
            );
            const idx = customEvents.findIndex(e => e.id === evt.id);
            if (idx >= 0 && res.event) customEvents[idx] = res.event;
            renderCalendar();
          } catch (error) {
            check.checked = !check.checked;
            report(error);
          } finally {
            check.disabled = false;
          }
        });
        const titleSpan = element("span", evt.title, "cal-detail-title");
        titleRow.append(check, titleSpan);
        if (evt.source === "smart_schedule") {
          const smartTag = element("span", english() ? "Smart" : "智慧排程", "cal-smart-badge");
          titleRow.append(smartTag);
        }

        card.append(head, titleRow);
        if (evt.notes) card.append(element("p", evt.notes, "cal-detail-desc"));

        const actions = element("div", undefined, "cal-detail-actions");
        actions.append(button(english() ? "Edit" : "編輯", () => openEventDialog(evt), "cal-detail-btn"));
        card.append(actions);
      }

      frag.append(card);
    }

    container.replaceChildren(frag);
  }

  // ============================================================
  // Full Course / Project & Syllabus Editor Dialog
  // ============================================================
  function setEditorWorkspaceType(type) {
    editorWorkspaceType = type === "project" ? "project" : "course";
    const isProj = editorWorkspaceType === "project";
    fillTermChoices($("ce-term"), $("ce-term").value || (isProj ? "" : termForNew()), isProj);
    syncEditorStartDateControls();
    if (!isProj && !editorWeekdays.length) {
      editorWeekdays = [1];
      renderEditorWeekdays();
    }
    for (const btn of document.querySelectorAll(".ce-type-btn")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.ceType === editorWorkspaceType));
    }
    const weeksTab = document.querySelector('.ce-tab[data-ce-tab="weeks"]');
    const stagesTab = document.querySelector('.ce-tab[data-ce-tab="stages"]');
    const basicTab = document.querySelector('.ce-tab[data-ce-tab="basic"]');
    const examsTab = document.querySelector('.ce-tab[data-ce-tab="exams"]');
    if (weeksTab) weeksTab.hidden = isProj;
    if (stagesTab) stagesTab.hidden = !isProj;
    if (basicTab) basicTab.textContent = isProj ? (english() ? "Project Basics" : "專案基本設定") : (english() ? "Basics & Schedule" : "基本與排程");
    if (examsTab) examsTab.textContent = isProj ? (english() ? "Milestones" : "里程碑與截止日") : (english() ? "Exams & Milestones" : "考試與時程");

    if (!editorCourseId) {
      if ($("course-editor-title")) {
        $("course-editor-title").textContent = isProj
          ? (english() ? "Create new project" : "建立新專案空間")
          : (english() ? "Create new course" : "手動新增課程");
      }
      if ($("course-editor-sub")) {
        $("course-editor-sub").textContent = isProj
          ? (english() ? "Set categories, official rules, and milestones" : "設定專案分類、官方規範與里程碑")
          : (english() ? "Set schedule, color tag, and weekly units" : "設定課程色標、上課星期與每週單元");
      }
      if ($("ce-save-btn")) {
        $("ce-save-btn").textContent = isProj
          ? (english() ? "Create project" : "建立專案")
          : (english() ? "Create course" : "建立課程");
      }
    } else if ($("ce-delete-course")) {
      $("ce-delete-course").textContent = isProj
        ? (english() ? "Remove project plan" : "移除專案規劃")
        : tr("刪除課程規劃");
    }

    if ($("ce-weekdays-field")) $("ce-weekdays-field").hidden = isProj;
    if ($("ce-custom-start-field")) $("ce-custom-start-field").hidden = isProj;
    if ($("ce-title-label")) $("ce-title-label").textContent = isProj ? tr("專案名稱") : tr("課程名稱");
    if ($("ce-summary-label")) $("ce-summary-label").textContent = isProj ? tr("專案說明／目標（選填）") : tr("課程簡介（選填）");
    if ($("ce-color-label")) $("ce-color-label").textContent = isProj ? tr("空間色標") : tr("課程色標");
    if ($("ce-location-label")) $("ce-location-label").textContent = isProj ? (english() ? "Repository / Link note (optional)" : "備註／專案連結（選填）") : (english() ? "Classroom / time note (optional)" : "教室／時間備註（選填）");

    if (isProj && editorTab === "weeks") setEditorTab("stages");
    else if (!isProj && editorTab === "stages") setEditorTab("weeks");
  }

  function setEditorTab(tab) {
    editorTab = tab;
    for (const btn of document.querySelectorAll(".ce-tab")) {
      const active = btn.dataset.ceTab === tab;
      btn.setAttribute("aria-selected", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    for (const id of ["basic", "weeks", "stages", "exams"]) {
      const panel = $(`ce-panel-${id}`);
      if (panel) panel.hidden = id !== tab;
    }
    if (tab === "exams") {
      renderEditorExamsList();
    } else if (tab === "stages") {
      renderEditorStagesList();
    }
  }

  function renderEditorStagesList() {
    const list = $("ce-stages-list");
    if (!list) return;
    if (!editorStages.length) {
      list.replaceChildren(element("p", english() ? "No stage folders yet. Click “+ Add project category” below." : "尚未建立專案分類，點擊下方「＋ 新增專案分類」。", "ce-empty-list"));
      return;
    }
    const frag = document.createDocumentFragment();
    editorStages.forEach((stage, idx) => {
      const row = element("div", undefined, "ce-week-row");
      const topLine = element("div", undefined, "project-stage-edit-row");
      const nameInput = element("input", undefined, "project-stage-edit-input");
      nameInput.type = "text";
      nameInput.maxLength = 80;
      nameInput.value = stage.name || "";
      nameInput.placeholder = english() ? "Category folder name" : "分類資料夾名稱";
      nameInput.addEventListener("input", () => { stage.name = nameInput.value; });

      const offLabel = element("label", undefined, "checkbox-row project-official-toggle");
      const offCheck = element("input");
      offCheck.type = "checkbox";
      offCheck.checked = Boolean(stage.official);
      offCheck.addEventListener("change", () => { stage.official = offCheck.checked; });
      offLabel.append(offCheck, element("span", tr("官方規範")));

      const delBtn = button("×", () => {
        editorStages.splice(idx, 1);
        renderEditorStagesList();
      }, "ce-row-remove");
      delBtn.setAttribute("aria-label", english() ? "Remove category" : "移除分類");
      topLine.append(nameInput, offLabel, delBtn);
      row.append(topLine);
      if (Number(stage.material_count || 0) > 0) {
        row.append(element(
          "p",
          english()
            ? `${stage.material_count} file(s) inside — deleting moves them safely to the project root.`
            : `此分類含 ${stage.material_count} 份檔案（刪除分類時會安全退回專案根目錄保存）。`,
          "ce-week-file-note"
        ));
      }
      frag.append(row);
    });
    list.replaceChildren(frag);
  }

  function renderEditorColorGrid() {
    const grid = $("ce-color-grid");
    if (!grid) return;
    const frag = document.createDocumentFragment();
    for (const entry of palette) {
      const selected = editorColor === entry.id;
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
      const lbl = element("span", english() ? entry.label_en : entry.label_zh, "ce-color-label");
      btn.append(dot, lbl);
      if (selected) {
        const check = element("span", "✓", "ce-color-check");
        check.setAttribute("aria-hidden", "true");
        btn.append(check);
      }
      btn.addEventListener("click", () => {
        editorColor = entry.id;
        renderEditorColorGrid();
      });
      frag.append(btn);
    }
    grid.replaceChildren(frag);
  }

  function renderEditorWeekdays() {
    const wrap = $("ce-weekdays");
    if (!wrap) return;
    const frag = document.createDocumentFragment();
    for (const wd of WEEKDAY_ORDER) {
      const checked = editorWeekdays.includes(wd);
      const btn = element("button", english() ? WEEKDAY_EN_SHORT[wd] : `週${WEEKDAY_ZH_SHORT[wd]}`, `ce-weekday-btn${checked ? " is-selected" : ""}`);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(checked));
      btn.addEventListener("click", () => {
        if (editorWeekdays.includes(wd)) {
          if (editorWeekdays.length > 1) {
            editorWeekdays = editorWeekdays.filter(d => d !== wd);
          }
        } else {
          editorWeekdays = [...editorWeekdays, wd].sort((a, b) => a - b);
        }
        renderEditorWeekdays();
      });
      frag.append(btn);
    }
    wrap.replaceChildren(frag);
  }

  const editorTermStart = () => schoolTerms.starts[$("ce-term")?.value] || "";

  function syncEditorStartDateControls() {
    const toggle = $("ce-use-custom-start");
    const input = $("ce-start-date");
    const hint = $("ce-start-hint");
    if (!toggle || !input || !hint) return;
    input.classList.toggle("is-muted-start", !toggle.checked);
    const term = $("ce-term").value;
    const start = editorTermStart();
    if (!toggle.checked) input.value = start;
    const outside = toggle.checked && term && isValidIso(input.value) && !startDateFitsTerm(term, input.value);
    hint.classList.toggle("is-warning", outside);
    if (outside) {
      hint.textContent = english()
        ? `This date is not in ${termLabel(term)}. Check the date or the term.`
        : `這個日期不在 ${termLabel(term)}內，請確認日期或學期。`;
    } else if (toggle.checked) {
      hint.textContent = english()
        ? "Used for this course only, instead of the first day of the term."
        : "只用在這門課，不採用學期開學日。";
    } else {
      hint.textContent = start
        ? (english()
          ? `Uses the first day of the term (${start}). Click the date to customize.`
          : `沿用學期開學日（${start}），點擊日期欄即可自訂。`)
        : (english()
          ? "This term has no first day yet. Click the date to customize."
          : "這個學期尚未設定開學日，點擊日期欄即可自訂。");
    }
  }

  function renderEditorWeeksList() {
    const list = $("ce-weeks-list");
    if (!list) return;
    if (!editorWeeks.length) {
      list.replaceChildren(element("p", english() ? "No weekly units yet. Click “+ Add week” or batch generate below." : "尚未建立週次單元，點擊下方「＋ 新增週次」或批次產生。", "ce-empty-list"));
      return;
    }

    const frag = document.createDocumentFragment();
    const typeSelects = [];
    editorWeeks.forEach((week, idx) => {
      const row = element("div", undefined, "ce-week-row");

      const topLine = element("div", undefined, "ce-week-row-top");

      // Single compact "Week [ 1 ]" prefix group (auto-syncs label)
      const prefixBox = element("div", undefined, "ce-week-prefix-box");
      const prefixText = element("span", "Week", "ce-week-prefix");
      const numInput = element("input", undefined, "ce-week-num");
      numInput.type = "number";
      numInput.min = "1";
      numInput.max = "99";
      numInput.value = String(week.week_number);
      numInput.setAttribute("aria-label", english() ? "Week number" : "週次編號");
      numInput.addEventListener("input", () => {
        const v = Number(numInput.value);
        if (Number.isInteger(v) && v >= 1) {
          week.week_number = v;
          week.label = `Week ${v}`;
        }
      });
      prefixBox.append(prefixText, numInput);

      const titleInput = element("input", undefined, "ce-week-title");
      titleInput.type = "text";
      titleInput.maxLength = 120;
      titleInput.value = week.title || "";
      titleInput.placeholder = english() ? "Unit title" : "單元主題標題";
      titleInput.setAttribute("aria-label", english() ? "Unit title" : "單元主題");
      titleInput.addEventListener("input", () => { week.title = titleInput.value; });

      const typeSelect = element("select", undefined, "ce-week-type");
      typeSelect.setAttribute("aria-label", english() ? "Week type" : "類型");
      for (const [val, zh, en, dotColor] of [
        ["lecture", "授課", "Lecture", "#2d8f74"],
        ["exam", "考試", "Exam", "#c8433e"],
        ["holiday", "放假", "Holiday", "#94a39d"],
        ["activity", "活動", "Activity", "#7b63c7"]
      ]) {
        const opt = new Option(english() ? en : zh, val);
        opt.dataset.dot = dotColor;
        if (week.week_type === val) opt.selected = true;
        typeSelect.append(opt);
      }
      typeSelect.addEventListener("change", () => {
        week.week_type = typeSelect.value;
        week.requires_material = week.week_type === "lecture";
      });
      typeSelects.push(typeSelect);

      const delBtn = button("×", () => {
        editorWeeks.splice(idx, 1);
        renderEditorWeeksList();
      }, "ce-row-remove");
      delBtn.title = english() ? "Remove week" : "刪除此週";
      delBtn.setAttribute("aria-label", english() ? "Remove week" : "刪除此週");

      topLine.append(prefixBox, titleInput, typeSelect, delBtn);

      const subLine = element("div", undefined, "ce-week-row-sub");
      const milestoneInput = element("input", undefined, "ce-week-milestone");
      milestoneInput.type = "text";
      milestoneInput.maxLength = 160;
      milestoneInput.value = week.milestone || "";
      milestoneInput.placeholder = english() ? "Milestone / assignment note (optional)" : "重要進度或作業備註（選填）";
      milestoneInput.addEventListener("input", () => { week.milestone = milestoneInput.value; });

      const topicsInput = element("input", undefined, "ce-week-topics");
      topicsInput.type = "text";
      topicsInput.maxLength = 300;
      topicsInput.value = (week.topics || []).join("；");
      topicsInput.placeholder = english() ? "Key topics separated by ;" : "關鍵主題（以分號分隔，選填）";
      topicsInput.addEventListener("input", () => {
        week.topics = topicsInput.value.split(/[;；]/).map(s => s.trim()).filter(Boolean);
      });

      subLine.append(milestoneInput, topicsInput);
      row.append(topLine, subLine);

      if (Number(week.material_count || 0) > 0) {
        const warn = element(
          "p",
          english()
            ? `${week.material_count} slide file(s) in this folder — deleting this week moves them safely to the course root.`
            : `此週資料夾含 ${week.material_count} 份檔案（刪除週次時會自動移回課程根目錄保存）。`,
          "ce-week-file-note"
        );
        row.append(warn);
      }

      frag.append(row);
    });
    list.replaceChildren(frag);
    if (typeof window.enhanceBrandSelect === "function") {
      for (const sel of typeSelects) window.enhanceBrandSelect(sel);
    }
    if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
  }

  function blankLectureWeek(number, title) {
    return {
      week_number: number,
      label: `Week ${number}`,
      title,
      week_type: "lecture",
      requires_material: true,
      folder_id: null,
      folder_name: null,
      topics: [],
      objectives: [],
      milestone: "",
      material_count: 0
    };
  }

  function batchGenerateWeeks(targetCount) {
    const existing = new Set(editorWeeks.map(w => Number(w.week_number)));
    let added = 0;
    for (let n = 1; n <= targetCount; n++) {
      if (existing.has(n)) continue;
      editorWeeks.push(blankLectureWeek(n, english() ? `Week ${n} Topic` : `第 ${n} 週主題`));
      added++;
    }
    editorWeeks.sort((a, b) => (Number(a.week_number) || 0) - (Number(b.week_number) || 0));
    renderEditorWeeksList();
    const status = $("ce-status");
    if (status) {
      status.classList.add("is-info");
      status.textContent = added > 0
        ? (english() ? `Generated ${added} missing week(s) up to Week ${targetCount}.` : `已批次補齊 ${added} 週，目前共涵蓋至第 ${targetCount} 週。`)
        : (english() ? `Weeks 1–${targetCount} are already present.` : `第 1–${targetCount} 週已全數存在。`);
      window.setTimeout(() => {
        status.classList.remove("is-info");
        if (status.textContent.includes(String(targetCount))) status.textContent = "";
      }, 3000);
    }
  }

  function renderEditorExamsList() {
    const list = $("ce-exams-list");
    if (!list) return;
    if (!editorExams.length) {
      list.replaceChildren(element("p", english() ? "No exams or milestones yet." : "尚未建立考試或里程碑項目。", "ce-empty-list"));
      return;
    }

    const sortedWeeks = [...editorWeeks].sort((a, b) => (Number(a.week_number) || 0) - (Number(b.week_number) || 0));
    const frag = document.createDocumentFragment();
    const weekSelects = [];

    editorExams.forEach((ex, idx) => {
      const row = element("div", undefined, "ce-exam-row");

      const topLine = element("div", undefined, "ce-exam-row-top");
      const titleInput = element("input", undefined, "ce-exam-title");
      titleInput.type = "text";
      titleInput.maxLength = 80;
      titleInput.value = ex.title || "";
      titleInput.placeholder = english() ? "Midterm / Project Due" : "期中考／專題繳交";
      titleInput.setAttribute("aria-label", english() ? "Milestone title" : "里程碑名稱");
      titleInput.addEventListener("input", () => { ex.title = titleInput.value; });

      // Real native date picker (consistent across the app)
      const dateInput = element("input", undefined, "ce-exam-date");
      dateInput.type = "date";
      dateInput.value = isValidIso(ex.date) ? ex.date : (ex.written_date || "");
      dateInput.setAttribute("aria-label", english() ? "Explicit date" : "明確日期");
      const dateHint = element("p", undefined, "ce-exam-hint");
      const syncDateHint = () => {
        const week = editorWeeks.find(w => Number(w.week_number) === Number(ex.week));
        const anchor = ($("ce-use-custom-start").checked && $("ce-start-date").value) || editorTermStart();
        const projected = !dateInput.value && week && isValidIso(anchor)
          ? projectWeekDates(anchor, Number(ex.week), editorWeekdays)[0] : null;
        dateHint.classList.toggle("is-missing", !dateInput.value && !projected);
        dateHint.hidden = Boolean(dateInput.value);
        dateHint.textContent = projected
          ? (english() ? `Shown on ${projected} (first class of Week ${ex.week})` : `會顯示在 ${projected}（第 ${ex.week} 週第一次上課）`)
          : (english() ? "No date yet, so it is not on the calendar" : "還沒有日期，不會出現在月曆上");
      };
      const onDateEdit = () => {
        ex.date = dateInput.value;
        ex.written_date = "";
        syncDateHint();
      };
      dateInput.addEventListener("change", onDateEdit);
      dateInput.addEventListener("input", onDateEdit);

      // Linked week dropdown populated from Tab 2 weekly units
      const weekSelect = element("select", undefined, "ce-exam-week");
      weekSelect.setAttribute("aria-label", english() ? "Linked week" : "關聯週次");
      weekSelect.append(new Option(english() ? "No linked week" : "不指定週次", ""));
      const knownWeekNums = new Set();
      for (const w of sortedWeeks) {
        knownWeekNums.add(w.week_number);
        const shortTitle = (w.title || "").trim();
        const label = shortTitle
          ? (english() ? `Week ${w.week_number} · ${shortTitle}` : `第 ${w.week_number} 週 · ${shortTitle}`)
          : (english() ? `Week ${w.week_number}` : `第 ${w.week_number} 週`);
        const opt = new Option(label, String(w.week_number));
        if (ex.week === w.week_number) opt.selected = true;
        weekSelect.append(opt);
      }
      if (ex.week && !knownWeekNums.has(ex.week)) {
        const opt = new Option(english() ? `Week ${ex.week}` : `第 ${ex.week} 週`, String(ex.week));
        opt.selected = true;
        weekSelect.append(opt);
      }
      weekSelect.addEventListener("change", () => {
        const v = Number(weekSelect.value);
        ex.week = Number.isInteger(v) && v >= 1 ? v : null;
        syncDateHint();
      });
      weekSelects.push(weekSelect);

      const delBtn = button("×", () => {
        editorExams.splice(idx, 1);
        renderEditorExamsList();
      }, "ce-row-remove");
      delBtn.title = english() ? "Remove milestone" : "刪除此項目";
      delBtn.setAttribute("aria-label", english() ? "Remove milestone" : "刪除此項目");

      topLine.append(titleInput, dateInput, weekSelect, delBtn);

      const notesInput = element("input", undefined, "ce-exam-notes");
      notesInput.type = "text";
      notesInput.maxLength = 180;
      notesInput.value = ex.notes || "";
      notesInput.placeholder = english() ? "Details / coverage (optional)" : "考試範圍、地點或繳交說明（選填）";
      notesInput.setAttribute("aria-label", english() ? "Milestone notes" : "備註說明");
      notesInput.addEventListener("input", () => { ex.notes = notesInput.value; });

      row.append(topLine, dateHint, notesInput);
      syncDateHint();
      frag.append(row);
    });
    list.replaceChildren(frag);
    if (typeof window.enhanceBrandSelect === "function") {
      for (const sel of weekSelects) window.enhanceBrandSelect(sel);
    }
    if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
  }

  function resetDeleteArm() {
    deleteArmed = false;
    window.clearTimeout(deleteConfirmTimer);
    const delBtn = $("ce-delete-course");
    if (delBtn) {
      delBtn.textContent = editorWorkspaceType === "project"
        ? (english() ? "Remove project plan" : "移除專案規劃")
        : tr("刪除課程規劃");
      delBtn.classList.remove("is-armed");
    }
  }

  function openCourseEditor(course = null, initialTab = "basic", defaultType = "course") {
    editorCourseId = course ? course.id : null;
    resetDeleteArm();
    $("ce-status").textContent = "";

    const dialogTitle = $("course-editor-title");
    const dialogSub = $("course-editor-sub");
    const delBtn = $("ce-delete-course");
    const saveBtn = $("ce-save-btn");

    const resolvedType = course ? (isProjectWorkspace(course) ? "project" : "course") : defaultType;

    if (course) {
      dialogTitle.textContent = resolvedType === "project"
        ? (english() ? "Edit project & milestones" : "編輯專案與里程碑")
        : (english() ? "Edit course & schedule" : "編輯課綱與排程");
      dialogSub.textContent = course.course_title;
      delBtn.hidden = false;
      saveBtn.textContent = english() ? "Save changes" : "儲存變更";

      $("ce-title").value = course.course_title || "";
      $("ce-summary").value = course.summary || "";
      editorColor = course.schedule?.color || "mint";
      editorWeekdays = Array.isArray(course.schedule?.weekdays) && course.schedule.weekdays.length
        ? [...course.schedule.weekdays]
        : (resolvedType === "project" ? [] : [1]);
      const hasCustomStart = Boolean(course.schedule?.start_date_override);
      $("ce-use-custom-start").checked = hasCustomStart;
      fillTermChoices($("ce-term"), course.term_id, resolvedType === "project");
      $("ce-start-date").value = course.schedule?.start_date_override || editorTermStart();
      $("ce-location").value = course.schedule?.location || "";

      editorWeeks = (course.weeks || []).map(w => ({
        week_number: w.week_number,
        label: w.label,
        title: w.title,
        week_type: w.week_type || "lecture",
        requires_material: w.requires_material !== false && (w.week_type || "lecture") === "lecture",
        folder_id: w.folder_id || null,
        folder_name: w.folder_name || null,
        topics: [...(w.topics || [])],
        objectives: [...(w.objectives || [])],
        milestone: w.milestone || "",
        material_count: w.material_count || 0
      }));
      editorStages = (course.stages || []).map(s => ({
        id: s.id,
        name: s.name || "",
        official: Boolean(s.official),
        material_count: Number(s.material_count || 0)
      }));
      editorExams = (course.exams || []).map(e => ({
        title: e.title || "",
        date: e.date || "",
        // What a year-less date such as "Nov. 2" stands for; the original text is kept unless it is edited.
        written_date: e.resolved_from === "date" || e.resolved_from === "title" ? e.resolved_date : "",
        week: e.week || e.linked_week || null,
        notes: e.notes || ""
      }));
    } else {
      dialogTitle.textContent = resolvedType === "project"
        ? (english() ? "Create new project" : "建立新專案空間")
        : (english() ? "Create new course" : "手動新增課程");
      dialogSub.textContent = resolvedType === "project"
        ? (english() ? "Set categories, official rules, and milestones" : "設定專案分類、官方規範與里程碑")
        : (english() ? "Set schedule, color tag, and weekly units" : "設定課程色標、上課星期與每週單元");
      delBtn.hidden = true;
      saveBtn.textContent = resolvedType === "project"
        ? (english() ? "Create project" : "建立專案")
        : (english() ? "Create course" : "建立課程");

      $("ce-title").value = "";
      $("ce-summary").value = "";
      const termCourses = coursesInTerm();
      const used = new Set(termCourses.map(c => c.schedule?.color));
      const nextColor = palette.find(entry => !used.has(entry.id)) || palette[termCourses.length % palette.length];
      editorColor = nextColor?.id || "mint";
      editorWeekdays = resolvedType === "project" ? [] : [1];
      $("ce-use-custom-start").checked = false;
      fillTermChoices($("ce-term"), termForNew(), resolvedType === "project");
      $("ce-start-date").value = editorTermStart();
      $("ce-location").value = "";

      editorWeeks = [blankLectureWeek(1, english() ? "Course Introduction" : "課程導論")];
      editorStages = english()
        ? [
            { name: "00-Official Rules", official: true, material_count: 0 },
            { name: "01-Data & Formats", official: true, material_count: 0 },
            { name: "02-Papers & Baseline", official: false, material_count: 0 }
          ]
        : [
            { name: "00-官方規範", official: true, material_count: 0 },
            { name: "01-資料與格式", official: true, material_count: 0 },
            { name: "02-論文與 Baseline", official: false, material_count: 0 }
          ];
      editorExams = [];
    }

    renderEditorColorGrid();
    renderEditorWeekdays();
    syncEditorStartDateControls();
    renderEditorWeeksList();
    renderEditorStagesList();
    renderEditorExamsList();
    setEditorWorkspaceType(resolvedType);
    setEditorTab(initialTab);
    $("course-editor-dialog").showModal();
  }

  // ============================================================
  // Custom Calendar Event Dialog
  // ============================================================
  function syncEventTimeClear() {
    const input = $("cal-evt-time");
    const clearBtn = $("cal-evt-time-clear");
    if (!input || !clearBtn) return;
    clearBtn.hidden = !input.value;
  }

  function populateEventCourseSelect(selectedCourseId) {
    const sel = $("cal-evt-course");
    if (!sel) return;
    const personalOpt = new Option(english() ? "No linked course" : "不指定課程（個人行程）", "");
    personalOpt.dataset.dot = "#94a39d";
    const courseOpts = coursesData.filter(c => c.id === selectedCourseId || inTerm(c, selectedTerm())).map(c => {
      const opt = new Option(c.course_title, c.id);
      opt.dataset.dot = getPalette(c.schedule?.color).accent;
      return opt;
    });
    sel.replaceChildren(personalOpt, ...courseOpts);
    sel.value = selectedCourseId || "";
  }

  function openEventDialog(evt = null) {
    editingEventId = evt ? evt.id : null;
    $("cal-evt-status").textContent = "";
    const titleEl = $("cal-evt-dialog-title");
    const delBtn = $("cal-evt-delete");

    if (evt) {
      titleEl.textContent = english() ? "Edit custom event" : "編輯自訂事件";
      delBtn.hidden = false;
      $("cal-evt-title").value = evt.title || "";
      $("cal-evt-date").value = evt.date || selectedDate;
      $("cal-evt-time").value = evt.time || "";
      $("cal-evt-category").value = evt.category || "todo";
      populateEventCourseSelect(evt.course_id || "");
      $("cal-evt-notes").value = evt.notes || "";
    } else {
      titleEl.textContent = english() ? "New custom event" : "新增自訂事件";
      delBtn.hidden = true;
      $("cal-evt-title").value = "";
      $("cal-evt-date").value = selectedDate;
      $("cal-evt-time").value = "";
      $("cal-evt-category").value = "todo";
      populateEventCourseSelect("");
      $("cal-evt-notes").value = "";
    }

    syncEventTimeClear();
    if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
    $("calendar-event-dialog").showModal();
    $("cal-evt-title").focus();
  }

  // ============================================================
  // Data Loading
  // ============================================================
  async function loadCoursesData() {
    const data = await get("/api/courses");
    coursesData = Array.isArray(data.courses) ? data.courses : [];
    const before = shownTerm;
    setSchoolTerms(data.terms);
    customEvents = Array.isArray(data.events) ? data.events : [];
    if (Array.isArray(data.palette) && data.palette.length) {
      palette = data.palette;
      paletteMap = new Map(palette.map(entry => [entry.id, entry]));
    }

    renderTermControls();
    renderCoursesGrid();
    // Besides the first load, the term changes here when an import goes to another one or a past term loses its last course.
    if (before !== shownTerm) goToDate(dayInTerm(shownTerm));
    else renderCalendar();
  }

  async function afterCourseDeleted(course, result, isProject) {
    await loadCoursesData();
    if (typeof window.refreshSyllabusPlan === "function") await window.refreshSyllabusPlan();
    if (result.mode === "content" && typeof window.refreshLibraryAfterCourseDelete === "function") {
      await window.refreshLibraryAfterCourseDelete();
    }
    const title = result.mode === "content"
      ? tr(isProject ? "已刪除專案與內容" : "已刪除課程與內容")
      : tr(isProject ? "已移除專案規劃" : "已移除課程規劃");
    window.showBiiboToast?.(title, course.course_title || "");
  }

  window.refreshCoursesView = async () => {
    if (!inCourses) return;
    await loadCoursesData();
  };

  window.biiboProjectWeekDates = projectWeekDates;

  // Opens the month that holds the course's next date, so a new plan is visible at once.
  window.showCourseOnCalendar = async courseId => {
    await loadCoursesData();
    const course = coursesData.find(c => c.id === courseId);
    if (course) {
      if (!inTerm(course, selectedTerm())) showTerm(course.term_id);
      if (hiddenCourseIds.delete(courseId)) saveLocal("biibo-calendar-hidden", [...hiddenCourseIds]);
      activeTypeFilter = "all";
      const today = toLocalIso(new Date());
      const dates = courseCalendarItems(course).map(item => item.date).sort();
      goToDate(dates.find(d => d >= today) || dates[dates.length - 1] || today);
    }
    document.querySelector(".courses-calendar-section")?.scrollIntoView({ block: "start" });
  };

  // ============================================================
  // Event Listeners (only active when on /courses or dialogs used)
  // ============================================================
  $("term-select")?.addEventListener("change", event => showTerm(event.currentTarget.value));
  $("term-history-back")?.addEventListener("click", () => {
    showTerm(schoolTerms.current);
    $("term-select").focus();
  });

  // Typing into a date field passes through other complete dates (month "1" on the way to "10"),
  // so the start date is saved after a pause or when the field is left.
  let startSave = null;
  async function saveTermStart() {
    if (!startSave) return;
    const { term, date, timer } = startSave;
    startSave = null;
    window.clearTimeout(timer);
    const status = $("semester-start-status");
    if (status) status.textContent = english() ? "Saving…" : "儲存中…";
    try {
      const res = await parseJson(
        await api("/api/calendar/settings", {
          method: "PATCH",
          ...json({ term_id: term, start_date: date })
        }),
        "/api/calendar/settings"
      );
      setSchoolTerms(res.terms);
      if (status) {
        status.textContent = english() ? "Saved" : "已儲存";
        window.setTimeout(() => {
          if (status.textContent === "已儲存" || status.textContent === "Saved") status.textContent = "";
        }, 2000);
      }
      await loadCoursesData();
    } catch (error) {
      if (status) status.textContent = "";
      report(error);
    }
  }
  $("semester-start-input")?.addEventListener("change", event => {
    window.clearTimeout(startSave?.timer);
    startSave = {
      term: selectedTerm(),
      date: event.currentTarget.value || null,
      timer: window.setTimeout(saveTermStart, 800)
    };
  });
  $("semester-start-input")?.addEventListener("blur", async event => {
    const input = event.currentTarget;
    await saveTermStart();
    // A rejected date gives way to the saved one once the field is no longer being typed in.
    if (document.activeElement !== input) input.value = schoolTerms.starts[selectedTerm()] || "";
  });

  $("courses-import-syllabus")?.addEventListener("click", () => window.openNewSyllabusImport?.());
  $("courses-empty-import")?.addEventListener("click", () => window.openNewSyllabusImport?.());
  $("courses-create-btn")?.addEventListener("click", () => openCourseEditor(null, "basic", "course"));
  $("courses-empty-create")?.addEventListener("click", () => openCourseEditor(null, "basic", "course"));
  // Same form as in the workspace, so files, templates and a pasted timeline are available here too.
  const createProject = () => window.openNewProjectModal ? window.openNewProjectModal() : openCourseEditor(null, "basic", "project");
  $("courses-create-project-btn")?.addEventListener("click", createProject);
  $("courses-empty-project")?.addEventListener("click", createProject);

  for (const filterBtn of document.querySelectorAll(".courses-filter-btn")) {
    filterBtn.addEventListener("click", () => {
      activeCourseFilter = filterBtn.dataset.courseFilter || "all";
      renderCoursesGrid();
    });
  }

  const coursesGridEl = $("courses-grid");
  if (coursesGridEl) {
    coursesGridEl.addEventListener("scroll", updateCarouselScrollState, { passive: true });
    coursesGridEl.addEventListener("wheel", event => {
      const maxScroll = coursesGridEl.scrollWidth - coursesGridEl.clientWidth;
      if (maxScroll <= 2) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const rawDelta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
      if (!rawDelta) return;
      const atStart = coursesGridEl.scrollLeft <= 1 && rawDelta < 0;
      const atEnd = coursesGridEl.scrollLeft >= maxScroll - 1 && rawDelta > 0;
      if (atStart || atEnd) return;
      event.preventDefault();
      coursesGridEl.scrollLeft += rawDelta;
    }, { passive: false });
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(updateCarouselScrollState).observe(coursesGridEl);
    }
    window.addEventListener("resize", updateCarouselScrollState);
  }
  $("courses-scroll-prev")?.addEventListener("click", () => {
    const grid = $("courses-grid");
    if (!grid) return;
    grid.scrollBy({ left: -Math.max(320, Math.round(grid.clientWidth * 0.72)), behavior: "smooth" });
  });
  $("courses-scroll-next")?.addEventListener("click", () => {
    const grid = $("courses-grid");
    if (!grid) return;
    grid.scrollBy({ left: Math.max(320, Math.round(grid.clientWidth * 0.72)), behavior: "smooth" });
  });

  $("cal-prev-month")?.addEventListener("click", () => {
    shiftMonth(-1);
  });
  $("cal-next-month")?.addEventListener("click", () => {
    shiftMonth(1);
  });
  $("cal-today-btn")?.addEventListener("click", () => {
    goToDate(toLocalIso(new Date()));
  });
  $("cal-grid")?.addEventListener("keydown", onCalendarKeydown);

  window.openCustomEventWithDraft = async draft => {
    if (!coursesData.length || (draft?.course_id && !coursesData.some(c => c.id === draft.course_id))) {
      try { await loadCoursesData(); } catch { /* ignore */ }
    }
    if (!inCourses) selectedDate = toLocalIso(new Date());
    openEventDialog();
    if (draft?.title) $("cal-evt-title").value = draft.title;
    if (draft?.course_id) $("cal-evt-course").value = draft.course_id;
    if (draft?.notes) $("cal-evt-notes").value = draft.notes;
    if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
  };

  // ============================================================
  // New BIIBO Smart Scheduler Modal (#smart-schedule-dialog)
  // ============================================================
  let smartPlanBatchId = "";
  let smartPlanTasks = [];
  let smartPlanResult = null;
  let smartSkipDays = readLocal("biibo-schedule-skip-days", []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6);

  function renderSmartSkipDays() {
    const wrap = $("ss-skip-days");
    if (!wrap) return;
    wrap.replaceChildren(...WEEKDAY_ORDER.map(wd => {
      const skipped = smartSkipDays.includes(wd);
      const btn = button(english() ? WEEKDAY_EN_SHORT[wd] : `週${WEEKDAY_ZH_SHORT[wd]}`, () => {
        const next = skipped ? smartSkipDays.filter(d => d !== wd) : [...smartSkipDays, wd];
        if (next.length === 7) {
          $("ss-status").textContent = english() ? "Keep at least one weekday for studying." : "請至少保留一個可以安排的星期。";
          return;
        }
        smartSkipDays = next;
        try { saveLocal("biibo-schedule-skip-days", smartSkipDays); } catch { /* applies to this plan only */ }
        renderSmartSkipDays();
        markSmartPlanStale();
        wrap.querySelector(`[data-day="${wd}"]`)?.focus();
      }, `ce-weekday-btn${skipped ? " is-selected" : ""}`);
      btn.dataset.day = String(wd);
      btn.setAttribute("aria-pressed", String(skipped));
      return btn;
    }));
  }

  // The preview only matches the settings it was made with.
  function markSmartPlanStale() {
    if (!smartPlanTasks.length) return;
    $("ss-status").textContent = english()
      ? "Settings changed. Generate again to update the preview."
      : "設定已變更，請重新生成預覽。";
  }

  function renderSmartWarnings() {
    const box = $("ss-warnings");
    if (!box) return;
    const lines = [];
    for (const w of smartPlanResult?.warnings || []) {
      if (w.code === "missing_start_date") {
        lines.push(english()
          ? `${w.course_title} has no start date, so its classes and weekly exams were left out.`
          : `${w.course_title} 沒有開學日，上課與依週次的考試沒有排進來。`);
      } else {
        const names = w.items.slice(0, 3).join(english() ? ", " : "、") + (w.items.length > 3 ? "…" : "");
        lines.push(english()
          ? `${w.course_title}: no date for ${names}, so nothing was planned for it.`
          : `${w.course_title}：${names} 還沒有日期，沒有排進來。`);
      }
    }
    const left = smartPlanResult?.unscheduled || [];
    if (left.length) {
      const names = left.map(u => u.title.includes(u.course_title) ? u.title : `${u.title}（${u.course_title}）`);
      const shown = names.slice(0, 3).join(english() ? "; " : "；") + (names.length > 3 ? "…" : "");
      lines.push(english()
        ? `${left.length} tasks did not fit. Raise the daily limit or extend the window to include them. ${shown}`
        : `有 ${left.length} 項排不進去，可提高每日上限或拉長排程視窗。${shown}`);
    }
    box.hidden = !lines.length;
    box.replaceChildren(...lines.slice(0, 6).map(text => element("li", text)));
    if (lines.length > 6) box.append(element("li", english() ? `${lines.length - 6} more` : `另有 ${lines.length - 6} 項`));
  }

  function populateSmartScheduleScopes() {
    const sel = $("ss-scope");
    if (!sel) return;
    const prev = sel.value;
    const term = selectedTerm();
    const allOpt = new Option(term === "all"
      ? (english() ? "All courses & projects" : "全部課程與專案")
      : (english() ? `All in ${termLabel(term)}` : `${termLabel(term)}的全部課程與專案`), "all");
    allOpt.dataset.dot = "#2d8f74";
    const opts = coursesInTerm().map(c => {
      const prefix = isProjectWorkspace(c) ? (english() ? "[Project] " : "[專案] ") : "";
      const opt = new Option(`${prefix}${c.course_title}`, c.id);
      opt.dataset.dot = getPalette(c.schedule?.color).accent;
      return opt;
    });
    sel.replaceChildren(allOpt, ...opts);
    sel.value = prev && [...sel.options].some(o => o.value === prev) ? prev : "all";
    if (typeof syncAllCustomSelects === "function") syncAllCustomSelects();
  }

  function syncSmartApplyButton() {
    const applyBtn = $("ss-apply-btn");
    if (!applyBtn) return;
    const selectedCount = smartPlanTasks.filter(t => t.checked).length;
    applyBtn.disabled = selectedCount === 0;
    applyBtn.textContent = selectedCount > 0
      ? (english() ? `Apply ${selectedCount} to calendar` : `一鍵套用 (${selectedCount}) 至月行事曆`)
      : tr("一鍵套用至月行事曆");
  }

  function renderSmartSchedulePreview(metaInfo = "") {
    const wrap = $("ss-preview-wrap");
    const list = $("ss-preview-list");
    const meta = $("ss-preview-meta");
    const selectAll = $("ss-select-all");
    if (!wrap || !list) return;

    if (!smartPlanTasks.length) {
      wrap.hidden = true;
      list.replaceChildren();
      syncSmartApplyButton();
      return;
    }

    wrap.hidden = false;
    if (meta) meta.textContent = metaInfo;
    if (selectAll) selectAll.checked = smartPlanTasks.every(t => t.checked);

    const byDate = new Map();
    for (const t of smartPlanTasks) {
      if (!byDate.has(t.date)) byDate.set(t.date, []);
      byDate.get(t.date).push(t);
    }
    const sortedDates = [...byDate.keys()].sort();
    const courseById = new Map(coursesData.map(c => [c.id, c]));
    const frag = document.createDocumentFragment();

    for (const d of sortedDates) {
      const group = element("div", undefined, "ss-date-group");
      const groupHead = element(
        "div",
        `${formatDisplayDate(d)} · ${formatDisplayWeekday(d)}`,
        "ss-date-group-head"
      );
      group.append(groupHead);

      for (const task of byDate.get(d)) {
        const course = task.course_id ? courseById.get(task.course_id) : null;
        const p = course ? getPalette(course.schedule?.color) : palette[0];
        const row = element("div", undefined, `ss-task-row${task.checked ? "" : " is-unchecked"}`);
        row.dataset.taskId = task.id;

        const check = element("input", undefined, "ss-task-check");
        check.type = "checkbox";
        check.checked = Boolean(task.checked);
        check.setAttribute("aria-label", english() ? `Include ${task.title}` : `加入「${task.title}」`);
        check.addEventListener("change", () => {
          task.checked = check.checked;
          row.classList.toggle("is-unchecked", !task.checked);
          if (selectAll) selectAll.checked = smartPlanTasks.every(t => t.checked);
          syncSmartApplyButton();
        });

        const main = element("div", undefined, "ss-task-main");
        const top = element("div", undefined, "ss-task-top");
        const badge = element("span", undefined, "ss-task-space");
        const dot = element("span", undefined, "cal-course-dot");
        dot.style.backgroundColor = p.accent;
        badge.append(dot, document.createTextNode(task.course_title || (english() ? "General" : "一般")));
        const reasonEl = element("span", task.reason, "ss-task-reason");
        top.append(badge, reasonEl);

        const editLine = element("div", undefined, "ss-task-inputs");
        const titleIn = element("input", undefined, "ss-task-title-in");
        titleIn.type = "text";
        titleIn.maxLength = 120;
        titleIn.value = task.title;
        titleIn.setAttribute("aria-label", english() ? "Task title" : "任務標題");
        titleIn.addEventListener("input", () => { task.title = titleIn.value; });

        const dateIn = element("input", undefined, "ss-task-date-in");
        dateIn.type = "date";
        dateIn.value = task.date;
        dateIn.setAttribute("aria-label", english() ? "Task date" : "任務日期");
        // On blur, not on every keystroke, so typing a date is not interrupted by regrouping.
        dateIn.addEventListener("blur", () => {
          if (dateIn.value === task.date) return;
          if (!isValidIso(dateIn.value)) {
            dateIn.value = task.date;
            return;
          }
          task.date = dateIn.value;
          window.setTimeout(() => renderSmartSchedulePreview($("ss-preview-meta")?.textContent || ""));
        });

        const timeIn = element("input", undefined, "ss-task-time-in");
        timeIn.type = "time";
        timeIn.value = task.time || "";
        timeIn.setAttribute("aria-label", english() ? "Task time" : "任務時間");
        timeIn.addEventListener("change", () => { task.time = timeIn.value; });

        editLine.append(titleIn, dateIn, timeIn);
        main.append(top, editLine);
        if (task.notes) {
          main.append(element("p", task.notes, "ss-task-notes"));
        }

        row.append(check, main);
        group.append(row);
      }
      frag.append(group);
    }

    list.replaceChildren(frag);
    syncSmartApplyButton();
  }

  function syncSmartClearButton() {
    const btn = $("ss-clear-btn");
    if (!btn) return;
    const scope = $("ss-scope")?.value;
    const count = customEvents.filter(
      e => e.source === "smart_schedule" && !e.completed && e.updated_at === e.created_at
        && (!scope || scope === "all"
          ? inTerm(coursesData.find(c => c.id === e.course_id), selectedTerm())
          : e.course_id === scope)
    ).length;
    btn.hidden = count === 0;
    btn.disabled = count === 0;
    btn.textContent = count > 0
      ? (english() ? `Clear smart tasks (${count})` : `清除已套用智慧排程 (${count})`)
      : tr("清除已套用智慧排程");
  }

  function openSmartScheduleDialog(initialDate = "") {
    if (!$("smart-schedule-dialog")) return;
    populateSmartScheduleScopes();
    $("ss-start-date").value = isValidIso(initialDate) ? initialDate : toLocalIso(new Date());
    $("ss-status").textContent = "";
    smartPlanBatchId = "";
    smartPlanTasks = [];
    smartPlanResult = null;
    renderSmartSkipDays();
    renderSmartWarnings();
    renderSmartSchedulePreview();
    syncSmartClearButton();
    $("smart-schedule-dialog").showModal();
  }

  $("cal-toolbar-smart-btn")?.addEventListener("click", () => openSmartScheduleDialog(toLocalIso(new Date())));
  $("ss-scope")?.addEventListener("change", syncSmartClearButton);
  for (const id of ["ss-scope", "ss-start-date", "ss-horizon", "ss-daily-limit", "ss-preferred-time", "ss-goal-deadlines",
    "ss-goal-gaps", "ss-goal-projects", "ss-goal-weaknesses", "ss-replace-existing"]) {
    $(id)?.addEventListener("change", markSmartPlanStale);
  }
  $("ss-time-clear")?.addEventListener("click", () => {
    if ($("ss-preferred-time")) $("ss-preferred-time").value = "";
  });
  $("ss-select-all")?.addEventListener("change", () => {
    const checked = $("ss-select-all").checked;
    for (const t of smartPlanTasks) t.checked = checked;
    renderSmartSchedulePreview($("ss-preview-meta")?.textContent || "");
  });

  $("ss-generate-btn")?.addEventListener("click", async () => {
    const btn = $("ss-generate-btn");
    const status = $("ss-status");
    const startDate = $("ss-start-date").value.trim() || toLocalIso(new Date());
    btn.disabled = true;
    status.textContent = english() ? "Generating smart schedule…" : "BIIBO 正在分析截止日、課程缺口與專案進度…";
    try {
      const res = await post("/api/schedule/plan", {
        scope: $("ss-scope").value || "all",
        term_id: selectedTerm(),
        start_date: startDate,
        horizon_days: Number($("ss-horizon").value || 14),
        daily_limit: Number($("ss-daily-limit").value || 2),
        preferred_time: $("ss-preferred-time").value.trim(),
        skip_weekdays: smartSkipDays,
        replace_existing_smart: $("ss-replace-existing").checked,
        goals: {
          deadlines: $("ss-goal-deadlines").checked,
          material_gaps: $("ss-goal-gaps").checked,
          project_progress: $("ss-goal-projects").checked,
          quiz_weaknesses: $("ss-goal-weaknesses").checked
        },
        use_ai: $("ss-use-ai").checked
      });
      smartPlanBatchId = res.batch_id || "";
      smartPlanResult = res;
      renderSmartWarnings();
      smartPlanTasks = (res.tasks || []).map(t => ({ ...t, checked: true }));
      if (!smartPlanTasks.length) {
        status.textContent = english()
          ? "No pending milestones, gaps, or project tasks found in this window."
          : "這段時間內沒有待安排的截止日、缺漏講義或專案待辦（或皆已存在於行事曆中）。";
        renderSmartSchedulePreview();
      } else {
        const modeLabel = res.planned_by === "ai"
          ? (english() ? "AI-refined" : "AI 細化規劃")
          : (english() ? "Rule-based planner" : "規則引擎規劃");
        const metaText = english()
          ? `${smartPlanTasks.length} tasks · ${res.start_date} ~ ${res.end_date} · ${modeLabel}`
          : `共 ${smartPlanTasks.length} 項建議任務 · ${res.start_date} ～ ${res.end_date} · ${modeLabel}`;
        status.textContent = res.ai_note || "";
        renderSmartSchedulePreview(metaText);
        ($("ss-warnings").hidden ? $("ss-preview-wrap") : $("ss-warnings")).scrollIntoView({ block: "start" });
      }
    } catch (error) {
      status.textContent = friendlyError(error);
    } finally {
      btn.disabled = false;
    }
  });

  $("ss-apply-btn")?.addEventListener("click", async () => {
    const selected = smartPlanTasks.filter(t => t.checked && (t.title || "").trim());
    if (!selected.length) return;
    const applyBtn = $("ss-apply-btn");
    const status = $("ss-status");
    applyBtn.disabled = true;
    status.textContent = english() ? "Applying to calendar…" : "正在批次寫入月行事曆…";
    try {
      const res = await post("/api/schedule/apply", {
        batch_id: smartPlanBatchId,
        replace_existing_smart: $("ss-replace-existing").checked,
        tasks: selected.map(t => ({
          title: t.title.trim(),
          date: t.date,
          time: t.time || "",
          category: t.category || "todo",
          course_id: t.course_id || null,
          notes: t.notes || "",
          task_key: t.task_key || ""
        }))
      });
      const firstDate = selected.map(t => t.date).sort()[0];
      if (isValidIso(firstDate)) {
        selectedDate = firstDate;
        const dt = parseUtcDate(firstDate);
        viewYear = dt.getUTCFullYear();
        viewMonth = dt.getUTCMonth();
      }
      $("smart-schedule-dialog").close();
      await loadCoursesData();
      syncSmartClearButton();
      window.showBiiboToast?.(
        english() ? "Smart schedule applied" : "已套用智慧排程至月行事曆",
        english() ? `Added ${res.applied_count} task(s)` : `已新增 ${res.applied_count} 筆排程任務`
      );
    } catch (error) {
      status.textContent = friendlyError(error);
      syncSmartApplyButton();
    }
  });

  $("ss-clear-btn")?.addEventListener("click", async () => {
    const btn = $("ss-clear-btn");
    const status = $("ss-status");
    const confirmed = await window.biiboConfirm({
      title: english() ? "Clear these smart tasks?" : "清除這些智慧排程？",
      message: english()
        ? "Tasks you completed or edited, and events you added, are kept."
        : "你已完成或修改的排程，以及手動新增的事件都會保留。",
      confirmLabel: english() ? "Clear" : "清除"
    });
    if (!confirmed) return;
    btn.disabled = true;
    try {
      const scope = $("ss-scope")?.value;
      const qs = scope && scope !== "all"
        ? `?course_id=${encodeURIComponent(scope)}`
        : `?term_id=${encodeURIComponent(selectedTerm())}`;
      const res = await parseJson(await api(`/api/schedule/smart${qs}`, { method: "DELETE" }), "/api/schedule/smart");
      await loadCoursesData();
      syncSmartClearButton();
      const kept = Number(res.kept_count) || 0;
      status.textContent = english()
        ? `Cleared ${res.deleted_count} smart-scheduled event(s).${kept ? ` Kept ${kept} you completed or edited.` : ""}`
        : `已清除 ${res.deleted_count} 筆智慧排程事件（手動事件已保留${kept ? `，另保留 ${kept} 筆你已完成或修改的排程` : ""}）。`;
    } catch (error) {
      status.textContent = friendlyError(error);
    } finally {
      syncSmartClearButton();
    }
  });

  $("cal-add-event-btn")?.addEventListener("click", () => openEventDialog(null));

  // Course / Project Editor modal interactions
  for (const typeBtn of document.querySelectorAll(".ce-type-btn")) {
    typeBtn.addEventListener("click", () => {
      const nextType = typeBtn.dataset.ceType;
      setEditorWorkspaceType(nextType);
    });
  }
  for (const tabBtn of document.querySelectorAll(".ce-tab")) {
    tabBtn.addEventListener("click", () => setEditorTab(tabBtn.dataset.ceTab));
    tabBtn.addEventListener("keydown", event => {
      const tabs = [...document.querySelectorAll(".ce-tab")].filter(el => !el.hidden);
      const index = tabs.indexOf(tabBtn);
      const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      setEditorTab(target.dataset.ceTab);
      target.focus();
    });
  }
  $("ce-add-stage")?.addEventListener("click", () => {
    editorStages.push({ name: "", official: false, material_count: 0 });
    renderEditorStagesList();
    $("ce-stages-list")?.querySelector(".project-stage-edit-input:last-of-type")?.focus();
  });
  $("ce-use-custom-start")?.addEventListener("change", syncEditorStartDateControls);
  const activateCustomStart = () => {
    const toggle = $("ce-use-custom-start");
    if (toggle && !toggle.checked) {
      toggle.checked = true;
      syncEditorStartDateControls();
    }
  };
  $("ce-start-date")?.addEventListener("pointerdown", activateCustomStart);
  $("ce-start-date")?.addEventListener("focus", activateCustomStart);
  $("ce-start-date")?.addEventListener("input", activateCustomStart);
  $("ce-start-date")?.addEventListener("change", syncEditorStartDateControls);
  $("ce-term")?.addEventListener("change", () => {
    syncEditorStartDateControls();
    renderEditorExamsList();
  });

  $("ce-add-week")?.addEventListener("click", () => {
    const maxNum = editorWeeks.reduce((m, w) => Math.max(m, Number(w.week_number) || 0), 0);
    editorWeeks.push(blankLectureWeek(maxNum + 1, ""));
    renderEditorWeeksList();
    const list = $("ce-weeks-list");
    const lastTitle = list?.querySelector(".ce-week-row:last-child .ce-week-title");
    lastTitle?.focus();
  });

  $("ce-batch-16")?.addEventListener("click", () => batchGenerateWeeks(16));
  $("ce-batch-18")?.addEventListener("click", () => batchGenerateWeeks(18));

  $("ce-add-exam")?.addEventListener("click", () => {
    editorExams.push({ title: "", date: "", week: null, notes: "" });
    renderEditorExamsList();
    const list = $("ce-exams-list");
    const lastTitle = list?.querySelector(".ce-exam-row:last-child .ce-exam-title");
    lastTitle?.focus();
  });

  window.mountTimelinePaste?.($("ce-timeline-paste"), found => {
    const known = new Set(editorExams.map(ex => `${ex.title.trim().toLowerCase()}::${ex.written_date || ex.date || ""}`));
    const added = found.filter(m => !known.has(`${m.title.toLowerCase()}::${m.date}`));
    editorExams.push(...added.map(m => ({ title: m.title, date: m.date, week: null, notes: "" })));
    renderEditorExamsList();
    return added.length;
  });

  $("ce-delete-course")?.addEventListener("click", async () => {
    if (!editorCourseId) return;
    const course = coursesData.find(c => c.id === editorCourseId)
      || { id: editorCourseId, course_title: $("ce-title")?.value || "" };
    const isProj = editorWorkspaceType === "project";
    const btn = $("ce-delete-course");
    btn.disabled = true;
    try {
      const result = await window.biiboDeleteCourse(course, isProj);
      if (!result) return;
      $("course-editor-dialog").close();
      await afterCourseDeleted(course, result, isProj);
    } catch (error) {
      $("ce-status").textContent = friendlyError(error);
    } finally {
      btn.disabled = false;
    }
  });

  $("course-editor-dialog")?.addEventListener("close", resetDeleteArm);

  $("course-editor-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const status = $("ce-status");
    const saveBtn = $("ce-save-btn");
    const title = $("ce-title").value.trim();
    const isProj = editorWorkspaceType === "project";
    if (!title) {
      setEditorTab("basic");
      status.textContent = isProj
        ? (english() ? "Please enter a project name." : "請輸入專案名稱。")
        : (english() ? "Please enter a course name." : "請輸入課程名稱。");
      $("ce-title").focus();
      return;
    }

    const useCustomStart = !isProj && $("ce-use-custom-start").checked;
    const startVal = useCustomStart ? ($("ce-start-date").value.trim() || null) : null;
    const payload = {
      workspace_type: editorWorkspaceType,
      course_title: title,
      term_id: $("ce-term").value || null,
      summary: $("ce-summary").value.trim(),
      schedule: {
        color: editorColor,
        weekdays: isProj ? [] : editorWeekdays,
        start_date_override: startVal,
        location: $("ce-location").value.trim(),
        manual_override: true
      },
      weeks: isProj
        ? []
        : editorWeeks
            .filter(w => (w.title || "").trim())
            .map(w => ({
              week_number: Number(w.week_number) || 1,
              label: (w.label || `Week ${w.week_number}`).trim(),
              title: w.title.trim(),
              week_type: w.week_type || "lecture",
              folder_id: w.folder_id || null,
              topics: w.topics || [],
              objectives: w.objectives || [],
              milestone: (w.milestone || "").trim() || null
            })),
      ...(isProj
        ? {
            stages: editorStages
              .filter(s => (s.name || "").trim())
              .map(s => ({
                ...(s.id ? { id: s.id } : {}),
                name: s.name.trim(),
                official: Boolean(s.official)
              })),
            sync_stages: true
          }
        : {}),
      exams: editorExams
        .filter(e => (e.title || "").trim())
        .map(e => ({
          title: e.title.trim(),
          date: (e.date || "").trim(),
          week: isProj ? null : (e.week ? Number(e.week) : null),
          notes: (e.notes || "").trim()
        }))
    };

    if (!isProj && !payload.weeks.length) {
      setEditorTab("weeks");
      status.textContent = english() ? "Please keep at least one weekly unit with a title." : "請至少保留一個填寫標題的週次單元。";
      return;
    }

    const original = coursesData.find(c => c.id === editorCourseId);
    if (isProj && original && !isProjectWorkspace(original) && original.weeks?.length) {
      const confirmed = await window.biiboConfirm({
        title: english() ? "Turn this course into a project?" : "要把這門課程改成專案嗎？",
        message: english()
          ? `Its ${original.weeks.length} weekly units will be removed. Files in the week folders move to the project's root folder.`
          : `${original.weeks.length} 個每週單元會被移除，週次資料夾裡的檔案會移到專案根目錄。`,
        confirmLabel: english() ? "Change to project" : "改成專案"
      });
      if (!confirmed) return;
    }

    saveBtn.disabled = true;
    status.textContent = english() ? "Saving…" : "儲存中…";
    try {
      if (editorCourseId) {
        const result = await parseJson(
          await api(`/api/courses/${encodeURIComponent(editorCourseId)}`, {
            method: "PUT",
            ...json(payload)
          }),
          `/api/courses/${editorCourseId}`
        );
        $("course-editor-dialog").close();
        await loadCoursesData();
        if (typeof window.refreshSyllabusPlan === "function") await window.refreshSyllabusPlan();
        window.notifyOverviewKept?.(result.overview_update_mode);
        if (original && result.plan.term_id !== original.term_id) {
          const label = termLabel(result.plan.term_id);
          window.showBiiboToast?.(result.plan.term_id
            ? (english() ? `Moved to ${label}` : `已移到 ${label}`)
            : (english() ? "Shown in every term" : "已設為不分學期"), title);
        }
        if (result.evacuated_files > 0) {
          const msg = english()
            ? `Saved course. ${result.evacuated_files} file(s) from deleted week(s) were moved safely to the course root folder.`
            : `已儲存課程變更，並將已刪除週次中的 ${result.evacuated_files} 份檔案安全退回課程根目錄。`;
          const s = $("semester-start-status");
          if (s) {
            s.textContent = msg;
            window.setTimeout(() => { if (s.textContent === msg) s.textContent = ""; }, 5000);
          }
        }
      } else {
        const { plan } = await post("/api/courses", payload);
        $("course-editor-dialog").close();
        await loadCoursesData();
        if (!inTerm(plan, selectedTerm())) showTerm(plan.term_id);
        if (typeof window.refreshSyllabusPlan === "function") await window.refreshSyllabusPlan();
      }
    } catch (error) {
      status.textContent = friendlyError(error);
    } finally {
      saveBtn.disabled = false;
    }
  });

  // Custom Event modal interactions
  $("cal-evt-time")?.addEventListener("input", syncEventTimeClear);
  $("cal-evt-time")?.addEventListener("change", syncEventTimeClear);
  $("cal-evt-time-clear")?.addEventListener("click", () => {
    const input = $("cal-evt-time");
    if (!input) return;
    input.value = "";
    syncEventTimeClear();
    input.focus();
  });

  $("calendar-event-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const status = $("cal-evt-status");
    const saveBtn = $("cal-evt-save");
    const title = $("cal-evt-title").value.trim();
    const date = $("cal-evt-date").value.trim();
    if (!title || !isValidIso(date)) {
      status.textContent = english() ? "Please enter a title and valid date." : "請輸入事件標題與有效日期。";
      return;
    }
    const payload = {
      title,
      date,
      time: $("cal-evt-time").value.trim() || null,
      category: $("cal-evt-category").value || "todo",
      course_id: $("cal-evt-course").value || null,
      notes: $("cal-evt-notes").value.trim()
    };

    saveBtn.disabled = true;
    status.textContent = english() ? "Saving…" : "儲存中…";
    try {
      if (editingEventId) {
        await parseJson(
          await api(`/api/calendar/events/${encodeURIComponent(editingEventId)}`, {
            method: "PATCH",
            ...json(payload)
          }),
          `/api/calendar/events/${editingEventId}`
        );
      } else {
        await post("/api/calendar/events", payload);
      }
      selectedDate = date;
      const dt = parseUtcDate(date);
      viewYear = dt.getUTCFullYear();
      viewMonth = dt.getUTCMonth();
      $("calendar-event-dialog").close();
      if (inCourses) {
        await loadCoursesData();
      } else {
        window.showBiiboToast?.(tr("已新增複習事件"), `${title} · ${date}`);
      }
    } catch (error) {
      status.textContent = friendlyError(error);
    } finally {
      saveBtn.disabled = false;
    }
  });

  $("cal-milestone-edit-notes")?.addEventListener("click", () => {
    if (!activeMilestoneContext || activeMilestoneContext.examIndex < 0) return;
    setMilestoneNotesEditing(true);
  });
  $("cal-milestone-cancel-notes")?.addEventListener("click", () => {
    setMilestoneNotesEditing(false);
  });
  $("cal-milestone-save-notes")?.addEventListener("click", async () => {
    if (!activeMilestoneContext || activeMilestoneContext.examIndex < 0) return;
    const saveBtn = $("cal-milestone-save-notes");
    const statusEl = $("cal-milestone-notes-status");
    const notes = $("cal-milestone-notes-input")?.value ?? "";
    saveBtn.disabled = true;
    if (statusEl) statusEl.textContent = english() ? "Saving…" : "儲存中…";
    try {
      const res = await parseJson(
        await api(
          `/api/courses/${encodeURIComponent(activeMilestoneContext.courseId)}/milestones/${activeMilestoneContext.examIndex}`,
          { method: "PATCH", ...json({ notes }) }
        ),
        "milestone-notes"
      );
      const savedNotes = res.milestone?.notes || "";
      activeMilestoneContext.notes = savedNotes;
      const idx = coursesData.findIndex(c => c.id === activeMilestoneContext.courseId);
      if (idx >= 0 && res.plan) coursesData[idx] = res.plan;
      $("cal-milestone-notes").textContent = savedNotes.trim() || tr("尚未新增備註");
      setMilestoneNotesEditing(false);
      renderCoursesGrid();
      renderCalendar();
      window.showBiiboToast?.(tr("已更新備註"), activeMilestoneContext.title);
      window.notifyOverviewKept?.(res.overview_update_mode);
    } catch (error) {
      if (statusEl) statusEl.textContent = friendlyError(error);
    } finally {
      saveBtn.disabled = false;
    }
  });
  $("calendar-milestone-dialog")?.addEventListener("close", () => {
    setMilestoneNotesEditing(false);
  });

  $("cal-evt-delete")?.addEventListener("click", async () => {
    if (!editingEventId) return;
    const confirmed = await window.biiboConfirm({
      title: english() ? "Delete this event?" : "刪除這個事件？",
      message: $("cal-evt-title").value.trim(),
      confirmLabel: english() ? "Delete" : "刪除"
    });
    if (!confirmed) return;
    const btn = $("cal-evt-delete");
    btn.disabled = true;
    try {
      await parseJson(
        await api(`/api/calendar/events/${encodeURIComponent(editingEventId)}`, { method: "DELETE" }),
        `/api/calendar/events/${editingEventId}`
      );
      $("calendar-event-dialog").close();
      if (inCourses) await loadCoursesData();
    } catch (error) {
      $("cal-evt-status").textContent = friendlyError(error);
    } finally {
      btn.disabled = false;
    }
  });

  // ============================================================
  // Route Activation & Language Reactivity
  // ============================================================
  if (inCourses) {
    if (layout) layout.hidden = true;
    if (catalog) catalog.hidden = true;
    page.hidden = false;
    document.body.classList.add("courses-mode");
    $("courses-link")?.setAttribute("aria-current", "location");
    const skip = document.querySelector(".skip");
    if (skip) skip.href = "#courses-page";
    for (const a of document.querySelectorAll('.narrow-nav a[href^="#"]')) {
      a.href = "/" + a.hash;
      a.removeAttribute("aria-current");
    }

    loadCoursesData().then(() => {
      const calendarId = new URLSearchParams(location.search).get("calendar");
      if (calendarId) {
        history.replaceState(history.state, "", location.pathname);
        window.showCourseOnCalendar(calendarId).catch(report);
        return;
      }
      const editId = new URLSearchParams(location.search).get("edit");
      if (editId) {
        const target = coursesData.find(c => c.id === editId);
        if (target) openCourseEditor(target);
        try {
          const cleanUrl = new URL(location.href);
          cleanUrl.searchParams.delete("edit");
          history.replaceState(history.state, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
        } catch { /* ignore */ }
      }
    }).catch(report);

    document.addEventListener("aita-language", () => {
      renderTermControls();
      renderCoursesGrid();
      renderCalendar();
      if ($("course-editor-dialog")?.open) {
        renderEditorColorGrid();
        renderEditorWeekdays();
        syncEditorStartDateControls();
        renderEditorWeeksList();
        renderEditorStagesList();
        renderEditorExamsList();
        setEditorWorkspaceType(editorWorkspaceType);
      }
      if ($("smart-schedule-dialog")?.open) {
        populateSmartScheduleScopes();
        renderSmartSkipDays();
        renderSmartWarnings();
        renderSmartSchedulePreview($("ss-preview-meta")?.textContent || "");
        syncSmartClearButton();
      }
    });
  }
})();
