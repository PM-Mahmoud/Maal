// What each measure may cost. `npm run perf` prints the figure beside its budget
// and marks the ones over. Figures are for the 5,160-transaction sample member
// with 2 ms per database round trip. Lower a budget when a change earns it;
// raise one only with the reason in the pull request.
//
// `goal` is where the speed plan wants it (HEL-470). `limit` is what main does today,
// with room for the 10 to 15% a run differs by.
export const API = {
  '/api/v1/home/page?today=2027-01-02': { limit: { medianMs: 60, trips: 5, bodyKB: 15 }, goal: { medianMs: 8, trips: 4 } },
  '/api/v1/spending/totals?from=2024-01-01': { limit: { medianMs: 27, trips: 4, bodyKB: 5 }, goal: { medianMs: 15 } },
  '/api/v1/transactions/rows?from=2024-01-03&to=2027-01-02': { limit: { medianMs: 38, trips: 3, bodyKB: 390 }, goal: { medianMs: 15 } },
  '/api/v1/transactions/recurring': { limit: { medianMs: 30, trips: 6 } },
  '/api/v1/financial-health': { limit: { medianMs: 130, trips: 32 } },
  '/api/v1/reports/transactions?from=2026-08-01&to=2027-01-02': { limit: { medianMs: 52, trips: 9 } },
  '/api/v1/notifications': { limit: { medianMs: 16, trips: 3 }, goal: { trips: 2 } },
  '/api/me': { limit: { medianMs: 16, trips: 3 }, goal: { trips: 2 } },
};

// First visit with nothing stored, on the laptop.
export const PAGES = {
  '/app': { limit: { lastApiMs: 1100, requests: 195, api: 18, apiBodyKB: 24 }, goal: { lastApiMs: 500, requests: 15, api: 3, apiBodyKB: 15 } },
  '/app/spending': { limit: { requests: 175, apiBodyKB: 20 } },
  '/app/spending/budget': { limit: { requests: 183, apiBodyKB: 20 } },
  '/app/goals': { limit: { requests: 172, apiBodyKB: 20 } },
  '/app/transactions': { limit: { requests: 185, apiBodyKB: 420 } },
};
