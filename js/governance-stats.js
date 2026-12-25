/**
 * governance-stats.js — classic script.
 * Public, measured AI-governance facts. Aggregates refresh from Supabase
 * on demand (see ai-governance.js); these are the static proof points.
 * Contains no user data, deck contents, or per-user usage.
 */
window.VR_GOVERNANCE_STATS = {
  lastVerified: '2026-12-18',
  eval: {
    live: { passed: 53, total: 65, pct: 81.5, date: '2026-12-09', status: 'draft' }
  },
  tests: { count: 333, skippedInCi: 3, ci: 'GitHub Actions', lastGreen: '2026-12-18' },
  consent: { policyVersion: '2026-12.5', serverBlockStatus: 403 },
  judge: { groqScore: 92, shadowScore: 92, verdict: 'supported', date: '2026-12-17' },
  inputSecurity: { blockedRisk: 70, date: '2026-12-17' }
};
