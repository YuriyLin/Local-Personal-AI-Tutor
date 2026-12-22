export type HintTier = 1 | 2 | 3;

export type GuidedDomain = 'general' | 'aicup';

export interface GuidedFewShotExample {
  id: string;
  domain: GuidedDomain;
  tier: HintTier;
  language: 'zh-Hant' | 'en';
  question: string;
  responseJson: string;
}

const AICUP_COURSE_RE =
  /ai[\s_-]?cup|太陽能|太陽光電|solar[\s_-]?panel|瑕疵檢測|根因分析|\bpv[\s_-]?defects?(?=\b|_|\d)/i;

const AICUP_EXPLICIT_RE =
  /ai[\s_-]?cup|aicup|太陽能|太陽光電|solar[\s_-]?panel|train_groups(?:\.csv)?|test_images(?:\.csv)?|make_submission(?:\.py)?|ir_norm|f1_tiou|f1_text|\btiou\b|prb[\s_-]?fpn|yolo2dets|光電場域|瑕疵檢測|\bpv[\s_-]?defects?(?=\b|_|\d)/i;

const AICUP_STRING_OFFLINE_RE =
  /\bString[\s_-]Offline\b|\bstring_offline\b|['"]string[\s_-]offline['"]/;
const AICUP_STRING_OFFLINE_LOOSE_RE = /\bstring[\s_-]offline\b/i;
const AICUP_SUBMISSION_LABEL_CONTEXT_RE =
  /\b(?:submission|label|class|category|predictions?|reject(?:ed)?|f1_text)\b|提交|上傳|退件|類別|標籤/i;

const AICUP_DEFECT_TERM_RE = /\b(?:hotspot|crack)\b|熱斑|熱點|裂痕/i;
const AICUP_COSIGNAL_RE =
  /\b(?:(?<!\bnon[\s-]+)solar|panel|pv|eo|ir|tiou|f1_t\w*|bertscore|yolo(?:v\d+)?|fpn|prb|submission|recall|iou)\b|召回|根因|提交|上傳|退件|標註|偽彩色|熱影像|可見光|太陽能/i;
const NON_ML_CONTEXT_RE =
  /\b(?:wi-?fi|cpu|llvm|compiler|processor|jvm|jit|pcb|mobile[\s_-]+hotspot)\b|手機熱點/i;
const NON_ML_TITLE_RE =
  /\b(?:compiler|compilers|computer[\s_-]+architecture|mobile[\s_-]+networking|networking|operating[\s_-]+systems?)\b/i;
const SOLAR_PV_DATASET_RE =
  /\b(?:(?<!\bnon[\s-]+)solar|panel|pv|dataset|yolo(?:v\d+)?|fpn|prb)\b|太陽能|太陽光電|光電|熱影像|資料集/i;

const TOPIC_SUBMISSION_RE =
  /submission|提交|上傳|退件|reject|格式|format|test_images|make_submission|string[\s_-]?offline|bom|utf-?8|reason|f1_text|bertscore|points|label|欄位|json/gi;

const TOPIC_GROUP_SPLIT_RE =
  /train_groups|group|分組|切分|split|kfold|groupkfold|leak|洩漏|驗證|val|validation|overfit|過擬合|虛高|重複/gi;

const TOPIC_HOTSPOT_RE =
  /hotspot|熱點|熱斑|recall|召回|domain[\s_-]?gap|場域|ir_norm|偽彩色|threshold|門檻|imbalance|不平衡|crack|裂痕|tiou|f1_tiou|\bir\b|\beo\b|偵測|detect/gi;

function makeJson(answer: string): string {
  return JSON.stringify({
    supported: true,
    answer,
    citations: ['S1'],
  });
}

function normalizeLanguage(language?: string): 'zh-Hant' | 'en' {
  return language === 'en' ? 'en' : 'zh-Hant';
}

/** The answer text of a few-shot example, as the model sees it in the prompt. */
export function exampleAnswerText(example: GuidedFewShotExample): string {
  try {
    const parsed = JSON.parse(example.responseJson) as { answer?: unknown };
    return typeof parsed.answer === 'string' ? parsed.answer : '';
  } catch {
    return '';
  }
}

function characterBigrams(text: string): Set<string> {
  const chars = [...text.replace(/\[S\d+\]/g, '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase()];
  const grams = new Set<string>();
  for (let i = 0; i + 1 < chars.length; i++) grams.add(chars[i] + chars[i + 1]);
  return grams;
}

/**
 * True when an answer is mostly a copy of a few-shot example. Small models sometimes return
 * the example verbatim, citations included, which would otherwise pass citation checks.
 */
export function copiesExample(answer: string, exampleAnswer: string, threshold = 0.7): boolean {
  const answerGrams = characterBigrams(answer);
  if (answerGrams.size < 30) return false;
  const exampleGrams = characterBigrams(exampleAnswer);
  if (exampleGrams.size < 30) return false;
  let shared = 0;
  for (const gram of answerGrams) if (exampleGrams.has(gram)) shared++;
  return shared / answerGrams.size >= threshold;
}

/** True when two short questions ask nearly the same thing. */
export function sameQuestion(a: string, b: string): boolean {
  const [left, right] = [characterBigrams(a), characterBigrams(b)];
  const smaller = Math.min(left.size, right.size);
  if (!smaller) return false;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared++;
  return shared / smaller >= 0.7;
}

/**
 * True when at least 40% of an answer consists of sentences already given in an earlier hint.
 * Compared sentence by sentence, so an old opening followed by one new point still counts.
 */
export function repeatsHint(answer: string, earlierHint: string): boolean {
  const earlier = characterBigrams(earlierHint);
  let total = 0;
  let repeated = 0;
  for (const sentence of answer.split(/[。！？!?；;\n]+/)) {
    const grams = characterBigrams(sentence);
    total += grams.size;
    if (grams.size < 10) continue;
    let shared = 0;
    for (const gram of grams) if (earlier.has(gram)) shared++;
    if (shared / grams.size >= 0.8) repeated += grams.size;
  }
  return total >= 30 && repeated / total >= 0.4;
}

export const GUIDED_EXAMPLES: readonly GuidedFewShotExample[] = [
  // ============================================================================
  // General ML — Traditional Chinese (zh-Hant)
  // ============================================================================
  {
    id: 'gen-t1-zh',
    domain: 'general',
    tier: 1,
    language: 'zh-Hant',
    question: '模型驗證分數卡在 60%，該從哪裡開始檢查？',
    responseJson: makeJson(
      '先別急著換模型，建議先從資料分佈與切分方式檢查起：確認各類別樣本比例是否失衡，以及訓練與驗證集是否存在重複或相近樣本 [S1]。你目前觀察到訓練與驗證分數差多少？'
    ),
  },
  {
    id: 'gen-t2-zh',
    domain: 'general',
    tier: 2,
    language: 'zh-Hant',
    question: '模型驗證分數卡在 60%，有哪些具體排查策略？',
    responseJson: makeJson(
      '建議依序做三項檢查：1) 依資料群組做分層切分，排除相近樣本洩漏；2) 若少數類比例偏低，改用類別權重或調整決策門檻；3) 確認前處理只依訓練集統計量轉換驗證集 [S1]。你要先驗證哪一項？'
    ),
  },
  {
    id: 'gen-t3-zh',
    domain: 'general',
    tier: 3,
    language: 'zh-Hant',
    question: '訓練與驗證切分及標準化如何避免資料洩漏？請給關鍵片段。',
    responseJson: makeJson(
      '先做分層切分，再只用訓練集擬合標準化轉換器 [S1]：\n```python\nX_tr, X_va, y_tr, y_va = train_test_split(X, y, stratify=y)\nscaler.fit(X_tr)\n# ... transform X_tr, X_va and train model\n```'
    ),
  },

  // ============================================================================
  // General ML — English (en)
  // ============================================================================
  {
    id: 'gen-t1-en',
    domain: 'general',
    tier: 1,
    language: 'en',
    question: 'My validation score is stuck at 60%. Where should I start?',
    responseJson: makeJson(
      'Check your data properties before changing architectures: inspect class balance and verify whether near-duplicate samples leak across the train/validation split [S1]. How large is the gap between your training and validation scores?'
    ),
  },
  {
    id: 'gen-t2-en',
    domain: 'general',
    tier: 2,
    language: 'en',
    question: 'My validation score is stuck at 60%. What concrete strategies help?',
    responseJson: makeJson(
      'Try three targeted checks: 1) use stratified or group-aware splitting to stop leakage; 2) apply class weights or threshold tuning if one class dominates; 3) fit normalization only on the training split [S1]. Which check fits your symptom?'
    ),
  },
  {
    id: 'gen-t3-en',
    domain: 'general',
    tier: 3,
    language: 'en',
    question: 'Show a minimal snippet to prevent preprocessing leakage across splits.',
    responseJson: makeJson(
      'Split train/validation first and fit the scaler only on the training split [S1]:\n```python\nX_tr, X_va, y_tr, y_va = train_test_split(X, y, stratify=y)\nscaler.fit(X_tr)\n# ... transform X_tr, X_va and evaluate model\n```'
    ),
  },

  // ============================================================================
  // AI CUP 2026 — Hotspot Recall (zh-Hant)
  // ============================================================================
  {
    id: 'aicup-hotspot-t1-zh',
    domain: 'aicup',
    tier: 1,
    language: 'zh-Hant',
    question: '為什麼太陽能板 `hotspot` 的驗證 recall 這麼低？',
    responseJson: makeJson(
      '先觀察兩項資料特性：`hotspot` 僅出現在 `IR` 影像且數量遠少於 `solar_panel`，同時標註框涵蓋整塊模組而非局部熱點 [S1]。你的模型在 `IR` 驗證集上的信心分數分佈是否偏低？'
    ),
  },
  {
    id: 'aicup-hotspot-t2-zh',
    domain: 'aicup',
    tier: 2,
    language: 'zh-Hant',
    question: '如何具體提升 `hotspot` 召回率並縮小跨場域落差？',
    responseJson: makeJson(
      '依序分辨原因：\n1. 比較各 `group` 的 `hotspot` 分數 → 只有未見過的群組偏低，偏向場域落差。\n2. 暫時下修推論門檻再算 recall → 明顯回升，偏向門檻過高。\n3. 比較後處理前後的框 → 處理後才消失，偏向規則誤刪 [S1]。\n\n你目前做過哪一項？'
    ),
  },
  {
    id: 'aicup-hotspot-t3-zh',
    domain: 'aicup',
    tier: 3,
    language: 'zh-Hant',
    question: '給 `IR` 篩選與 `hotspot` 門檻調整的關鍵骨架。',
    responseJson: makeJson(
      '依模態規則過濾並調整信心門檻 [S1]：\n```python\nallowed = {"solar_panel", "hotspot"} if mod == "IR" else {"solar_panel", "crack"}\nkept = [d for d in dets if d["label"] in allowed and d["conf"] >= th]\n# ... filter solar_panel if IoU >= 0.5\n```'
    ),
  },

  // ============================================================================
  // AI CUP 2026 — Group Split Leakage (zh-Hant)
  // ============================================================================
  {
    id: 'aicup-group-t1-zh',
    domain: 'aicup',
    tier: 1,
    language: 'zh-Hant',
    question: '隨機切分驗證分數很高，測試集卻大掉，怎麼排查？',
    responseJson: makeJson(
      '先檢查訓練集是否存在同場域或相鄰影格重複出現的現象；若相近影格同時落入訓練與驗證集，驗證指標會虛高 [S1]。你目前是使用隨機切分，還是依 `train_groups.csv` 分組？'
    ),
  },
  {
    id: 'aicup-group-t2-zh',
    domain: 'aicup',
    tier: 2,
    language: 'zh-Hant',
    question: '如何用 `train_groups.csv` 建立可靠的本地驗證？',
    responseJson: makeJson(
      '建議三步調整：1) 以 `train_groups.csv` 的 `group` 欄位分組切分，確保同組不跨折；2) 檢查各折是否都包含 `hotspot` 與 `crack`；3) 同時追蹤 `F1_TIoU` 與 `F1_TEXT` [S1]。你檢查過各群組的異常數量嗎？'
    ),
  },
  {
    id: 'aicup-group-t3-zh',
    domain: 'aicup',
    tier: 3,
    language: 'zh-Hant',
    question: '給一個依 `train_groups.csv` 做分組切分的骨架片段。',
    responseJson: makeJson(
      '使用 `GroupKFold` 依 `group` 欄位切分即可避免同場域洩漏 [S1]：\n```python\nfrom sklearn.model_selection import GroupKFold\ngkf = GroupKFold(n_splits=5)\nfor fold, (tr, va) in enumerate(gkf.split(df, groups=df["group"])):\n    # ... save fold split and train\n```'
    ),
  },

  // ============================================================================
  // AI CUP 2026 — Submission Format (zh-Hant)
  // ============================================================================
  {
    id: 'aicup-sub-t1-zh',
    domain: 'aicup',
    tier: 1,
    language: 'zh-Hant',
    question: '`submission.json` 上傳被系統退件，先檢查哪些欄位？',
    responseJson: makeJson(
      '先比對三個基本要求：JSON key 是否與 `test_images.csv` 路徑完全一致（不可帶 `./`）、`label` 是否皆為小寫合法類別，以及檔案是否為無 BOM 的 UTF-8 [S1]。目前系統回傳的錯誤訊息是什麼？'
    ),
  },
  {
    id: 'aicup-sub-t2-zh',
    domain: 'aicup',
    tier: 2,
    language: 'zh-Hant',
    question: '送出 `submission.json` 前有哪些格式與指標陷阱要排除？',
    responseJson: makeJson(
      '建議檢查三點：1) 移除舊版 `String Offline` 類別，只留 `solar_panel`、`hotspot`、`crack`；2) 確認每框多邊形與 `reason` 長度合規且無 `NaN`；3) 先執行 `make_submission.py --check` 驗證 [S1]。你跑過檢查腳本了嗎？'
    ),
  },
  {
    id: 'aicup-sub-t3-zh',
    domain: 'aicup',
    tier: 3,
    language: 'zh-Hant',
    question: '給 `submission.json` 單筆預測物件結構的關鍵片段。',
    responseJson: makeJson(
      '每張影像鍵值需對齊 `test_images.csv` 且不含 `confidence` [S1]：\n```python\nitem = {\n    "label": label.lower(),\n    "points": poly_points,\n    "reason": reason[:500],\n}\n# ... dump with encoding="utf-8" (no BOM)\n```'
    ),
  },

  // ============================================================================
  // AI CUP 2026 — Hotspot Recall (en)
  // ============================================================================
  {
    id: 'aicup-hotspot-t1-en',
    domain: 'aicup',
    tier: 1,
    language: 'en',
    question: 'Why is `hotspot` recall so low on the solar panel validation set?',
    responseJson: makeJson(
      'Start by checking data properties: `hotspot` appears only in `IR` images, is heavily outnumbered by `solar_panel`, and boxes cover the full panel rather than the local spot [S1]. How low are the `IR` confidence scores on validation?'
    ),
  },
  {
    id: 'aicup-hotspot-t2-en',
    domain: 'aicup',
    tier: 2,
    language: 'en',
    question: 'What concrete strategies can improve `hotspot` recall?',
    responseJson: makeJson(
      'Separate the causes in order:\n1. Compare `hotspot` scores per `group` → low only on unseen groups suggests domain gap.\n2. Lower the threshold and recompute recall → a clear rise suggests the threshold is too high.\n3. Compare boxes before and after post-processing → boxes lost there suggest a rule removes them [S1].\n\nWhich have you checked?'
    ),
  },
  {
    id: 'aicup-hotspot-t3-en',
    domain: 'aicup',
    tier: 3,
    language: 'en',
    question: 'Show a minimal snippet for `IR` filtering and threshold tuning.',
    responseJson: makeJson(
      'Filter detections by modality rules and tune confidence threshold [S1]:\n```python\nallowed = {"solar_panel", "hotspot"} if mod == "IR" else {"solar_panel", "crack"}\nkept = [d for d in dets if d["label"] in allowed and d["conf"] >= th]\n# ... drop solar_panel when IoU >= 0.5\n```'
    ),
  },

  // ============================================================================
  // AI CUP 2026 — Group Split Leakage (en)
  // ============================================================================
  {
    id: 'aicup-group-t1-en',
    domain: 'aicup',
    tier: 1,
    language: 'en',
    question: 'My validation score is high with random split but drops badly on test. Why?',
    responseJson: makeJson(
      'Check whether consecutive frames from the same solar site appear in both training and validation splits, causing data leakage and inflated metrics [S1]. Did you split randomly or group folds by `train_groups.csv`?'
    ),
  },
  {
    id: 'aicup-group-t2-en',
    domain: 'aicup',
    tier: 2,
    language: 'en',
    question: 'How should I validate with `train_groups.csv` to avoid leakage?',
    responseJson: makeJson(
      'Use three steps: 1) group folds by `group` in `train_groups.csv` so site frames never split; 2) check that each fold contains `hotspot` and `crack` cases; 3) track both `F1_TIoU` and `F1_TEXT` [S1]. Have you checked per-fold counts?'
    ),
  },
  {
    id: 'aicup-group-t3-en',
    domain: 'aicup',
    tier: 3,
    language: 'en',
    question: 'Give a minimal skeleton for splitting with `train_groups.csv`.',
    responseJson: makeJson(
      'Group folds by the `group` column using `GroupKFold` to stop leakage [S1]:\n```python\nfrom sklearn.model_selection import GroupKFold\ngkf = GroupKFold(n_splits=5)\nfor fold, (tr, va) in enumerate(gkf.split(df, groups=df["group"])):\n    # ... save fold split and train\n```'
    ),
  },

  // ============================================================================
  // AI CUP 2026 — Submission Format (en)
  // ============================================================================
  {
    id: 'aicup-sub-t1-en',
    domain: 'aicup',
    tier: 1,
    language: 'en',
    question: 'My `submission.json` was rejected on upload. What should I check first?',
    responseJson: makeJson(
      'First verify three requirements: JSON keys must match `test_images.csv` exactly (no `./` prefix), `label` values must be lowercase valid classes, and encoding must be UTF-8 without BOM [S1]. What error did the validator report?'
    ),
  },
  {
    id: 'aicup-sub-t2-en',
    domain: 'aicup',
    tier: 2,
    language: 'en',
    question: 'Which format and metric traps should I check before uploading `submission.json`?',
    responseJson: makeJson(
      'Check three pitfalls: 1) drop `String Offline` and keep only `solar_panel`, `hotspot`, `crack`; 2) verify valid polygon `points`, `reason` length, and no `NaN`; 3) run `make_submission.py --check` first [S1]. Did the check script pass?'
    ),
  },
  {
    id: 'aicup-sub-t3-en',
    domain: 'aicup',
    tier: 3,
    language: 'en',
    question: 'Show a minimal snippet for one `submission.json` prediction entry.',
    responseJson: makeJson(
      'Keep keys aligned with `test_images.csv` and omit `confidence` [S1]:\n```python\nitem = {\n    "label": label.lower(),\n    "points": poly_points,\n    "reason": reason[:500],\n}\n# ... write JSON with encoding="utf-8" (no BOM)\n```'
    ),
  },
];

function countMatches(text: string, pattern: RegExp): number {
  const matches = text.match(pattern);
  return matches ? matches.length : 0;
}

function scoreTopicRelevance(exampleId: string, normalizedQuestion: string): number {
  if (!normalizedQuestion) {
    return 0;
  }
  const subHits = countMatches(normalizedQuestion, TOPIC_SUBMISSION_RE);
  const groupHits = countMatches(normalizedQuestion, TOPIC_GROUP_SPLIT_RE);
  const hotspotHits = countMatches(normalizedQuestion, TOPIC_HOTSPOT_RE);

  if (exampleId.includes('-sub-')) {
    return subHits * 3;
  }
  if (exampleId.includes('-group-')) {
    return groupHits * 3;
  }
  if (exampleId.includes('-hotspot-')) {
    return hotspotHits * 2 + 1;
  }
  return 0;
}

export function detectGuidedDomain(courseTitle?: string | null, question?: string | null): GuidedDomain {
  const title = typeof courseTitle === 'string' ? courseTitle.normalize('NFKC').trim() : '';
  const q = typeof question === 'string' ? question.normalize('NFKC').trim() : '';
  if (!title && !q) {
    return 'general';
  }
  if (title && AICUP_COURSE_RE.test(title)) {
    return 'aicup';
  }
  if (
    q &&
    (AICUP_EXPLICIT_RE.test(q) ||
      AICUP_STRING_OFFLINE_RE.test(q) ||
      (AICUP_STRING_OFFLINE_LOOSE_RE.test(q) && AICUP_SUBMISSION_LABEL_CONTEXT_RE.test(q)))
  ) {
    return 'aicup';
  }
  if (q && AICUP_DEFECT_TERM_RE.test(q) && AICUP_COSIGNAL_RE.test(q)) {
    if (
      ((NON_ML_CONTEXT_RE.test(q) && !/熱斑/.test(q)) || (title && NON_ML_TITLE_RE.test(title))) &&
      !SOLAR_PV_DATASET_RE.test(q)
    ) {
      return 'general';
    }
    return 'aicup';
  }
  return 'general';
}

export function selectGuidedExamples(params: {
  domain: GuidedDomain;
  tier: HintTier;
  language?: 'zh-Hant' | 'en';
  question?: string;
}): GuidedFewShotExample[] {
  const lang = normalizeLanguage(params.language);
  const pool = GUIDED_EXAMPLES.filter(
    (ex) => ex.domain === params.domain && ex.tier === params.tier && ex.language === lang
  );
  const candidates =
    pool.length > 0
      ? pool
      : GUIDED_EXAMPLES.filter((ex) => ex.domain === 'general' && ex.tier === params.tier && ex.language === lang);

  if (candidates.length <= 1 || !params.question) {
    return candidates.slice(0, 1);
  }

  const normalizedQuestion = params.question.normalize('NFKC').toLowerCase();
  let best = candidates[0];
  let bestScore = -1;
  for (const candidate of candidates) {
    const score = scoreTopicRelevance(candidate.id, normalizedQuestion);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return [best];
}

export function formatGuidedExampleForPrompt(
  example: GuidedFewShotExample,
  language?: 'zh-Hant' | 'en'
): string {
  const lang = language === undefined ? example.language : normalizeLanguage(language);
  if (lang === 'en') {
    return (
      'Example:\n' +
      `Q: ${example.question}\n` +
      `JSON: ${example.responseJson}`
    );
  }
  return (
    '範例：\n' +
    `問：${example.question}\n` +
    `JSON：${example.responseJson}`
  );
}
