'use strict';
// Memory watchdog (HEL-228). Production hit Node's heap limit with no record
// of which request was running. This keeps a list of in-flight requests and,
// when the heap passes a threshold, logs the heap size and those requests'
// method + path. Paths have ids and long tokens masked and no query string,
// so no user data reaches the logs.

const v8 = require('node:v8');

const MB = 1024 * 1024;
const DEFAULT_THRESHOLD_MB = 600;
const DEFAULT_INTERVAL_MS = 30000;

// Mask path segments that could carry ids, emails or tokens.
function maskPath(url) {
  const path = String(url || '').split('?')[0].slice(0, 200);
  return path
    .split('/')
    .map((seg) => {
      if (!seg) return seg;
      if (/^\d+$/.test(seg)) return ':n';
      if (/^[0-9a-f-]{16,}$/i.test(seg) || /[@=]/.test(seg) || seg.length > 40) return ':id';
      return seg;
    })
    .join('/');
}

function createWatchdog({
  thresholdMb = Number(process.env.MEMORY_WATCHDOG_MB) || DEFAULT_THRESHOLD_MB,
  intervalMs = DEFAULT_INTERVAL_MS,
  memoryUsage = () => process.memoryUsage(),
  log = (...args) => console.warn(...args),
  now = () => Date.now(),
} = {}) {
  const inFlight = new Map();
  let nextId = 0;
  let timer = null;

  function middleware(req, res, next) {
    const id = ++nextId;
    inFlight.set(id, { method: req.method, path: maskPath(req.originalUrl || req.url), started: now() });
    let done = false;
    const finish = () => { if (!done) { done = true; inFlight.delete(id); } };
    res.on('finish', finish);
    res.on('close', finish);
    next();
  }

  // Returns the log payload when over threshold (null otherwise), for tests.
  function check() {
    const { heapUsed, rss } = memoryUsage();
    if (heapUsed < thresholdMb * MB) return null;
    const t = now();
    const requests = [...inFlight.values()]
      .sort((a, b) => a.started - b.started)
      .slice(0, 20)
      .map((r) => `${r.method} ${r.path} (${Math.round((t - r.started) / 1000)}s)`);
    const payload = {
      heapUsedMb: Math.round(heapUsed / MB),
      rssMb: Math.round(rss / MB),
      inFlight: inFlight.size,
      requests,
    };
    log('[memory] heap above ' + thresholdMb + ' MB', payload);
    return payload;
  }

  function start() {
    if (timer) return;
    const limitMb = Math.round(v8.getHeapStatistics().heap_size_limit / MB);
    console.log(`[memory] watchdog on: heap limit ${limitMb} MB, alert above ${thresholdMb} MB`);
    timer = setInterval(check, intervalMs);
    timer.unref();
  }

  function stop() { if (timer) clearInterval(timer); timer = null; }

  return { middleware, check, start, stop, _inFlight: inFlight };
}

module.exports = { createWatchdog, maskPath };
