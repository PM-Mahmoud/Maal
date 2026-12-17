const monitoring = require('../lib/monitoring');
monitoring.init({ service: 'worker' });
monitoring.installProcessHandlers();

const { safeError } = require('../lib/safe-log');
const os = require('os');
const jobs = require('../db/background-jobs');
const { createBackgroundWorker } = require('../services/background-worker');
const { bankfeedAImportHandler, bankfeedBImportHandler } = require('../services/bankfeed-import-job');

const worker = createBackgroundWorker({
  jobs,
  workerId: process.env.WORKER_ID || `${os.hostname()}:${process.pid}`,
  queues: ['imports', 'monitoring'],
  leaseSeconds: Number(process.env.WORKER_LEASE_SECONDS) || 60,
  handlers: {
    bankfeed_a_import: bankfeedAImportHandler,
    bankfeed_b_import: bankfeedBImportHandler,
  },
  // A failed job is retried or parked, not a crash: report it as an error.
  onJobError: (error, job) => monitoring.captureException(error, { tags: { job_type: String(job.job_type || 'unknown') } }),
});

let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });

async function run() {
  while (!stopping) {
    const result = await worker.runOnce();
    if (result.status === 'idle') {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

monitoring.markReady();
run().then(() => process.exit(0)).catch((error) => {
  console.error('Background worker stopped:', safeError(error));
  monitoring.captureException(error, { level: 'fatal', tags: { handled: 'no' } });
  monitoring.flush(2000).finally(() => process.exit(1));
});
