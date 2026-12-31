export interface TodayStore {
  get(): Date;
  subscribe(listener: () => void): () => void;
}
export declare function createTodayStore(win: Window, now?: () => Date): TodayStore;
