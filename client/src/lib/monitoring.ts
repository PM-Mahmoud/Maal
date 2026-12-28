// Browser error monitoring (Sentry). Off unless the server puts the settings
// in the app shell (<meta name="hm-monitoring">, lib/monitoring.js), which it
// does only when SENTRY_DSN is set. The SDK is loaded lazily, so when
// monitoring is off the app downloads none of it.
//
// What may leave the browser is decided in shared/sentry-scrub.mjs, the same
// rules the server uses: no user details, request data, console breadcrumbs or
// local variables, and amounts, emails and long numbers removed from text.
import {
  SENTRY_DATA_COLLECTION,
  scrubBreadcrumb,
  scrubEvent,
} from "../../../shared/sentry-scrub.mjs";

import type { BrowserOptions } from "@sentry/react";

type Obj = Record<string, unknown>;
type DataCollection = BrowserOptions["dataCollection"];
type Config = { dsn: string; release: string | null; environment: string };
type Reporter = (error: unknown, componentStack?: string) => void;

const MAX_QUEUED = 10;
let reporter: Reporter | null = null;
const queued: Array<[unknown, string | undefined]> = [];

function readConfig(): Config | null {
  const meta = document.querySelector('meta[name="hm-monitoring"]');
  const raw = meta?.getAttribute("content");
  if (!raw) return null;
  try {
    const config = JSON.parse(raw) as Config;
    return typeof config.dsn === "string" && config.dsn.startsWith("https://") ? config : null;
  } catch {
    return null;
  }
}

/** Report an error React caught. Queued until the SDK has loaded. */
export function reportError(error: unknown, componentStack?: string) {
  if (reporter) return reporter(error, componentStack);
  if (queued.length < MAX_QUEUED) queued.push([error, componentStack]);
}

export function initMonitoring() {
  const config = readConfig();
  if (!config) {
    queued.length = 0;
    return;
  }
  import("./monitoring-sdk")
    .then((Sentry) => {
      Sentry.init({
        dsn: config.dsn,
        release: config.release ?? undefined,
        environment: config.environment,
        dataCollection: SENTRY_DATA_COLLECTION as DataCollection,
        // Errors only: no tracing, session replay, logs or user feedback.
        maxBreadcrumbs: 30,
        beforeSend: (event) => scrubEvent(event as unknown as Obj) as unknown as typeof event,
        beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb as unknown as Obj) as unknown as typeof crumb | null,
        initialScope: { tags: { service: "browser" } },
      });
      reporter = (error, componentStack) => {
        Sentry.withScope((scope) => {
          if (componentStack) scope.setContext("react", { componentStack });
          Sentry.captureException(error);
        });
      };
      for (const [error, stack] of queued.splice(0)) reporter(error, stack);
    })
    .catch(() => {
      // An ad blocker or a failed chunk load: carry on without monitoring.
      queued.length = 0;
    });
}
