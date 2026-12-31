import { useSyncExternalStore } from "react";
import { createTodayStore } from "./today.mjs";

const store = createTodayStore(window);

/** Today on the member's device. Changes when the day does, even on a page left open. */
export const useToday = (): Date => useSyncExternalStore(store.subscribe, store.get);
