// Keeps every open tab on the account this browser is signed in to.
//
// The browser holds one sign-in, shared by all its tabs, but an open page keeps
// the member it loaded in memory. Without this, signing in as someone else left
// older tabs showing the first member's figures while their loads and saves
// went to the second member's account.
//
//  - Each tab records its member in localStorage. The other tabs hear the
//    change at once, hide what they show and go to /login, which says who is
//    signed in now. The log-in form clears the record (public/js/hm-auth.js).
//  - Coming back to a tab asks the server too, for browsers without storage.
//  - Every request to our own server names the tab's member. The server refuses
//    one from a tab that is out of date (lib/account-switch.js).
export const ACCOUNT_KEY = "hm-account";
export const MEMBER_HEADER = "X-HM-Member";
export const CHANGED_HEADER = "X-HM-Account-Changed";
const CHECK_EVERY_MS = 2000;

export function createAccountGuard(win) {
  const plainFetch = win.fetch.bind(win);
  let member = null;
  let signedOut = false;
  let left = false;
  let checkedAt = -Infinity;

  const store = (value) => {
    try {
      if (value === null) win.localStorage.removeItem(ACCOUNT_KEY);
      else win.localStorage.setItem(ACCOUNT_KEY, value);
    } catch { /* storage off: the check on return still works */ }
  };

  function leave() {
    if (left) return;
    left = true;
    // Hides open dialogs too, so nothing of the old account stays on screen.
    win.document.documentElement.style.display = "none";
    win.location.replace("/login");
  }

  const isOwn = (input) => {
    try {
      return new URL(typeof input === "string" ? input : input.url ?? String(input), win.location.href).origin === win.location.origin;
    } catch { return false; }
  };

  async function guardedFetch(input, init) {
    if (member === null || !isOwn(input)) return plainFetch(input, init);
    const headers = new Headers(init?.headers ?? (typeof input === "object" ? input.headers : undefined));
    headers.set(MEMBER_HEADER, member);
    const res = await plainFetch(input, { ...init, headers });
    if (!res.headers.get(CHANGED_HEADER)) return res;
    leave();
    return new Promise(() => {}); // the page is going: no error message on the way out
  }

  async function check() {
    if (member === null || signedOut || left || Date.now() - checkedAt < CHECK_EVERY_MS) return;
    checkedAt = Date.now();
    try {
      const res = await plainFetch("/api/me", { credentials: "include", cache: "no-store" });
      if (signedOut) return;
      if (res.status === 401) return leave();
      if (res.ok && String((await res.json()).id) !== member) leave();
    } catch { /* offline: ask again next time */ }
  }

  return {
    /** Listen for changes. Call once, before the router adds its own unload prompt. */
    install() {
      win.fetch = guardedFetch;
      win.addEventListener("storage", (e) => {
        // A null key means the whole storage was cleared, which says nothing about the account.
        if (e.key === ACCOUNT_KEY && member !== null && e.newValue !== member) leave();
      });
      win.addEventListener("focus", () => void check());
      win.document.addEventListener("visibilitychange", () => { if (win.document.visibilityState === "visible") void check(); });
      win.addEventListener("pageshow", (e) => {
        if (!e.persisted) return;
        if (left || signedOut) win.location.reload(); // Back to a page the browser kept from before the log-out
        else { checkedAt = -Infinity; void check(); }
      });
      // "Unsaved changes" must not hold a member on a page that is no longer theirs.
      win.addEventListener("beforeunload", (e) => { if (left) e.stopImmediatePropagation(); }, { capture: true });
    },
    /** The server said who this tab is. */
    signedInAs(id) { member = String(id); signedOut = false; store(member); },
    /** This tab signed out, or was told it is signed out. The member is kept, so
     *  a late save still names them and can't reach the next account. */
    signedOut() { signedOut = true; store(null); },
    /** Who this tab belongs to, for requests that don't use fetch. */
    member: () => member,
    leave,
  };
}
