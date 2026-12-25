export declare const ACCOUNT_KEY: string;
export declare const MEMBER_HEADER: string;
export declare const CHANGED_HEADER: string;
export interface AccountGuard {
  install(): void;
  signedInAs(id: string | number): void;
  signedOut(): void;
  member(): string | null;
  leave(): void;
}
export declare function createAccountGuard(win: Window): AccountGuard;
