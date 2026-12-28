"use client";

import { isNative } from "./native";
import { getSupabase } from "./supabase/client";
import { stockholmToday, stockholmWallClock, hhmm } from "./dates";

/**
 * Reminders on an ärende -- a LOCAL notification on the owner's phone.
 *
 * There is no server to send one from (CLAUDE.md), so the phone schedules it
 * itself from personal_event.reminder_minutes. The web stores the choice and
 * does nothing else: every function here returns early in a browser, and the
 * plugin is imported lazily so a browser never loads it.
 *
 * Only the OWNER is reminded. personal_event_write lets only the owner write a
 * row, so only the owner chose the reminder; a viewer was shown the ärende,
 * not asked to be woken by it.
 *
 * The phone is the only place a scheduled notification exists, so the phone
 * reconciles on start (syncReminders): an ärende saved on the website, changed
 * or deleted elsewhere, still reminds -- or stops reminding -- once the app has
 * been opened.
 */

/** The five choices, in the order the form offers them. */
export const REMINDER_CHOICES: { minutes: number | null; label: string }[] = [
  { minutes: null, label: "Ingen" },
  { minutes: 0, label: "När det börjar" },
  { minutes: 15, label: "15 min före" },
  { minutes: 60, label: "1 timme före" },
  { minutes: 1440, label: "1 dag före" },
];

/** An all-day ärende has no start time; its reminder counts back from here. */
export const ALL_DAY_REMINDER_BASE = "08:00";

export type Reminded = {
  id: string;
  title: string;
  event_date: string;
  all_day: boolean;
  start_time: string | null;
  reminder_minutes: number | null;
};

/** When the phone should buzz, or null when it should not. */
export function reminderInstant(e: Reminded): Date | null {
  if (e.reminder_minutes === null) return null;
  const base = stockholmWallClock(
    e.event_date,
    e.all_day || !e.start_time ? ALL_DAY_REMINDER_BASE : hhmm(e.start_time),
  );
  return new Date(base.getTime() - e.reminder_minutes * 60000);
}

/**
 * A notification id from the ärende's uuid. The plugin wants a 32-bit int;
 * 31 bits of the uuid's random part, never zero, is stable for the ärende's
 * whole life, so a later schedule or cancel finds the same notification.
 */
export function notificationId(eventId: string): number {
  const n = parseInt(eventId.replace(/-/g, "").slice(-8), 16) & 0x7fffffff;
  return n === 0 ? 1 : n;
}

const KIND = "arende";

/** Inside an object, never bare: see the note on plugin() in push.ts. */
async function plugin() {
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  return { ln: LocalNotifications };
}

export type ScheduleResult = "scheduled" | "none" | "past" | "denied" | "web";

/**
 * Schedule (or replace, or clear) the reminder for one ärende.
 *
 * `ask` is true only when somebody has just chosen a reminder in the form:
 * that is the first moment the permission makes sense to them, so that is when
 * the OS dialog appears -- never at app start.
 */
export async function scheduleReminder(e: Reminded, ask: boolean): Promise<ScheduleResult> {
  if (!isNative()) return "web";
  try {
    const { ln } = await plugin();
    const id = notificationId(e.id);
    await ln.cancel({ notifications: [{ id }] });

    const at = reminderInstant(e);
    if (!at) return "none";
    if (at.getTime() <= Date.now()) return "past";

    let perm = (await ln.checkPermissions()).display;
    if (perm !== "granted" && ask && perm !== "denied") {
      perm = (await ln.requestPermissions()).display;
    }
    if (perm !== "granted") return "denied";

    await ln.schedule({
      notifications: [{
        id,
        title: e.title,
        body: e.all_day || !e.start_time
          ? `Hela dagen, ${e.event_date}`
          : `Börjar ${hhmm(e.start_time)}, ${e.event_date}`,
        schedule: { at, allowWhileIdle: true },
        extra: { kind: KIND, eventId: e.id },
      }],
    });
    return "scheduled";
  } catch {
    // A reminder that could not be set must never break the save it rides on.
    return "denied";
  }
}

/** Forget the reminder for an ärende that is gone. */
export async function cancelReminder(eventId: string): Promise<void> {
  if (!isNative()) return;
  try {
    const { ln } = await plugin();
    await ln.cancel({ notifications: [{ id: notificationId(eventId) }] });
  } catch {
    // Nothing to cancel, or no plugin: either way nothing will fire.
  }
}

/**
 * Make the phone's pending reminders match the database, for one owner.
 *
 * Never prompts: without a permission already granted there is nothing to
 * reconcile, and a dialog at app start is exactly what the form avoids.
 */
export async function syncReminders(ownerId: string): Promise<void> {
  if (!isNative()) return;
  try {
    const { ln } = await plugin();
    if ((await ln.checkPermissions()).display !== "granted") return;

    const { data, error } = await getSupabase()
      .from("personal_event")
      .select("id, title, event_date, all_day, start_time, reminder_minutes")
      .eq("owner_id", ownerId)
      .not("reminder_minutes", "is", null)
      .gte("event_date", stockholmToday());
    if (error) return;
    const rows = (data ?? []) as Reminded[];
    const wanted = new Set(rows.map((r) => notificationId(r.id)));

    const { notifications } = await ln.getPending();
    const stale = notifications
      .filter((n) => (n.extra as { kind?: string } | undefined)?.kind === KIND && !wanted.has(n.id))
      .map((n) => ({ id: n.id }));
    if (stale.length) await ln.cancel({ notifications: stale });

    for (const r of rows) await scheduleReminder(r, false);
  } catch {
    // Best effort, like push: the ärende is the record, the buzz is a courtesy.
  }
}
