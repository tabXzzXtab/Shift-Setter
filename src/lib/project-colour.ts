/**
 * The handoff's project-chip palette, and a project's place in it.
 *
 * Colour carries meaning on the calendar: it is what lets a leader see at a
 * glance that Tuesday is two different sites. A FIXED palette rather than a
 * hashed hue -- hashing gives you neighbouring greens sooner or later, and two
 * projects that look alike on a calendar is precisely the failure this is meant
 * to prevent.
 *
 * BRAND SHADES ONLY (owner, 2026-12-28): each is one of the design tokens in
 * `C`, ordered so that the first few, which is all most months need, are the
 * ones furthest apart in lightness.
 *
 * THESE EIGHT ARE ALSO THE EIGHT `personal_event_colour_in_palette` PERMITS.
 * The Personlig calendar's swatch picker offers this list and nothing else, so
 * a colour the check constraint would reject cannot be chosen in the first
 * place. If the list here and the list in the constraint ever diverge, the
 * picker starts offering a value the database refuses -- keep them together.
 *
 * Assignment is by the project's position in a stable sorted list, so a project
 * keeps its colour between visits. With more projects than colours the palette
 * wraps -- at which point the legend under the grid is what tells them apart,
 * which is why the calendar always carries one.
 */
export const CHIP_PALETTE = [
  "#e87a46", // C.accent, orange
  "#24180f", // C.ink, dark ink
  "#f5a420", // C.warnMark, amber
  "#7c4014", // C.liveInk, umber
  "#89867f", // C.chevron, grey
  "#b64e10", // C.accentInk, dark orange
  "#995b00", // C.warnInk, deep amber
  "#fc3e15", // C.stopMark, red-orange
] as const;

/** What a swatch is called, for somebody who cannot see it. */
export const COLOUR_NAME: Record<string, string> = {
  "#e87a46": "Orange", "#24180f": "Mörkbrun", "#f5a420": "Bärnsten", "#7c4014": "Umbra",
  "#89867f": "Grå", "#b64e10": "Mörkorange", "#995b00": "Mörk bärnsten", "#fc3e15": "Rödorange",
};

export function projectColour(index: number): string {
  return CHIP_PALETTE[index % CHIP_PALETTE.length]!;
}

/** Stable index for a project id, given the sorted list of ids on screen. */
export function colourIndex(projectIds: string[], id: string): number {
  return Math.max(0, [...projectIds].sort().indexOf(id));
}

