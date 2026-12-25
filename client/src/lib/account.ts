import { createAccountGuard } from "./account-guard.mjs";

/** This tab's guard; main.tsx installs it. */
export const accountGuard = createAccountGuard(window);
