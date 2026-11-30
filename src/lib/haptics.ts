"use client";

import { isNative } from "./native";

/**
 * A light tap under the thumb on a primary action. Native only: a browser has
 * nothing to vibrate with that is worth the noise, and the plugin is imported
 * lazily so the website never loads it. Never awaited by the caller and never
 * throws -- a missing buzz must not stand between somebody and Spara.
 */
export function tapLight(): void {
  if (!isNative()) return;
  void import("@capacitor/haptics")
    .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light }))
    .catch(() => {});
}
