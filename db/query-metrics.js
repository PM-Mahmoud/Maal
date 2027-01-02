'use strict';
// db/query-metrics.js — how long a request took, and how much of that was spent
// waiting for the database. A signed-in member's API reads carry both in a
// Server-Timing header, which browsers show in their Network panel:
//
//   Server-Timing: total;dur=12.4, db;dur=8.1;desc="6 statements, 3 waits"
//
// A wait is a stretch with at least one statement on its way, so statements that
// run side by side count as one. It is the fewest round trips the request could
// have made: statements that queue for a connection make more (scripts/perf
// counts those at the database). MAAL_QUERY_METRICS=1 also prints a line per request, outside
// production. Neither holds SQL, values or addresses.

const { AsyncLocalStorage, AsyncResource } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');

const logging = process.env.NODE_ENV !== 'production' && process.env.MAAL_QUERY_METRICS === '1';
const requests = new AsyncLocalStorage();

function beginRequest(req, res, next, { log = logging } = {}) {
  const started = performance.now();
  const metric = { count: 0, inFlight: 0, peakInFlight: 0, queryMs: 0, waits: 0, waitMs: 0, waitingSince: 0 };

  const { writeHead } = res;
  if (writeHead) {
    res.writeHead = function timedWriteHead(...args) {
      // Only on a signed-in member's own reads. On a sign-in or sign-up form,
      // which also answers someone already signed in, the statement count would
      // tell which emails have an account.
      if (req.method === 'GET' && req.session?.userId && !res.headersSent) {
        res.setHeader('Server-Timing', `total;dur=${(performance.now() - started).toFixed(1)}, `
          + `db;dur=${waited(metric).toFixed(1)};desc="${metric.count} statements, ${metric.waits} waits"`);
      }
      return writeHead.apply(this, args);
    };
  }
  if (log) {
    res.once('finish', () => {
      if (!metric.count) return;
      console.info('[db-metrics]', JSON.stringify({
        method: req.method,
        route: typeof req.route?.path === 'string' ? req.route.path : '(unmatched)',
        count: metric.count,
        peakInFlight: metric.peakInFlight,
        waits: metric.waits,
        waitMs: Math.round(metric.waitMs),
        queryMs: Math.round(metric.queryMs),
        requestMs: Math.round(performance.now() - started),
      }));
    });
  }
  return requests.run(metric, next);
}

const waited = (metric) => metric.waitMs + (metric.inFlight ? performance.now() - metric.waitingSince : 0);

function instrumentClient(Client) {
  return class TimedClient extends Client {
    query(...args) {
      const metric = requests.getStore();
      if (!metric) return super.query(...args);

      const started = performance.now();
      if (!metric.inFlight) { metric.waits += 1; metric.waitingSince = started; }
      metric.count += 1;
      metric.inFlight += 1;
      metric.peakInFlight = Math.max(metric.peakInFlight, metric.inFlight);
      const finish = () => {
        const now = performance.now();
        metric.inFlight -= 1;
        metric.queryMs += now - started;
        if (!metric.inFlight) metric.waitMs += now - metric.waitingSince;
      };

      const last = args.length - 1;
      const callback = args[last];
      if (typeof callback === 'function') {
        args[last] = (...result) => {
          finish();
          return callback(...result);
        };
      }

      try {
        const result = super.query(...args);
        return typeof callback === 'function' ? result : Promise.resolve(result).finally(finish);
      } catch (error) {
        finish();
        throw error;
      }
    }
  };
}

/**
 * When every connection is busy, the pool runs a waiting caller's callback from
 * inside the request that gave a connection back. Binding the callback keeps its
 * statements counted, and reported, under the request that asked.
 */
function instrumentPool(Pool) {
  return class RequestPool extends Pool {
    connect(callback) {
      return super.connect(typeof callback === 'function' ? AsyncResource.bind(callback) : callback);
    }
  };
}

module.exports = { beginRequest, instrumentClient, instrumentPool };
