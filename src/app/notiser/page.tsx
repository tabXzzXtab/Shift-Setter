"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AuthGate } from "@/components/auth-gate";
import { C, EmptyState, SecondaryButton, SoftNotice, SoftScreen } from "@/components/soft";
import { Bone, BoneBox, BoneCard, Pulse, repeat, Skeleton } from "@/components/skeleton";
import { useKept, NOTHING } from "@/lib/use-kept";
import { peek } from "@/lib/cache";
import { getSupabase } from "@/lib/supabase/client";
import { fel } from "@/lib/fel";
import { svDate } from "@/lib/dates";
import { notisHref, notisText, type NotisRow } from "@/lib/notiser";

/**
 * Notiser -- every notification the reader has, newest first, for all three
 * roles (owner, 2026-10-06). The startsida carries only the bell and its
 * count; this is where the rows are.
 *
 * The pattern is Shopify's and Mindtrip's alerts screens (Mobbin): a small
 * line saying what it concerns and when, with a dot while it is unread, the
 * notification's title in bold, its one sentence under it, and "N olästa"
 * plus Markera alla som lästa at the top. Separate white tiles, the handoff's
 * list (README section 1).
 *
 * Tapping a row marks THAT row read and opens what it is about. Reading is the
 * only write there is: app.tg_notification_only_read refuses anything else,
 * and a read notification stays read.
 */
function Notiser() {
  const router = useRouter();
  const [rows, setRows] = useKept<NotisRow[] | null>("notiser", null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const { data, error: e } = await getSupabase()
        .from("my_notification")
        .select("id, kind, created_at, read_at, work_date, project_name, payload")
        .order("created_at", { ascending: false })
        .limit(200);
      if (!live) return;
      if (e) { setError(fel(e, "Notiserna kunde inte läsas. Ladda om sidan.")); setRows((r) => r ?? NOTHING); return; }
      setRows((data ?? []) as NotisRow[]);
    })();
    return () => { live = false; };
  }, [reload, setRows]);

  const unread = (rows ?? []).filter((r) => !r.read_at).length;

  async function markAll() {
    setBusy(true);
    setError(null);
    const before = rows;
    const at = new Date().toISOString();
    setRows((r) => r && r.map((x) => (x.read_at ? x : { ...x, read_at: at })));
    const { error: e } = await getSupabase().rpc("mark_notifications_read", {});
    if (e) setRows(before);
    if (e) setError(fel(e, "Notiserna kunde inte markeras som lästa. Försök igen."));
    setBusy(false);
    setReload((n) => n + 1);
  }

  function open(n: NotisRow) {
    if (!n.read_at) {
      // Sent on the way out and not waited for: the tap opens the page. A
      // failure here is not worth stopping them for.
      const at = new Date().toISOString();
      setRows((r) => r && r.map((x) => (x.id === n.id ? { ...x, read_at: at } : x)));
      void getSupabase().rpc("mark_notifications_read", { p_ids: [n.id] }).then(() => {});
    }
    router.push(notisHref(n));
  }

  return (
    <SoftScreen
      title="Notiser"
      back="/"
      subtitle={rows === null ? <Pulse><Bone w={104} strong /></Pulse> : rows.length > 0 ? (unread === 0 ? "Allt är läst." : `${unread} olästa`) : undefined}
    >
      {error && <div className="px-4 pt-[6px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}

      {rows === null && (
        <Skeleton className="px-4">
          {!!peek<number>("notiser-olasta") && <Pulse className="pt-[6px]"><BoneBox h={56} pill strong /></Pulse>}
          <div className="flex flex-col gap-[8px] pt-[14px]">
            {repeat(5, (
              <BoneCard shadow="none" pad="px-[18px] py-[14px]">
                <Bone t={13} w={92} />
                <Bone t={17} w="58%" strong className="mt-[3px]" />
                <Bone w="94%" className="mt-[2px]" /><Bone w="46%" />
              </BoneCard>
            ))}
          </div>
        </Skeleton>
      )}

      {rows !== null && rows.length === 0 && !error && (
        <div className="px-4 pt-[6px]">
          <EmptyState headline="Inga notiser">Här hamnar det som händer med dina pass och dagar.</EmptyState>
        </div>
      )}

      {unread > 0 && (
        <div className="px-4 pt-[6px]">
          <SecondaryButton onClick={markAll} disabled={busy}>
            {busy ? "Markerar…" : "Markera alla som lästa"}
          </SecondaryButton>
        </div>
      )}

      {rows !== null && rows.length > 0 && (
        <ul className="flex flex-col gap-[8px] px-4 pt-[14px]">
          {rows.map((n) => {
            const { title, body } = notisText(n);
            const fresh = !n.read_at;
            return (
              <li key={n.id}>
                <button
                  type="button"
                  data-notis={n.kind}
                  data-unread={fresh ? "1" : "0"}
                  onClick={() => open(n)}
                  className="press-scale block w-full rounded-[16px] px-[18px] py-[14px] text-left transition-transform duration-[110ms] hover:bg-[#f7f6f3] active:scale-[.985]"
                  style={{ background: C.surface }}
                >
                  <span className="flex items-center gap-[7px] text-[13px] font-medium" style={{ color: C.text2 }}>
                    {fresh && (
                      <span aria-label="Oläst" className="h-[8px] w-[8px] shrink-0 rounded-full" style={{ background: C.accent }} />
                    )}
                    {svDate(n.created_at)}
                  </span>
                  <span className={`mt-[3px] block text-[17px] ${fresh ? "font-extrabold" : "font-semibold"}`}
                    style={{ letterSpacing: "-.2px" }}>
                    {title}
                  </span>
                  <span className="mt-[2px] block text-[15px]" style={{ color: C.text2, textWrap: "pretty" }}>
                    {body}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </SoftScreen>
  );
}

export default function Page() {
  return (
    <AuthGate>
      <Notiser />
    </AuthGate>
  );
}

