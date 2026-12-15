export const LEGACY_DRAFT_PREFIX: string;
export const DRAFT_PREFIX: string;
export const AUTOSEND_PREFIX: string;
export function advisorDraftKey(accountId: string, threadId: string): string;
export function clearStoredKeys(storage: Storage, ...prefixes: string[]): void;
