// The member's current day, kept current while a page stays open. Pages used to
// read the date once when they opened, so one left open overnight still
// thought it was yesterday.

const CHECK_MS = 60 * 1000;
const WAKE_EVENTS = ["focus", "pageshow"];

/**
 * A store for useSyncExternalStore. get() returns the same Date until the
 * local calendar day changes, so nothing re-renders in between. The day is
 * checked each minute and when the member comes back to the page, because a
 * sleeping computer runs no timers.
 */
export function createTodayStore(win, now = () => new Date()) {
  let current = now();
  let told = current; // the day the listeners last heard about
  const listeners = new Set();
  let timer = null;

  function get() {
    const at = now();
    if (at.toDateString() !== current.toDateString()) current = at;
    return current;
  }
  const check = () => {
    // Not "did get() change it": a render can have moved the day on already.
    if (get() === told) return;
    told = current;
    listeners.forEach((listener) => listener());
  };
  function subscribe(listener) {
    if (!listeners.size) {
      told = get();
      timer = win.setInterval(check, CHECK_MS);
      WAKE_EVENTS.forEach((name) => win.addEventListener(name, check));
      win.document.addEventListener("visibilitychange", check);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      win.clearInterval(timer);
      WAKE_EVENTS.forEach((name) => win.removeEventListener(name, check));
      win.document.removeEventListener("visibilitychange", check);
    };
  }
  return { get, subscribe };
}
