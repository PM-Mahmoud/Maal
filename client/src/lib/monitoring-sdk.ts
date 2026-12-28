// The parts of the Sentry SDK the app uses, in their own lazily loaded chunk
// (see monitoring.ts). Named imports let the bundler leave the rest out.
export { init, withScope, captureException } from "@sentry/react";
