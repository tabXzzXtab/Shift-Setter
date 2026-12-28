/**
 * What was last read, so that going back to a screen shows it at once while
 * the same question is asked again.
 *
 * NEVER A SOURCE OF TRUTH. A screen that draws from here always reads again,
 * and what the database answers replaces what is on the screen. It lives in
 * memory only -- nothing about anybody is written to the phone -- and is
 * emptied whenever the signed-in person or the company they act in changes, so
 * one person's rows can never be drawn for another.
 */
const store = new Map<string, unknown>();
/** Enough for a month of days and every list; the oldest goes first. */
const LIMIT = 120;

export const peek = <T>(key: string): T | undefined => store.get(key) as T | undefined;

/** Counts the clearings, so an answer asked for before one is not kept after it. */
let cleared = 0;
export const era = () => cleared;

export const has = (key: string) => store.has(key);

export function keep(key: string, value: unknown) {
  store.delete(key);
  store.set(key, value);
  if (store.size > LIMIT) store.delete(store.keys().next().value!);
}

/** Ask, keep the answer, and hand it on. */
export async function remember<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const asked = cleared;
  const value = await ask();
  if (asked === cleared) keep(key, value);
  return value;
}

/**
 * A question asked before the screen that needs it is up, and the answer
 * collected by that screen, once. Asked again after that, or if it was begun
 * too long ago to be news.
 */
const begun = new Map<string, { at: number; answer: Promise<unknown> }>();
export function begin<T>(key: string, ask: () => Promise<T>) {
  if (begun.has(key)) return;
  const answer = ask();
  answer.catch(() => {});
  begun.set(key, { at: Date.now(), answer });
}
export function collect<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const early = begun.get(key);
  begun.delete(key);
  return early && Date.now() - early.at < 10_000 ? (early.answer as Promise<T>) : ask();
}

export const clearCache = () => { cleared++; store.clear(); begun.clear(); };
