/**
 * governance-stats.js — classic script.
 * Public, measured AI-governance facts for the AI Governance page.
 * Real numbers only: no latency, vector, or cost figures (not measured).
 * Contains no user data, deck contents, or per-user usage.
 */
window.VR_GOVERNANCE_STATS = {
  lastVerified: '2026-12-11',
  eval: {
    live: { passed: 53, total: 65, pct: 81.5, date: '2026-12-09', status: 'draft' },
    mock: { passed: 63, total: 65, pct: 96.9, date: '2026-12-09', status: 'mock' },
    trend: [
      { labelKey: 'govEvalLive', pct: 81.5, date: '2026-12-09' },
      { labelKey: 'govEvalMock', pct: 96.9, date: '2026-12-09' }
    ]
  },
  tests: {
    count: 62,
    skippedInCi: 1,
    ci: 'GitHub Actions',
    lastGreen: '2026-12-11'
  },
  consent: {
    policyVersion: '2026-12.1',
    serverBlockStatus: 403
  },
  guardrails: [
    { key: 'govGuard1' },
    { key: 'govGuard2' },
    { key: 'govGuard3' },
    { key: 'govGuard4' }
  ],
  // Newest first. ai-governance.js also sorts defensively before rendering.
  audit: [
    { date: '2026-12-11', key: 'govAudit4' },
    { date: '2026-12-10', key: 'govAudit3' },
    { date: '2026-12-09', key: 'govAudit2' },
    { date: '2026-12-09', key: 'govAudit1' }
  ]
};
