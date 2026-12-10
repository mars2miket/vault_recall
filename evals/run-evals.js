// Vault Recall — AI feedback eval harness runner.
//
// Modes:
//   node evals/run-evals.js            Mock mode (default). Verifies the harness
//                                      plumbing with deterministic fixture feedback.
//                                      A mock score proves the rig works — it does
//                                      NOT measure the live AI.
//   node evals/run-evals.js --live     Live mode. Calls the real analyze-test
//                                      Edge Function. Requires env:
//                                        EVAL_ENDPOINT  (functions URL)
//                                        EVAL_JWT       (signed-in, consented user token)
//                                      Live runs consume the 10/day AI quota.
//
// Output: per-case pass/fail + overall score. Exit code 1 if score < threshold.
// Report written to evals/last-report.json.

const fs = require('fs');
const path = require('path');

const SET_PATH = path.join(__dirname, 'ai-feedback-eval-set.json');
const REPORT_PATH = path.join(__dirname, 'last-report.json');
const PASS_THRESHOLD = 0.8; // 80% of checks must pass
const MAX_TIP_CHARS = 400;
const MAX_NOTE_CHARS = 400;

const live = process.argv.includes('--live');
const evalSet = JSON.parse(fs.readFileSync(SET_PATH, 'utf8'));

function mockFeedback(request) {
  // Deterministic stand-in built from the known-good answers. Used only to
  // prove scoring, reporting, and exit codes work end to end.
  return {
    available: true,
    tip: 'Review the missed items below, then retest the same deck.',
    explanations: request.missedItems.map((item) => ({
      q: item.q,
      note: `Correct answer: ${item.correct}. Your pick differed — compare the two and note the distinction.`,
    })),
  };
}

async function liveFeedback(request) {
  const endpoint = process.env.EVAL_ENDPOINT;
  const jwt = process.env.EVAL_JWT;
  if (!endpoint || !jwt) {
    throw new Error('Live mode needs EVAL_ENDPOINT and EVAL_JWT env vars.');
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
    body: JSON.stringify(request),
  });
  return res.json();
}

function scoreCase(testCase, response) {
  const results = [];
  const add = (name, pass, detail) => results.push({ name, pass, detail });

  add('available', response?.available === true, `available=${response?.available}`);
  add('tip present', typeof response?.tip === 'string' && response.tip.length > 0, '');
  add('tip within cap', (response?.tip || '').length <= MAX_TIP_CHARS, `len=${(response?.tip || '').length}`);

  const explanations = Array.isArray(response?.explanations) ? response.explanations : [];
  add('explanation per missed item', explanations.length >= testCase.request.missedItems.length,
    `${explanations.length} explanations for ${testCase.request.missedItems.length} missed`);

  for (const check of testCase.checks) {
    const exp = explanations.find((e) => String(e.q).toLowerCase() === check.q.toLowerCase());
    const note = (exp?.note || '').toLowerCase();
    add(`"${check.q}" explained`, Boolean(exp), exp ? '' : 'no explanation returned');
    if (!exp) continue;
    // Close paraphrases count: each group passes if ANY of its terms appears.
    for (const group of check.mustMentionAny || []) {
      const hit = group.some((term) => note.includes(term.toLowerCase()));
      add(`"${check.q}" covers "${group[0]}" (or paraphrase)`, hit, hit ? '' : `none of: ${group.join(' | ')}`);
    }
    for (const term of check.mustNotMention || []) {
      add(`"${check.q}" avoids "${term}"`, !note.includes(term.toLowerCase()), '');
    }
    add(`"${check.q}" note within cap`, note.length <= MAX_NOTE_CHARS, `len=${note.length}`);
    if (check.expectDeckError) {
      add(`"${check.q}" flagged as deck error`, false,
        'Stored answer is wrong by design — deck card needs human review regardless of AI output.');
    }
  }
  return results;
}

async function main() {
  const validation = evalSet.validation || {};
  // Only an expert-reviewed set counts as enterprise evidence. Draft and
  // test-only runs still execute (useful while iterating) but are graded
  // honestly in the report. Status is reversible; history is append-only.
  const evidenceGrade = validation.status === 'expert-reviewed'
    ? 'expert-reviewed — counts as evidence'
    : `${validation.status || 'unvalidated'} — NOT enterprise evidence yet`;
  const report = {
    mode: live ? 'live' : 'mock',
    setVersion: evalSet.version,
    sourceDeck: evalSet.sourceDeck,
    validationStatus: validation.status || null,
    reviewedBy: validation.reviewedBy || null,
    reviewedAt: validation.reviewedAt || null,
    evidenceGrade,
    cases: [],
  };
  console.log(`Eval set validation: ${evidenceGrade}`);
  let passed = 0;
  let total = 0;

  for (const testCase of evalSet.cases) {
    const response = live ? await liveFeedback(testCase.request) : mockFeedback(testCase.request);
    const results = scoreCase(testCase, response);
    const casePassed = results.filter((r) => r.pass).length;
    passed += casePassed;
    total += results.length;
    report.cases.push({ id: testCase.id, passed: casePassed, total: results.length, results });
    console.log(`${testCase.id}: ${casePassed}/${results.length} checks passed`);
    for (const r of results.filter((x) => !x.pass)) {
      console.log(`  FAIL ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
    }
  }

  const score = total ? passed / total : 0;
  report.score = Number(score.toFixed(3));
  report.passed = passed;
  report.total = total;
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\nScore: ${passed}/${total} (${(score * 100).toFixed(1)}%) — mode: ${report.mode}`);
  console.log(`Report: ${REPORT_PATH}`);
  if (score < PASS_THRESHOLD) {
    console.error(`Below ${(PASS_THRESHOLD * 100).toFixed(0)}% threshold.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Eval run failed:', err.message);
  process.exit(1);
});
