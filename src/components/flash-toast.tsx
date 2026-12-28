"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { SoftToast } from "@/components/soft";
import { flash, flashNow, onFlash, visited } from "@/lib/flash";

const clear = () => flash(null);

/** In the layout, so a toast set just before a navigation is still there after it. */
export function FlashToast() {
  const path = usePathname() ?? "/";
  const message = useSyncExternalStore(onFlash, flashNow, () => null);
  const popped = useRef(false);

  useEffect(() => {
    const pop = () => { popped.current = true; };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    visited(path, popped.current);
    popped.current = false;
  }, [path]);

  return <SoftToast message={message} onDone={clear} />;
}
