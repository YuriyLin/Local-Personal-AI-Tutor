import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { QuizQuestionItem } from '../src/study.js';

const tempRoot = realpathSync(tmpdir());
const dir = mkdtempSync(join(tempRoot, 'biibo-quiz-'));
process.env.BIIBO_DATA_DIR = dir;
const history = await import('../src/quizHistory.js');
try {
  history.loadQuizHistory();
  const q: QuizQuestionItem = { id: 'q1', stem: 'Question', stem_html: '', options: ['a', 'b', 'c', 'd'], options_html: ['', '', '', ''], correct_index: 0, hint: '', hint_html: '', explanation: '', explanation_html: '', page_ref: 2, concept: 'Concept' };
  const add = (answer: number) => {
    const id = history.registerQuiz('course', 'doc', 'document', [q]);
    const result = history.submitQuiz(id, [answer]);
    assert.equal(history.submitQuiz(id, [answer]).id, id);
    return result;
  };
  const first = add(1);
  assert.equal(first.score.correct, 0);
  const review = history.questionSummary(first.id, q.id)!;
  assert.match(review.text, /Wrong B: b\nKey A: a\nP\.2/);
  assert.ok(Buffer.byteLength(review.text) <= 120);
  assert.equal(history.courseWeekSummary('course', new Map([['doc', 2]])), 'W2:1 Concept');
  assert.equal(history.courseWeekSummary('another-course', new Map([['doc', 2]])), '');
  assert.equal(history.activeWeaknesses('doc', 3)[0].error_count, 1);
  assert.equal(history.activeWeaknesses('other', 3).length, 0);
  const weakId = history.activeWeaknesses('doc', 3)[0].id;
  assert.equal(history.markWeaknessMastered(weakId, 'other'), false);
  assert.equal(history.markWeaknessMastered(weakId, 'doc'), true);
  assert.equal(history.activeWeaknesses('doc', 3).length, 0);
  await history.waitForQuizSave();
  history.loadQuizHistory();
  assert.equal(history.activeWeaknesses('doc', 3).length, 0);
  add(1);
  assert.equal(history.activeWeaknesses('doc', 3)[0].error_count, 2);
  history.deleteQuizSession(history.listQuizSessions('doc')[0].id);
  add(0); add(0);
  assert.equal(history.activeWeaknesses('doc', 3).length, 0);
  add(1);
  assert.equal(history.activeWeaknesses('doc', 3)[0].error_count, 2);
  history.deleteQuizSession(first.id);
  assert.equal(history.activeWeaknesses('doc', 3)[0].error_count, 1);
  await history.waitForQuizSave();
  assert.equal(JSON.parse(readFileSync(join(dir, 'quiz-history.json'), 'utf8')).sessions.length, 3);
  assert.equal(JSON.parse(readFileSync(join(dir, 'learner-weakness.json'), 'utf8')).weaknesses[0].error_count, 1);
  history.loadQuizHistory();
  assert.equal(history.listQuizSessions().length, 3);
  const otherId = history.registerQuiz('other-course', 'other', 'other document', [q]);
  history.submitQuiz(otherId, [1]);
  assert.equal(history.clearQuizSessions('missing'), 0);
  assert.equal(history.clearQuizSessions('doc'), 3);
  assert.equal(history.listQuizSessions('doc').length, 0);
  assert.equal(history.listQuizSessions('other').length, 1);
  assert.equal(history.activeWeaknesses('doc', 3).length, 0);
  assert.ok(Buffer.byteLength(history.compactText('測試'.repeat(50), 30)) <= 30);

  // CJK low-remaining-byte boundary & small maxBytes summary checks
  const addFor = (courseId: string, docId: string, concept: string, stem = 'Question', correct = false) => {
    const item: QuizQuestionItem = { ...q, id: `${docId}-${concept}`, stem, concept };
    const id = history.registerQuiz(courseId, docId, docId, [item]);
    return history.submitQuiz(id, [correct ? 0 : 1]);
  };
  addFor('course-cjk', 'd1', 'A123456');
  addFor('course-cjk', 'd1', 'A123456');
  addFor('course-cjk', 'd2', 'B');
  addFor('course-cjk', 'd3', '正規化');
  const weekSummary = history.courseWeekSummary('course-cjk', new Map([['d1', 1], ['d2', 2], ['d3', 3]]));
  assert.ok(Buffer.byteLength(weekSummary) <= 30);
  assert.equal(weekSummary, weekSummary.trimEnd());
  assert.doesNotMatch(weekSummary, /W3:1\s*$/);
  assert.equal(history.weaknessSummary('d3', 3, 2), '');

  // questionSummary keeps compact text <= 120 bytes while preserving full concept + stem tail in searchText
  const longSess = addFor('course-long', 'd-long', 'Gradient Descent', 'Explain why learning rate schedule impacts convergence near saddle points in deep neural networks.');
  const longReview = history.questionSummary(longSess.id, 'd-long-Gradient Descent')!;
  assert.ok(Buffer.byteLength(longReview.text) <= 120);
  assert.match(longReview.searchText, /Gradient Descent/);
  assert.match(longReview.searchText, /deep neural networks/);

  // Re-filing a document into a course merges weaknesses and preserves manual mastery
  addFor('', 'doc-refile', 'Entropy');
  const unfiledId = history.activeWeaknesses('doc-refile', 5)[0].id;
  addFor('course-ref', 'doc-refile', 'Entropy');
  const merged = history.activeWeaknesses('doc-refile', 5);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].error_count, 2);
  assert.equal(merged[0].id, unfiledId);
  assert.equal(history.markWeaknessMastered(merged[0].id, 'doc-refile'), true);
  await history.waitForQuizSave();
  history.loadQuizHistory();
  assert.equal(history.activeWeaknesses('doc-refile', 5).length, 0);

  // Scope metadata, per-doc attempt_number, descending created_at sort, and full concept_tag preservation
  const longConcept = 'Cross-Site Domain Gap and Hotspot Threshold Calibration';
  const pageQ: QuizQuestionItem = { ...q, id: 'q-page', page_ref: 3, concept: longConcept };
  const s1Id = history.registerQuiz('course-scope', 'doc-scope', 'Lecture_01.pdf', [pageQ], { scope_type: 'page', scope_page: 3 });
  const s1 = history.submitQuiz(s1Id, [0]);
  assert.equal(s1.scope_type, 'page');
  assert.equal(s1.scope_page, 3);
  assert.equal(s1.attempt_number, 1);
  assert.equal(s1.questions[0].concept_tag, longConcept);

  await new Promise(r => setTimeout(r, 10));
  const s2Id = history.registerQuiz('course-scope', 'doc-scope', 'Lecture_01.pdf', [pageQ], { scope_type: 'weakness', scope_page: null });
  const s2 = history.submitQuiz(s2Id, [1]);
  assert.equal(s2.scope_type, 'weakness');
  assert.equal(s2.scope_page, null);
  assert.equal(s2.attempt_number, 2);

  const listed = history.listQuizSessions('doc-scope');
  assert.equal(listed.length, 2);
  assert.equal(listed[0].id, s2.id);
  assert.equal(listed[0].attempt_number, 2);
  assert.equal(listed[1].id, s1.id);
  assert.equal(listed[1].attempt_number, 1);

  // Full untruncated concept_tag preservation in courseWeekReviewSummary
  const fullReview = history.courseWeekReviewSummary('course-scope', new Map([['doc-scope', 3]]));
  assert.equal(fullReview, `W3:1 ${longConcept}`);

  // cleanConceptTag strips legacy dangling particles, broken ASCII letters, and wrapper brackets
  assert.equal(history.cleanConceptTag('Feature selection 與 feature extraction 的'), 'Feature selection 與 feature extraction');
  assert.equal(history.cleanConceptTag('Cross-validation 中避免 feature selection l'), 'Cross-validation 中避免 feature selection');
  assert.equal(history.cleanConceptTag('[Feature Selection]'), 'Feature Selection');
  assert.equal(history.cleanConceptTag('【逐步選擇機制】'), '逐步選擇機制');

  // Mastered weaknesses are excluded from courseWeekReviewSummary
  const scopeWeakId = history.activeWeaknesses('doc-scope', 5)[0].id;
  assert.equal(history.markWeaknessMastered(scopeWeakId, 'doc-scope'), true);
  assert.equal(history.courseWeekReviewSummary('course-scope', new Map([['doc-scope', 3]])), '');

  // Same-millisecond mistake right after manual mastery re-activates the weakness (monotonic timestamps)
  const s3Id = history.registerQuiz('course-scope', 'doc-scope', 'Lecture_01.pdf', [pageQ], { scope_type: 'full', scope_page: null });
  history.submitQuiz(s3Id, [1]);
  assert.equal(history.activeWeaknesses('doc-scope', 5).length, 1);
  assert.equal(history.courseWeekReviewSummary('course-scope', new Map([['doc-scope', 3]])), `W3:2 ${longConcept}`);

  // Unfiled-then-refiled doc and project stage labels are included in courseWeekReviewSummary
  addFor('', 'doc-stage', 'Pipeline Leakage 的');
  const stageReview = history.courseWeekReviewSummary(
    'project-ai',
    new Map(),
    1200,
    { docLabels: new Map([['doc-stage', '02-論文與 Baseline']]), trustDocMap: true }
  );
  assert.equal(stageReview, '02-論文與 Baseline:1 Pipeline Leakage');

  // Legacy truncated concept_tag values (trailing `的`, orphan ASCII letter, brackets) merge/deduplicate
  // with newly cleaned concept_tag values in rebuild()
  addFor('course-merge', 'doc-merge', 'Feature selection 與 feature extraction 的');
  addFor('course-merge', 'doc-merge', 'Feature selection 與 feature extraction');
  addFor('course-merge', 'doc-merge', '[Feature selection 與 feature extraction]');
  const mergedLegacy = history.activeWeaknesses('doc-merge', 10);
  assert.equal(mergedLegacy.length, 1);
  assert.equal(mergedLegacy[0].error_count, 3);
  assert.equal(mergedLegacy[0].concept_tag, 'Feature selection 與 feature extraction');

  // Legacy orphan ASCII char merges with clean tag and two clean streaks master the merged weakness
  addFor('course-merge', 'doc-merge-ascii', 'Cross-validation 中避免 feature selection l');
  assert.equal(history.activeWeaknesses('doc-merge-ascii', 10)[0].concept_tag, 'Cross-validation 中避免 feature selection');
  addFor('course-merge', 'doc-merge-ascii', 'Cross-validation 中避免 feature selection', 'Q2', true);
  addFor('course-merge', 'doc-merge-ascii', 'Cross-validation 中避免 feature selection', 'Q3', true);
  assert.equal(history.activeWeaknesses('doc-merge-ascii', 10).length, 0);

  // Legacy learner-weakness.json with old pre-clean hash ID + manual_mastered_at stays mastered after loadQuizHistory()
  await history.waitForQuizSave();
  const savedHistory = JSON.parse(readFileSync(join(dir, 'quiz-history.json'), 'utf8'));
  const savedProfile = JSON.parse(readFileSync(join(dir, 'learner-weakness.json'), 'utf8'));
  savedHistory.sessions.push({
    id: 'quiz_legacy_mastered_1',
    created_at: '2026-04-01T08:00:00.000Z',
    course_id: 'course-legacy',
    doc_id: 'doc-legacy-master',
    doc_title: 'Legacy.pdf',
    score: { correct: 0, total: 1 },
    questions: [{
      q_id: 'q-leg-1',
      concept_tag: 'SFS leakage 的',
      trap_note: 'old trap',
      question: 'Legacy Q?',
      options: ['a', 'b', 'c', 'd'],
      user_answer: 'B',
      correct_answer: 'A',
      is_correct: false,
      source_page: 4,
    }],
  });
  savedProfile.weaknesses.push({
    id: 'wk_old_preclean_hash_1234',
    course_id: 'course-legacy',
    doc_id: 'doc-legacy-master',
    concept_tag: 'SFS leakage 的',
    trap_note: 'old trap',
    error_count: 1,
    streak_correct: 0,
    status: 'mastered',
    source_pages: [4],
    last_seen: '2026-04-01',
    manual_mastered_at: '2026-04-02T09:00:00.000Z',
  });
  writeFileSync(join(dir, 'quiz-history.json'), JSON.stringify(savedHistory, null, 2), 'utf8');
  writeFileSync(join(dir, 'learner-weakness.json'), JSON.stringify(savedProfile, null, 2), 'utf8');
  history.loadQuizHistory();
  assert.equal(history.activeWeaknesses('doc-legacy-master', 5).length, 0);
  // A subsequent mistake under the cleaned tag after manual_mastered_at re-activates and merges count to 2
  addFor('course-legacy', 'doc-legacy-master', 'SFS leakage');
  const reactivated = history.activeWeaknesses('doc-legacy-master', 5);
  assert.equal(reactivated.length, 1);
  assert.equal(reactivated[0].error_count, 2);
  assert.equal(reactivated[0].concept_tag, 'SFS leakage');

  // courseWeekReviewSummary respects maxBytes at tag boundaries without dropping later weeks unnecessarily
  addFor('course-budget', 'doc-b1', 'FirstLongConceptTagAlpha');
  addFor('course-budget', 'doc-b1', 'SecondLongConceptTagBeta');
  addFor('course-budget', 'doc-b1', 'ThirdLongConceptTagGamma');
  addFor('course-budget', 'doc-b2', 'WeekTwoConcept');
  const budgeted = history.courseWeekReviewSummary(
    'course-budget',
    new Map([['doc-b1', 1], ['doc-b2', 2]]),
    78
  );
  assert.ok(Buffer.byteLength(budgeted, 'utf8') <= 78);
  assert.match(budgeted, /W1:3 FirstLongConceptTagAlpha \/ SecondLongConceptTagBeta/);
  assert.doesNotMatch(budgeted, /ThirdLongConceptTagGamma/);
  assert.match(budgeted, /W2:1 WeekTwoConcept/);

  // Wording variants fold together; opposite concepts stay separate.
  for (const concept of ['振鈴效應', '振鈴', 'L1 regularization', 'L2 regularization', '低通濾波器', '高通濾波器']) {
    history.submitQuiz(history.registerQuiz('', 'doc-fold', 'Doc', [{ ...q, concept }]), [1]);
  }
  assert.equal(history.activeWeaknesses('doc-fold', 20).length, 5);
  history.flushQuizHistory();

  console.log('Quiz history checks passed.');
} finally {
  const resolved = realpathSync(dir);
  assert.equal(dirname(resolved), tempRoot);
  assert.match(basename(resolved), /^biibo-quiz-/);
  rmSync(resolved, { recursive: true, force: true });
}
