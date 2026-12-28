// Each profile save reads the whole profile and writes it back, so two at once
// can lose an answer. /welcome runs its reads and saves one after another.
let last: Promise<unknown> = Promise.resolve();
export function inOrder<T>(job: () => Promise<T>): Promise<T> {
  const run = last.then(job);
  last = run.catch(() => {});
  return run;
}
