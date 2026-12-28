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
let era = 0;

/** Ask, keep the answer, and hand it on. */
export async function remember<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const asked = era;
  const value = await ask();
  if (asked === era) {
    store.delete(key);
    store.set(key, value);
    if (store.size > LIMIT) store.delete(store.keys().next().value!);
  }
  return value;
}

export const clearCache = () => { era++; store.clear(); };
