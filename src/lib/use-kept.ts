"use client";

import { useCallback, useEffect, useState } from "react";
import { era, has, keep, peek } from "./cache";

/** What a failed read leaves on an empty screen. Drawn, never kept. */
export const NOTHING: never[] = [];

/**
 * useState that opens on what this screen showed last time (src/lib/cache.ts).
 *
 * The screen still reads when it opens, and what comes back replaces this. On
 * the first visit it is `empty`, which is also what the export is drawn with.
 */
export function useKept<T>(key: string, empty: T): [T, (next: T | ((prev: T) => T)) => void] {
  const opened = () => ({ key, value: has(key) ? (peek<T>(key) as T) : empty });
  const [born] = useState(era);
  const [kept, setKept] = useState(opened);
  let now = kept;
  if (kept.key !== key) { now = opened(); setKept(now); }

  const set = useCallback((next: T | ((prev: T) => T)) => {
    setKept((k) => ({ key: k.key, value: typeof next === "function" ? (next as (prev: T) => T)(k.value) : next }));
  }, []);

  const { value } = now;
  useEffect(() => {
    // A screen that outlived a change of person or company keeps nothing.
    if (value !== empty && (value as unknown) !== NOTHING && born === era()) keep(key, value);
  }, [key, value, empty, born]);

  return [value, set];
}
