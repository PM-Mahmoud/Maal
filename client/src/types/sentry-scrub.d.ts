// Types for shared/sentry-scrub.mjs (what error reports may contain).
declare module "*sentry-scrub.mjs" {
  type Obj = Record<string, unknown>;
  export const SENTRY_DATA_COLLECTION: Obj;
  export const SCRUB_MAX_TEXT: number;
  export function scrubText(text: string): string;
  export function scrubUrl(url: string): string;
  export function scrubValue(value: unknown, depth?: number): unknown;
  export function scrubBreadcrumb(crumb: Obj): Obj | null;
  export function scrubEvent(event: Obj): Obj;
}
