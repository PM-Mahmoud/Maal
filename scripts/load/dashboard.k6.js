// k6 load test for the dashboard and bank-sync read endpoints (HEL-242).
//
// Purpose: compare the same requests before and after the hosting move. It is
// a small, steady load for timing, not a stress test. Every request is a GET.
//
//   k6 run -e BASE_URL=https://<host> -e SESSION_COOKIE='<name>=<value>' scripts/load/dashboard.k6.js
//
// See docs/deployment/load-test.md for how to get the cookie and read the
// output. Use a test account, never a member's session.
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { BASELINE, BANK_SYNC, DASHBOARD } from './endpoints.mjs';

const BASE_URL = (__ENV.BASE_URL || '').replace(/\/+$/, '');
const SESSION_COOKIE = __ENV.SESSION_COOKIE || '';
const PROVIDER = __ENV.BANK_FEED_PROVIDER || '';
const VUS = Number(__ENV.VUS || 5);
const DURATION = __ENV.DURATION || '1m';

export const options = {
  scenarios: {
    steady: { executor: 'constant-vus', vus: VUS, duration: DURATION },
  },
  thresholds: {
    // Fail the run if the endpoints error; timings are reported, and the
    // dashboard target comes from the migration runbook (under ~3 s a page).
    http_req_failed: ['rate<0.01'],
    dashboard_page_ms: ['p(95)<3000'],
    // k6 prints a tagged metric only when it has a threshold. These always
    // pass; they are here so each endpoint gets its own line in the summary.
    ...Object.fromEntries(DASHBOARD.map((path) => [`http_req_duration{name:${path}}`, ['max>=0']])),
  },
  summaryTrendStats: ['min', 'med', 'p(90)', 'p(95)', 'max'],
};

// One sample per simulated page load: all dashboard calls in parallel, as the
// browser makes them.
const dashboardPage = new Trend('dashboard_page_ms', true);
const dbRoundTrip = new Trend('db_round_trip_ms', true);

export function setup() {
  if (!BASE_URL) throw new Error('Set BASE_URL, for example -e BASE_URL=https://staging.example.com');
  if (!SESSION_COOKIE) throw new Error('Set SESSION_COOKIE to a signed-in test account cookie (name=value).');
  const res = http.get(`${BASE_URL}${DASHBOARD[0]}`, { headers: { Cookie: SESSION_COOKIE } });
  if (res.status !== 200) throw new Error(`The session cookie was not accepted (${res.status}). Sign in again and copy a fresh one.`);
}

export default function run() {
  const params = (name) => ({ headers: { Cookie: SESSION_COOKIE }, tags: { name } });

  group('baseline', () => {
    const [staticFile, health] = BASELINE.map((path) => http.get(`${BASE_URL}${path}`, { tags: { name: path } }));
    check(health, { 'health is 200': (r) => r.status === 200 });
    dbRoundTrip.add(Math.max(0, health.timings.duration - staticFile.timings.duration));
  });

  group('dashboard', () => {
    const started = Date.now();
    const responses = http.batch(DASHBOARD.map((path) => ['GET', `${BASE_URL}${path}`, null, params(path)]));
    dashboardPage.add(Date.now() - started);
    responses.forEach((r, i) => check(r, { [`${DASHBOARD[i]} is 200`]: (res) => res.status === 200 }));
  });

  if (PROVIDER) {
    group('bank-sync', () => {
      for (const pattern of BANK_SYNC) {
        const r = http.get(`${BASE_URL}${pattern.replace(':provider', PROVIDER)}`, params(pattern));
        check(r, { [`${pattern} is 200`]: (res) => res.status === 200 });
      }
    });
  }

  sleep(1); // a member reads the page before the next one
}
