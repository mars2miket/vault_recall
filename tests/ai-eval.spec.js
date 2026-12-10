// Vault Recall — AI feedback eval harness as an automated test.
// Mock mode always runs (proves the rig). Live mode runs only when
// EVAL_ENDPOINT and EVAL_JWT are set, so CI stays green without secrets.

const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const RUNNER = path.join(__dirname, '..', 'evals', 'run-evals.js');
const REPORT = path.join(__dirname, '..', 'evals', 'last-report.json');

function runEvals(args, env) {
  execFileSync('node', [RUNNER, ...args], {
    env: { ...process.env, ...env },
    stdio: 'pipe',
  });
  return JSON.parse(fs.readFileSync(REPORT, 'utf8'));
}

test.describe('AI feedback eval harness', () => {
  test('mock run: harness scores every case and writes a report', () => {
    const report = runEvals([], {});
    expect(report.mode).toBe('mock');
    expect(report.total).toBeGreaterThan(0);
    expect(report.cases.length).toBeGreaterThanOrEqual(4);
    for (const c of report.cases) {
      expect(c.total).toBeGreaterThan(0);
    }
  });

  test('mock run: known-good feedback clears the quality bar', () => {
    const report = runEvals([], {});
    // The deliberate wrong-deck case contains one expected flag failure;
    // everything else must pass in mock mode.
    expect(report.score).toBeGreaterThanOrEqual(0.9);
  });

  test('live run: real AI feedback meets the eval bar', async () => {
    test.skip(
      !process.env.EVAL_ENDPOINT || !process.env.EVAL_JWT,
      'Live eval needs EVAL_ENDPOINT and EVAL_JWT (signed-in, consented user).'
    );
    const report = runEvals(['--live'], {});
    expect(report.mode).toBe('live');
    expect(report.score).toBeGreaterThanOrEqual(0.8);
  });
});
