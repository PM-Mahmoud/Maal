// Where the kit's pieces live, and one signed-in browser for the scripts that need it.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** Results, sign-in cookie and certificates. Nothing in here is committed. */
export const WORK = process.env.PERF_DIR || '/tmp/hellomaal-perf';
export const ORIGIN = process.env.ORIGIN || 'http://localhost:3100';
export const SIGN_IN = path.join(WORK, 'sign-in.json');
export const PID_FILE = path.join(WORK, 'server.pid');
fs.mkdirSync(WORK, { recursive: true });

const require = createRequire(path.join(ROOT, 'package.json'));
// No kept connection: run.mjs blocks for seconds at a time, and the other side closes it meanwhile.
export const proxy = async (command) => (await fetch(`http://127.0.0.1:6433${command}`, { headers: { connection: 'close' } })).json();
export const launch = () => require('playwright').chromium.launch({
  executablePath: process.env.MAAL_CHROMIUM_PATH || '/usr/bin/google-chrome',
});
export const signedIn = (browser, options = {}) => browser.newContext({
  storageState: SIGN_IN, viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true, ...options,
});
export const settle = async (page, ms = 800) => {
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(ms);
};
export const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
export const save = (name, data) => fs.writeFileSync(path.join(WORK, `results-${name}.json`), JSON.stringify(data, null, 1));
